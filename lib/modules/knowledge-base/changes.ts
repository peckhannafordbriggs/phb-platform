import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { logUnexpected } from "@/lib/logger";
import { KNOWLEDGE_BASE_MODULE_KEY } from "./constants";
import { classifyPath } from "./scope";
import { kbSource, type KbSource } from "./source";
import { KbSourceNotConfiguredError, listLibrary, type ListedProject } from "./sync";

/**
 * The daily SharePoint change check (2026-11-30). Once a day the worker job
 * lists the library the index reads - names, ids and version
 * tags only, no file is read - and compares them with the index. It lists
 * exactly what a sync lists: the folder KB_SHAREPOINT_LIBRARY_URL names (or
 * KB_LOCAL_SOURCE_DIR locally), through the same kbSource() and listLibrary(),
 * so the check and the index can never disagree about where the library is.
 * A new project folder there shows as its files, added. What it finds shows as "N to index"
 * beside "Admin" in the module header, until a sync starts after the check
 * and takes the changes in.
 *
 * It decides exactly as the sync would (sync.ts, saveProject), so the marker
 * never promises work the sync will not do and never misses work it will:
 *
 *   added    a file the index would read and has no row for
 *   changed  a file it has a row for whose version tag (etag) moved, or that
 *            moved folder, or that a path rule skipped before and is readable
 *            now (a `DRAFT_` prefix dropped, say). Not a scan with no text
 *            layer (`empty_text`) that did not change: the sync re-reads those
 *            every time, but nothing changed in SharePoint
 *   removed  an indexed or waiting file no longer in its project folder, a
 *            whole project folder gone, or a file that now falls under a skip
 *            rule (moved into a drawings folder, say)
 *
 * A file the index skips by rule is not a change while it stays skipped, and a
 * project folder that could not be listed removes nothing (the sync's own
 * rule). A failed file that did not change is not a SharePoint change either:
 * the sync retries it, but the marker is about the library, not the index.
 *
 * When: kb_source_check_due() in the database says whether today's check is
 * due (none created since 06:00 New York). The worker job's scaler counts it
 * beside queued syncs and queued checks, so an execution starts on its own;
 * the worker runs a queued sync first, then a queued check, then a due one.
 */

export type KbChangeKind = "added" | "changed" | "removed";
export type KbSourceChange = { kind: KbChangeKind; project: string; path: string };
/** One project's totals. `newFolder`: a folder new in the library, not indexed, not walked. */
export type KbProjectChanges = { project: string; added: number; changed: number; removed: number; newFolder: boolean };

/** How many changed files a check keeps by name. The counts and per-project totals are always full. */
export const KB_CHECK_LISTED = 1000;

/** A running check silent this long died with its process; closed so the next one can start. */
export const KB_CHECK_ABANDONED_AFTER_MS = 60 * 60 * 1000;
/** A queued check no worker took in this long is closed, so Check now works again. */
export const KB_CHECK_QUEUE_EXPIRES_MS = 60 * 60 * 1000;

export class KbCheckInProgressError extends Error {
  constructor() {
    super("A check of the library is already waiting or running.");
    this.name = "KbCheckInProgressError";
  }
}

// ---------------------------------------------------------------------------
// The comparison, pure
// ---------------------------------------------------------------------------

export type KbKnownDocument = {
  sourceId: string;
  etag: string | null;
  status: "pending" | "indexed" | "skipped" | "failed";
  skipReason: string | null;
  path: string;
  projectFolder: string;
};

export type KbLibraryDiff = {
  filesSeen: number;
  added: number;
  changed: number;
  removed: number;
  /** Every change, sorted by project then path. */
  changes: KbSourceChange[];
};

