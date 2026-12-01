"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  KbChangeKind,
  KbProjectChanges,
  KbSourceChange,
  KbSourceChanges,
} from "@/lib/modules/knowledge-base/changes";

/**
 * What changed in SharePoint since the last index, from the daily check
 * (lib/modules/knowledge-base/changes.ts): the counts, and a fold per
 * project, inside it a fold per folder, inside that the files. Only the
 * project folders the index holds are ever compared. Check now. The check lists the library and reads no file; Index now (the
 * panel below) is what takes the changes in, and clears the marker beside
 * "Admin".
 */

const POLL_MS = 5_000;

const KIND_WORDS: Record<KbChangeKind, string> = {
  added: "New",
  changed: "Changed",
  removed: "Removed",
};

const STATUS_WORDS: Record<string, string> = {
  queued: "Check waiting for the worker",
  running: "Checking the library",
  failed: "The last check failed",
};

function when(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
}

export function ChangesPanel({ initial }: { initial: KbSourceChanges }) {
  const [state, setState] = useState(initial);
  const [message, setMessage] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const active = state.newest !== null && (state.newest.status === "queued" || state.newest.status === "running");

  const refresh = useCallback(async () => {
    const response = await fetch("/api/modules/knowledge-base/source-check", { cache: "no-store" });
    if (response.ok) setState(((await response.json()) as { data: KbSourceChanges }).data);
  }, []);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);

  async function checkNow() {
    setAsking(true);
    setMessage(null);
    try {
      const response = await fetch("/api/modules/knowledge-base/source-check", { method: "POST" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        setMessage(body?.error?.message ?? "The check could not be queued. Try again.");
      }
      await refresh();
    } finally {
      setAsking(false);
    }
  }

  const last = state.lastCheck;
  const total = last ? last.added + last.changed + last.removed : 0;
  const failedNewest = state.newest?.status === "failed" ? state.newest : null;

  return (
    <section id="library-changes" className="card mt-6 p-6" data-testid="kb-library-changes">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display flex items-center gap-2 text-base font-semibold">
            SharePoint changes
            {state.pending > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-2 py-0.5 text-xs font-normal text-[var(--muted)]">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--module-accent)]" />
                {state.pending > 99 ? "99+" : state.pending} to index
              </span>
            )}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => void checkNow()}
          disabled={active || asking}
          className="inline-flex h-9 items-center rounded-[var(--radius-control)] border border-[var(--border)] px-4 text-[0.8125rem] font-medium hover:bg-[var(--surface)] disabled:pointer-events-none disabled:opacity-50"
        >
          {active ? STATUS_WORDS[state.newest!.status] : asking ? "Asking…" : "Check now"}
        </button>
      </div>

      {message && (
        <p role="alert" className="mt-4 text-sm text-[var(--danger)]">
          {message}
        </p>
      )}

      {failedNewest && (
        <p role="alert" className="mt-4 text-sm text-[var(--danger)]">
          {STATUS_WORDS.failed} ({when(failedNewest.finishedAt)}): {failedNewest.error}
        </p>
      )}

      {!last ? (
        <p className="mt-4 text-sm text-[var(--muted)]">The library has not been checked yet.</p>
      ) : (
        <>
          <p className="mt-4 text-sm" aria-live="polite">
            <span className="font-medium">
              {total === 0
                ? "No changes since the last index."
                : last.takenIn
                  ? `${plural(total, "change")} found, and a sync has started since.`
                  : summary(last)}
            </span>{" "}
            <span className="text-[var(--muted)]">Checked {when(last.finishedAt)}</span>
          </p>
          {last.error && <p className="mt-2 text-sm text-[var(--warning)]">{last.error}</p>}

          {total > 0 && !last.takenIn && (
            <div className="mt-4 max-h-96 overflow-auto rounded-[var(--radius-control)] border border-[var(--border)]">
              {last.projects.map((p) => (
                <ProjectGroup
                  key={p.project}
                  totals={p}
                  files={last.changes.filter((c) => c.project === p.project)}
                />
              ))}
              {last.changes.length < last.added + last.changed + last.removed && (
                <p className="border-t border-[var(--border)] px-3 py-2 text-xs text-[var(--muted)]">
                  The first {last.changes.length.toLocaleString("en-US")} files are listed by name; every project&apos;s
                  counts are complete.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function summary(last: NonNullable<KbSourceChanges["lastCheck"]>): string {
  const parts = [
    last.added > 0 && plural(last.added, "new file"),
    last.changed > 0 && plural(last.changed, "changed file"),
    last.removed > 0 && plural(last.removed, "removed file"),
  ].filter(Boolean);
  return `${parts.join(", ")} since the last index.`;
}

/** The folder a file sits in, inside its project: "11 - SUBMITTALS/Approved". "(project folder)" for none. */
function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "(project folder)" : path.slice(0, i);
}

function countWords(c: { added: number; changed: number; removed: number }): string {
  return [
    c.added > 0 && `${c.added} new`,
    c.changed > 0 && `${c.changed} changed`,
    c.removed > 0 && `${c.removed} removed`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * One project, folded, its counts on the fold. Open, it lists each folder that
 * holds a change as its own fold, and each folder the files in it, each with
 * New, Changed or Removed beside it.
 */
function ProjectGroup({ totals, files }: { totals: KbProjectChanges; files: KbSourceChange[] }) {
  const folders = new Map<string, KbSourceChange[]>();
  for (const f of files) {
    const key = folderOf(f.path);
    folders.set(key, [...(folders.get(key) ?? []), f]);
  }
  const sorted = [...folders.entries()].sort(([a], [b]) => a.localeCompare(b));
  return (
    <details className="border-b border-[var(--border)] last:border-b-0" data-testid="kb-change-project">
      <summary className="flex cursor-pointer items-baseline justify-between gap-4 px-3 py-2 text-sm hover:bg-[var(--surface)]">
        <span className="font-medium break-all">{totals.project}</span>
        <span className="shrink-0 text-xs text-[var(--muted)]">{countWords(totals)}</span>
      </summary>
      <div className="pb-2 pl-4">
        {sorted.map(([folder, inFolder]) => {
          const c = { added: 0, changed: 0, removed: 0 };
          for (const f of inFolder) c[f.kind] += 1;
          return (
            <details key={folder} className="border-l border-[var(--border)]">
              <summary className="flex cursor-pointer items-baseline justify-between gap-4 px-3 py-1.5 text-sm hover:bg-[var(--surface)]">
                <span className="break-all">{folder}</span>
                <span className="shrink-0 text-xs text-[var(--muted)]">{countWords(c)}</span>
              </summary>
              <ul className="space-y-1 px-3 pb-2 pl-6 text-sm">
                {inFolder
                  .slice()
                  .sort((a, b) => a.path.localeCompare(b.path))
                  .map((f) => (
                    <li key={`${f.kind}:${f.path}`} className="flex gap-3">
                      <span className="w-16 shrink-0 text-xs text-[var(--muted)]">{KIND_WORDS[f.kind]}</span>
                      <span className="break-all">{f.path.slice(f.path.lastIndexOf("/") + 1)}</span>
                    </li>
                  ))}
              </ul>
            </details>
          );
        })}
      </div>
    </details>
  );
}
