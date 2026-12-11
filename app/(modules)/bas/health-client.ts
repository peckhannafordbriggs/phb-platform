import {
  AT_RISK_ROLL_RISKS,
  COLLECTOR_POLL_INTERVAL_MINUTES,
  COLLECTOR_SILENCE_POLLS,
  atRiskCount,
  isAtRisk,
  isHistoryUnknown,
  isStoppedAtStation,
} from "@/lib/modules/bas/types";
import { formatInterval } from "@/lib/modules/bas/interval";
import type { TrendSummaryResult } from "@/lib/modules/bas/trend-summary/types";
import type {
  RenameDismissResult,
  RenameMergePreview,
  RenameMergeResult,
  RenamedPairList,
} from "@/lib/modules/bas/renamed-points";
import { unitSymbol, withUnit } from "@/lib/modules/bas/units";
import type { ValueKind } from "@/lib/modules/bas/value-kind";
import {
  LOOKBACK_DAYS,
  MIN_READINGS,
  PLAUSIBILITY_THRESHOLDS,
  type NotCheckedReason,
  type PlausibilitySummary,
  type PointPlausibility,
  type ReadingValue,
} from "@/lib/modules/bas/plausibility";
import type {
  ApplySuggestionsResult,
  StationAssignment,
  BasSettingsTree,
  BasVocabularies,
  BuildingEquipmentList,
  BulkClassifyResult,
  EquipmentFromNamesResult,
  CollectionHealth,
  CollectorPass,
  Completeness,
  BasDashboard,
  PointHorizon,
  InactiveReason,
  PointExplorer,
  PointExtent,
  PointHealthRow,
  PointSuggestion,
  RollRisk,
  RunGap,
  StationPointsList,
  TrendRange,
  TrendSampling,
  PointReadingsPage,
} from "@/lib/modules/bas/types";

/**
 * The browser's view of the Collection Health API, plus the pure functions that
 * decide how a number is coloured and how it reads.
 *
 * Separate from the component on purpose. `vitest.config.ts` runs in a `node`
 * environment with no DOM, so anything that has to be *proved* - and the colour
 * rules here have to be proved - lives in a plain module a test can import. See
 * tests/bas-health-ui.test.ts.
 */

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const BASE = "/api/modules/bas";

export async function fetchCollectionHealth(
  options: {
    days?: number;
    siteId?: string | null;
    projectId?: string | null;
    stationId?: string | null;
  } = {},
  signal?: AbortSignal,
): Promise<CollectionHealth> {
  const params = new URLSearchParams();
  if (options.days !== undefined) params.set("days", String(options.days));
  // Absent, not "all": the server's default IS all, and sending a sentinel it
  // has to recognise is one more string to keep in step across two files.
  if (options.siteId != null) params.set("site", options.siteId);
  if (options.projectId != null) params.set("project", options.projectId);
  if (options.stationId != null) params.set("station", options.stationId);
  const suffix = params.toString();

  let response: Response;
  try {
    response = await fetch(
      `${BASE}/collection-health${suffix.length > 0 ? `?${suffix}` : ""}`,
      { signal, cache: "no-store" },
    );
  } catch (error) {
    // An aborted request is a navigation, not a failure worth showing.
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("network", "Could not reach the server.");
  }

  const payload = (await response.json().catch(() => null)) as
    | { data?: CollectionHealth; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || payload?.error !== undefined) {
    throw new ApiError(
      payload?.error?.code ?? "unexpected",
      payload?.error?.message ?? "Something went wrong.",
    );
  }

  if (payload?.data === undefined) {
    throw new ApiError("unexpected", "The server returned nothing.");
  }

  return payload.data;
}

// --------------------------------------------------------------- controls

/**
 * The window presets.
 *
 * Three, matching the ranges anyone actually asks for: has it run since
 * yesterday, has it run this week, what has the month looked like. The service
 * accepts 1 to 90, so a wider range is one entry away, but a picker with eleven
 * options is a picker nobody reads.
 *
 * Grafana's dashboard opens on `now-7d`, so 7 is the default here too.
 */
export const WINDOW_PRESETS = [
  { days: 1, label: "24 hours" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
] as const;

export const DEFAULT_WINDOW_DAYS = 7;

/** "24 hours" for one day, because "1 days" is not a thing a person writes. */
export function windowLabel(days: number): string {
  const preset = WINDOW_PRESETS.find((option) => option.days === days);
  if (preset !== undefined) return preset.label;
  return days === 1 ? "24 hours" : `${days} days`;
}

// ------------------------------------------------------------ custom range

/**
 * A `YYYY-MM-DD` as a person reads it - "14 Aug 2026" - with no time zone
 * conversion, because there is nothing to convert: it is a calendar date, and
 * the zone it belongs to is stated beside it.
 */
export function formatCalendarDate(date: string, locale?: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) return date;
  const [, y, m, d] = match;
  // Noon UTC, so that formatting in any zone on Earth lands on the same day.
  const noon = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 12));
  return noon.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * What the trend and the tiles cover, in words, with the zone named.
 *
 * "last 7 days" for a preset, as before. For a custom range the dates and the
 * zone: someone reading "14 Aug" needs to know it is 14 August where the
 * building is, not where they are. A single day is said once, not as "14 Aug
 * – 14 Aug".
 */
export function describeRange(range: TrendRange): string {
  if (range.kind === "preset" || range.fromDate === null || range.toDate === null) {
    return `last ${windowLabel(range.days ?? DEFAULT_WINDOW_DAYS)}`;
  }
  const zone = range.timezone === null ? "" : ` (${range.timezone})`;
  if (range.fromDate === range.toDate) {
    return `${formatCalendarDate(range.fromDate)}${zone}`;
  }
  return `${formatCalendarDate(range.fromDate)} – ${formatCalendarDate(range.toDate)}${zone}`;
}

/**
 * The sentence on the chart when the readings have been thinned. NEVER
 * omitted, never collapsible, and it says what was kept: a spike survives in
 * the band, not in the line.
 */
export function describeSampling(sampling: TrendSampling): string | null {
  if (sampling.kind === "raw") return null;
  // What was kept, and nothing about why the chart does it: the band is what
  // stops a flat average being read as a quiet day.
  return (
    `Averaged to one point per ${sampling.bucketLabel}: ${formatCount(sampling.readings)} ` +
    `readings drawn as ${formatCount(sampling.buckets)} averages. The band is each ` +
    `${sampling.bucketLabel}'s lowest and highest reading, so a spike stays visible when ` +
    `the average is flat.`
  );
}

/**
 * The empty state for a range that holds no readings. Names the range AND the
 * nearest data that does exist, so "nothing here" cannot be mistaken for
 * "nothing anywhere".
 */
export function describeNoReadings(
  pointName: string,
  range: TrendRange,
  extent: PointExtent,
): string {
  const where =
    range.kind === "custom" && range.fromDate !== null && range.toDate !== null
      ? range.fromDate === range.toDate
        ? `on ${formatCalendarDate(range.fromDate)}`
        : `between ${formatCalendarDate(range.fromDate)} and ${formatCalendarDate(range.toDate)}`
      : `in the ${describeRange(range)}`;
  const zone = range.timezone === null ? "" : ` (${range.timezone})`;
  if (extent.earliestAt === null || extent.latestAt === null) {
    return `No readings for ${pointName} ${where}${zone}. This point has never produced a reading.`;
  }
  return (
    `No readings for ${pointName} ${where}${zone}. The earliest reading held for this point ` +
    `is ${formatTimestamp(extent.earliestAt, undefined, range.timezone ?? undefined)} and the ` +
    `latest is ${formatTimestamp(extent.latestAt, undefined, range.timezone ?? undefined)}.`
  );
}

/**
 * The two notices for a range that reaches past the data at either end.
 *
 * Both exist for the same misreading: a chart that starts flat at the left
 * edge, or stops short of the right one, reads as the equipment being off or
 * the building being empty. It is neither. It is the collector not having
 * been there yet, or not any more.
 *
 * Slack at each end, so a range that ends "today" over a point collected ten
 * minutes ago does not claim the data has ended. The caller passes the
 * point's own break threshold.
 */
export function describeExtentNotices(
  range: TrendRange,
  extent: PointExtent,
  readings: number,
  slackMs: number,
): string[] {
  if (readings === 0 || extent.earliestAt === null || extent.latestAt === null) return [];
  const zone = range.timezone ?? undefined;
  const from = Date.parse(range.from);
  const to = Date.parse(range.to);
  const earliest = Date.parse(extent.earliestAt);
  const latest = Date.parse(extent.latestAt);
  const notices: string[] = [];
  if (earliest - from > slackMs) {
    notices.push(
      `Data for this point begins ${formatTimestamp(extent.earliestAt, undefined, zone)}. ` +
        `Nothing is drawn before that because nothing was collected, not because the equipment was off.`,
    );
  }
  if (to - latest > slackMs) {
    notices.push(
      `Data for this point ends ${formatTimestamp(extent.latestAt, undefined, zone)}. ` +
        `Nothing is drawn after that because nothing has been collected since.`,
    );
  }
  return notices;
}

/**
 * The one sentence about the station's clock, when it is measurably off.
 *
 * Nothing is corrected - runbook.md, *A BAS station's clock is wrong* - so
 * a range boundary will not line up with the readings by this much, and the
 * screen says so rather than letting someone conclude the range is wrong.
 * Under a minute it is not worth a sentence.
 */
export function describeClockOffset(
  offsetS: number | null,
  measuredAt: string | null,
): string | null {
  if (offsetS === null || Math.abs(offsetS) < 60) return null;
  const minutes = Math.round(Math.abs(offsetS) / 60);
  const direction = offsetS > 0 ? "ahead of" : "behind";
  const when = measuredAt === null ? "" : ` when last measured (${formatTimestamp(measuredAt)})`;
  return (
    `This station's clock was ${minutes} min ${direction} the collector${when}. ` +
    `Its readings are stamped by that clock and are not corrected, so a range boundary is off by the same amount.`
  );
}


/**
 * The sentence under the heading that says what is on screen.
 *
 * It is not decoration. Two controls change what every panel means, and a
 * reader who has forgotten which building is selected has no way to tell a real
 * zero from a filtered one. So the selection is restated in words next to the
 * data, not only in the controls that set it.
 */
export function describeScope(
  siteName: string | null,
  windowDays: number,
): string {
  const building = siteName ?? "All buildings";
  return `${building} · run history covers the last ${windowLabel(windowDays)}`;
}

/**
 * What the run list should say when it is empty.
 *
 * Three genuinely different states, and collapsing them is the failure this
 * whole screen is built to avoid: "the collector has never run" and "the
 * collector last ran four days ago and you are looking at 24 hours" both render
 * as an empty table, and only one of them is fine.
 */
export function describeEmptyRuns(
  newestRunAt: string | null,
  windowDays: number,
  siteName: string | null,
): string {
  const where = siteName === null ? "this database" : siteName;

  if (newestRunAt === null) {
    return `The collector has never recorded a run against ${where}. Either it has not been pointed here yet, or it has never started.`;
  }

  // Named when a selection is given: under a filter `newestRunAt` is that
  // selection's own newest run, never an estate-wide one (2026-11-19).
  const forWhere = siteName === null ? "" : ` for ${siteName}`;
  return `No collector runs in the last ${windowLabel(windowDays)}. The most recent one${forWhere} was ${formatTimestamp(newestRunAt)} — outside this window, so widen the range to see it.`;
}

/** Thirty minutes: two of the collector's fifteen-minute passes. */
export const COLLECTOR_SILENCE_MINUTES =
  COLLECTOR_POLL_INTERVAL_MINUTES * COLLECTOR_SILENCE_POLLS;

/**
 * The collector-silence banner, or null when there is nothing to say.
 *
 * Says something when the collector has stations to collect and its newest
 * COMPLETED pass - a run row closed as ok or partial - is more than two polls
 * old, or there has never been one. Silent when there are no collectable
 * stations: nothing to collect is not an outage.
 *
 * Why a completed pass and not the newest reading (2026-11-19): from 6 to 19
 * November every pass died partway through on one refused write. The points
 * ahead of it kept writing, so the newest reading stayed minutes old and the
 * staleness tile stayed green for thirteen days. A pass the collector
 * finished is the one signal a collector dying mid-pass cannot produce.
 *
 * The facts come unfiltered from the service; this is a pure function so the
 * rule can be tested without rendering anything, like describeHiddenRisk.
 */