export function diffLibrary(input: {
  projects: ListedProject[];
  /** Project folders that could not be listed: nothing in them counts as removed. */
  unreadable: string[];
  known: KbKnownDocument[];
}): KbLibraryDiff {
  const known = new Map(input.known.map((d) => [d.sourceId, d]));
  const unreadable = new Set(input.unreadable);
  const listed = new Set<string>();
  const changes: KbSourceChange[] = [];
  let filesSeen = 0;

  for (const project of input.projects) {
    for (const file of project.files) {
      filesSeen += 1;
      listed.add(file.entry.id);
      const before = known.get(file.entry.id);
      const decision = classifyPath(file.rel, file.entry.size);
      const change = (kind: KbChangeKind) =>
        changes.push({ kind, project: project.entry.name, path: file.inProject });

      if (!decision.include) {
        // Leaves the index when the sync applies the skip rule.
        if (before && (before.status === "indexed" || before.status === "pending")) change("removed");
      } else if (before === undefined) {
        change("added");
      } else if (
        before.etag !== file.entry.contentTag ||
        before.path !== file.inProject ||
        // Skipped by a path rule before and readable now. Not `empty_text`: a
        // scan with no text layer is re-read by every sync (a known gap), but
        // the same file again is no change in SharePoint.
        (before.status === "skipped" && before.skipReason !== "empty_text")
      ) {
        change("changed");
      }
    }
  }

  for (const doc of input.known) {
    if (listed.has(doc.sourceId) || unreadable.has(doc.projectFolder)) continue;
    if (doc.status === "skipped") continue; // never in the index, so its going changes nothing
    changes.push({ kind: "removed", project: doc.projectFolder, path: doc.path });
  }

  changes.sort((a, b) => a.project.localeCompare(b.project) || a.path.localeCompare(b.path));
  const count = (kind: KbChangeKind) => changes.filter((c) => c.kind === kind).length;
  return { filesSeen, added: count("added"), changed: count("changed"), removed: count("removed"), changes };
}

/** Every project with a change, with its totals, plus the folders new in the library. */
export function projectTotals(changes: KbSourceChange[], newFolders: string[]): KbProjectChanges[] {
  const byProject = new Map<string, KbProjectChanges>();
  const of = (project: string) => {
    let row = byProject.get(project);
    if (!row) byProject.set(project, (row = { project, added: 0, changed: 0, removed: 0, newFolder: false }));
    return row;
  };
  for (const c of changes) of(c.project)[c.kind] += 1;
  for (const name of newFolders) of(name).newFolder = true;
  return [...byProject.values()].sort((a, b) => a.project.localeCompare(b.project));
}

// ---------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------

/** Closes checks that will never finish, so the one active slot frees up. */
export async function closeStaleKbChecks(now: Date): Promise<number> {
  const running = await prisma.kbSourceCheck.updateMany({
    where: { status: "running", startedAt: { lt: new Date(now.getTime() - KB_CHECK_ABANDONED_AFTER_MS) } },
    data: { status: "failed", finishedAt: now, error: "Abandoned: it did not finish within the hour." },
  });
  const queued = await prisma.kbSourceCheck.updateMany({
    where: { status: "queued", createdAt: { lt: new Date(now.getTime() - KB_CHECK_QUEUE_EXPIRES_MS) } },
    data: { status: "failed", finishedAt: now, error: "Never picked up: no Knowledge Base worker took it within an hour." },
  });
  return running.count + queued.count;
}

/** Check now: one queued row for the worker. Refused while one waits or runs, and when no library is configured. */
export async function queueKbSourceCheck(options: { now?: () => Date } = {}): Promise<{ checkId: string }> {
  const now = options.now ?? (() => new Date());
  const choice = kbSource();
  if (!choice.ok) throw new KbSourceNotConfiguredError(choice.message);
  await closeStaleKbChecks(now());
  try {
    const row = await prisma.kbSourceCheck.create({
      data: { trigger: "manual", status: "queued", createdAt: now() },
      select: { id: true },
    });
    return { checkId: row.id };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new KbCheckInProgressError();
    throw error;
  }
}

