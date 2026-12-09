"use client";

import { Fragment, useMemo, useState } from "react";
import type {
  OutOfRange,
  PointExplorer as PointExplorerData,
  PointHistory,
  PointOption,
  TrendSampling,
} from "@/lib/modules/bas/types";
import { MAX_CHART_LINES, axisWords, lineStyle, type AxisSide } from "@/lib/modules/bas/chart-lines";
import {
  BREAKS_SHOWN_FIRST,
  describeBreakRule,
  describeBreaks,
  describeExpectedInterval,
  describeNotJudged,
  formatBreakHours,
  formatShare,
  longestBreaks,
  type BreaksSummary,
  type ExpectedInterval,
  type TrendBreak,
} from "@/lib/modules/bas/interval";
import type {
  BasedOnPoint,
  EvidenceLevel,
  MattersFor,
  TrendAssessment,
  TrendFinding,
  TrendSummaryResult,
} from "@/lib/modules/bas/trend-summary/types";
import { unitSymbol } from "@/lib/modules/bas/units";
import { LineSwatch } from "./point-picker";
import type { ValueKind } from "@/lib/modules/bas/value-kind";
import { Button } from "@/components/ui";
import {
  ApiError,
  RISK_EXPLANATION,
  RISK_LABEL,
  basRiskTone,
  describeDistinctValues,
  describeEstimate,
  describeHorizon,
  distinctValuesTone,
  formatCount,
  formatHours,
  formatTimestamp,
  requestTrendSummary,
  type Tone,
} from "./health-client";
import { TONE_INK, TONE_STYLE, TONE_WASH } from "./tone";

/**
 * The pieces Point Explorer gained on 2026-11-20 - the Data health tile, the
 * breaks summary, the trend summary card and the legend of a chart of
 * several lines. Pure in their props, so tests render each one with a
 * fixture.
 */

// ----------------------------------------------------------- Data health

/**
 * The tile's tone: the stuck-sensor colour when the value is stuck (the
 * existing distinct-values rule, unchanged) or out of physical range, else
 * neutral. Missing data and the horizon are said in words, not in colour -
 * the at-risk colour belongs to a real roll risk, which is the horizon line.
 */
export function dataHealthTone(input: {
  distinctValues: number;
  readings: number;
  valueKind: ValueKind;
  outOfRange: OutOfRange | null;
}): Tone {
  const stuck = distinctValuesTone(input.distinctValues, input.readings, input.valueKind);
  if (stuck === "bad" || input.outOfRange !== null) return "bad";
  if (stuck === "warn") return "warn";
  return "neutral";
}