export function describeCollectorSilence(pass: CollectorPass): string | null {
  if (pass.collectableStations === 0) return null;
  if (pass.lastCompletedAt === null || pass.minutesSinceCompleted === null) {
    return "The collector has never reported a completed pass. Readings may still be arriving from a pass that stops partway; until one finishes, nothing here can say every point was collected.";
  }
  if (pass.minutesSinceCompleted <= COLLECTOR_SILENCE_MINUTES) return null;
  return `The collector has not reported a completed pass since ${formatTimestamp(pass.lastCompletedAt)} (${formatMinutes(pass.minutesSinceCompleted)} ago; it runs every ${COLLECTOR_POLL_INTERVAL_MINUTES} minutes). Readings may still be arriving for some points; that does not mean every point is being collected.`;
}

// ---------------------------------------------------------------- colour

/**
 * Four tones, and only one of them is green.
 *
 * `neutral` exists so that "we have no answer" is expressible. Without it every
 * unknown has to borrow either green or red, and the one this screen exists to
 * prevent is an unknown borrowing green.
 */
export type Tone = "ok" | "warn" | "bad" | "neutral";

/**
 * The rule the whole screen turns on.
 *
 * `roll_horizon_unknown` means capacity has not been filled in from Workbench,
 * so we cannot compute how far back the station's history reaches and therefore
 * cannot tell whether it is overwriting records we never collected. **Unknown is
 * not safe.** docs/08 and the COMMENT on `bas_v_collection_health` both say it
 * in as many words, and tests/bas-health-ui.test.ts asserts it, because the
 * failure mode is a screen that is reassuring about the single condition it was
 * built to warn about.
 *
 * `never_collected` is the same shape of claim - a point we have never read is
 * not a healthy point - and gets the same treatment.
 */
export function basRiskTone(risk: RollRisk): Tone {
  switch (risk) {
    case "ok":
      return "ok";
    case "data_lost":
    case "short_horizon":
      // A horizon under four polls is red (2026-11-20): one missed run and
      // records are overwritten, which is a loss waiting for a hiccup.
      return "bad";
    case "at_risk":
    case "never_collected":
      return "warn";
    case "roll_horizon_unknown":
      // Muted, never green (2026-11-20). A gap in what we know about the
      // station's history, not a measured risk - the at-risk figure no longer
      // counts it, and an amber chip beside a figure that does not would say
      // the opposite of the figure.
      return "neutral";
    case "buffer_not_full":
      // Informational. Not amber - there is nothing to act on - and not
      // green either, because green here means "collected inside half a
      // known horizon" and this point has no horizon to be inside of.
      return "neutral";
    case "stopped_at_station":
    case "empty_at_station":
      // Muted (2026-12-07). Nothing is being lost, so not red or amber; and
      // never green, because a history that records nothing is not healthy -
      // it is switched off, and that is said in words.
      return "neutral";
  }
}

export const RISK_LABEL: Record<RollRisk, string> = {
  ok: "OK",
  at_risk: "At risk",
  data_lost: "Data lost",
  short_horizon: "Short history",
  buffer_not_full: "Not full yet",
  roll_horizon_unknown: "History size unknown",
  never_collected: "Never collected",
  stopped_at_station: "Stopped at the station",
  empty_at_station: "Empty at the station",
};

export const RISK_EXPLANATION: Record<RollRisk, string> = {
  ok: "The collector is up to date with the station, or behind by less than half the roll horizon. How long ago the point last recorded does not matter: a quiet history is not a late one.",
  at_risk:
    "The collector has been behind for more than half the roll horizon. Nothing is known to be lost; if it stays behind, the station will overwrite records nobody collected.",
  data_lost:
    "The station has overwritten records we never collected, and the collector has not caught up past the loss: the station's oldest record is newer than our newest, or the collector recorded an overwrite it has not yet collected past. Those records are gone permanently; the gap list says which.",
  short_horizon:
    "The station keeps less history than four collector polls - under an hour at the 15-minute poll - so one missed run and records are overwritten. Raise the history's capacity on the station, or poll faster.",
  buffer_not_full:
    "The station holds fewer records than the history's capacity, so nothing has been overwritten. There is no horizon to measure until the buffer fills, and nothing to fill in.",
  roll_horizon_unknown:
    "How much history the station keeps cannot be worked out: no full buffer has been seen, no interval is entered or measured to multiply the capacity by, and the station reports no record count. Not a measured risk, and not safe either. Check the history in Workbench; enter its capacity, and its interval if it is an interval trend - a change-of-value trend has none.",
  never_collected: "No record has ever been collected for this point.",
  stopped_at_station:
    "The history stopped recording on the station. The station still answers for it and its newest record is the one already collected, so nothing is being lost and it is not counted at risk. Hidden automatically: still collected, left out of reports, Analyze and the stuck-value check. Shown again automatically when a new reading arrives. To record again, restart the trend on the station.",
  empty_at_station:
    "The station has listed this history for over 30 days and it holds no records. Nothing to collect and nothing lost, so it is not counted at risk. Hidden automatically, and shown again automatically when a reading arrives.",
};

/**
 * A date with its year: "Jan 8, 2026". The stopped line needs it - these
 * histories ended months ago, and formatTimestamp's "Jan 8, 23:21" would read
 * as last week. Locale and zone are parameters so a test can pin them.
 */
export function formatDay(value: string | null, locale?: string, timeZone?: string): string {
  if (value === null) return "\u2014";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "\u2014";
  return date.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric", timeZone });
}

/**
 * One point's status in words (2026-12-07): "Stopped at the station since
 * Jan 8, 2026", or "Empty at the station". Wherever the risk badge would have
 * said "Data lost" or "Never collected" for such a point, this is what it says.
 */
export function describeStoppedPoint(
  point: { kind: "stopped" | "empty"; since: string | null },
  locale?: string,
  timeZone?: string,
): string {
  if (point.kind === "empty") return RISK_LABEL.empty_at_station;
  return point.since === null
    ? RISK_LABEL.stopped_at_station
    : `${RISK_LABEL.stopped_at_station} since ${formatDay(point.since, locale, timeZone)}`;
}

/**
 * Collection Health's line under the at-risk figure: "13 points stopped at
 * the station", with "6 empty at the station" beside it when there are any.
 * Null when there is neither - silence, not "0 stopped".
 */
export function describeStoppedAtStation(points: ReadonlyArray<{ kind: "stopped" | "empty" }>): string | null {
  const stopped = points.filter((p) => p.kind === "stopped").length;
  const empty = points.length - stopped;
  if (points.length === 0) return null;
  const plural = (n: number) => `${formatCount(n)} point${n === 1 ? "" : "s"}`;
  if (stopped === 0) return `${plural(empty)} empty at the station`;
  return `${plural(stopped)} stopped at the station` + (empty > 0 ? ` \u00b7 ${formatCount(empty)} empty at the station` : "");
}

/**
 * The station row's count on Settings -> General (2026-12-07): "13 hidden:
 * stopped at the station". Drawn only when there is one. Counts both
 * findings; each row on the list says which it is.
 */
export function describeHiddenStopped(count: number): string {
  return `${formatCount(count)} hidden: stopped at the station`;
}

// ---------------------------------------------------------------- horizon

/**
 * One point's roll horizon, in words, for both screens that show one.
 *
 * Three distinct states, named distinctly (2026-09-18). The failure this
 * replaces was one word - "unknown" - covering a buffer nobody had measured,
 * a buffer that had never filled, and a buffer whose span had been measured
 * and then overwritten by a quieter afternoon's measurement.
 *
 *   measured     the guard horizon is the SHORTEST full-buffer span ever
 *                observed; the current span is said beside it when it differs.
 *   configured   capacity x interval, from Workbench.
 *   not_full     "Not full yet · 320 of 500". Nothing overwritten. Neutral.
 *                This text names no interval and sends nobody to Workbench,
 *                and tests/bas-health-ui.test.ts asserts that it never will.
 *   unknown      amber. Says what is missing, and tells the reader to fill
 *                in an interval ONLY for an interval trend.
 */
export function describeHorizon(horizon: PointHorizon): {
  label: string;
  detail: string | null;
  tone: Tone;
  title: string;
} {
  // "assumed" beside a capacity that was not entered (2026-11-20): every
  // number judged from the station's assumed capacity or a measured interval
  // says so where it is shown.
  const assumedCapacity = horizon.capacitySource === "assumed";
  switch (horizon.state) {
    case "measured": {
      const current =
        horizon.currentHours === null
          ? "not full now"
          : formatHours(horizon.currentHours) === formatHours(horizon.hours)
            ? null
            : `now ${formatHours(horizon.currentHours)}`;
      const parts = ["shortest seen", current, assumedCapacity ? "full by an assumed capacity" : null].filter(
        (part): part is string => part !== null,
      );
      return {
        label: formatHours(horizon.hours),
        detail: parts.join(" · "),
        tone: "neutral",
        title:
          "Measured: the shortest span the station's full buffer has ever been seen to hold. " +
          "The guard and every risk figure use this, not today's span, because a change-of-value " +
          "point's span moves with how hard the equipment cycles - a point whose buffer has ever " +
          "spanned two hours is a two-hour point. The span the station reports today is shown beside it." +
          (assumedCapacity
            ? ` "Full" was judged against the station's assumed capacity of ${horizon.capacity ?? "?"} records, Niagara's default; enter the real capacity from Workbench to replace it.`
            : ""),
      };
    }
    case "configured":
      return {
        label: formatHours(horizon.hours),
        detail: null,
        tone: "neutral",
        title: "Configured: capacity x collection interval, from Workbench.",
      };
    case "estimated":
      return {
        label: `≈ ${formatHours(horizon.hours)}`,
        detail: describeEstimate(horizon),
        tone: "neutral",
        title:
          "Estimated: capacity x interval where the capacity is the station's assumed one (Niagara's default of 500 unless changed in Settings) and/or the interval is measured from the readings. " +
          "Entered values from Workbench replace either half.",
      };
    case "not_full":
      return {
        label: "Not full yet",
        detail:
          horizon.stationCount !== null && horizon.capacity !== null
            ? `${formatCount(horizon.stationCount)} of ${formatCount(horizon.capacity)}${assumedCapacity ? " (assumed)" : ""}`
            : null,
        tone: "neutral",
        title: RISK_EXPLANATION.buffer_not_full,
      };
    case "unknown":
      return {
        label: "Unknown",
        detail: null,
        // Muted, never green: see basRiskTone.
        tone: "neutral",
        title: RISK_EXPLANATION.roll_horizon_unknown,
      };
  }
}

/** "assumed 500 records × measured 30 min" - each half named for where it came from. */
export function describeEstimate(horizon: Pick<PointHorizon, "capacity" | "capacitySource" | "intervalS" | "intervalSource">): string {
  const capacity =
    horizon.capacity === null
      ? "capacity"
      : `${horizon.capacitySource === "assumed" ? "assumed " : ""}${formatCount(horizon.capacity)} records`;
  const interval =
    horizon.intervalS === null
      ? "interval"
      : `${horizon.intervalSource === "measured" ? "measured " : ""}${formatInterval(horizon.intervalS)}`;
  return `${capacity} × ${interval}`;
}

/**
 * The tile thresholds, each one mirroring the corresponding Grafana panel.
 *
 * They are functions rather than inline conditions so a test can walk the
 * boundaries. Grafana's steps are inclusive from the step value up.
 */

/** Grafana: `colorMode: none`. A count with no opinion attached. */
export const activePointsTone = (): Tone => "neutral";

/** Grafana: `colorMode: none`. */
export const totalReadingsTone = (): Tone => "neutral";

/** Grafana: green at 0, orange from 1. Amber by design - a backlog, not a fault. */
export function unclassifiedTone(count: number): Tone {
  return count >= 1 ? "warn" : "ok";
}

/**
 * What kind of problem the at-risk total is, which is not the same question as
 * how big it is. The distinction is the difference between "the collector is
 * behind" and "data is being destroyed right now", and a single count cannot
 * carry it.
 */
export type AtRiskShape = "none" | "losing" | "behind";

/**
 *   losing   data_lost or short_horizon: records are gone - with evidence,
 *            since 2026-12-09, never from a clock - or one missed poll from
 *            going. Red.
 *   behind   at_risk or never_collected only: the collector is behind half
 *            a horizon or more, or has never read the point. Nothing is
 *            known to be lost. Amber.
 *   none     zero
 *
 * `roll_horizon_unknown` is in none of them (2026-11-20): it is the muted
 * "history size unknown" count beside the figure, never inside it.
 */
