import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";
import { renderToStaticMarkup } from "react-dom/server";

// Only the session is mocked. The queue, the check, the sync and the database are real.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { auth } from "@/auth";
import { GET, POST } from "@/app/api/modules/knowledge-base/source-check/route";
import { LibraryChangesMarker } from "@/app/(modules)/knowledge-base/library-changes-marker";
import {
  KB_CHECK_LISTED,
  KB_CHECK_QUEUE_EXPIRES_MS,
  KbCheckInProgressError,
  claimQueuedKbSourceCheck,
  diffLibrary,
  getKbSourceChanges,
  kbSourceCheckDue,
  pendingKbSourceChanges,
  queueKbSourceCheck,
  runKbSourceCheck,
  startScheduledKbSourceCheck,
  type KbKnownDocument,
} from "@/lib/modules/knowledge-base/changes";
import { KNOWLEDGE_BASE_MODULE_KEY } from "@/lib/modules/knowledge-base/constants";
import { localKbSource } from "@/lib/modules/knowledge-base/source";
import { syncKnowledgeBase, type ListedProject } from "@/lib/modules/knowledge-base/sync";
import { createEmployee, disconnectDb, grantModule, grantModuleAdmin, resetDb, testDb } from "./db";

/**
 * The daily SharePoint change check (changes.ts): the comparison on its own,
 * then the queue, the due rule the scaler reads, a check against a real
 * library on disk after a real sync, and the marker it lights.
 */

const authMock = vi.mocked(auth);
const SOURCE_VARS = ["KB_LOCAL_SOURCE_DIR", "KB_SHAREPOINT_LIBRARY_URL"] as const;
const saved = Object.fromEntries(SOURCE_VARS.map((v) => [v, process.env[v]]));
const PROJECT = "224070_UC_OLD_CHEM";
const SUBMITTALS = "11 - SUBMITTALS";
let dir: string;

async function signIn({ grant, admin }: { grant: boolean; admin: boolean }) {
  const employee = await createEmployee();
  if (grant) await grantModule(employee.id, KNOWLEDGE_BASE_MODULE_KEY);
  if (admin) await grantModuleAdmin(employee.id, KNOWLEDGE_BASE_MODULE_KEY);
  authMock.mockResolvedValue({
    entraOid: employee.entraOid,
    issuedAt: Math.floor(Date.now() / 1000),
    user: {},
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  } as unknown as Session as never);
  return employee;
}