/** "Out of physical range: lowest -40 °F; a room or return air temperature reads 35 to 110 °F." */
export function describeOutOfRange(outOfRange: OutOfRange, unit: string | null): string {
  const symbol = unitSymbol(unit);
  const value = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}${symbol === null ? "" : ` ${symbol}`}`;
  const parts: string[] = [];
  if (outOfRange.lowest !== null && outOfRange.lowest < outOfRange.min) parts.push(`lowest ${value(outOfRange.lowest)}`);
  if (outOfRange.highest !== null && outOfRange.highest > outOfRange.max) parts.push(`highest ${value(outOfRange.highest)}`);
  return `Out of physical range: ${parts.join(", ")}; ${outOfRange.label} reads ${value(outOfRange.min)} to ${value(outOfRange.max)}.`;
}

/**
 * "History about 10 days (estimated: assumed 500 records × measured 30 min)".
 * Every number judged from an assumed capacity or a measured interval says so.
 */
export function describeHistoryLine(history: PointHistory): { text: string; tone: Tone; title: string } {
  const words = describeHorizon(history.horizon);
  const tone = basRiskTone(history.risk);
  const risk =
    history.risk === "data_lost" || history.risk === "at_risk" || history.risk === "short_horizon" || history.risk === "never_collected"
      ? ` — ${RISK_LABEL[history.risk].toLowerCase()}`
      : "";
  switch (history.horizon.state) {
    case "measured":
      return {
        text: `Station keeps ${words.label} of history (measured${history.horizon.capacitySource === "assumed" ? ", assumed capacity" : ""})${risk}`,
        tone,
        title: words.title,
      };
    case "configured":
      return { text: `Station keeps ${words.label} of history (from Workbench)${risk}`, tone, title: words.title };
    case "estimated":
      return {
        text: `Station keeps about ${formatHours(history.horizon.hours)} of history (${describeEstimate(history.horizon)})${risk}`,
        tone,
        title: words.title,
      };
    case "not_full":
      return {
        text: `History buffer not full yet${words.detail === null ? "" : ` · ${words.detail}`}`,
        tone,
        title: words.title,
      };
    case "unknown":
      return { text: "History size unknown", tone, title: RISK_EXPLANATION.roll_horizon_unknown };
  }
}

export function DataHealthTile({ data }: { data: PointExplorerData }) {
  const point = data.selectedPoint;
  if (point === null) return null;
  const { stats } = data;
  const tone = dataHealthTone({
    distinctValues: stats.distinctValues,
    readings: stats.readings,
    valueKind: point.valueKind,
    outOfRange: data.outOfRange,
  });
  const stuckTone = distinctValuesTone(stats.distinctValues, stats.readings, point.valueKind);
  const history = data.history === null ? null : describeHistoryLine(data.history);
  const missing = formatShare(data.breaks.missingShare);
  // A point with no expected interval is not judged for coverage
  // (lib/modules/bas/coverage.ts): the tile says so in place of a share, and
  // never "None missing" over a trend nothing could check.
  const judged = data.breaks.judged;

  return (
    <div
      className="card tile-wash px-5 py-4 sm:col-span-2 lg:col-span-1"
      style={{ ...TONE_STYLE[tone], ...TONE_WASH[tone] }}
      data-testid="bas-data-health"
      data-tone={tone}
    >
      <p className="eyebrow text-[var(--muted)]">Data health</p>
      <p
        className="mt-1.5 font-display text-[2.125rem] font-semibold leading-none tabular-nums"
        style={{ color: TONE_INK[tone] }}
      >
        {!judged ? "Not judged" : missing === "none" ? "None missing" : `${missing} missing`}
      </p>
      <ul className="mt-2 space-y-0.5 text-xs leading-relaxed text-[var(--muted)]">
        <li data-testid="bas-expected-interval">{describeExpectedInterval(data.expectedInterval)}</li>
        {!judged && (
          <li data-testid="bas-coverage-not-judged">
            Coverage not judged: {describeNotJudged(data.expectedInterval)}.
            {missing === "none" ? "" : ` ${missing} of the period is inside gaps the collector recorded.`}
          </li>
        )}
        {history !== null && (
          <li data-testid="bas-history-line" title={history.title} style={history.tone === "bad" ? { color: TONE_INK.bad } : undefined}>
            {history.text}
          </li>
        )}
        {/* The stuck-sensor rule and colour, unchanged, now a line of this tile. */}
        {(stuckTone === "bad" || stuckTone === "warn") && (
          <li data-testid="bas-stuck-warning" style={{ color: TONE_INK[stuckTone] }}>
            {formatCount(stats.distinctValues)} distinct value{stats.distinctValues === 1 ? "" : "s"}.{" "}
            {describeDistinctValues(stats.distinctValues, stats.readings, point.valueKind)}
          </li>
        )}
        {data.outOfRange !== null && (
          <li data-testid="bas-out-of-range" style={{ color: TONE_INK.bad }}>
            {describeOutOfRange(data.outOfRange, point.unit)}
          </li>
        )}
        {stats.nullRecords > 0 && (
          <li data-testid="bas-null-records">
            {formatCount(stats.nullRecords)} of {formatCount(stats.readings)} records logged with no value — a sensor fault, not a missing row.
          </li>
        )}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- breaks

/**
 * The breaks, said once: the summary line, the five longest, and the rest
 * behind "Show all". Replaces the one-line-per-break list, which on a point
 * nobody had entered an interval for was 280 lines a week.
 */
export function BreaksList({
  breaks,
  expected,
  timeZone,
  showing = null,
}: {
  breaks: BreaksSummary;
  expected: ExpectedInterval;
  timeZone: string | null;
  /** With several lines on the chart: the point these breaks are of. */
  showing?: string | null;
}) {
  const [showAll, setShowAll] = useState(false);
  const zone = timeZone ?? undefined;
  const longest = useMemo(() => longestBreaks(breaks.breaks), [breaks.breaks]);
  if (breaks.count === 0) return null;

  const row = (b: TrendBreak) => (
    <li key={`${b.fromMs}-${b.toMs}`} className="tabular-nums">
      {formatTimestamp(new Date(b.fromMs).toISOString(), undefined, zone)} →{" "}
      {b.ongoing === true ? "now" : formatTimestamp(new Date(b.toMs).toISOString(), undefined, zone)}
      {" — "}
      {formatBreakHours(b.hours)}
      {b.ongoing === true ? " (nothing since)" : ""}
    </li>
  );
  const listed = breaks.breaks.length;

  return (
    <div className="border-t border-[var(--divider-soft)] px-4 py-2.5 text-xs text-[var(--muted)]" data-testid="bas-breaks">
      <p className="font-medium text-[var(--foreground)]" data-testid="bas-breaks-summary">
        {describeBreaks(breaks, expected)}
      </p>
      {showing !== null && (
        <p className="mt-0.5" data-testid="bas-breaks-showing">
          showing {showing}
        </p>
      )}
      <p className="mt-0.5">
        {breaks.judged ? "A break" : "A quiet spell"} is {describeBreakRule(expected)} — {describeExpectedInterval(expected).toLowerCase()}.
      </p>
      <p className="mt-2">{breaks.count > BREAKS_SHOWN_FIRST ? `The ${BREAKS_SHOWN_FIRST} longest:` : breaks.judged ? "Breaks:" : "Quiet spells:"}</p>
      <ul className="mt-0.5 space-y-0.5" data-testid="bas-breaks-longest">
        {longest.map(row)}
      </ul>
      {breaks.count > BREAKS_SHOWN_FIRST && (
        <>
          <button
            type="button"
            className="mt-2 underline decoration-dotted underline-offset-2 hover:text-[var(--foreground)]"
            aria-expanded={showAll}
            onClick={() => setShowAll((open) => !open)}
            data-testid="bas-breaks-toggle"
          >
            {showAll ? "Show fewer" : `Show all ${formatCount(breaks.count)}`}
          </button>
          {showAll && (
            <>
              <ul className="mt-1 max-h-72 space-y-0.5 overflow-auto" data-testid="bas-breaks-all">
                {breaks.breaks.map(row)}
              </ul>
              {listed < breaks.count && (
                <p className="mt-1">
                  The first {formatCount(listed)} are listed; the counts above are of all {formatCount(breaks.count)}.
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------- trend summary

const ASSESSMENT: Record<TrendAssessment, { label: string; tone: Tone }> = {
  normal: { label: "Normal", tone: "ok" },
  worth_a_look: { label: "Worth a look", tone: "warn" },
  concerning: { label: "Concerning", tone: "bad" },
  inconclusive: { label: "Inconclusive", tone: "neutral" },
};

export const EVIDENCE_WORDS: Record<EvidenceLevel, string> = {
  observed: "Observed",
  likely: "Likely",
  possible: "Possible",
  cannot_tell: "Cannot tell",
};

const MATTERS_WORDS: Record<MattersFor, string> = {
  comfort: "comfort",
  energy: "energy",
  reliability: "reliability",
  control: "control",
  data: "data quality",
};

/** How a related point is described on the "Based on" line. */
export function basedOnWords(b: BasedOnPoint): string {
  if (b.relationship === "serving unit") return `${b.role.toLowerCase()}, serving unit`;
  if (b.relationship === "building-wide plant") {
    // Read only because no serving unit is recorded: said so wherever it is named.
    const on = b.buildingWide?.equipment == null ? "" : ` on ${b.buildingWide.equipment}`;
    return `${b.role.toLowerCase()}, building-wide${on}, not linked to ${b.buildingWide?.notLinkedTo ?? "this unit"}`;
  }
  if (b.relationship === "same equipment" || b.relationship === "outdoor air") return b.role.toLowerCase();
  return b.relationship;
}

function normalWords(f: TrendFinding): string {
  if (f.couldBeNormal === "no") return "not normal operation";
  const lead = f.couldBeNormal === "yes" ? "could be normal" : "possibly normal";
  return f.normalIf === null ? lead : `${lead}: ${f.normalIf}`;
}

/**
 * "Trend summary", between the tiles and the chart. Collapsed until asked:
 * nothing is requested, and nothing spent, until "Explain this trend" is
 * pressed.
 *
 * Since 2026-11-30 a diagnostic read, in this order: code's own word on the
 * data when it is poor or has gaps (before anything the model wrote), the
 * assessment as a label, the headline, what was seen and what it means,
 * possible causes each with its evidence level, what to check, what the
 * data could not show, the numbers behind it folded away, and "Based on" -
 * the related points the facts were computed over, each one a button that
 * adds it to the chart.
 *
 * A summary describes one point. With more lines on the chart the card asks
 * for nothing new, but a summary already written for the first line stays,
 * and says which line it describes - so adding a related point from "Based
 * on" does not take away what was just read.
 */
export function TrendSummaryCard({
  data,
  request = requestTrendSummary,
  lines = 1,
  onAdd,
}: {
  data: PointExplorerData;
  /** Injected by a test. */
  request?: typeof requestTrendSummary;
  /** How many lines the chart holds. */
  lines?: number;
  /** Adds a point to the chart - the legend's own "Add point". Absent, "Based on" is text. */
  onAdd?: (pointId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ key: string; result: TrendSummaryResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const point = data.selectedPoint;
  if (point === null) return null;
  const several = lines > 1;
  const key = `${point.pointId}|${data.range.kind}|${data.range.days ?? ""}|${data.range.fromDate ?? ""}|${data.range.toDate ?? ""}`;
  // A result asked for another point or range is not shown under this one.
  const shown = answer !== null && answer.key === key ? answer.result : null;
  const onChart = new Set([point.pointId, ...data.comparisons.map((c) => c.point.pointId)]);

  const ask = async (refresh: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const body =
        data.range.kind === "custom" && data.range.fromDate !== null && data.range.toDate !== null
          ? { point: point.pointId, from: data.range.fromDate, to: data.range.toDate, refresh }
          : { point: point.pointId, days: data.range.days ?? data.windowDays, refresh };
      const next = await request(body);
      setAnswer({ key, result: next });
      setOpen(true);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "The summary could not be written.");
    } finally {
      setBusy(false);
    }
  };

  const zone = shown?.timezone ?? data.range.timezone ?? undefined;
  const d = shown?.diagnosis ?? null;
  const quality = shown?.dataQuality ?? null;
  const limits = [...(shown?.limitations ?? []), ...(d?.limitations ?? [])];

  return (
    <section className="card px-5 py-4" aria-label="Trend summary" data-testid="bas-trend-summary">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="eyebrow text-[var(--muted)]">Trend summary</h2>
        <div className="flex items-center gap-2">
          {shown !== null && (
            <Button size="sm" onClick={() => setOpen((o) => !o)} ariaExpanded={open}>
              {open ? "Hide" : "Show"}
            </Button>
          )}
          {shown !== null && !several && shown.state !== "not_summarisable" && shown.state !== "no_data" && (
            <Button size="sm" disabled={busy} onClick={() => void ask(true)} testId="bas-trend-summary-refresh">
              {busy ? "Writing…" : "Refresh"}
            </Button>
          )}
          {shown === null && (
            <Button size="sm" variant="primary" disabled={busy || several || point.valueKind === "string"} onClick={() => void ask(false)} testId="bas-explain-trend">
              {busy ? "Reading the trend…" : "Explain this trend"}
            </Button>
          )}
        </div>
      </div>
      {several && shown === null ? (
        <p className="mt-1 text-xs text-[var(--muted)]" data-testid="bas-trend-summary-several">
          A summary describes one point. With {lines} lines on the chart, plot one point to explain its trend.
        </p>
      ) : shown === null && error === null && point.valueKind === "string" && (
        // Why the button is disabled, for this point. The sentence that used
        // to sit here for every other point described the card and is gone
        // (2026-12-07): the heading and the button are the card.
        <p className="mt-1 text-xs text-[var(--muted)]">A text point has no trend to summarise.</p>
      )}
      {error !== null && (
        <p className="mt-2 rounded-[var(--radius-row)] border p-2 text-xs" style={TONE_STYLE.bad} role="alert">
          {error}
        </p>
      )}
      {shown !== null && open && (
        <div className="mt-2 space-y-3" data-testid="bas-trend-summary-body">
          {several && (
            <p className="text-xs text-[var(--muted)]" data-testid="bas-trend-summary-first-line">
              This describes {point.pointName}, the first line on the chart.
            </p>
          )}
          {quality?.note != null && (
            <p
              className="rounded-[var(--radius-row)] border p-2 text-xs"
              style={quality.verdict === "poor" ? TONE_STYLE.warn : TONE_STYLE.neutral}
              role="note"
              data-testid="bas-trend-summary-data-quality"
            >
              {/* A note with a good verdict is the "coverage not judged" sentence: it needs no label. */}
              <span className="font-medium">{quality.verdict === "poor" ? "Data quality is poor. " : quality.verdict === "gaps" ? "Data gaps. " : ""}</span>
              {quality.note}
            </p>
          )}
          {d !== null ? (
            <>
              <div className="flex flex-wrap items-baseline gap-2">
                <span
                  className="rounded-full border px-2 py-0.5 text-xs font-medium"
                  style={{ ...TONE_STYLE[ASSESSMENT[d.assessment].tone], color: TONE_INK[ASSESSMENT[d.assessment].tone] }}
                  data-testid="bas-trend-summary-assessment"
                  data-assessment={d.assessment}
                >
                  {ASSESSMENT[d.assessment].label}
                </span>
                <p className="text-sm font-medium leading-relaxed" data-testid="bas-trend-summary-headline">
                  {d.headline}
                </p>
              </div>
              {d.findings.length > 0 && (
                <ul className="space-y-2 text-sm leading-relaxed" data-testid="bas-trend-summary-findings">
                  {d.findings.map((f, i) => (
                    <li key={i}>
                      <p>{f.seen}</p>
                      <p className="text-[var(--muted)]">{f.meaning}</p>
                      <p className="text-xs text-[var(--muted)]">
                        Observed · matters for {MATTERS_WORDS[f.mattersFor]} · {normalWords(f)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {d.causes.length > 0 && (
                <div data-testid="bas-trend-summary-causes">
                  <h3 className="text-xs font-medium text-[var(--muted)]">Possible causes</h3>
                  <ul className="mt-1 space-y-1 text-sm">
                    {d.causes.map((c, i) => (
                      <li key={i} className="flex gap-2">
                        <span className="w-20 shrink-0 text-xs leading-5 text-[var(--muted)]" data-evidence={c.evidence}>
                          {EVIDENCE_WORDS[c.evidence]}
                        </span>
                        <span>{c.cause}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {d.checks.length > 0 && (
                <div data-testid="bas-trend-summary-checks">
                  <h3 className="text-xs font-medium text-[var(--muted)]">What to check</h3>
                  <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm">
                    {d.checks.map((c, i) => (
                      <li key={i}>
                        {c.check}
                        {c.point !== null && <span className="ml-1 text-xs text-[var(--muted)]">({c.point})</span>}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </>
          ) : (
            <p className="rounded-[var(--radius-row)] border p-2 text-xs" style={TONE_STYLE.warn} role="note">
              {shown.message}
            </p>
          )}
          {limits.length > 0 && (
            <div data-testid="bas-trend-summary-limitations">
              <h3 className="text-xs font-medium text-[var(--muted)]">What the data cannot show</h3>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-[var(--muted)]">
                {limits.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </div>
          )}
          {d !== null && d.evidence.length > 0 && (
            <details className="text-xs" data-testid="bas-trend-summary-evidence">
              <summary className="cursor-pointer text-[var(--muted)]">The numbers behind this</summary>
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                {d.evidence.map((e, i) => (
                  <Fragment key={i}>
                    <dt className="text-[var(--muted)]">{e.label}</dt>
                    <dd className="tabular-nums">{e.value}</dd>
                  </Fragment>
                ))}
              </dl>
            </details>
          )}
          {shown.facts !== null && (
            <p className="text-xs text-[var(--muted)]" data-testid="bas-trend-summary-based-on">
              {shown.basedOn.length === 0 ? (
                "Based on this point alone."
              ) : (
                <>
                  Based on this point and{" "}
                  {shown.basedOn.map((b, i) => (
                    <Fragment key={b.pointId}>
                      {i > 0 && (i === shown.basedOn.length - 1 ? " and " : ", ")}
                      <span className="text-[var(--foreground)]">{b.name}</span> ({basedOnWords(b)})
                      {onAdd !== undefined && !onChart.has(b.pointId) && onChart.size < MAX_CHART_LINES && (
                        <button
                          type="button"
                          className="ml-1 rounded px-1 underline decoration-dotted underline-offset-2 hover:text-[var(--foreground)]"
                          aria-label={`Add ${b.name} to the chart`}
                          onClick={() => onAdd(b.pointId)}
                          data-testid="bas-trend-summary-add-related"
                        >
                          + chart
                        </button>
                      )}
                    </Fragment>
                  ))}
                  .
                </>
              )}
            </p>
          )}
          <p className="text-xs text-[var(--muted)]" data-testid="bas-trend-summary-meta">
            Covers {formatTimestamp(shown.rangeFrom, undefined, zone)} – {formatTimestamp(shown.rangeTo, undefined, zone)}
            {shown.generatedAt !== null && <> · written {formatTimestamp(shown.generatedAt, undefined, zone)}</>}
            {shown.cached ? " · saved summary, no new readings since" : shown.costUsd > 0 ? ` · $${shown.costUsd.toFixed(4)}` : ""}
            {d !== null && " · numbers and point names checked against the data"}
          </p>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------- the lines

/** The first two slots' strokes, by their old names: the point, and compare mode's purple. */
export const PRIMARY_STROKE = lineStyle(0).stroke;
export const COMPARE_STROKE = lineStyle(1).stroke;

/** One line as the legend shows it. */
export interface LegendLine {
  point: PointOption;
  slot: number;
  axis: AxisSide;
  sampling: TrendSampling;
}

/**
 * The legend above a chart of two or more lines: per line its dash and
 * colour, its name, what it reads in, which axis when there are two, that it
 * is averaged when it is, the JACE when the lines come from more than one,
 * and a remove button. The first line is the one the tiles describe. Text is
 * in the text colours; the swatch alone carries the line's colour.
 */
export function LinesLegend({
  lines,
  onRemove,
}: {
  lines: readonly LegendLine[];
  onRemove?: (pointId: string) => void;
}) {
  const twoAxes = lines.some((l) => l.axis === "right");
  const stations = new Set(lines.map((l) => l.point.stationId));
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 pb-1 pt-2 text-xs" data-testid="bas-lines-legend">
      {lines.map((line, i) => (
        <li key={line.point.pointId} className="inline-flex items-center gap-1.5" data-testid="bas-legend-line" data-point={line.point.pointId}>
          <LineSwatch slot={line.slot} />
          <span>{line.point.pointName}</span>
          <span className="text-[var(--muted)]">
            ({axisWords(line.point)}
            {twoAxes ? `, ${line.axis} axis` : ""}
            {line.sampling.kind === "bucketed" ? `, ${line.sampling.bucketLabel} averages` : ""}
            {stations.size > 1 ? `, ${line.point.stationName}` : ""}
            {i === 0 && lines.length > 1 ? ", in the tiles" : ""})
          </span>
          {onRemove !== undefined && lines.length > 1 && (
            <button
              type="button"
              aria-label={`Remove ${line.point.pointName} from the chart`}
              onClick={() => onRemove(line.point.pointId)}
              className="rounded px-1 text-[var(--muted)] hover:bg-[var(--neutral-100)] hover:text-[var(--foreground)]"
              data-testid="bas-legend-remove"
            >
              ×
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The comparison's value at a moment: the nearest sample within its own break rule, else nothing. */
export function comparisonValueAt(
  trend: PointExplorerData["trend"],
  atMs: number,
  withinMs: number,
): number | null {
  if (trend.length === 0) return null;
  let lo = 0;
  let hi = trend.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (trend[mid]!.tsMs < atMs) lo = mid + 1;
    else hi = mid;
  }
  let best: { d: number; v: number | null } | null = null;
  for (const i of [lo - 1, lo]) {
    const s = trend[i];
    if (s === undefined || s.isBreak) continue;
    const d = Math.abs(s.tsMs - atMs);
    if (best === null || d < best.d) best = { d, v: s.value };
  }
  return best === null || best.d > withinMs ? null : best.v;
}
