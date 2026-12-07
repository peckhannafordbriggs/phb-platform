"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui";
import {
  REPORT_STATE_LABELS,
  RUN_BLOCKED_WORDS,
  type RunnableReport,
  type RunnableReportsList,
} from "@/lib/modules/bas/reports/types";
import { ApiError } from "./health-client";
import { describeRunNowOutcome, fetchRunnableReports, requestRuns, type RunNowNotice } from "./reports-client";
import { TONE_STYLE } from "./tone";

/**
 * Run now (2026-12-07): the ONE button that starts a run by hand, at the top
 * right of the Reports tab and of the Scheduled tab, in the bar's actions
 * slot. Until then every Scheduled row had its own.
 *
 * The red button opens a list of every report the person may run today -
 * their own, or every report for a module admin - each with its building
 * and its state and a tick box. A paused report and a draft are listed and
 * can be run, as they always could; a deleted schedule is not listed. A
 * report that cannot start this moment (no question yet, or a run of it
 * already queued or running) is listed greyed with the reason, so nobody
 * wonders where it went. *Select all* ticks the ones that can start, and
 * *Run selected (N)* at the bottom is greyed until one is ticked.
 *
 * NOTHING HERE DECIDES WHETHER A RUN MAY START. Pressing *Run selected*
 * sends the ticked ids; the server puts each through the single Run now's
 * own function and says what happened to each. The greyed rows are a
 * courtesy from the list as it was when the menu opened - a report that
 * became blocked since is refused by the server and named in the notice.
 *
 * The list is the kit multi-select's open panel - the same box, the same
 * rows - with native tick boxes, as the runs table has. Keyboard: the
 * button opens it and the first box takes the focus; Tab moves through the
 * boxes to *Run selected*; Space ticks; Escape closes and gives the focus
 * back to the button. A click anywhere outside closes it too.
 */