export function atRiskShape(counts: Record<RollRisk, number>): AtRiskShape {
  const total = atRiskCount(counts);
  if (total === 0) return "none";
  return counts.data_lost > 0 || counts.short_horizon > 0 ? "losing" : "behind";
}

/**
 * Red for a loss or a horizon under four polls, amber for a collector that is
 * behind, green for none - and NEUTRAL, not green, for none at risk with
 * points whose history size is unknown. Unknown is not safe; it is also not a
 * measured risk, and the muted line under the figure says how many.
 */
export function atRiskTone(counts: Record<RollRisk, number>): Tone {
  switch (atRiskShape(counts)) {
    case "none":
      return counts.roll_horizon_unknown > 0 ? "neutral" : "ok";
    case "behind":
      return "warn";
    case "losing":
      return "bad";
  }
}

/**
 * The tile's headline, which has to say WHICH problem it is without anybody
 * decoding a stripe or a hue.
 */
export function describeAtRisk(counts: Record<RollRisk, number>): string {
  const total = atRiskCount(counts);
  const points = `${formatCount(total)} point${total === 1 ? "" : "s"}`;

  switch (atRiskShape(counts)) {
    case "none":
      return "None at risk";
    case "losing":
      if (counts.data_lost === total) return `${points} losing data`;
      if (counts.data_lost > 0) return `${formatCount(counts.data_lost)} of ${points} losing data`;
      return `${points} at risk of data loss`;
    case "behind":
      return `${points} at risk of data loss`;
  }
}

/**
 * The muted line beside the at-risk figure: "334 points: history size unknown".
 * Null at zero, so a screen with nothing unknown says nothing about it.
 */
export function describeHistoryUnknown(count: number): string | null {
  if (count <= 0) return null;
  return `${formatCount(count)} point${count === 1 ? "" : "s"}: history size unknown`;
}

/** Settings → Points, filtered to the points whose history size is unknown. */
export const HISTORY_UNKNOWN_SETTINGS_HREF = "/bas/settings?history=unknown";

/**
 * Grafana: green under 30, orange from 30, red from 60.
 *
 * `null` - no readings at all - is neutral, never green. Zero minutes ago is the
 * healthiest possible answer and "we have never collected anything" is close to
 * the worst; rendering them the same colour is the empty-database version of the
 * unknown-is-not-safe bug.
 */
export function stalenessTone(minutes: number | null): Tone {
  if (minutes === null) return "neutral";
  if (minutes >= 60) return "bad";
  if (minutes >= 30) return "warn";
  return "ok";
}

/** A collector silence that outran the station's memory is not a warning. */
export function runGapTone(gap: RunGap | null): Tone {
  if (gap === null) return "neutral";
  return gap.exceedsRollHorizon ? "bad" : "neutral";
}

/**
 * The composition of the "points at risk" tile, worst first, zeroes dropped.
 *
 * The tile's total answers "is anything wrong"; this answers "what kind", which
 * is the difference between "go fill in capacity in Workbench" and "data is
 * being destroyed right now". Walks AT_RISK_ROLL_RISKS - the one list, which
 * is already in severity order - so the breakdown cannot name a state the
 * total does not count, or miss one it does. There used to be a second list
 * here; it agreed with the first by coincidence.
 */
export function riskBreakdown(
  counts: Record<RollRisk, number>,
): Array<{ risk: RollRisk; count: number }> {
  return AT_RISK_ROLL_RISKS.filter((risk) => counts[risk] > 0).map((risk) => ({
    risk,
    count: counts[risk],
  }));
}

/**
 * Active points that are actually reporting: the ones NOT at risk, by the one
 * predicate. Drives the "N of M reporting" badge on the Active points tile.
 *
 * Not "risk === ok". That was a third definition of the same question, and it
 * disagreed with the tile: a buffer that has never filled is not at risk, so
 * the tile said none at risk while this badge said two of eight reporting.
 * The badge and the tile must be the same claim, inverted.
 */
export function reportingPoints(points: readonly { risk: RollRisk }[]): number {
  // Not at risk, and not stopped at the station (2026-12-07): a history that
  // records nothing is out of the at-risk figure and is not "reporting" either.
  return points.filter((point) => !isAtRisk(point.risk) && !isStoppedAtStation(point.risk)).length;
}

// ---------------------------------------------------------- completeness

/**
 * The completeness check, surfaced.
 *
 * The collector (phb-bas) compares the station's own record count against
 * what the platform holds inside the station's span, every pass, and writes
 * the verdict to bas_sync_checkpoints. For a day it wrote it and nothing read
 * it - a detector for silent loss that was itself silent, which is the 28
 * August failure in a new coat. This is where the screen reads it.
 *
 * Severity follows the precedent this screen already sets. `incomplete` is
 * the station holding records we do not, after we asked for everything: not
 * lost yet, but the only thing between it and lost is the station's buffer
 * rolling, so it is red like data_lost. `backfilling` resolves itself - a
 * large first sync still paging - and is amber like an unclassified point or
 * a station awaiting its login (§ 43): visible, not alarming. `unknown` is
 * amber for the reason everything unknown on this screen is: it is not safe.
 */
export function completenessTone(completeness: Completeness): Tone {
  switch (completeness) {
    case "complete":
      return "ok";
    case "incomplete":
      return "bad";
    case "backfilling":
    case "unknown":
      return "warn";
  }
}

export const COMPLETENESS_LABEL: Record<Completeness, string> = {
  complete: "Complete",
  backfilling: "Backfilling",
  incomplete: "Incomplete",
  unknown: "Unchecked",
};

export const COMPLETENESS_EXPLANATION: Record<Completeness, string> = {
  complete:
    "The platform holds what the station reports holding for this point, within a few records.",
  backfilling:
    "The platform holds less than the station reports, and the last pass stopped at its request cap with pages still to fetch. The next pass continues. Expected during a large first sync.",
  incomplete:
    "The station reports records the platform does not have, after the collector asked for everything it holds. Nothing further arrives on its own. Not lost yet - the station still has them - but the only thing between this and lost is its buffer rolling.",
  unknown:
    "The station reported no record count for this history, or no collector pass has checked it yet. We cannot tell, and unknown is not safe.",
};

/** Worst first, `complete` excluded - what the completeness card lists. */
export const COMPLETENESS_SEVERITY_ORDER: readonly Completeness[] = [
  "incomplete",
  "backfilling",
  "unknown",
];

/**
 * The card's tone. Red from one incomplete point; amber when the only
 * shortfalls are self-resolving or unknowable; green only when every active
 * point has been checked and agrees with its station.
 */
export function completenessTileTone(counts: Record<Completeness, number>): Tone {
  if (counts.incomplete > 0) return "bad";
  if (counts.backfilling > 0 || counts.unknown > 0) return "warn";
  return "ok";
}

/** The card's headline: which problem, not just how many. */
export function describeCompleteness(counts: Record<Completeness, number>): string {
  const plural = (n: number) => `${formatCount(n)} point${n === 1 ? "" : "s"}`;
  if (counts.incomplete > 0) {
    return `${plural(counts.incomplete)} short of what the station holds`;
  }
  if (counts.backfilling > 0) {
    return `${plural(counts.backfilling)} still backfilling`;
  }
  if (counts.unknown > 0) {
    return `${plural(counts.unknown)} not yet checked against the station`;
  }
  return "Every point matches the station's own count";
}

export function completenessBreakdown(
  counts: Record<Completeness, number>,
): Array<{ completeness: Completeness; count: number }> {
  return COMPLETENESS_SEVERITY_ORDER.filter((c) => counts[c] > 0).map((c) => ({
    completeness: c,
    count: counts[c],
  }));
}

/** "500 on the station, 430 here" - the two numbers a shortfall is made of. */
export function describeShortfall(point: {
  stationCount: number | null;
  heldCount: number | null;
}): string {
  if (point.stationCount === null) return "station count unknown";
  if (point.heldCount === null) return `${formatCount(point.stationCount)} on the station`;
  return `${formatCount(point.stationCount)} on the station, ${formatCount(point.heldCount)} here`;
}

// ------------------------------------------------------------- formatting

/** Thousands separators, because 5,519 and 55,19 are different at a glance. */
export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

/** The word in front of a figure that is an estimate and not a count. */
export const ESTIMATE_QUALIFIER = "about";

/**
 * An estimate, to TWO significant figures and no more: "5.8 million",
 * "87,000", "120 million", "3". Shown after ESTIMATE_QUALIFIER - "about 5.8
 * million" - for the "Total readings" tile, whose number is PostgreSQL's
 * statistics for the readings table and not a count (2026-12-11).
 *
 * Two figures on purpose. The estimate is good to a fraction of a percent on
 * a table that only grows, and can be a few percent out after rows were
 * deleted; printing 5,759,600 would claim seven figures of a number that has
 * two or three. Rounded first, then named, so 999,600 is "1 million" and
 * never "1,000,000".
 */
export function formatEstimate(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  const rounded = Number(value.toPrecision(2));
  const scaled = (divisor: number) => String(Number((rounded / divisor).toPrecision(2)));
  if (rounded >= 1_000_000_000) return `${scaled(1_000_000_000)} billion`;
  if (rounded >= 1_000_000) return `${scaled(1_000_000)} million`;
  return formatCount(rounded);
}

/**
 * A duration in minutes as something readable at every scale this screen sees:
 * ten minutes after a poll, and sixty-four hours after a laptop lid closed.
 */