/** The worker's half: the oldest queued check, marked running in one statement. */
export async function claimQueuedKbSourceCheck(now: Date): Promise<string | null> {
  await closeStaleKbChecks(now);
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE kb_source_checks
       SET status = 'running', started_at = ${now}
     WHERE id = (
       SELECT id FROM kb_source_checks
        WHERE status = 'queued'
        ORDER BY created_at
        LIMIT 1
        FOR UPDATE SKIP LOCKED
     )
    RETURNING id::text`;
  return rows[0]?.id ?? null;
}

/** Whether today's scheduled check is still to run: the database's answer, the scaler's too. */
export async function kbSourceCheckDue(): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ due: number }>>`SELECT kb_source_check_due() AS due`;
  return rows[0]?.due === 1;
}

/**
 * Today's scheduled check, when it is due: the row is written FIRST, as
 * running, so it stops being due before any listing - a check that fails
 * still counts as today's, and the scaler does not start the worker again
 * until tomorrow. Null when it is not due or another check is active.
 */
export async function startScheduledKbSourceCheck(now: Date): Promise<string | null> {
  await closeStaleKbChecks(now);
  if (!(await kbSourceCheckDue())) return null;
  try {
    const row = await prisma.kbSourceCheck.create({
      data: { trigger: "scheduled", status: "running", createdAt: now, startedAt: now },
      select: { id: true },
    });
    return row.id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Running one
// ---------------------------------------------------------------------------

export type KbCheckOutcome = {
  checkId: string;
  status: "ok" | "partial" | "failed";
  filesSeen: number;
  added: number;
  changed: number;
  removed: number;
  /** Project folders new in the library, not indexed. */
  newProjects: number;
  error: string | null;
};

/** Runs a claimed or started check to the end. Never leaves it running: any failure is written on the row. */
export async function runKbSourceCheck(options: {
  checkId: string;
  source?: KbSource;
  now?: () => Date;
}): Promise<KbCheckOutcome> {
  const now = options.now ?? (() => new Date());
  const { checkId } = options;
  const empty = { filesSeen: 0, added: 0, changed: 0, removed: 0, newProjects: 0 };

  const fail = async (error: string): Promise<KbCheckOutcome> => {
    await prisma.kbSourceCheck.update({ where: { id: checkId }, data: { status: "failed", finishedAt: now(), error } });
    return { checkId, status: "failed", ...empty, error };
  };

  try {
    const choice = options.source ? { ok: true as const, source: options.source } : kbSource();
    if (!choice.ok) return await fail(choice.message);
    const { source } = choice;

    // Against an empty index every file would read as new: say so instead.
    if ((await prisma.kbProject.count({ where: { sourceKind: source.kind } })) === 0) {
      return await fail("Nothing is indexed from this library yet. Index it first; the check compares against the index.");
    }

    // The same listing as the sync's, from the same configured folder.
    let listed: Awaited<ReturnType<typeof listLibrary>>;
    try {
      listed = await listLibrary(source.store);
    } catch (error) {
      return await fail(`Could not read the library (${source.label}): ${errorText(error)}`);
    }
    if (listed.projects.length === 0) {
      return await fail(
        listed.errors.length > 0
          ? `None of the ${listed.errors.length} project folder(s) could be read.`
          : `The library (${source.label}) holds no project folders.`,
      );
    }
    const newFolders: string[] = [];

    const rows = await prisma.kbDocument.findMany({
      where: { sourceKind: source.kind },
      select: {
        sourceId: true,
        etag: true,
        status: true,
        skipReason: true,
        path: true,
        project: { select: { folderName: true } },
      },
    });
    const diff = diffLibrary({
      projects: listed.projects,
      unreadable: listed.errors.map((e) => e.folderName),
      known: rows.map((r) => ({
        sourceId: r.sourceId,
        etag: r.etag,
        status: r.status,
        skipReason: r.skipReason,
        path: r.path,
        projectFolder: r.project.folderName,
      })),
    });

    const status = listed.errors.length > 0 ? "partial" : "ok";
    const error =
      listed.errors.length > 0
        ? `${listed.errors.length} project folder(s) could not be listed and were not compared: ${listed.errors
            .map((e) => e.folderName)
            .join(", ")}`.slice(0, 2000)
        : null;

    await prisma.kbSourceCheck.update({
      where: { id: checkId },
      data: {
        status,
        finishedAt: now(),
        filesSeen: diff.filesSeen,
        filesAdded: diff.added,
        filesChanged: diff.changed,
        filesRemoved: diff.removed,
        newProjects: newFolders.length,
        projects: projectTotals(diff.changes, newFolders),
        changes: diff.changes.slice(0, KB_CHECK_LISTED),
        error,
      },
    });
    return {
      checkId,
      status,
      filesSeen: diff.filesSeen,
      added: diff.added,
      changed: diff.changed,
      removed: diff.removed,
      newProjects: newFolders.length,
      error,
    };
  } catch (error) {
    logUnexpected("kb.source_check_failed", error, { moduleKey: KNOWLEDGE_BASE_MODULE_KEY });
    return await fail(`The check stopped unexpectedly: ${errorText(error)}`).catch(() => ({
      checkId,
      status: "failed" as const,
      ...empty,
      error: errorText(error),
    }));
  }
}

// ---------------------------------------------------------------------------
// What the screens show
// ---------------------------------------------------------------------------

export type KbSourceChanges = {
  /** Changes in SharePoint the index has not taken in (files, plus new project folders): the notice's number. 0 when none or unknown. */
  pending: number;
  /** The latest finished check (ok or partial), whether or not a sync has taken it in since. */
  lastCheck: {
    id: string;
    trigger: string;
    status: string;
    startedAt: string | null;
    finishedAt: string | null;
    added: number;
    changed: number;
    removed: number;
    newProjects: number;
    /** Every project with a change: the list is grouped by these. */
    projects: KbProjectChanges[];
    /** The changed files by name, up to KB_CHECK_LISTED. */
    changes: KbSourceChange[];
    error: string | null;
    /** A sync has started since this check, so its changes are in hand. */
    takenIn: boolean;
  } | null;
  /** The newest check of any kind: shows one waiting, running, or failed. */
  newest: { id: string; trigger: string; status: string; createdAt: string; finishedAt: string | null; error: string | null } | null;
};

export async function getKbSourceChanges(): Promise<KbSourceChanges> {
  const [last, newest] = await Promise.all([
    prisma.kbSourceCheck.findFirst({ where: { status: { in: ["ok", "partial"] } }, orderBy: { createdAt: "desc" } }),
    prisma.kbSourceCheck.findFirst({ orderBy: { createdAt: "desc" } }),
  ]);
  const takenIn =
    last?.startedAt != null &&
    (await prisma.kbSyncRun.count({
      where: { status: { in: ["ok", "partial"] }, startedAt: { gt: last.startedAt } },
    })) > 0;
  // Files inside the indexed project folders only. new_projects is no longer
  // reported (always 0 from 2026-11-30); a row written before that keeps a
  // count this ignores.
  const total = last ? last.filesAdded + last.filesChanged + last.filesRemoved : 0;

  return {
    pending: last && !takenIn ? total : 0,
    lastCheck: last
      ? {
          id: last.id,
          trigger: last.trigger,
          status: last.status,
          startedAt: last.startedAt?.toISOString() ?? null,
          finishedAt: last.finishedAt?.toISOString() ?? null,
          added: last.filesAdded,
          changed: last.filesChanged,
          removed: last.filesRemoved,
          newProjects: last.newProjects,
          projects: ((last.projects as KbProjectChanges[] | null) ?? []).filter(
            (p) => p.added + p.changed + p.removed > 0,
          ),
          changes: (last.changes as KbSourceChange[] | null) ?? [],
          error: last.error,
          takenIn,
        }
      : null,
    newest: newest
      ? {
          id: newest.id,
          trigger: newest.trigger,
          status: newest.status,
          createdAt: newest.createdAt.toISOString(),
          finishedAt: newest.finishedAt?.toISOString() ?? null,
          error: newest.error,
        }
      : null,
  };
}

/** Just the marker's number, for the module header. */
export async function pendingKbSourceChanges(): Promise<number> {
  return (await getKbSourceChanges()).pending;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
