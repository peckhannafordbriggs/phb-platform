"use client";

import { useCallback, useEffect, useState } from "react";
import {
  describeRenameMatch,
  describeRenameMerge,
  describeRenameMergeResult,
  describeRenamedPairs,
  renameInstant,
  type RenameMergePreview,
  type RenamedPair,
  type RenamedPairList,
} from "@/lib/modules/bas/renamed-points";
import { Button } from "@/components/ui";
import {
  ApiError,
  dismissRenamedPoints,
  fetchRenamedPoints,
  mergeRenamedPoints,
  previewRenamedMerge,
} from "./health-client";
import { TONE_STYLE } from "./tone";

/**
 * "N points look renamed" on a station's row in Settings -> General
 * (2026-12-02), above the station's Points list. It lives on the row, not in
 * the list: a merge reloads the tree, which can remount the list, and this
 * panel and its notice must survive that.
 *
 * The station renamed a history; the collector registered the new name as a
 * new point and marked the old one no longer reported; one sensor is two
 * points with a split trend. This lists the pairs the rule proposes
 * (lib/modules/bas/renamed-points.ts) - old name, new name, the old name's
 * last reading, the new name's first, how many readings each holds - and
 * gives each three actions:
 *
 *   - Preview: what Merge would do, in sentences the server's numbers fill
 *     in (describeRenameMerge). Writes nothing.
 *   - Merge: the same sentences, then a confirmation that says it cannot be
 *     undone from the screen. One pair per click; there is no "merge all".
 *   - Not the same point: a confirmation, then the pair is never proposed
 *     again.
 *
 * NOTHING HERE DECIDES. The server re-checks every pair against the rule
 * under a lock, and refuses a pair whose readings disagree at one instant.
 */

type Mode = "preview" | "confirm" | "dismiss";

interface OpenRow {
  key: string;
  mode: Mode;
  preview: RenameMergePreview | null;
}

export const renamedPairKey = (pair: RenamedPair) => `${pair.old.pointId}:${pair.new.pointId}`;

/** What a row's Merge button does with a preview in hand: refused when two values share an instant. */
export function mergeRefused(preview: RenameMergePreview | null): boolean {
  return preview !== null && preview.conflicts > 0;
}

const count = (n: number) => n.toLocaleString("en-US");