export function formatMinutes(minutes: number | null): string {
  if (minutes === null) return "—";
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${Math.round(minutes)} min`;

  const hours = minutes / 60;
  if (hours < 48) {
    const wholeHours = Math.floor(hours);
    const rest = Math.round(minutes - wholeHours * 60);
    return rest === 0 ? `${wholeHours} h` : `${wholeHours} h ${rest} min`;
  }

  return `${(hours / 24).toFixed(1)} days`;
}

export function formatHours(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 48) return `${hours.toFixed(1)} h`;
  return `${(hours / 24).toFixed(1)} days`;
}

/**
 * A duration that is about to be compared against another duration.
 *
 * Keeps the hours and adds the days, because the comparison the reader has to
 * make is "64.3 h against a 41.7 h horizon". Rendered as "2.7 days against a
 * 41.7 h horizon" it needs arithmetic in the reader's head, and the whole point
 * of the sentence is that it should not.
 */
export function formatDurationAgainstHorizon(hours: number): string {
  const stated = `${hours.toFixed(1)} h`;
  return hours < 48 ? stated : `${stated} (${(hours / 24).toFixed(1)} days)`;
}

/**
 * Timestamps render in the reader's own zone, which is what Grafana's
 * `"timezone": "browser"` does. Every BAS timestamp is stored UTC (docs/08,
 * *Four invariants*); this is the display half of that and nothing more.
 *
 * The locale and zone are parameters so a test can pin them. Passing neither is
 * the browser default and is what the component does.
 */
export function formatTimestamp(
  value: string | null,
  locale?: string,
  timeZone?: string,
): string {
  if (value === null) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  });
}

/** Clock time only, for a chart axis where the date is already established. */
export function formatChartTick(
  ms: number,
  locale?: string,
  timeZone?: string,
  /**
   * How much time the axis spans. Over about a year a tick needs its year -
   * "Aug 14" three times over on a three-year axis says nothing - and under
   * two days it needs its time of day. Absent, the day-and-month default.
   */
  spanMs?: number,
): string {
  if (spanMs !== undefined && spanMs > 400 * 86_400_000) {
    return new Date(ms).toLocaleString(locale, { month: "short", year: "numeric", timeZone });
  }
  if (spanMs !== undefined && spanMs > 0 && spanMs < 2 * 86_400_000) {
    return new Date(ms).toLocaleString(locale, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone,
    });
  }
  return new Date(ms).toLocaleString(locale, {
    month: "short",
    day: "numeric",
    timeZone,
  });
}

/**
 * The one-line summary of the longest collector silence in the window.
 *
 * Written as a sentence rather than a number because the point is the
 * consequence, not the duration: 64 hours means nothing to a reader who does not
 * already know the station keeps 41.7.
 */
export function describeRunGap(gap: RunGap | null): string | null {
  if (gap === null) return null;

  const duration = formatDurationAgainstHorizon(gap.hours);

  if (gap.rollHorizonHours === null) {
    return `Silent for ${duration}. No roll horizon known, so the effect cannot be determined.`;
  }

  const horizon = formatHours(gap.rollHorizonHours);

  // The comparison IS the finding. What it means - the station overwrote what
  // nobody collected - is what the maroon tone and the gaps table are for, and
  // saying it here as well was telling the reader what the screen is for.
  if (gap.exceedsRollHorizon) {
    return `Silent for ${duration}, against a ${horizon} roll horizon.`;
  }

  return `Longest silence ${duration}, inside the ${horizon} roll horizon.`;
}

/**
 * Headroom: how long until the station starts overwriting data nobody collected.
 *
 * This is the BAS equivalent of the delta badge, and it is a different idiom on
 * purpose. A dashboard built around "+38% this week" is a COMPARISON system; the
 * question there is whether a number moved. BAS is a COUNTDOWN system - the
 * controller keeps roughly 42 hours and then overwrites - so the live question
 * is not "has this changed" but "how much time do we have".
 *
 * Per point: `rollHorizonHours` minus how long the collector has been BEHIND
 * (`minutesBehind`). The screen's headroom is the SMALLEST of those, because
 * the first point to run out is the one that decides when data starts being
 * lost.
 *
 * BEHIND, NOT "SINCE THE NEWEST RECORD" (2026-12-09). Until then this counted
 * down from the newest record's age, and a change-of-value history that had
 * not changed for longer than its horizon - Unit_Status_Mode, two hours of
 * horizon, quiet overnight - read "No headroom left" with the collector up to
 * date and nothing lost. The view's `seconds_behind` counts from the last
 * check at which the collector held the station's newest record. A point with
 * EVIDENCE of loss (`data_lost`) has no headroom whatever its clock says.
 *
 * THE RULE THAT MATTERS
 * --------------------
 * A point whose horizon is unknown contributes NOTHING and is counted separately.
 * `rollHorizonHours` is null for exactly the `roll_horizon_unknown` state, and
 * quietly computing the minimum over the points that do have one would produce a
 * clean, confident number that hides the very gap the screen exists to surface.
 * Unknown is not safe, and that applies to the badge as much as to the tile.
 *
 * So a partly-known set says so out loud - "38 h across 3 of 4 points, 1
 * unknown" - rather than "38 h".
 *
 * A point whose buffer has never filled (2026-09-18) also contributes nothing,
 * and is counted on its own line rather than as unknown: it has no horizon to
 * run out of, has overwritten nothing, and calling it unknown would put six
 * provably safe office points back in the amber it was just taken out of.
 */
export interface Headroom {
  /**
   * Hours until the earliest KNOWN point starts losing data. Negative means it
   * already is. Null when no point has a computable horizon.
   */
  hours: number | null;
  /** Points that contributed a number. */
  known: number;
  /** Points with no computable horizon, which contributed nothing. */
  unknown: number;
  /** Points whose buffer has never been seen full. Nothing to run out of. */
  notFull: number;
  /** Active points considered. */
  total: number;
}

export function computeHeadroom(points: PointHealthRow[]): Headroom {
  let hours: number | null = null;
  let known = 0;
  let unknown = 0;
  let notFull = 0;

  // A history stopped or empty at the station has nothing left to lose
  // (2026-12-07): its "time since" is months and its horizon a day, and
  // counting it would pin the badge at "No headroom left" for a loss that is
  // not happening. It is on its own line under the figure.
  const judged = points.filter((point) => !isStoppedAtStation(point.risk));

  for (const point of judged) {
    // Evidence first: the station has overwritten records of this point and
    // the collector has not caught up past them. No headroom, with or
    // without a horizon to count against.
    if (point.risk === "data_lost") {
      known += 1;
      const remaining =
        point.rollHorizonHours === null || point.minutesBehind === null
          ? 0
          : Math.min(0, point.rollHorizonHours - point.minutesBehind / 60);
      if (hours === null || remaining < hours) hours = remaining;
      continue;
    }

    /**
     * Both halves are required for a number. A null horizon is a point with
     * nothing to count down; a null `minutesBehind` is a point never
     * collected at all, which has no "time since" to subtract. Treating
     * either as zero would invent a number.
     *
     * Which SHARE such a point joins is the at-risk question, and it is asked
     * of the one predicate: at risk -> "unknown" (a warning the badge must
     * carry); not at risk -> "not full yet" (nothing to run out of). This
     * badge used to decide that on its own from the horizon state, which is a
     * second definition of at-risk one refactor away from disagreeing with
     * the tile above it.
     */
    if (point.rollHorizonHours === null || point.minutesBehind === null) {
      // An unknown history size is unknown here too, though it is no longer
      // in the at-risk figure (2026-11-20): it has no number to count down,
      // and folding it into "not full yet" would call it safe.
      if (isAtRisk(point.risk) || isHistoryUnknown(point.risk)) unknown += 1;
      else notFull += 1;
      continue;
    }

    known += 1;
    const remaining = point.rollHorizonHours - point.minutesBehind / 60;
    if (hours === null || remaining < hours) hours = remaining;
  }

  return { hours, known, unknown, notFull, total: judged.length };
}

/**
 * The badge text. Never a bare number when part of the set is unknown.
 */
export function describeHeadroom(headroom: Headroom): string {
  const { hours, known, unknown, notFull, total } = headroom;

  if (total === 0) return "No active points";
  if (known === 0 && unknown === 0) {
    // Every point is below capacity. There is no horizon anywhere to run out
    // of, and "unknown" would be the wrong word for a set that is fully known.
    return `No buffer full yet (${formatCount(notFull)} of ${formatCount(total)})`;
  }
  if (known === 0) {
    return notFull === 0
      ? "Headroom unknown"
      : `Headroom unknown, ${formatCount(notFull)} not full yet`;
  }

  const measure =
    hours !== null && hours <= 0 ? "No headroom left" : `${formatHours(hours ?? 0)} headroom`;

  // Fully known: the number stands on its own.
  if (unknown === 0 && notFull === 0) return measure;

  // Partly known: the number is true of the points it covers and of no others,
  // and the sentence has to carry that or it is a false clean answer. A
  // not-full point is named as what it is, never folded into "unknown".
  const rest = [
    unknown > 0 ? `${unknown} unknown` : null,
    notFull > 0 ? `${notFull} not full yet` : null,
  ].filter((part) => part !== null);
  return `${measure} across ${known} of ${total} points, ${rest.join(", ")}`;
}

// ------------------------------------------------------- B4: Point Explorer

/**
 * The Projects tab's one request (the route is still /dashboard): every project card, from one `now()`.
 *
 * Two shapes (2026-12-07): the full cards for a BAS module admin, the narrow
 * ones - no at-risk figure of any kind - for everyone else. The server
 * decides which; this only carries what it was given.
 */
export async function fetchDashboard(signal?: AbortSignal): Promise<BasDashboard> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/dashboard`, { signal, cache: "no-store" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("network", "Could not reach the server.");
  }

  const payload = (await response.json().catch(() => null)) as
    | { data?: BasDashboard; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || payload?.error !== undefined) {
    throw new ApiError(
      payload?.error?.code ?? "unexpected",
      payload?.error?.message ?? "Something went wrong.",
    );
  }
  if (payload?.data === undefined) {
    throw new ApiError("unexpected", "The server returned no data.");
  }
  return payload.data;
}