export function RunNowMenu({ onDone }: { onDone: (notice: RunNowNotice) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<RunnableReportsList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const trigger = () => rootRef.current?.querySelector<HTMLButtonElement>("[data-testid='run-now']") ?? null;

  function openMenu() {
    // Asked afresh every time it opens: a run that finished a minute ago has
    // freed its report, and one started in another tab has blocked it.
    setList(null);
    setError(null);
    setSelected(new Set());
    setOpen(true);
  }

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) trigger()?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetchRunnableReports(controller.signal)
      .then((next) => setList(next))
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof ApiError ? cause.message : "Something went wrong.");
      });

    function onDown(event: MouseEvent) {
      if (rootRef.current !== null && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      rootRef.current?.querySelector<HTMLButtonElement>("[data-testid='run-now']")?.focus();
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      controller.abort();
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Once the list is in, the first box that can be ticked takes the focus;
  // with nothing to tick, the panel itself, so Escape and Tab still work.
  useEffect(() => {
    if (!open || list === null) return;
    const first = panelRef.current?.querySelector<HTMLInputElement>("input[type='checkbox']:not(:disabled)");
    (first ?? panelRef.current)?.focus();
  }, [open, list]);

  async function runSelected() {
    if (list === null || selected.size === 0 || busy) return;
    // In the list's order, and only what the list still offers.
    const ids = list.reports.filter((r) => r.blocked === null && selected.has(r.reportId)).map((r) => r.reportId);
    if (ids.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const { outcomes } = await requestRuns(ids);
      onDone(describeRunNowOutcome(outcomes, new Map(list.reports.map((r) => [r.reportId, r.name]))));
      close(true);
    } catch (cause) {
      // The request as a whole did not come back: the menu stays open and says so.
      setError(cause instanceof ApiError ? cause.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <Button variant="primary" ariaExpanded={open} testId="run-now" onClick={() => (open ? close(false) : openMenu())}>
        Run now
        <ChevronDown size={14} aria-hidden="true" />
      </Button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label="Run reports now"
          tabIndex={-1}
          className="absolute right-0 z-20 mt-1 w-[26rem] max-w-[calc(100vw-4rem)] rounded-[var(--radius-control)] border border-[var(--border)] bg-white p-1 text-left shadow-lg focus-visible:outline-none!"
          data-testid="run-now-panel"
        >
          {error !== null && (
            <p className="m-1 rounded-[calc(var(--radius-control)-2px)] border p-2 text-xs" style={TONE_STYLE.bad} role="alert">
              {error}
            </p>
          )}
          {list === null ? (
            error === null && <p className="px-2.5 py-2 text-xs text-[var(--muted)]">Loading reports…</p>
          ) : (
            <RunNowList
              list={list}
              selected={selected}
              busy={busy}
              onToggle={(reportId, on) =>
                setSelected((prev) => {
                  const next = new Set(prev);
                  if (on) next.add(reportId);
                  else next.delete(reportId);
                  return next;
                })
              }
              onToggleAll={(on) => setSelected(on ? new Set(list.reports.filter((r) => r.blocked === null).map((r) => r.reportId)) : new Set())}
              onRun={() => void runSelected()}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** "Office · Paused", and the owner when the report is somebody else's (a module admin's view). */
export function describeRunnable(report: RunnableReport): string {
  return `${report.siteName} · ${REPORT_STATE_LABELS[report.state]}${report.isOwner ? "" : ` · Owner: ${report.ownerName}`}`;
}

/**
 * The menu's list, from a payload. Pure in its props, so a test can render
 * it: *Select all* over the reports that can start, one row per report,
 * and *Run selected (N)*.
 */
export function RunNowList({
  list,
  selected,
  busy = false,
  onToggle,
  onToggleAll,
  onRun,
}: {
  list: RunnableReportsList;
  selected: ReadonlySet<string>;
  busy?: boolean;
  onToggle?: (reportId: string, on: boolean) => void;
  onToggleAll?: (on: boolean) => void;
  onRun?: () => void;
}) {
  const allRef = useRef<HTMLInputElement>(null);
  const runnable = list.reports.filter((r) => r.blocked === null);
  const ticked = runnable.filter((r) => selected.has(r.reportId)).length;
  const all = runnable.length > 0 && ticked === runnable.length;
  const some = ticked > 0 && !all;
  useEffect(() => {
    if (allRef.current !== null) allRef.current.indeterminate = some;
  }, [some]);

  if (list.reports.length === 0 && list.reportsInDatabase === 0) {
    return (
      <p className="px-2.5 py-3 text-[0.8125rem] text-[var(--muted)]" data-testid="run-now-empty">
        You have no reports to run.
      </p>
    );
  }

  return (
    <>
      {list.reports.length !== list.reportsInDatabase && (
        <p className="m-1 rounded-[calc(var(--radius-control)-2px)] border p-2 text-xs" style={TONE_STYLE.bad} role="alert">
          This list shows {list.reports.length} of the {list.reportsInDatabase} reports you may run.
        </p>
      )}
      <label className="flex items-center gap-2 px-2.5 pb-2 pt-2 text-xs font-medium">
        <input
          ref={allRef}
          type="checkbox"
          checked={all}
          disabled={busy || runnable.length === 0}
          onChange={(event) => onToggleAll?.(event.target.checked)}
          data-testid="run-now-select-all"
        />
        Select all
        <span className="ml-auto font-normal text-[var(--muted)]">
          {ticked} of {runnable.length} selected
        </span>
      </label>
      <ul className="max-h-72 overflow-y-auto border-t border-[var(--divider-soft)] py-1" aria-label="Reports">
        {list.reports.map((r) => {
          const blocked = r.blocked !== null;
          return (
            <li key={r.reportId} data-testid="run-now-row">
              <label
                className={
                  "flex items-start gap-2 rounded-[calc(var(--radius-control)-2px)] px-2.5 py-2 text-[0.8125rem] " +
                  (blocked ? "text-[var(--muted)]" : "cursor-pointer hover:bg-[var(--neutral-50)]")
                }
              >
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={!blocked && selected.has(r.reportId)}
                  disabled={busy || blocked}
                  onChange={(event) => onToggle?.(r.reportId, event.target.checked)}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{r.name}</span>
                  <span className="block truncate text-xs text-[var(--muted)]">{describeRunnable(r)}</span>
                </span>
                {r.blocked !== null && <span className="shrink-0 pl-2 text-xs">{RUN_BLOCKED_WORDS[r.blocked]}</span>}
              </label>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-[var(--divider-soft)] p-1.5">
        <Button variant="primary" size="sm" fullWidth disabled={busy || ticked === 0} onClick={onRun} testId="run-now-selected">
          {busy ? "Starting…" : `Run selected (${ticked})`}
        </Button>
      </div>
    </>
  );
}

/**
 * The one notice after a Run now: how many started, and each report that
 * did not, by name, with the server's reason. Teal when every one started,
 * amber when some did, maroon when none did. The runs list's own notice
 * markup, so it reads as the same kind of thing.
 */
export function RunNowNoticeBar({ notice, onDismiss }: { notice: RunNowNotice | null; onDismiss?: () => void }) {
  if (notice === null) return null;
  return (
    <div
      className="mb-3 flex flex-wrap items-start gap-3 rounded-[var(--radius-row)] border p-3 text-sm"
      style={TONE_STYLE[notice.tone]}
      role={notice.tone === "ok" ? "status" : "alert"}
      data-testid="run-now-notice"
    >
      <div className="min-w-0 flex-1">
        <span>{notice.headline}</span>
        {notice.refusals.length > 0 && (
          <ul className="mt-1 list-disc pl-5">
            {notice.refusals.map((refusal) => (
              <li key={refusal.reportId}>
                <span className="font-medium">{refusal.name}</span>: {refusal.reason}
              </li>
            ))}
          </ul>
        )}
      </div>
      <button type="button" className="ml-auto text-xs underline" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}