async function writeText(rel: string, text: string) {
  const file = path.join(dir, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

const sync = () =>
  syncKnowledgeBase({ trigger: "manual", triggeredById: null, source: localKbSource(dir), embed: false });

async function check() {
  await queueKbSourceCheck();
  const id = await claimQueuedKbSourceCheck(new Date());
  return runKbSourceCheck({ checkId: id!, source: localKbSource(dir) });
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  await resetDb();
  await testDb.module.create({
    data: { key: KNOWLEDGE_BASE_MODULE_KEY, displayName: "Knowledge Base", sortOrder: 400 },
  });
  dir = await mkdtemp(path.join(tmpdir(), "zztest-kb-check-"));
  await writeText(`${PROJECT}/${SUBMITTALS}/224070_SUB_Air_Valves_Approved_20241121.txt`, "Air valve submittal. AV-1 serves the supply main at 1200 CFM with a 2 inch connection.");
  await writeText(`${PROJECT}/${SUBMITTALS}/224070_SUB_Pumps_Approved_20241121.txt`, "Pump submittal. P-1 is an end suction pump rated 120 GPM at 40 feet of head.");
  delete process.env.KB_SHAREPOINT_LIBRARY_URL;
  process.env.KB_LOCAL_SOURCE_DIR = dir;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

afterAll(async () => {
  for (const name of SOURCE_VARS) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  await disconnectDb();
});

// ---------------------------------------------------------------------------

describe("diffLibrary: the comparison, decided as the sync would", () => {
  const file = (id: string, inProject: string, tag: string, size = 100) => ({
    rel: `${PROJECT}/${inProject}`,
    inProject,
    entry: { id, name: path.basename(inProject), folder: false, size, modified: null, contentTag: tag, location: "" },
  });
  const project = (files: ReturnType<typeof file>[], name = PROJECT): ListedProject =>
    ({ entry: { id: `p:${name}`, name, folder: true, size: 0, modified: null, contentTag: null, location: "" }, files }) as never;
  const known = (
    sourceId: string,
    p: string,
    etag: string,
    status: KbKnownDocument["status"] = "indexed",
    projectFolder = PROJECT,
    skipReason: string | null = status === "skipped" ? "drawings" : null,
  ): KbKnownDocument => ({ sourceId, etag, status, skipReason, path: p, projectFolder });
  const a = `${SUBMITTALS}/224070_SUB_A_20240101.pdf`;
  const b = `${SUBMITTALS}/224070_SUB_B_20240101.pdf`;

  it("finds nothing when every file is as the index last saw it", () => {
    const diff = diffLibrary({ projects: [project([file("1", a, "t1")])], unreadable: [], known: [known("1", a, "t1")] });
    expect(diff).toEqual({ filesSeen: 1, added: 0, changed: 0, removed: 0, changes: [] });
  });

  it("counts a new file, a new version (etag moved) and a moved file", () => {
    const moved = `${SUBMITTALS}/old/224070_SUB_B_20240101.pdf`;
    const diff = diffLibrary({
      projects: [project([file("1", a, "t2"), file("2", b, "t1"), file("3", `${SUBMITTALS}/224070_SUB_C_20240101.pdf`, "t1")])],
      unreadable: [],
      known: [known("1", a, "t1"), known("2", moved, "t1")],
    });
    expect(diff).toMatchObject({ added: 1, changed: 2, removed: 0 });
    expect(diff.changes.map((c) => `${c.kind}:${c.path}`)).toEqual([
      `changed:${a}`,
      `changed:${b}`,
      `added:${SUBMITTALS}/224070_SUB_C_20240101.pdf`,
    ]);
  });

  it("counts a removed file and a whole project folder gone, but nothing in a folder it could not list", () => {
    const diff = diffLibrary({
      projects: [project([])],
      unreadable: ["221457_OTHER"],
      known: [known("1", a, "t1"), known("9", a, "t1", "indexed", "999999_GONE"), known("8", a, "t1", "indexed", "221457_OTHER")],
    });
    expect(diff.changes).toEqual([
      { kind: "removed", project: PROJECT, path: a },
      { kind: "removed", project: "999999_GONE", path: a },
    ]);
  });

  it("ignores files the index skips by rule, until one leaves or enters the index", () => {
    const drawing = `1 - DWGS AND SPECS/1A - MECHANICAL DRAWINGS/224070_DWGS_M_20240101.pdf`;
    const draft = `${SUBMITTALS}/DRAFT_224070_SUB_D_20240101.pdf`;
    const undrafted = `${SUBMITTALS}/224070_SUB_D_20240101.pdf`;
    // A drawing nobody indexed, changed: not a change. A skipped DRAFT_ file gone: not a change.
    expect(
      diffLibrary({
        projects: [project([file("1", drawing, "t2")])],
        unreadable: [],
        known: [known("1", drawing, "t1", "skipped"), known("2", draft, "t1", "skipped", PROJECT, "draft_prefix")],
      }).changes,
    ).toEqual([]);
    // An indexed file moved into a drawings folder leaves the index; a draft renamed enters it.
    expect(
      diffLibrary({
        projects: [project([file("1", drawing, "t1"), file("2", undrafted, "t1")])],
        unreadable: [],
        known: [known("1", a, "t1"), known("2", draft, "t1", "skipped", PROJECT, "draft_prefix")],
      }).changes.map((c) => c.kind),
    ).toEqual(["removed", "changed"]);
  });

  it("does not count a failed, waiting or textless file that did not change: the marker is about the library", () => {
    const c = `${SUBMITTALS}/224070_SUB_C_20240101.pdf`;
    const diff = diffLibrary({
      projects: [project([file("1", a, "t1"), file("2", b, "t1"), file("3", c, "t1")])],
      unreadable: [],
      known: [known("1", a, "t1", "failed"), known("2", b, "t1", "pending"), known("3", c, "t1", "skipped", PROJECT, "empty_text")],
    });
    expect(diff.changes).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

describe("when a check runs", () => {
  it("is due until a check has been created since 06:00 New York, and the scaler's function agrees", async () => {
    expect(await kbSourceCheckDue()).toBe(true);
    await testDb.kbSourceCheck.create({
      data: { trigger: "scheduled", status: "ok", createdAt: new Date(Date.now() - 2 * 86_400_000) },
    });
    expect(await kbSourceCheckDue()).toBe(true); // two days ago is not today

    const started = await startScheduledKbSourceCheck(new Date());
    expect(started).not.toBeNull();
    expect(await kbSourceCheckDue()).toBe(false); // the row is written before any listing
    expect(await startScheduledKbSourceCheck(new Date())).toBeNull(); // once a day

    // The template's scaler query, verbatim, counts nothing more while the check runs.
    const [row] = await testDb.$queryRawUnsafe<Array<{ n: bigint }>>(
      "SELECT (SELECT count(*) FROM kb_sync_runs WHERE status = 'queued') + (SELECT count(*) FROM kb_source_checks WHERE status = 'queued') + kb_source_check_due() AS n",
    );
    expect(Number(row!.n)).toBe(0);
  });

  it("starts the day at the latest 06:00 New York time, and a check from one minute before it is yesterday's", async () => {
    const [b] = await testDb.$queryRawUnsafe<Array<{ start: Date; local: string }>>(
      `SELECT kb_source_check_day_start() AS start,
              to_char(kb_source_check_day_start() AT TIME ZONE 'America/New_York', 'HH24:MI') AS local`,
    );
    expect(b!.local).toBe("06:00");
    const age = Date.now() - b!.start.getTime();
    expect(age).toBeGreaterThanOrEqual(0);
    expect(age).toBeLessThan(25 * 3_600_000); // 25: the day DST ends is 25 hours long

    await testDb.kbSourceCheck.create({
      data: { trigger: "scheduled", status: "ok", createdAt: new Date(b!.start.getTime() - 60_000) },
    });
    expect(await kbSourceCheckDue()).toBe(true);
    await testDb.kbSourceCheck.create({ data: { trigger: "scheduled", status: "ok", createdAt: b!.start } });
    expect(await kbSourceCheckDue()).toBe(false);
  });

  it("queues one check at a time, and the worker claims it once", async () => {
    const { checkId } = await queueKbSourceCheck();
    await expect(queueKbSourceCheck()).rejects.toBeInstanceOf(KbCheckInProgressError);
    expect(await claimQueuedKbSourceCheck(new Date())).toBe(checkId);
    expect(await claimQueuedKbSourceCheck(new Date())).toBeNull();
    expect(await testDb.kbSourceCheck.findUniqueOrThrow({ where: { id: checkId } })).toMatchObject({ status: "running" });
  });

  it("closes a queued check no worker took within the hour, so Check now works again", async () => {
    const t0 = new Date("2026-11-30T12:00:00Z");
    const { checkId } = await queueKbSourceCheck({ now: () => t0 });
    await queueKbSourceCheck({ now: () => new Date(t0.getTime() + KB_CHECK_QUEUE_EXPIRES_MS + 1) });
    expect(await testDb.kbSourceCheck.findUniqueOrThrow({ where: { id: checkId } })).toMatchObject({
      status: "failed",
      error: expect.stringMatching(/Never picked up/),
    });
  });

  it("writes a failed check, never a running one, when no library is configured", async () => {
    const id = await startScheduledKbSourceCheck(new Date());
    delete process.env.KB_LOCAL_SOURCE_DIR;
    const outcome = await runKbSourceCheck({ checkId: id! });
    expect(outcome.status).toBe("failed");
    expect(await testDb.kbSourceCheck.findUniqueOrThrow({ where: { id: id! } })).toMatchObject({
      status: "failed",
      error: expect.stringMatching(/KB_SHAREPOINT_LIBRARY_URL/),
    });
    expect(await kbSourceCheckDue()).toBe(false); // a failed check is still today's: no restart loop
  });
});

// ---------------------------------------------------------------------------

describe("a check against a real library, after a real sync", () => {
  it("finds nothing right after a sync, then a new, a changed and a removed file, then clears on the next sync", async () => {
    expect((await sync()).status).toBe("ok");
    expect(await check()).toMatchObject({ status: "ok", filesSeen: 2, added: 0, changed: 0, removed: 0 });
    expect(await pendingKbSourceChanges()).toBe(0);

    await writeText(`${PROJECT}/${SUBMITTALS}/224070_SUB_Fans_Approved_20250101.txt`, "Fan submittal. EF-1 is a roof exhaust fan rated 2000 CFM at 0.75 inches static.");
    await writeText(`${PROJECT}/${SUBMITTALS}/224070_SUB_Air_Valves_Approved_20241121.txt`, "Air valve submittal, revised. AV-1 now serves the supply main at 1400 CFM, 2 inch connection.");
    await rm(path.join(dir, PROJECT, SUBMITTALS, "224070_SUB_Pumps_Approved_20241121.txt"));

    const outcome = await check();
    expect(outcome).toMatchObject({ status: "ok", added: 1, changed: 1, removed: 1 });
    const changes = await getKbSourceChanges();
    expect(changes.pending).toBe(3);
    expect(changes.lastCheck?.changes.map((c) => c.kind).sort()).toEqual(["added", "changed", "removed"]);
    // The check read and changed nothing in the index.
    expect(await testDb.kbDocument.count({ where: { status: "indexed" } })).toBe(2);

    expect((await sync()).status).toBe("ok");
    expect(await pendingKbSourceChanges()).toBe(0);
    expect((await getKbSourceChanges()).lastCheck?.takenIn).toBe(true);
    expect(await check()).toMatchObject({ added: 0, changed: 0, removed: 0 });
  });

  it("lists exactly what the sync lists, from the same configured folder: a new project folder's files are added", async () => {
    await sync();
    await writeText(`221457_NEW_JOB/${SUBMITTALS}/221457_SUB_Boilers_Approved_20250101.txt`, "Boiler submittal. B-1 is a condensing boiler rated 2000 MBH input.");
    const outcome = await check();
    expect(outcome).toMatchObject({ status: "ok", filesSeen: 3, added: 1, changed: 0, removed: 0 });
    expect((await getKbSourceChanges()).lastCheck?.projects).toEqual([
      { project: "221457_NEW_JOB", added: 1, changed: 0, removed: 0, newFolder: false },
    ]);
    // ...and the sync indexes that same file: the two never disagree.
    expect((await sync()).filesIndexed).toBe(1);
  });

  it("refuses to compare against an empty index rather than call the whole library new", async () => {
    const outcome = await check();
    expect(outcome.status).toBe("failed");
    expect(outcome.error).toMatch(/Nothing is indexed from this library yet/);
  });

  it("keeps every project's totals, grouped, however many files it lists by name", async () => {
    await sync();
    await writeText(`${PROJECT}/${SUBMITTALS}/224070_SUB_Fans_Approved_20250101.txt`, "Fan submittal. EF-1 is a roof exhaust fan rated 2000 CFM at 0.75 inches static.");
    await rm(path.join(dir, PROJECT, SUBMITTALS, "224070_SUB_Pumps_Approved_20241121.txt"));
    await check();
    expect((await getKbSourceChanges()).lastCheck?.projects).toEqual([
      { project: PROJECT, added: 1, changed: 0, removed: 1, newFolder: false },
    ]);
  });

  it("treats a folder rename as every file in it moved, and keeps only the first 200 by name", async () => {
    await sync();
    await rename(path.join(dir, PROJECT, SUBMITTALS), path.join(dir, PROJECT, "12 - SUBMITTALS RENAMED"));
    const outcome = await check();
    // A local copy has no stable item id, so a renamed folder reads as removed and added; SharePoint keeps ids.
    expect(outcome.added + outcome.changed + outcome.removed).toBeGreaterThan(0);
    const row = await testDb.kbSourceCheck.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    expect((row.changes as unknown[]).length).toBeLessThanOrEqual(KB_CHECK_LISTED);
  });
});

// ---------------------------------------------------------------------------

describe("the route and the marker", () => {
  it("404s anyone but a Knowledge Base module admin", async () => {
    await signIn({ grant: true, admin: false });
    expect((await GET()).status).toBe(404);
    expect((await POST()).status).toBe(404);
  });

  it("queues a check for the admin (202) and reports it, 409 on a second press", async () => {
    await signIn({ grant: true, admin: true });
    expect((await POST()).status).toBe(202);
    expect((await POST()).status).toBe(409);
    const body = (await (await GET()).json()) as { data: { newest: { status: string } | null } };
    expect(body.data.newest?.status).toBe("queued");
  });

  it("draws nothing at zero, and otherwise an accent dot and a count (never red) linking to the change list", () => {
    expect(LibraryChangesMarker({ count: 0 })).toBeNull();
    const html = renderToStaticMarkup(LibraryChangesMarker({ count: 3 })!);
    expect(html).toContain("bg-[var(--module-accent)]");
    expect(html).not.toContain("--danger");
    expect(html).toContain("3 to index");
    expect(html).toContain("/knowledge-base/admin#library-changes");
    expect(html).toContain("3 files changed in SharePoint since the last index");
    expect(renderToStaticMarkup(LibraryChangesMarker({ count: 250 })!)).toContain("99+");
  });
});