export async function fetchPointExplorer(
  options: {
    days?: number;
    /** A custom range wins over `days`; the two are never both sent. */
    range?: { from: string; to: string } | null;
    siteId?: string | null;
    pointId?: string | null;
    projectId?: string | null;
    stationId?: string | null;
    /** The chart's other lines, in slot order, free slots already removed. */
    compareIds?: readonly string[];
  } = {},
  signal?: AbortSignal,
): Promise<PointExplorer> {
  const params = new URLSearchParams();
  if (options.range != null) {
    params.set("from", options.range.from);
    params.set("to", options.range.to);
  } else if (options.days !== undefined) {
    params.set("days", String(options.days));
  }
  if (options.siteId != null) params.set("site", options.siteId);
  if (options.pointId != null) params.set("point", options.pointId);
  if (options.projectId != null) params.set("project", options.projectId);
  if (options.stationId != null) params.set("station", options.stationId);
  if (options.compareIds !== undefined && options.compareIds.length > 0) {
    params.set("compare", options.compareIds.join(","));
  }
  const suffix = params.toString();

  let response: Response;
  try {
    response = await fetch(
      `${BASE}/point-explorer${suffix.length > 0 ? `?${suffix}` : ""}`,
      { signal, cache: "no-store" },
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("network", "Could not reach the server.");
  }

  const payload = (await response.json().catch(() => null)) as
    | { data?: PointExplorer; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || payload?.error !== undefined) {
    throw new ApiError(
      payload?.error?.code ?? "unexpected",
      payload?.error?.message ?? "Something went wrong.",
    );
  }

  if (payload?.data === undefined) {
    throw new ApiError("unexpected", "The server returned nothing.");
  }

  return payload.data;
}

/**
 * One page of the raw readings behind the chart. Called by the readings table
 * when it is shown and by nothing else - the explorer's own fetch is
 * unchanged, so a person who never opens the table never makes this request.
 * `from` and `to` are the chart's `range.from` / `range.to`, passed back
 * exactly.
 */
export async function fetchPointReadings(
  options: { pointId: string; from: string; to: string; page: number },
  signal?: AbortSignal,
): Promise<PointReadingsPage> {
  const params = new URLSearchParams();
  params.set("point", options.pointId);
  params.set("from", options.from);
  params.set("to", options.to);
  params.set("page", String(options.page));

  let response: Response;
  try {
    response = await fetch(`${BASE}/point-readings?${params.toString()}`, {
      signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("network", "Could not reach the server.");
  }

  const payload = (await response.json().catch(() => null)) as
    | { data?: PointReadingsPage; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || payload?.error !== undefined) {
    throw new ApiError(
      payload?.error?.code ?? "unexpected",
      payload?.error?.message ?? "Something went wrong.",
    );
  }

  if (payload?.data === undefined) {
    throw new ApiError("unexpected", "The server returned nothing.");
  }

  return payload.data;
}

/** What a CSV download came back with: the file, and the truth about it. */
export interface ReadingsCsvDownload {
  blob: Blob;
  filename: string;
  /** Readings in the range. */
  total: number;
  /** Rows in the file. Less than `total` only when the cap bit. */
  exported: number;
  cap: number;
  /** What the counts count: readings (one point), or timestamps - the rows of a multi-point file. */
  unit: "readings" | "timestamps";
}

/**
 * Every raw reading in the chart's range as a CSV file.
 *
 * A fetch rather than a plain link, because the response's headers are the
 * only place the server can say "500,000 of 612,000" - a link would save the
 * file and say nothing. The three counts are read off the headers and the
 * caller decides what to tell the person; the file is handed back as a Blob
 * for the caller to save. Nothing is requested until this is called.
 */
export async function downloadPointReadingsCsv(
  options: {
    pointId: string;
    from: string;
    to: string;
    /** The chart's other lines: with any, the file is a column per point aligned on timestamp. */
    compareIds?: readonly string[];
  },
  signal?: AbortSignal,
): Promise<ReadingsCsvDownload> {
  const params = new URLSearchParams();
  params.set("point", options.pointId);
  params.set("from", options.from);
  params.set("to", options.to);
  if (options.compareIds !== undefined && options.compareIds.length > 0) {
    params.set("compare", options.compareIds.join(","));
  }

  let response: Response;
  try {
    response = await fetch(`${BASE}/point-readings/csv?${params.toString()}`, {
      signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("network", "Could not reach the server.");
  }

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { error?: { code?: string; message?: string } }
      | null;
    throw new ApiError(
      payload?.error?.code ?? "unexpected",
      payload?.error?.message ?? "Something went wrong.",
    );
  }

  const count = (name: string): number => {
    const value = Number(response.headers.get(name));
    return Number.isFinite(value) && value >= 0 ? value : 0;
  };
  const disposition = response.headers.get("content-disposition") ?? "";
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "readings.csv";

  return {
    blob: await response.blob(),
    filename,
    total: count("X-PHB-Readings-Total"),
    exported: count("X-PHB-Readings-Exported"),
    cap: count("X-PHB-Readings-Cap"),
    unit: response.headers.get("X-PHB-Readings-Unit") === "timestamps" ? "timestamps" : "readings",
  };
}

/**
 * The sentence under the Download button when the cap bit, and nothing when
 * it did not. Says what is in the file, what is not, and the one thing that
 * gets the rest: a narrower range. Exported so the test can hold the wording.
 */
export function describeCappedExport(download: {
  total: number;
  exported: number;
  /** A multi-point file counts rows - one per timestamp - not readings. */
  unit?: "readings" | "timestamps";
}): string | null {
  if (download.exported >= download.total) return null;
  const cut = download.total - download.exported;
  if (download.unit === "timestamps") {
    return (
      `Exported the newest ${formatCount(download.exported)} of ${formatCount(download.total)} rows, one per timestamp. ` +
      `${formatCount(cut)} older row${cut === 1 ? " was" : "s were"} not included; ` +
      `narrow the range to export ${cut === 1 ? "it" : "them"}.`
    );
  }
  return (
    `Exported the newest ${formatCount(download.exported)} of ${formatCount(download.total)} readings. ` +
    `${formatCount(cut)} older reading${cut === 1 ? " was" : "s were"} not included; ` +
    `narrow the range to export ${cut === 1 ? "it" : "them"}.`
  );
}

/**
 * Is this sensor alive? Distinct-value count, NOT standard deviation.
 *
 * This was got wrong twice before it was got right, so the reasoning is here
 * rather than in a commit message. A threshold on sigma is unit-dependent -
 * "sigma below 0.5" means something different in degrees F, degrees C, percent
 * open and pascals - and it is untunable across buildings. It missed a sensor
 * frozen at 64.5 with sigma 0.08, because a stuck sensor has a LOW standard
 * deviation and so does a genuinely stable room.
 *
 * Distinct-value count is unit-independent. A live sensor sampling the physical
 * world produces many values whatever it measures; a dead one repeats a handful.
 * Live figures from this database: Temp1 gives 256 distinct across 286 readings
 * in 24 hours. A stuck sensor would give one or two.
 *
 * The thresholds are Grafana's, from panel 5 of the Point Explorer dashboard:
 * red below 4, amber 4 to 19, green from 20.
 */
export const DISTINCT_VALUES_AMBER = 4;
export const DISTINCT_VALUES_GREEN = 20;

export function distinctValuesTone(
  distinct: number,
  readings: number,
  /**
   * A boolean point has two values to be distinct between, so the numeric
   * thresholds would call every healthy one a stuck sensor. It is not judged
   * here at all. A string point is not judged either: nothing counts its
   * values yet, and a zero that means "not counted" must not read as red.
   */
  kind: ValueKind = "numeric",
): Tone {
  // No readings at all is not a stuck sensor, it is no evidence. Rendering it
  // red would be as wrong as rendering it green.
  if (readings === 0) return "neutral";
  if (kind !== "numeric") return "neutral";
  if (distinct >= DISTINCT_VALUES_GREEN) return "ok";
  if (distinct >= DISTINCT_VALUES_AMBER) return "warn";
  return "bad";
}

/** What the distinct-values tile says underneath the number. */
export function describeDistinctValues(
  distinct: number,
  readings: number,
  kind: ValueKind = "numeric",
): string {
  if (readings === 0) return "Nothing to judge in this window.";

  const of = `Across ${formatCount(readings)} readings.`;
  // The stuck-sensor sentences below are about a quantity that should wander.
  // A state should not, so a boolean or string point gets the denominator only.
  if (kind !== "numeric") return of;

  // The denominator is invisible from the tile, and the low cases prevent a real
  // misreading: a flat line is a stable room OR a dead sensor, and they look
  // identical. The healthy case gets the denominator and nothing else.
  if (distinct >= DISTINCT_VALUES_GREEN) return of;
  if (distinct >= DISTINCT_VALUES_AMBER) {
    return `${of} A sensor that has stopped responding repeats itself.`;
  }
  return `${of} Reads as a stuck sensor, not a stable room.`;
}

/**
 * What the readings/nulls tile says.
 *
 * The tile exists to keep two things apart that both look like "no data":
 * a row with no populated value column is a RECORD the station returned empty -
 * a sensor fault - and no row at all means we never collected. docs/08, *A null
 * reading is not a missing reading*. Analysis that merges them reports equipment
 * shutdowns that never happened.
 */
export function describeNullRecords(
  readings: number,
  nullRecords: number,
): string {
  // Nothing to say when every row has a value - the numbers already said it.
  if (readings === 0) return "Nothing collected in this window.";
  if (nullRecords === 0) return "";

  // The one real misreading here: a null row looks like a missing row and is not.
  return `${formatCount(nullRecords)} of ${formatCount(readings)} rows logged with no value — a sensor fault, not a missing row.`;
}

/**
 * The unit for an axis label, as its symbol, and the honest answer when there
 * is not one.
 *
 * `points_RoomT` is fahrenheit; `Temp1` to `Temp3` carry no unit at all. The
 * chart plots one point at a time, so two units can never share an axis here -
 * but the label still has to say which of the two situations it is in, because
 * an unlabelled axis reads as "no unit needed" rather than "unit unknown".
 */
export function axisLabel(unit: string | null): string {
  return unitSymbol(unit) ?? "no unit recorded";
}

/** A reading, at the precision the database rounds to, with the unit's symbol. */
export function formatValue(value: number | null, unit: string | null): string {
  if (value === null) return "—";
  return withUnit(value.toFixed(2), unit);
}


/**
 * The Settings tree (B7.2).
 *
 * No parameters and no polling. The hierarchy changes when somebody changes it,
 * which in B7.2 is never - the two dashboards poll because collection moves on
 * its own, and this does not.
 *
 * A 404 here is the expected answer for a BAS user without the module-admin
 * flag, not a bug. The page above would already have 404'd, so a 404 from this
 * fetch means the grant was revoked while the tab was open, and `basSettingsUi`
 * says exactly that rather than showing an empty tree.
 */
export async function fetchBasSettings(
  query = "",
  signal?: AbortSignal,
): Promise<BasSettingsTree> {
  let response: Response;
  try {
    // The filters travel as a query string and are applied in SQL. Nothing is
    // filtered in this file: a screen that fetched every station and hid most
    // of them would have shipped the rows it claimed to exclude.
    response = await fetch(`${BASE}/settings${query}`, {
      signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("network", "Could not reach the server.");
  }

  if (response.status === 404) {
    throw new ApiError(
      "no_access",
      "You no longer have access to Building Automation settings.",
    );
  }

  const payload = (await response.json().catch(() => null)) as
    | { data?: BasSettingsTree; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || payload?.error !== undefined) {
    throw new ApiError(
      payload?.error?.code ?? "unexpected",
      payload?.error?.message ?? "Something went wrong.",
    );
  }

  if (payload?.data === undefined) {
    throw new ApiError("unexpected", "The server returned nothing.");
  }

  return payload.data;
}

/**
 * One station's points, loaded when the station is expanded (B8.2).
 *
 * Not part of the tree fetch on purpose: 26 points today, 600 per project
 * later, and the tree is fetched on every keystroke of the search box. The
 * count on the station row does not depend on this call - the tree carries a
 * direct count - so the row is right whether or not anyone expands it.
 */
export async function fetchStationPoints(
  stationId: string,
  signal?: AbortSignal,
): Promise<StationPointsList> {
  let response: Response;
  try {
    response = await fetch(
      `${BASE}/settings/stations/${encodeURIComponent(stationId)}/points`,
      { signal, cache: "no-store" },
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("network", "Could not reach the server.");
  }

  if (response.status === 404) {
    // The station is gone, is not this employee's, or the grant is gone. One
    // answer for all three, by design - see station_not_found.
    throw new ApiError(
      "no_access",
      "That station is not available. It may have been removed, or you may no " +
        "longer have access to Building Automation settings.",
    );
  }

  const payload = (await response.json().catch(() => null)) as
    | { data?: StationPointsList; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || payload?.error !== undefined) {
    throw new ApiError(
      payload?.error?.code ?? "unexpected",
      payload?.error?.message ?? "Something went wrong.",
    );
  }

  if (payload?.data === undefined) {
    throw new ApiError("unexpected", "The server returned nothing.");
  }

  return payload.data;
}

/**
 * What the Points list says about a point that is not collected (B8.2, and
 * the reason column added the same day).
 *
 * The reason comes from bas_points.inactive_reason, written by the collector at
 * both places it deactivates a point and by a person otherwise. In plain words,
 * never the enum value: the person reading the row has no other way to look.
 * NULL still reads "reason not recorded", and nothing here derives a reason
 * from the point's name - that would be a second copy of the collector's rules.
 */
export const REASON_NOT_RECORDED = "reason not recorded";

/**
 * A total record, so adding a value to INACTIVE_REASONS without wording here
 * stops the build rather than rendering the enum.
 *
 * alarm_history is worded as what it is - building data waiting for a table -
 * and not as a system log, because filing it under the logs is how it would
 * never be revisited.
 */
export const INACTIVE_REASON_WORDS: Record<InactiveReason, string> = {
  niagara_system_log: "Niagara system log, not building data",
  alarm_history:
    "alarm history: real building data, excluded until it has a table of its own",
  reconfigured_cfg0: "retired half of a reconfigured _cfg0 pair",
  manual: "turned off by a person",
  no_longer_reported: "no longer reported by the station",
};

export function describeCollected(point: {
  collected: boolean;
  inactiveReason: InactiveReason | null;
}): {
  label: string;
  detail: string | null;
  tone: Tone;
} {
  if (point.collected) return { label: "Collected", detail: null, tone: "neutral" };
  // Neutral, not amber. Nine of the estate's 39 points are deliberately not
  // collected, and a list that turned amber on every station would be one
  // more alarm to learn to ignore. The completeness column is where a fault
  // shows. A point that is off with NO reason recorded is the one worth a
  // second look, and it is the one that reads differently.
  return {
    label: "Not collected",
    detail:
      point.inactiveReason === null
        ? REASON_NOT_RECORDED
        : INACTIVE_REASON_WORDS[point.inactiveReason],
    tone: "neutral",
  };
}

/**
 * A point's completeness as one word (B8.2), in the tones the Collection
 * Health card uses for the same states - see completenessTileTone.
 *
 * A point with no checkpoint row has never been passed by the collector at
 * all. For a collected point that is worth amber; for one that is not
 * collected it is the expected state and reads as nothing.
 */
export function describePointCompleteness(point: {
  collected: boolean;
  completeness: Completeness | null;
}): { label: string; tone: Tone } {
  if (point.completeness === null) {
    return point.collected
      ? { label: "Never collected", tone: "warn" }
      : { label: "\u2014", tone: "neutral" };
  }
  switch (point.completeness) {
    case "complete":
      return { label: "Complete", tone: "ok" };
    case "backfilling":
      return { label: "Backfilling", tone: "warn" };
    case "incomplete":
      return { label: "Incomplete", tone: "bad" };
    case "unknown":
      // Unknown is not green for a collected point. For one that is not
      // collected it is the only value it can hold, and colouring it would
      // say something about the point that is not true.
      return { label: "Not checked", tone: point.collected ? "warn" : "neutral" };
  }
}

/**
 * How one station's reach reads on screen, and in what tone.
 *
 * A plain function so `tests/bas-settings.test.ts` can prove it without a DOM -
 * the same reason every other rule in this file lives here rather than in the
 * component.
 *
 * `unconfigured` is amber and never green. It is a station that says its history
 * arrives through another station without saying which, which is what a JACE
 * linked in Workbench and never labelled here looks like. It may well be
 * collecting; nobody has said how. Rendering that as settled is the silent gap
 * this module keeps paying for.
 */
export function describeReach(station: {
  reach: string;
  baseUrl: string | null;
  parentStationName: string | null;
}): { label: string; detail: string; tone: Tone } {
  switch (station.reach) {
    case "direct":
      return {
        label: "Direct",
        detail: station.baseUrl ?? "no address recorded",
        tone: station.baseUrl === null ? "warn" : "ok",
      };
    case "via_parent":
      return {
        label: "Via parent",
        detail: `history imported by ${station.parentStationName ?? "?"}`,
        tone: "ok",
      };
    default:
      return {
        label: "Discovered, unassigned",
        detail: "no parent station recorded - nobody has said how this is reached",
        tone: "warn",
      };
  }
}

/**
 * A station's own last collector pass, in a few words (2026-11-20).
 *
 * Its OWN: a via-parent station has run rows of its own since the collector
 * reads it through its parent, and the parent's "ok" says nothing about
 * whether this station's folder was there. `running` is a pass still open -
 * or one that died open, which is how 6-19 November looked; the time beside
 * it is when it started.
 */
export function describeStationPass(
  lastPass: { status: string; at: string } | null,
): { label: string; tone: Tone } {
  if (lastPass === null) return { label: "no pass recorded", tone: "warn" };
  const tone: Tone =
    lastPass.status === "ok"
      ? "ok"
      : lastPass.status === "partial" || lastPass.status === "running"
        ? "warn"
        : "bad";
  return { label: `last pass ${lastPass.status} ${formatTimestamp(lastPass.at)}`, tone };
}

/**
 * The JACE picker's options: tree order as the service sent it, each
 * via-parent station indented under its parent, its own last pass beside it
 * in the open list (2026-11-20). One builder for Collection Health and Point
 * Explorer, so the two pickers cannot disagree about the tree.
 */
export function stationPickerOptions(
  stations: ReadonlyArray<{
    stationId: string;
    name: string;
    depth: number;
    lastPass: { status: string; at: string } | null;
  }>,
): Array<{ value: string; label: string; indent: number; hint: string }> {
  return stations.map((row) => ({
    value: row.stationId,
    label: row.name,
    indent: row.depth,
    hint: describeStationPass(row.lastPass).label,
  }));
}

/**
 * What stands where the login block would be on a station that is not
 * connected to directly (2026-11-20).
 *
 * A via-parent station is collected by reading its folder in its parent's
 * oBIX history space, on the PARENT's connection - its address, login and
 * certificate pin (phb-bas, collector/targets.py). It has no login of its
 * own to set, and "No Niagara login stored / Set login" on its card told
 * people to go and find one. An unassigned station - via parent with no
 * parent chosen - is not collected at all; the collector reports it as
 * MISCONFIGURED on every pass, and this says what fixes it.
 */
export function describeThroughParent(station: {
  reach: string;
  parentStationName: string | null;
}): { label: string; tone: Tone } {
  if (station.reach === "via_parent" && station.parentStationName !== null) {
    return {
      label: `Collected through ${station.parentStationName} - its login and certificate are used; this station has none of its own.`,
      tone: "ok",
    };
  }
  return {
    label:
      "Not collected - no parent chosen. Edit it and choose the station that imports its history.",
    tone: "warn",
  };
}


/**
 * The Settings write API (B7.3).
 *
 * One helper, because all five routes answer with the same envelope and the
 * same status vocabulary. The interesting statuses are 409 (a name collision,
 * or something that still has children under it) and 422 (validation) - both
 * carry a message written for the person on the screen, so the component shows
 * `error.message` rather than composing its own.
 *
 * A 404 from any of these is the module-admin grant having gone away mid-session,
 * not a missing row: the row ids came from the tree this page just loaded.
 */
async function settingsWrite<T>(
  path: string,
  init: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/settings${path}`, {
      ...init,
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("network", "Could not reach the server.");
  }

  if (response.status === 404) {
    throw new ApiError(
      "no_access",
      "You no longer have access to Building Automation settings.",
    );
  }

  const payload = (await response.json().catch(() => null)) as
    | { data?: T; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || payload?.error !== undefined) {
    throw new ApiError(
      payload?.error?.code ?? "unexpected",
      payload?.error?.message ?? "Something went wrong.",
    );
  }

  return payload?.data as T;
}

export const createProject = (body: {
  orgId: string;
  name: string;
  notes?: string | null;
}) =>
  settingsWrite<{ projectId: string }>("/projects", {
    method: "POST",
    body: JSON.stringify(body),
  });

export const updateProject = (
  projectId: string,
  body: { name?: string; notes?: string | null },
) =>
  settingsWrite<{ changed: boolean }>(
    `/projects/${encodeURIComponent(projectId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
  );

export const deleteProject = (projectId: string) =>
  settingsWrite<{ deleted: boolean }>(
    `/projects/${encodeURIComponent(projectId)}`,
    { method: "DELETE" },
  );

export const createBuilding = (body: {
  projectId: string;
  name: string;
  timezone: string;
  address?: string | null;
}) =>
  settingsWrite<{ siteId: string }>("/buildings", {
    method: "POST",
    body: JSON.stringify(body),
  });

export const updateBuilding = (
  siteId: string,
  body: { name?: string; timezone?: string; address?: string | null },
) =>
  settingsWrite<{ changed: boolean }>(
    `/buildings/${encodeURIComponent(siteId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
  );

export const deleteBuilding = (siteId: string) =>
  settingsWrite<{ deleted: boolean }>(
    `/buildings/${encodeURIComponent(siteId)}`,
    { method: "DELETE" },
  );

/** The building's occupied hours, the whole week at once (Reports, Phase 2). */
export const setBuildingOccupancy = (siteId: string, days: Array<{ weekday: number; start: string; end: string }>) =>
  settingsWrite<{ days: Array<{ weekday: number; start: string; end: string }> }>(
    `/buildings/${encodeURIComponent(siteId)}/occupancy`,
    { method: "PUT", body: JSON.stringify({ days }) },
  );

/**
 * Timezones offered in the building form.
 *
 * A convenience list, NOT the validation. The server checks against
 * `pg_timezone_names`, so a zone missing from here is still accepted if typed -
 * which is why the control is an input with a datalist rather than a select
 * that can only offer these six. Hardcoding a closed list would be a second
 * source of truth that goes stale the first time PH+B works outside these
 * zones.
 */
export const COMMON_TIMEZONES: readonly string[] = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "UTC",
];


// --------------------------------------------------------- stations (B7.4)

export interface StationPayload {
  siteId?: string;
  niagaraStationName?: string;
  displayName?: string | null;
  connectionMode?: "direct" | "via_parent";
  baseUrl?: string | null;
  parentStationId?: string | null;
  tlsSha256?: string | null;
  isActive?: boolean;
  /** Update only. */
  assumedCapacity?: number;
}

export const createStation = (body: StationPayload) =>
  settingsWrite<{ stationId: string }>("/stations", {
    method: "POST",
    body: JSON.stringify(body),
  });

export const updateStation = (stationId: string, body: StationPayload) =>
  settingsWrite<{ changed: boolean }>(
    `/stations/${encodeURIComponent(stationId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
  );

export const deleteStation = (stationId: string) =>
  settingsWrite<{ deleted: boolean }>(
    `/stations/${encodeURIComponent(stationId)}`,
    { method: "DELETE" },
  );

/**
 * Show or hide a point on the browsing screens (B8.3). Never touches
 * collection: the payload has one field and it is not `isActive`.
 */
export const updatePointVisibility = (pointId: string, visible: boolean) =>
  settingsWrite<{ changed: boolean }>(
    `/points/${encodeURIComponent(pointId)}`,
    { method: "PATCH", body: JSON.stringify({ visible }) },
  );

/**
 * Hide or show a selection (2026-11-20). All or nothing; never collection.
 * Hidden: still collected and in every data-loss figure, out of the browsing
 * screens, reports, Analyze and the stuck-value check.
 */
export const bulkSetPointVisibility = (pointIds: string[], visible: boolean) =>
  settingsWrite<{ points: number; changed: number; unchanged: number }>(
    "/points/bulk-visibility",
    { method: "POST", body: JSON.stringify({ pointIds, visible }) },
  );

/** What Hide / Show on a selection means, for its confirmation. */
export function describeBulkVisibilityPlan(count: number, visible: boolean): string {
  const noun = count === 1 ? "point" : "points";
  return visible
    ? `Show ${count} ${noun}? ${count === 1 ? "It returns" : "They return"} to the browsing screens, reports, Analyze and the stuck-value check.`
    : `Hide ${count} ${noun}? ${count === 1 ? "It keeps" : "They keep"} being collected and still ${count === 1 ? "counts" : "count"} in every data-loss figure, but ${count === 1 ? "leaves" : "leave"} the browsing screens, reports, Analyze and the stuck-value check. For copies that log one value, such as a JACE's local copy of a station collected on its own.`;
}

/** What Hide / Show did. */
export function describeBulkVisibilityResult(
  result: { points: number; changed: number; unchanged: number },
  visible: boolean,
): string {
  const verb = visible ? "Shown" : "Hidden";
  const already = result.unchanged > 0 ? ` (${result.unchanged} already ${visible ? "shown" : "hidden"})` : "";
  return `${verb}: ${result.changed} of ${result.points} ${result.points === 1 ? "point" : "points"}${already}.`;
}

/**
 * Set, change or clear what a person calls a point (B8.4). `null` clears it
 * and the screens fall back to Niagara's name. The server trims and turns a
 * blank into null, and answers with the label it stored, which is what the
 * row should show afterwards. Same path as the visibility change, one field
 * per request, and never the oBIX key.
 */
export const updatePointLabel = (pointId: string, label: string | null) =>
  settingsWrite<{ changed: boolean; label: string | null }>(
    `/points/${encodeURIComponent(pointId)}`,
    { method: "PATCH", body: JSON.stringify({ label }) },
  );

// ---------------------------------------------------------------------------
// Roles and equipment (B8.5)
// ---------------------------------------------------------------------------

/**
 * One point's role, through the same strict one-field PATCH. `null` clears
 * it back to "nobody has looked".
 */
export const updatePointRole = (pointId: string, role: string | null) =>
  settingsWrite<{ changed: boolean; role: string | null; roleName: string | null }>(
    `/points/${encodeURIComponent(pointId)}`,
    { method: "PATCH", body: JSON.stringify({ role }) },
  );

/** One point's equipment. `null` detaches it. */
export const updatePointEquipment = (pointId: string, equipmentId: string | null) =>
  settingsWrite<{ changed: boolean; equipmentId: string | null; equipmentName: string | null }>(
    `/points/${encodeURIComponent(pointId)}`,
    { method: "PATCH", body: JSON.stringify({ equipmentId }) },
  );

/**
 * Role and/or equipment on a selection, all or nothing. A key present with
 * null clears; a key absent leaves the field alone. Also how ONE suggestion
 * is accepted - a selection of one, both halves in one request - because
 * that is one human action.
 */
export const bulkClassifyPoints = (body: {
  pointIds: string[];
  role?: string | null;
  equipmentId?: string | null;
}) =>
  settingsWrite<BulkClassifyResult>("/points/bulk", {
    method: "POST",
    body: JSON.stringify(body),
  });

/**
 * "Apply all high-confidence suggestions", confirmed (2026-11-19): the
 * selection only. The server recomputes every suggestion and applies it in
 * one transaction, or refuses the whole selection.
 */
export const applyHighConfidenceSuggestions = (stationId: string, pointIds: string[]) =>
  settingsWrite<ApplySuggestionsResult>(
    `/stations/${encodeURIComponent(stationId)}/suggestions/apply`,
    { method: "POST", body: JSON.stringify({ pointIds }) },
  );

/**
 * "Create N pieces of equipment from name prefixes", confirmed (2026-11-19):
 * the kept rows by key, with the name and type a person settled on.
 */
export const createEquipmentFromNames = (
  stationId: string,
  rows: Array<{ key: string; name: string; equipType?: string | null }>,
) =>
  settingsWrite<EquipmentFromNamesResult>(
    `/stations/${encodeURIComponent(stationId)}/equipment-from-names`,
    { method: "POST", body: JSON.stringify({ rows }) },
  );

/**
 * Renamed histories (2026-12-02): the proposed pairs on one station, what a
 * merge of one would do (writes nothing), the merge itself, and "Not the
 * same point". The server re-checks every pair against the rule; these send
 * ids and nothing else.
 */
export const fetchRenamedPoints = (stationId: string, signal?: AbortSignal) =>
  settingsRead<RenamedPairList>(`/stations/${encodeURIComponent(stationId)}/renamed`, signal);

export const previewRenamedMerge = (stationId: string, oldPointId: string, newPointId: string) =>
  settingsRead<RenameMergePreview>(
    `/stations/${encodeURIComponent(stationId)}/renamed/preview?old=${encodeURIComponent(oldPointId)}&new=${encodeURIComponent(newPointId)}`,
  );

export const mergeRenamedPoints = (stationId: string, oldPointId: string, newPointId: string) =>
  settingsWrite<RenameMergeResult>(`/stations/${encodeURIComponent(stationId)}/renamed/merge`, {
    method: "POST",
    body: JSON.stringify({ oldPointId, newPointId }),
  });

export const dismissRenamedPoints = (stationId: string, oldPointId: string, newPointId: string) =>
  settingsWrite<RenameDismissResult>(`/stations/${encodeURIComponent(stationId)}/renamed/dismiss`, {
    method: "POST",
    body: JSON.stringify({ oldPointId, newPointId }),
  });

/**
 * "Run assignment now" (2026-11-19): the scheduler's automatic assignment
 * pass for one station. No body - the service decides everything.
 */
export const runAssignmentNow = (stationId: string) =>
  settingsWrite<StationAssignment>(
    `/stations/${encodeURIComponent(stationId)}/auto-assign`,
    { method: "POST" },
  );

export const createEquipment = (body: {
  siteId: string;
  name: string;
  equipType: string;
  parentEquipmentId?: string | null;
  notes?: string | null;
}) =>
  settingsWrite<{ equipmentId: string }>("/equipment", {
    method: "POST",
    body: JSON.stringify(body),
  });

export const updateEquipment = (
  equipmentId: string,
  body: {
    name?: string;
    equipType?: string;
    parentEquipmentId?: string | null;
    notes?: string | null;
  },
) =>
  settingsWrite<{ changed: boolean }>(`/equipment/${encodeURIComponent(equipmentId)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });

export const deleteEquipment = (equipmentId: string) =>
  settingsWrite<{ deleted: boolean }>(`/equipment/${encodeURIComponent(equipmentId)}`, {
    method: "DELETE",
  });

/** A settings GET, with the same three answers fetchStationPoints gives. */
async function settingsRead<T>(path: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/settings${path}`, { signal, cache: "no-store" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("network", "Could not reach the server.");
  }
  if (response.status === 404) {
    throw new ApiError(
      "no_access",
      "That is not available. It may have been removed, or you may no longer " +
        "have access to Building Automation settings.",
    );
  }
  const payload = (await response.json().catch(() => null)) as
    | { data?: T; error?: { code?: string; message?: string } }
    | null;
  if (!response.ok || payload?.error !== undefined) {
    throw new ApiError(
      payload?.error?.code ?? "unexpected",
      payload?.error?.message ?? "Something went wrong.",
    );
  }
  if (payload?.data === undefined) {
    throw new ApiError("unexpected", "The server returned nothing.");
  }
  return payload.data;
}

export const fetchBuildingEquipment = (siteId: string, signal?: AbortSignal) =>
  settingsRead<BuildingEquipmentList>(
    `/buildings/${encodeURIComponent(siteId)}/equipment`,
    signal,
  );

/**
 * The vocabularies, fetched once per page load and shared by every Points
 * list on the screen: 91 roles and 25 types that change only on a seed. A
 * failed fetch is forgotten so the next list can try again.
 */
let vocabulariesPromise: Promise<BasVocabularies> | null = null;

export function fetchVocabularies(): Promise<BasVocabularies> {
  if (vocabulariesPromise === null) {
    vocabulariesPromise = settingsRead<BasVocabularies>("/vocabularies").catch((error) => {
      vocabulariesPromise = null;
      throw error;
    });
  }
  return vocabulariesPromise;
}

/**
 * The one line beside the role picker. Short, because the quiet-UI rule
 * says a sentence stays only if it stops a NUMBER being misread - and this
 * one does: the setpoint and command/status pairings, the unclassified
 * count, the value-plausibility check (which judges a measured quantity by
 * the threshold for its kind, and judges nothing with no role) and the
 * Analyze catalogue all judge a point by its role.
 */
export const ROLE_RIPPLE_NOTE =
  "A role is not a label: the checks judge a point by what its role says it measures, so a wrong role is judged by the wrong rule.";

/** "Zone Temperature · VAV-3 (new)", "Zone Temperature", or "VAV-3". */
export function describeSuggestion(suggestion: PointSuggestion): string {
  const parts: string[] = [];
  if (suggestion.roleName !== null || suggestion.role !== null) {
    parts.push(suggestion.roleName ?? suggestion.role ?? "");
  }
  if (suggestion.equipmentName !== null) {
    parts.push(
      suggestion.equipmentId === null
        ? `${suggestion.equipmentName} (new)`
        : suggestion.equipmentName,
    );
  }
  return parts.join(" · ");
}

/**
 * What a bulk change did, in one sentence, from the server's counts rather
 * than from the selection: "Changed the role on 10 points." / "Attached 16
 * points to equipment; 2 already were." / "No point needed changing."
 */
export function describeBulkResult(result: BulkClassifyResult): string {
  const noun = (n: number) => (n === 1 ? "point" : "points");
  const parts: string[] = [];
  if (result.roleChanged > 0) {
    parts.push(`changed the role on ${result.roleChanged} ${noun(result.roleChanged)}`);
  }
  if (result.equipmentChanged > 0) {
    parts.push(
      `changed the equipment on ${result.equipmentChanged} ${noun(result.equipmentChanged)}`,
    );
  }
  if (parts.length === 0) {
    return `No point needed changing: all ${result.points} already held ${
      result.points === 1 ? "that value" : "those values"
    }.`;
  }
  const sentence = parts.join(" and ");
  const unchanged =
    result.unchanged > 0
      ? ` ${result.unchanged} ${noun(result.unchanged)} already held ${
          result.unchanged === 1 ? "it" : "them"
        }.`
      : "";
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.${unchanged}`;
}

/** What "Apply all high-confidence suggestions" did, from the server's counts. */
export function describeApplySuggestionsResult(result: ApplySuggestionsResult): string {
  const base = describeBulkResult(result);
  if (result.equipmentCreated === 0) return base;
  return `${base} Created ${result.equipmentCreated} piece${
    result.equipmentCreated === 1 ? "" : "s"
  } of equipment.`;
}

/** What "Run assignment now" did, from the server's counts (2026-11-19). */
export function describeAssignmentResult(result: StationAssignment): string {
  const points = (n: number) => `${n} point${n === 1 ? "" : "s"}`;
  const open =
    result.needDecision === 0
      ? "Nothing needs a decision."
      : `${points(result.needDecision)} ${result.needDecision === 1 ? "needs" : "need"} a decision.`;
  const copies = describeDuplicateCounts(result.duplicatesHidden ?? 0, result.duplicatesShown ?? 0);
  const tail = copies === null ? open : `${copies} ${open}`;
  if (result.outcome !== "assigned") {
    return result.outcome === "nothing_to_assign"
      ? `Nothing to assign: every collected point has a role and equipment, or was set by a person. ${tail}`
      : `Nothing new to assign: no high-confidence suggestion for the ${points(result.candidates)} left. ${tail}`;
  }
  const parts = [`Gave a role to ${points(result.roleAssigned)}`, `attached ${points(result.equipmentAttached)} to equipment`];
  if (result.equipmentCreated.length > 0) {
    parts.push(
      `created ${result.equipmentCreated.length} piece${result.equipmentCreated.length === 1 ? "" : "s"} of equipment`,
    );
  }
  return `${parts.join(", ")}. ${tail}`;
}

/**
 * What the duplicate step did on a press of "Run assignment now"
 * (2026-11-23), or null when it changed nothing - silence, not "0 hidden".
 */
export function describeDuplicateCounts(hidden: number, shown: number): string | null {
  const parts: string[] = [];
  if (hidden > 0) parts.push(`Hid ${hidden} dead duplicate cop${hidden === 1 ? "y" : "ies"}`);
  if (shown > 0) parts.push(`${parts.length > 0 ? "showed" : "Showed"} ${shown} former cop${shown === 1 ? "y" : "ies"} again, because ${shown === 1 ? "it varies" : "they vary"}`);
  return parts.length === 0 ? null : `${parts.join("; ")}.`;
}

/** The station row's line on Settings -> General: "12 auto-assigned · 3 need a decision". */
export function describeAssignmentCounts(station: { autoAssigned: number; needDecision: number }): string {
  return (
    `${station.autoAssigned} auto-assigned · ` +
    (station.needDecision === 1 ? "1 needs a decision" : `${station.needDecision} need a decision`)
  );
}

/**
 * The station row's count of dead copies the platform hid (2026-11-23):
 * "9 hidden as duplicate copies". Drawn only when there is one.
 */
export function describeHiddenDuplicates(count: number): string {
  return count === 1 ? "1 hidden as a duplicate copy" : `${count} hidden as duplicate copies`;
}

/** A Settings row's note on a hidden copy: "copy of CEI_AHU_7/DA_SAP". */
export function describeCopyOf(live: { stationName: string; name: string }): string {
  return `copy of ${live.stationName}/${live.name}`;
}

/**
 * Point Explorer's note on a dead copy the platform hid (2026-11-23), up to
 * the link: "Hidden automatically: reads a constant 0 °F; the live reading
 * is". The value is the one the duplicate test judged it by, with the unit
 * symbol; "almost always" when 99% or more of its readings are that value
 * rather than all of them.
 */
export function describeHiddenDuplicateNote(note: {
  value: string | null;
  unit: string | null;
  constant: boolean;
  share: number | null;
}): string {
  if (note.value === null) return "Hidden automatically as a duplicate copy; the live reading is";
  const numeric = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(note.value);
  const shown = numeric ? withUnit(note.value, note.unit) : note.value;
  if (note.constant) return `Hidden automatically: reads a constant ${shown}; the live reading is`;
  const share = note.share === null ? "" : ` (${(Math.floor(note.share * 1000) / 10).toString()}% of its readings)`;
  return `Hidden automatically: reads ${shown} almost all the time${share}; the live reading is`;
}

/** What "Create N pieces of equipment from name prefixes" did, from the server's counts. */
export function describeEquipmentFromNamesResult(result: EquipmentFromNamesResult): string {
  const noun = (n: number) => (n === 1 ? "point" : "points");
  const parts = [
    `Created ${result.created} piece${result.created === 1 ? "" : "s"} of equipment`,
  ];
  if (result.matched > 0) parts.push(`used ${result.matched} that already existed`);
  const sentence = `${parts.join(" and ")}, and attached ${result.pointsAttached} ${noun(result.pointsAttached)}.`;
  return result.pointsUnchanged > 0
    ? `${sentence} ${result.pointsUnchanged} ${noun(result.pointsUnchanged)} had been given equipment since the preview and ${
        result.pointsUnchanged === 1 ? "was" : "were"
      } left as ${result.pointsUnchanged === 1 ? "it was" : "they were"}.`
    : sentence;
}

/**
 * Replace the stored Niagara login.
 *
 * The password leaves the browser once and is never sent back. There is no
 * matching read function in this file, because there is no route to call: the
 * settings tree carries the username, whether a password is set, and when - and
 * nothing else exists to fetch.
 */
export const setStationCredential = (
  stationId: string,
  body: { username: string; password: string },
) =>
  settingsWrite<{ passwordSet: true }>(
    `/stations/${encodeURIComponent(stationId)}/credential`,
    { method: "PUT", body: JSON.stringify(body) },
  );

export const clearStationCredential = (stationId: string) =>
  settingsWrite<{ cleared: boolean }>(
    `/stations/${encodeURIComponent(stationId)}/credential`,
    { method: "DELETE" },
  );

/**
 * THE SENTENCE a station with no login stored shows on its card.
 *
 * The collector prints the identical sentence (phb-bas,
 * collector/targets.py, AWAITING_LOGIN) when it skips that station on a pass,
 * and its test reads THIS file and fails if the two drift. A person who reads
 * it in Settings on Friday and in the collector log on Monday should
 * recognise one state, not wonder whether two different things are wrong.
 */
export const AWAITING_LOGIN =
  "No login stored - this station will not be collected until one is set.";

/**
 * What a station's login situation means, if it means anything.
 *
 * `null` when there is nothing to say: the login is set, or the station is
 * reached through its parent and holds no login of its own.
 *
 * Two stations with no login stored are NOT the same state, and the tone says
 * so. One has never had a successful collector run - somebody registered it
 * and has not entered the password yet, which is the normal order of doing
 * things. That is amber, the same category as an unclassified point: a
 * visible backlog rather than a fault. Three stations registered on a Friday
 * afternoon must not read as three failures all weekend, because that is how
 * people learn to ignore red, and this is the one system where ignoring red
 * destroys data. The other WAS collecting and now cannot be. That is red.
 */
export function describeLogin(station: {
  reach: string;
  credential: unknown | null;
  activity: { everCollected: boolean };
}): { label: string; tone: Tone } | null {
  if (station.reach !== "direct" || station.credential !== null) return null;
  if (!station.activity.everCollected) {
    return { label: AWAITING_LOGIN, tone: "warn" };
  }
  return {
    label:
      "Login removed - this station was collecting and now cannot be. Set one to resume.",
    tone: "bad",
  };
}

/**
 * How a station's collection history reads on screen.
 *
 * This is what stands in for a "test connection" button. It is derived from
 * bas_ingest_runs and bas_sync_checkpoints - things the collector already
 * wrote - so it is equally true from a laptop on the building network and from
 * Azure, which cannot reach a JACE at all and never will.
 *
 * The newest RECORD is the headline, not the newest run: a run that completed
 * successfully while collecting nothing is not the same as data arriving, and
 * the difference is precisely the failure this module keeps finding late.
 */
export function describeActivity(activity: {
  lastRunAt: string | null;
  lastRunStatus: string | null;
  newestRecordAt: string | null;
}): { label: string; tone: Tone } {
  if (activity.newestRecordAt === null && activity.lastRunAt === null) {
    return { label: "Never collected", tone: "neutral" };
  }

  if (activity.newestRecordAt === null) {
    return {
      label: `Runs recorded, no data yet (last run ${activity.lastRunStatus ?? "unknown"})`,
      tone: "warn",
    };
  }

  const age = Date.now() - new Date(activity.newestRecordAt).getTime();
  const hours = age / 3_600_000;

  // The station keeps roughly 42 hours of history and then overwrites it. Past
  // that, whatever was not collected is gone - so the threshold is the roll
  // horizon and not a round number.
  if (hours > 42) {
    return {
      label: `Newest record ${formatTimestamp(activity.newestRecordAt)} - past the roll horizon`,
      tone: "bad",
    };
  }
  if (hours > 2) {
    return {
      label: `Newest record ${formatTimestamp(activity.newestRecordAt)}`,
      tone: "warn",
    };
  }
  return {
    label: `Collecting - newest record ${formatTimestamp(activity.newestRecordAt)}`,
    tone: "ok",
  };
}

// ---------------------------------------------------------------------------
// B8.3 - hidden points, and points the station stopped reporting
// ---------------------------------------------------------------------------

/**
 * The per-point table draws visible points only. A function rather than an
 * inline filter so the rule - hidden leaves the TABLE and never a total - can
 * be asserted without a DOM: the tiles read `health.totals`, which the service
 * computed over every active point, and this is the only place the list narrows.
 */
export function splitHiddenPoints<T extends { visible: boolean }>(
  points: readonly T[],
): { listed: T[]; hidden: T[] } {
  return {
    listed: points.filter((point) => point.visible),
    hidden: points.filter((point) => !point.visible),
  };
}

/** The line under the table when it is not drawing everything. Null when it is. */
export function describeHiddenFromTable(hidden: number): string | null {
  if (hidden <= 0) return null;
  return (
    `${formatCount(hidden)} hidden ${hidden === 1 ? "point is" : "points are"} not listed. ` +
    `Hidden points are still collected and still counted in every figure above; show ` +
    `${hidden === 1 ? "it" : "them"} again under Settings → Points.`
  );
}

/**
 * Points the collector turned off because the station stopped reporting them.
 *
 * Not "at risk": nothing is lagging a horizon, the history is gone from the
 * station, and no collector action fixes it. Not nothing either - amber from
 * one, because a deleted trend, a dropped device and a renamed history all look
 * exactly like this and only a person in Workbench can say which. Never the ok
 * tone above zero.
 */
export function vanishedTone(count: number): Tone {
  return count > 0 ? "warn" : "ok";
}

export function describeVanished(count: number, suffix: string): string {
  if (count === 0) {
    return (
      `No point has vanished from its station${suffix}. ` +
      `Every point that is not collected was turned off deliberately.`
    );
  }
  const one = count === 1;
  return (
    `${formatCount(count)} ${one ? "point is" : "points are"} no longer reported by ` +
    `${one ? "its station" : "their stations"}${suffix}. The collector turned ${one ? "it" : "them"} ` +
    `off and cannot tell why: a deleted trend, a dropped device or a renamed history all ` +
    `look like this. Check in Workbench.`
  );
}

// ---------------------------------------------------------------------------
// Value plausibility (2026-09-28) - values that have stopped changing
// ---------------------------------------------------------------------------

/**
 * Amber from one flagged point, never red: a flag is "this looks wrong, go
 * and look", and a human or a technician confirms it. Red is for data that is
 * being destroyed. Never the ok tone above zero.
 */
export function stuckTone(count: number): Tone {
  return count > 0 ? "warn" : "ok";
}

/**
 * A total record, so a reason added to NotCheckedReason without wording here
 * stops the build. "Role not set" is the wording the brief asked for, exactly:
 * a point with no role is not guessed at, and the screen says so.
 */
export const NOT_CHECKED_WORDS: Record<NotCheckedReason, string> = {
  not_collected: "not collected",
  hidden: "hidden in Settings",
  no_role: "role not set",
  setpoint: "setpoint",
  state: "status or command point",
  state_type: "state point",
  no_threshold: "no threshold for this kind of measurement",
};

/**
 * The sentence at the top of the card. At zero it says how many points were
 * judged, so an empty card can be told apart from a check that judged nothing
 * - "0 stuck of 0 checked" is not reassurance.
 */
export function describeStuck(summary: PlausibilitySummary, suffix: string): string {
  const flat = summary.flat.length;
  const checked = summary.checked;
  if (checked === 0) {
    return (
      `No point${suffix} was checked. A point is judged only when its role names a ` +
      `measured quantity; set roles under Settings → Points.`
    );
  }
  if (flat === 0) {
    return (
      `Every checked point${suffix} is still changing value - ${formatCount(checked)} ` +
      `${checked === 1 ? "point" : "points"} judged.`
    );
  }
  return (
    `${formatCount(flat)} of ${formatCount(checked)} checked ${checked === 1 ? "point" : "points"}${suffix} ` +
    `${flat === 1 ? "has" : "have"} held one value past the threshold for ${flat === 1 ? "its" : "their"} ` +
    `kind of measurement. This looks wrong and is not confirmed: go and look at the sensor.`
  );
}

/**
 * What a stuck-value finding suggests when the value is a COPY (2026-11-20).
 *
 * On CEI_JCI_N2 the AHU_7/* histories are the JACE's local copies of
 * CEI_AHU_7's points and log 0 for ever; the real data is collected on
 * CEI_AHU_7 itself. Such a point is flat by construction, and hiding it is
 * the fix - it keeps being collected and leaves reports, Analyze and this
 * check. A real sensor that has stopped is not fixed by hiding it, and the
 * sentence says so, because hiding is the easy way to make the card go away.
 */
export const STUCK_HIDE_SUGGESTION =
  "If this is a copy that only ever logs one value - a JACE's local copy of a history " +
  "collected on its own station - hide it in Settings → Points: it keeps being collected and " +
  "leaves reports, Analyze and this check. If it is a real sensor, go and look at it; hiding " +
  "it takes it out of every report.";

/** "Not checked: 4 with no role, 2 setpoints, 3 status or command points." Null when everything was. */
export function describeNotChecked(summary: PlausibilitySummary): string | null {
  const parts: string[] = [];
  const n = summary.notChecked;
  // Said, never folded away: hiding a point takes it out of this check
  // (2026-11-20), and a check that quietly judged fewer points would read
  // as more reassurance than it is.
  if (n.hidden > 0) parts.push(`${n.hidden} hidden in Settings`);
  if (n.no_role > 0) parts.push(`${n.no_role} with no role`);
  if (n.setpoint > 0) parts.push(`${n.setpoint} ${n.setpoint === 1 ? "setpoint" : "setpoints"}`);
  if (n.state > 0) {
    parts.push(`${n.state} status or command ${n.state === 1 ? "point" : "points"}`);
  }
  if (n.state_type > 0) {
    parts.push(`${n.state_type} state ${n.state_type === 1 ? "point" : "points"} (true/false or text values)`);
  }
  if (n.no_threshold > 0) {
    parts.push(`${n.no_threshold} with no threshold for ${n.no_threshold === 1 ? "its" : "their"} kind`);
  }
  if (summary.tooFewReadings > 0) {
    parts.push(
      `${summary.tooFewReadings} with too few readings to judge (under ${MIN_READINGS})`,
    );
  }
  if (parts.length === 0) return null;
  return `Not judged: ${parts.join(", ")}.`;
}

/**
 * The thresholds, on the screen rather than buried. Grouped by hours so the
 * line reads as four rules rather than fifteen numbers.
 */
export function describeThresholds(): string {
  const byHours = new Map<number, string[]>();
  for (const t of PLAUSIBILITY_THRESHOLDS) {
    const list = byHours.get(t.hours) ?? [];
    list.push(t.measurement);
    byHours.set(t.hours, list);
  }
  const groups = [...byHours.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([hours, kinds]) => `${kinds.join(", ")}: ${formatHours(hours)}`);
  return (
    `Flat for at least - ${groups.join(" · ")} - with at least ${MIN_READINGS} readings. ` +
    `Setpoints, status and command points, points with no role, and hidden points are not judged.`
  );
}

/** A reading's value with its unit, or "no value" for a record the station logged empty. */
export function formatReadingValue(value: ReadingValue | null, unit: string | null): string {
  if (value === null) return "—";
  if (value.num !== null) return formatValue(value.num, unit);
  if (value.bool !== null) return value.bool ? "true" : "false";
  if (value.str !== null) return value.str;
  return "no value";
}

/**
 * "35.0 days" or, when the search for a different value ran out of lookback,
 * "at least 90.0 days" - a floor is not a measurement and must not read as
 * one.
 */
export function formatFlatSpan(p: PointPlausibility): string {
  if (p.flatHours === null) return "—";
  return p.lookbackExhausted ? `at least ${formatHours(p.flatHours)}` : formatHours(p.flatHours);
}

/**
 * "last different 76.10 fahrenheit at Aug 24 09:00", or the honest
 * alternatives: never, in the readings held; or nothing different inside the
 * lookback.
 */
export function describeLastDifferent(p: PointPlausibility, unit: string | null): string {
  if (p.lastDifferentAt !== null) {
    return `last different ${formatReadingValue(p.lastDifferentValue, unit)} at ${formatTimestamp(p.lastDifferentAt)}`;
  }
  if (p.lookbackExhausted) {
    return `no different value in the last ${LOOKBACK_DAYS} days of readings`;
  }
  return `never different in the ${formatCount(p.readings ?? 0)} readings held`;
}

/**
 * The Points list cell: one word, a detail, a tone. A flagged point is amber
 * for the same reason the card is. A point that is not checked is neutral
 * and says why, so "not checked, role not set" can never be read as fine.
 */
export function describePlausibility(
  p: PointPlausibility,
  unit: string | null,
): { label: string; detail: string | null; tone: Tone } {
  switch (p.state) {
    case "flat":
      return {
        label: `Flat ${formatFlatSpan(p)} at ${formatReadingValue(p.value, unit)}`,
        detail: `threshold ${formatHours(p.thresholdHours)} for ${p.measurement ?? "this kind"}`,
        tone: "warn",
      };
    case "moving":
      return { label: "Changing", detail: null, tone: "ok" };
    case "too_few_readings":
      return {
        label: "Too few readings",
        detail: `${formatCount(p.readings ?? 0)} of the ${MIN_READINGS} needed`,
        tone: "neutral",
      };
    case "not_checked":
      return {
        label: "Not checked",
        detail: p.notCheckedReason === null ? null : NOT_CHECKED_WORDS[p.notCheckedReason],
        tone: "neutral",
      };
  }
}

// ------------------------------------------------- trend summary (2026-11-20)

/**
 * "Explain this trend": the point and range on screen. A cache hit costs
 * nothing; `refresh` writes a new one whatever the cache holds. The answer's
 * `state` says what happened - written, withheld, or why nothing was asked.
 */
export async function requestTrendSummary(body: {
  point: string;
  days?: number;
  from?: string;
  to?: string;
  refresh?: boolean;
}): Promise<TrendSummaryResult> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/point-explorer/summary`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new ApiError("network", "Could not reach the server.");
  }
  const payload = (await response.json().catch(() => null)) as
    | { data?: TrendSummaryResult; error?: { code?: string; message?: string } }
    | null;
  if (!response.ok || payload?.error !== undefined || payload?.data === undefined) {
    throw new ApiError(
      payload?.error?.code ?? "unexpected",
      payload?.error?.message ?? "The summary could not be written.",
    );
  }
  return payload.data;
}