export function RenamedPointsPanel({
  stationId,
  onChanged,
  initialList = null,
}: {
  stationId: string;
  /** After a merge or a dismissal: the parent reloads its points and the tree's count. */
  onChanged?: () => void;
  /** For a test: render a list without fetching it. */
  initialList?: RenamedPairList | null;
}) {
  const [list, setList] = useState<RenamedPairList | null>(initialList);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<OpenRow | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setList(await fetchRenamedPoints(stationId, signal));
    },
    [stationId],
  );

  useEffect(() => {
    if (initialList !== null) return;
    const controller = new AbortController();
    load(controller.signal).catch((cause: unknown) => {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setError(cause instanceof ApiError ? cause.message : "Something went wrong.");
    });
    return () => controller.abort();
  }, [load, initialList]);

  const act = useCallback(
    async (action: () => Promise<string | null>) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const done = await action();
        if (done !== null) setNotice(done);
        return true;
      } catch (cause: unknown) {
        setError(cause instanceof ApiError ? cause.message : "Something went wrong.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const openPreview = (pair: RenamedPair, mode: "preview" | "confirm") =>
    void act(async () => {
      const preview = await previewRenamedMerge(stationId, pair.old.pointId, pair.new.pointId);
      setOpen({ key: renamedPairKey(pair), mode, preview });
      return null;
    });

  const merge = (pair: RenamedPair) =>
    void act(async () => {
      const result = await mergeRenamedPoints(stationId, pair.old.pointId, pair.new.pointId);
      setOpen(null);
      await load();
      onChanged?.();
      return describeRenameMergeResult(result);
    });

  const dismiss = (pair: RenamedPair) =>
    void act(async () => {
      await dismissRenamedPoints(stationId, pair.old.pointId, pair.new.pointId);
      setOpen(null);
      await load();
      onChanged?.();
      return `${pair.new.niagaraHistoryName} will not be proposed as ${pair.old.niagaraHistoryName} again. Both points are unchanged.`;
    });

  const zone = list?.timeZone ?? null;
  const at = (iso: string | null) => renameInstant(iso, zone);

  return (
    <div
      className="mt-3 space-y-2 rounded-[var(--radius-control)] border p-3"
      style={TONE_STYLE.warn}
      role="region"
      aria-label="Points that look renamed"
      data-testid="bas-renamed-panel"
    >
      <p className="text-xs">
        {list === null ? "Looking for renamed points…" : describeRenamedPairs(list.pairs.length)} on this station. Each
        pair is one sensor whose history the station renamed: the old name stopped, the new one started, and the
        trend is split between two points. Merge makes them one point with one trend and the missing stretch
        marked. Nothing merges until you confirm each pair.
      </p>
      {notice !== null && (
        <p className="rounded-[var(--radius-control)] border px-3 py-1.5 text-xs" style={TONE_STYLE.ok} role="status">
          {notice}
        </p>
      )}
      {error !== null && (
        <p className="rounded-[var(--radius-control)] border px-3 py-1.5 text-xs" style={TONE_STYLE.bad} role="alert">
          {error}
        </p>
      )}
      {list !== null && list.pairs.length > 0 && (
        <div className="max-h-96 overflow-auto rounded-[var(--radius-row)] bg-[var(--surface)]">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-10 bg-[var(--surface)] text-left text-[var(--muted)]">
              <tr>
                <th className="eyebrow py-2 pl-2 pr-3 text-[var(--muted)]">Old name → new name</th>
                <th className="eyebrow py-2 pr-3 text-[var(--muted)]">Old name&apos;s last reading</th>
                <th className="eyebrow py-2 pr-3 text-[var(--muted)]">New name&apos;s first reading</th>
                <th className="eyebrow py-2 pr-3 text-[var(--muted)]">Readings</th>
                <th className="eyebrow py-2 pr-3 text-[var(--muted)]">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.pairs.map((pair) => {
                const key = renamedPairKey(pair);
                const row = open?.key === key ? open : null;
                return (
                  <PairRows
                    key={key}
                    pair={pair}
                    row={row}
                    at={at}
                    busy={busy}
                    onPreview={() => openPreview(pair, "preview")}
                    onMerge={() => (row?.preview != null ? setOpen({ ...row, mode: "confirm" }) : openPreview(pair, "confirm"))}
                    onDismiss={() => setOpen({ key, mode: "dismiss", preview: null })}
                    onConfirmMerge={() => merge(pair)}
                    onConfirmDismiss={() => dismiss(pair)}
                    onClose={() => setOpen(null)}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {list !== null && list.pairs.length === 0 && (
        <p className="text-xs text-[var(--muted)]">No points on this station look renamed now.</p>
      )}
    </div>
  );
}

function PairRows({
  pair,
  row,
  at,
  busy,
  onPreview,
  onMerge,
  onDismiss,
  onConfirmMerge,
  onConfirmDismiss,
  onClose,
}: {
  pair: RenamedPair;
  row: OpenRow | null;
  at: (iso: string | null) => string;
  busy: boolean;
  onPreview: () => void;
  onMerge: () => void;
  onDismiss: () => void;
  onConfirmMerge: () => void;
  onConfirmDismiss: () => void;
  onClose: () => void;
}) {
  const shownOld = pair.old.label ?? pair.old.name;
  return (
    <>
      <tr className="border-t border-[var(--divider-soft)] align-top" data-testid="bas-renamed-row">
        <td className="py-2 pl-2 pr-3">
          <span className="font-mono">{pair.old.niagaraHistoryName}</span>
          <span aria-hidden="true"> → </span>
          <span className="sr-only"> becomes </span>
          <span className="font-mono">{pair.new.niagaraHistoryName}</span>
          <span className="block text-[var(--muted)]">
            {shownOld !== pair.old.niagaraHistoryName ? `${shownOld} · ` : ""}
            {describeRenameMatch(pair.match)}
            {pair.old.equipmentName !== null ? ` · ${pair.old.equipmentName}` : ""}
            {pair.old.roleName !== null ? ` · ${pair.old.roleName}` : ""}
          </span>
        </td>
        <td className="py-2 pr-3 tabular-nums">{at(pair.old.lastReadingAt)}</td>
        <td className="py-2 pr-3 tabular-nums">{at(pair.new.firstReadingAt)}</td>
        <td className="py-2 pr-3 tabular-nums" title="Readings under the old name, then under the new name">
          {count(pair.old.readings)} → {count(pair.new.readings)}
        </td>
        <td className="py-2 pr-2">
          <div className="flex flex-wrap justify-end gap-1">
            <Button size="sm" disabled={busy} onClick={onPreview}>
              Preview
            </Button>
            <Button size="sm" disabled={busy} onClick={onMerge}>
              Merge
            </Button>
            <Button size="sm" disabled={busy} onClick={onDismiss}>
              Not the same point
            </Button>
          </div>
        </td>
      </tr>
      {row !== null && (
        <tr>
          <td colSpan={5} className="pb-3 pl-2 pr-2">
            {row.mode === "dismiss" ? (
              <div className="space-y-2 rounded-[var(--radius-row)] border border-[var(--border)] bg-white p-3" role="dialog" aria-label="Not the same point">
                <p className="text-xs">
                  Stop proposing {pair.new.niagaraHistoryName} as {pair.old.niagaraHistoryName} under a new name? Both
                  stay separate points exactly as they are; only the proposal goes.
                </p>
                <p className="flex flex-wrap items-center gap-2 text-xs">
                  <Button size="sm" variant="primary" disabled={busy} onClick={onConfirmDismiss}>
                    Not the same point
                  </Button>
                  <Button size="sm" disabled={busy} onClick={onClose}>
                    Cancel
                  </Button>
                </p>
              </div>
            ) : row.preview !== null ? (
              <MergePreview
                preview={row.preview}
                confirm={row.mode === "confirm"}
                busy={busy}
                onMerge={onConfirmMerge}
                onClose={onClose}
              />
            ) : null}
          </td>
        </tr>
      )}
    </>
  );
}

export function MergePreview({
  preview,
  confirm,
  busy,
  onMerge,
  onClose,
}: {
  preview: RenameMergePreview;
  /** Merge was pressed: ask for the confirmation. Otherwise this is the Preview. */
  confirm: boolean;
  busy: boolean;
  onMerge: () => void;
  onClose: () => void;
}) {
  const refused = mergeRefused(preview);
  return (
    <div
      className="space-y-2 rounded-[var(--radius-row)] border border-[var(--border)] bg-white p-3"
      role="dialog"
      aria-label={confirm ? "Confirm the merge" : "What Merge would do"}
      data-testid="bas-renamed-preview"
    >
      <ul className="list-disc space-y-1 pl-4 text-xs">
        {describeRenameMerge(preview).map((sentence) => (
          <li key={sentence}>{sentence}</li>
        ))}
      </ul>
      {confirm && !refused && (
        <p className="text-xs" role="note">
          <strong>A merge cannot be undone from the screen.</strong> The two points become one; separating them
          again is a database job.
        </p>
      )}
      <p className="flex flex-wrap items-center gap-2 text-xs">
        {confirm && !refused && (
          <Button size="sm" variant="primary" disabled={busy} onClick={onMerge}>
            Merge
          </Button>
        )}
        <Button size="sm" disabled={busy} onClick={onClose}>
          {confirm && !refused ? "Cancel" : "Close"}
        </Button>
      </p>
    </div>
  );
}
