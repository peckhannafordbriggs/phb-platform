import { expectedInterval, knownUntil, type ExpectedInterval, type SpacingSummary } from "./interval";
import { clip, longestOf, normalise, subtract, totalMs, type Span } from "./spans";

/**
 * WHERE A POINT'S VALUE IS KNOWN, AND WHAT ITS TREND COVERAGE IS (2026-12-04).
 *
 * Pure: nothing here touches a database. ONE rule, read by the three places
 * that have to agree - the health reports (reports/engine), Point Explorer's
 * Data health tile, and the trend summary. Before this file each had its own:
 * the reports read only the interval somebody had ENTERED or the scheduler
 * had STORED, so a point with neither - every point on a newly added station
 * - was taken to log on change, its last value was carried across a five-day
 * hole, and it was reported as 100% covered. Point Explorer measured the same
 * point as a 30-minute trend with a hole. Found while building PR #148.
 *
 * THE RULE
 *
 *   1. THE EXPECTED INTERVAL is interval.ts's, for every reader: entered in
 *      Workbench, else measured from the readings in the period when they
 *      are evenly spaced, else the scheduler's stored measurement, else
 *      none. One refinement, which the reports have had since 2026-11-10 and
 *      the page now shares (`resolveInterval`): a point that recorded more
 *      readings than its interval allows, unevenly, LOGS ON CHANGE whatever
 *      interval is declared for it, and has none.
 *
 *   2. A POINT WITH AN EXPECTED INTERVAL. A silence longer than the break
 *      threshold - twice the interval, the one number the page has always
 *      used (interval.ts) - is a BREAK. In a break the last reading speaks
 *      for one more interval; from there to the next reading nothing is
 *      known, and that stretch is a HOLE. Coverage is the share of the
 *      period outside holes, and it is JUDGED.
 *
 *   3. A POINT WITH NO EXPECTED INTERVAL - it logs on change, or it has too
 *      few readings to measure one. Silence alone is NOT a hole: the value
 *      may simply not have changed, so a reading holds until the next. A
 *      stretch the collector recorded as lost (bas_data_gaps) IS a hole.
 *      Nothing can say whether the rest is complete, so its coverage is NOT
 *      JUDGED - and is never called 100%. `knownShare` is then an upper
 *      bound: what is left after the recorded losses.
 *
 *   4. NOTHING IS KNOWN BEFORE A POINT'S FIRST READING. That stretch is not a
 *      hole in a trend - there was no trend yet - so it is kept apart
 *      (`beforeFirst`): it counts against the share of the PERIOD (the
 *      reports' 80% rule is of the period) and not against the share since
 *      the point began (Data Health, and the page's "missing").
 *
 *   5. NO VALUE IS CARRIED ACROSS A HOLE. `heldSpans` is the only place a
 *      reading is extended in time; the reports' `segments` and everything
 *      built on it read values through it.
 */

// ----------------------------------------------------------- the interval

/** More readings in a period than the interval allows, by this factor, is a point that logs on change. */
export const LOGS_ON_CHANGE_FACTOR = 1.5;

/**
 * The expected interval for one point over one period: interval.ts's
 * precedence, then the logs-on-change refinement.
 *
 * The refinement: the office's damper and static points declare 900 s and
 * log on change - 1,454 readings in a week with one 47-hour silence while a
 * damper did not move. Read as a 15-minute trend, that silence is a hole and
 * the point is under 80%. So a point with MORE readings than its interval
 * allows (LOGS_ON_CHANGE_FACTOR times), unevenly spaced, has no interval.
 * Evenly spaced readings at a faster rate than declared are an interval
 * trend with a wrong number entered, not a point that logs on change; the
 * entered interval stands for those, which errs toward calling less a hole.
 */
export function resolveInterval(input: {
  /** bas_points.collection_interval_s */
  enteredS: number | null;
  /** bas_points.measured_interval_s */
  storedMeasuredS: number | null;
  /** The spacing of the readings in the period; null when it was not measured (a series read as bucket averages). */
  spacing: SpacingSummary | null;
  /** Readings in the period. */
  readings: number;
  /** The period's length in seconds. */
  periodS: number;
}): ExpectedInterval {
  const expected = expectedInterval({
    enteredS: input.enteredS,
    range: input.spacing ?? { gaps: 0, medianS: null, withinTolerance: 0 },
    storedMeasuredS: input.storedMeasuredS,
  });
  if (
    expected.seconds !== null &&
    expected.spacing !== "even" &&
    input.periodS > 0 &&
    input.readings > LOGS_ON_CHANGE_FACTOR * (input.periodS / expected.seconds)
  ) {
    return expectedInterval({
      enteredS: null,
      // Said as what it is: enough readings to judge, and not even.
      range: { gaps: Math.max(input.readings - 1, 0), medianS: expected.seconds, withinTolerance: 0 },
      storedMeasuredS: null,
    });
  }
  return expected;
}

/** Why a point has no expected interval, for the words beside "not judged". */
export type NoIntervalReason = "logs_on_change" | "too_few_readings";

export function noIntervalReason(expected: ExpectedInterval): NoIntervalReason | null {
  if (expected.seconds !== null) return null;
  return expected.spacing === "uneven" ? "logs_on_change" : "too_few_readings";
}

// ------------------------------------------------------------ what is known

/** One reading, extended as far as it speaks for the point. `index` is the reading's place in `times`; -1 is the reading before the range. */
export interface HeldSpan extends Span {
  index: number;
}

export interface ReadingsInput {
  range: Span;
  /** Reading instants inside the range, ascending. */
  times: readonly number[];
  /** The last reading before the range, or null when there is none. */
  previousMs: number | null;
  /** The expected interval in seconds; null when the point has none. */
  expectedS: number | null;
}

/**
 * Each reading as the stretch of the range it speaks for (rule 2 and 3).
 * THE ONLY PLACE A READING IS EXTENDED IN TIME. Recorded gaps are not cut
 * here: `coverageOf` and the reports' `segments` both subtract them.
 */
export function heldSpans(input: ReadingsInput): HeldSpan[] {
  const { range, times, expectedS } = input;
  const out: HeldSpan[] = [];
  const push = (start: number, end: number, index: number) => {
    const s = Math.max(start, range.start);
    const e = Math.min(end, range.end);
    if (e > s) out.push({ start: s, end: e, index });
  };
  if (input.previousMs !== null) {
    const next = times.length > 0 ? times[0]! : range.end;
    push(input.previousMs, knownUntil(input.previousMs, next, expectedS), -1);
  }
  for (let i = 0; i < times.length; i += 1) {
    const next = i + 1 < times.length ? times[i + 1]! : range.end;
    push(times[i]!, knownUntil(times[i]!, next, expectedS), i);
  }
  return out;
}

export interface CoverageInput extends ReadingsInput {
  /** Recorded gaps (bas_data_gaps) that touch the range. */
  recordedGaps: readonly Span[];
}

export interface PointCoverage {
  /**
   * True when silence could be judged: the point has an expected interval.
   * False is "not judged" - `knownShare` is then an upper bound and must
   * never be shown as a percentage or called full.
   */
  judged: boolean;
  /** Where a value is known, inside the range: sorted, non-overlapping. */
  known: Span[];
  /** Holes since the point's first reading: breaks, and stretches the collector recorded as lost. */
  holes: Span[];
  /** The start of the range before the point had ever reported, or null. Not a hole. */
  beforeFirst: Span | null;
  /** known / range, 0..1: the reports' "trend data for N% of the period". */
  knownShare: number;
  /** holes / (range since the point's first reading), 0..1: what Data Health judges and the page calls missing. */
  missingShare: number;
  /** The longest hole, or null when there is none. */
  longestHole: Span | null;
}

/** Rule 2 to 4 for one point over one range. */
export function coverageOf(input: CoverageInput): PointCoverage {
  const { range } = input;
  const periodMs = Math.max(0, range.end - range.start);
  const judged = input.expectedS !== null && input.expectedS > 0;
  const lost = clip(input.recordedGaps, range);
  const known = subtract(normalise(heldSpans(input)), lost);

  // Where the trend begins: the range start when the point had already
  // reported, its first reading in the range otherwise, and never when it
  // has not reported at all.
  const beganAt = input.previousMs !== null ? range.start : input.times.length > 0 ? Math.max(range.start, input.times[0]!) : range.end;
  const beforeFirst = beganAt > range.start ? { start: range.start, end: beganAt } : null;
  const since = { start: beganAt, end: range.end };
  const holes = since.end > since.start ? subtract([since], known) : [];
  const sinceMs = Math.max(0, since.end - since.start);

  return {
    judged,
    known,
    holes,
    beforeFirst,
    knownShare: periodMs === 0 ? 0 : Math.min(1, totalMs(known) / periodMs),
    missingShare: sinceMs === 0 ? 0 : Math.min(1, totalMs(holes) / sinceMs),
    longestHole: longestOf(holes),
  };
}
