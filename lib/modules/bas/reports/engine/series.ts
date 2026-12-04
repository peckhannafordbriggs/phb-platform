import { coverageOf, heldSpans, noIntervalReason, resolveInterval } from "../../coverage";
import { gapsBetween, summariseGaps } from "../../interval";
import { clip, intersect, longestMs, normalise, subtract, totalMs } from "../../spans";
import { localParts } from "../schedule";
import type { Interval, PointSeries } from "./types";

/**
 * Time arithmetic over sample-and-hold series (Reports, Phase 2). Pure.
 *
 * A trend is a list of instants with values; what a question needs is "for
 * how long was the value above X", which is an integral. Every series here is
 * read sample-and-hold: a value holds from its reading until the next one.
 * That is exactly right for a change-of-value trend (the station logs only
 * on change) and the honest reading of an interval trend (the station logs
 * what it saw at each tick).
 *
 * HOW FAR A READING HOLDS IS NOT DECIDED HERE (2026-12-04). It is the one
 * coverage rule, in lib/modules/bas/coverage.ts, that Point Explorer and the
 * trend summary read too: across an ordinary gap a reading holds to the
 * next; in a break (a silence over twice the expected interval) it holds
 * one interval and then the value is UNKNOWN until the next reading; with no
 * expected interval it holds until the next reading, and only a gap the
 * collector recorded breaks it. `segments` asks that rule for the stretches
 * and attaches the values, so no question can carry a value across a hole -
 * there is no other way to read a value in time.
 *
 * Until that day the hold was this file's own: three intervals (fifteen
 * minutes at least) for a point with an ENTERED or STORED interval, and
 * without bound for every other point. A point nobody had entered an
 * interval for and the scheduler had not measured yet - a newly added
 * station - was read as "logs on change", its last value carried across a
 * five-day hole, and it was reported as fully covered.
 *
 * Intervals are half-open [start, end) in UTC milliseconds, kept sorted and
 * non-overlapping by every function that returns them. The arithmetic lives
 * in lib/modules/bas/spans.ts and is re-exported here under its old names.
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

export { clip, intersect, longestMs, normalise, subtract, totalMs };

/** One held value over one stretch of time. */
export interface Segment {
  start: number;
  end: number;
  v: number;
}

/**
 * The interval a series is HELD by: its expected interval, or the bucket
 * width when its readings were averaged into buckets wider than that - a
 * bucket's average is one sample per bucket, and judging its spacing by the
 * interval of the readings inside it would call every bucket a break.
 */
export function holdIntervalS(series: Pick<PointSeries, "intervalS" | "bucketMs">): number | null {
  if (series.intervalS === null) return null;
  return series.bucketMs === null ? series.intervalS : Math.max(series.intervalS, series.bucketMs / 1000);
}

/**
 * The series as held segments inside `range`: each reading for as far as the
 * coverage rule says it speaks (coverage.ts `heldSpans`), the value before
 * the period start carried in the same way, and the collector's recorded
 * gaps cut out. Where nothing is known there is no segment.
 */
export function segments(series: PointSeries, range: Interval): Segment[] {
  const samples = series.samples;
  const spans = heldSpans({
    range,
    times: samples.map((s) => s.t),
    previousMs: series.carryIn !== null && series.carryInAt !== null ? series.carryInAt : null,
    expectedS: holdIntervalS(series),
  });
  const out: Segment[] = spans.map((s) => ({ start: s.start, end: s.end, v: s.index < 0 ? (series.carryIn as number) : samples[s.index]!.v }));

  if (series.gaps.length === 0) return out;

  // Cut the recorded gaps out of every segment.
  const cut: Segment[] = [];
  for (const seg of out) {
    for (const kept of subtract([{ start: seg.start, end: seg.end }], series.gaps)) {
      cut.push({ start: kept.start, end: kept.end, v: seg.v });
    }
  }
  return cut;
}

/** What a loader holds for a point before its interval and coverage are decided. */
export type UnjudgedSeries = Omit<PointSeries, "intervalS" | "coverage" | "coverageJudged" | "noInterval" | "missingShare" | "holeMs" | "longestHole">;

/**
 * Decides a point's expected interval and its coverage over the period, by
 * the shared rule, and returns the finished series. The reports' scope and
 * the trend summary both build their series through this function, so the
 * two cannot read one point two ways.
 *
 * The spacing is measured from the readings in the period when they were
 * read one by one; a series read as bucket averages has no spacing to
 * measure and falls back to the entered or stored interval.
 */
export function withCoverage(
  base: UnjudgedSeries,
  intervals: { enteredS: number | null; storedMeasuredS: number | null },
  range: Interval,
): PointSeries {
  const times = base.samples.map((s) => s.t);
  const expected = resolveInterval({
    enteredS: intervals.enteredS,
    storedMeasuredS: intervals.storedMeasuredS,
    spacing: base.bucketMs === null ? summariseGaps(gapsBetween(times)) : null,
    readings: base.readingCount,
    periodS: (range.end - range.start) / 1000,
  });
  const intervalS = expected.seconds;
  const coverage = coverageOf({
    range,
    times,
    previousMs: base.carryIn !== null && base.carryInAt !== null ? base.carryInAt : null,
    expectedS: holdIntervalS({ intervalS, bucketMs: base.bucketMs }),
    recordedGaps: base.gaps,
  });
  return {
    ...base,
    intervalS,
    coverage: coverage.knownShare,
    coverageJudged: coverage.judged,
    noInterval: noIntervalReason(expected),
    missingShare: coverage.missingShare,
    holeMs: totalMs(coverage.holes),
    longestHole: coverage.longestHole,
  };
}

/** One stretch of time on which every aligned series has a value, with each one's value in order. */
export interface Slice {
  start: number;
  end: number;
  values: number[];
}

/**
 * The sub-intervals of `within` on which every one of `lists` has a segment,
 * with each list's value. The workhorse of every question that compares two
 * or more points at the same instant: a temperature and its setpoint, an
 * airflow and its setpoint, a compressor and a damper and the outdoor air.
 * Where any one series is unknown there is no slice - nothing is judged on
 * a value somebody did not record.
 */
export function align(lists: Segment[][], within: Interval[]): Slice[] {
  const breaks = new Set<number>();
  for (const list of lists) {
    for (const s of list) {
      breaks.add(s.start);
      breaks.add(s.end);
    }
  }
  for (const i of within) {
    breaks.add(i.start);
    breaks.add(i.end);
  }
  const points = [...breaks].sort((a, b) => a - b);
  const windows = normalise(within);
  const out: Slice[] = [];
  const cursors = lists.map(() => 0);
  let w = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const start = points[i]!;
    const end = points[i + 1]!;
    if (end <= start) continue;
    while (w < windows.length && windows[w]!.end <= start) w += 1;
    const win = windows[w];
    if (win === undefined || win.start > start || end > win.end) continue;
    const values: number[] = [];
    let ok = true;
    for (let k = 0; k < lists.length; k += 1) {
      const list = lists[k]!;
      let c = cursors[k]!;
      while (c < list.length && list[c]!.end <= start) c += 1;
      cursors[k] = c;
      const seg = list[c];
      if (seg === undefined || seg.start > start) {
        ok = false;
        break;
      }
      values.push(seg.v);
    }
    if (ok) out.push({ start, end, values });
  }
  return out;
}

/** The slices on which `test` holds, as merged intervals. */
export function slicesWhere(slices: Slice[], test: (values: number[]) => boolean): Interval[] {
  return normalise(slices.filter((s) => test(s.values)).map((s) => ({ start: s.start, end: s.end })));
}

/** The time the slices cover, in ms. */
export function slicesMs(slices: Slice[]): number {
  return slices.reduce((sum, s) => sum + (s.end - s.start), 0);
}

/** The time-weighted mean of `pick(values)` over the slices, or null when they cover no time. */
export function slicesMean(slices: Slice[], pick: (values: number[]) => number): number | null {
  let ms = 0;
  let sum = 0;
  for (const s of slices) {
    const d = s.end - s.start;
    ms += d;
    sum += pick(s.values) * d;
  }
  return ms === 0 ? null : sum / ms;
}

/**
 * Each interval with its first `ms` cut off, and dropped when it is no
 * longer than that: "with compressors running 15 minutes or more", "after
 * the fan has run long enough for the discharge air to settle".
 */
export function afterFirst(intervals: Interval[], ms: number): Interval[] {
  return normalise(intervals)
    .filter((i) => i.end - i.start > ms)
    .map((i) => ({ start: i.start + ms, end: i.end }));
}

/** The intervals over which the held value satisfies `test`. */
export function whereTrue(segs: Segment[], test: (v: number) => boolean): Interval[] {
  return normalise(segs.filter((s) => test(s.v)).map((s) => ({ start: s.start, end: s.end })));
}

/** The intervals over which the value is known at all. */
export function known(segs: Segment[]): Interval[] {
  return normalise(segs.map((s) => ({ start: s.start, end: s.end })));
}

/** The local calendar day (YYYY-MM-DD in `timezone`) an instant falls on. */
export function localDay(ms: number, timezone: string): string {
  const p = localParts(new Date(ms), timezone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Distinct local days an interval list touches. */
export function daysTouched(intervals: Interval[], timezone: string): Set<string> {
  const days = new Set<string>();
  for (const i of intervals) {
    // Walk by local day from the start; an interval rarely spans more than a few.
    let t = i.start;
    while (t < i.end) {
      days.add(localDay(t, timezone));
      t += DAY_MS;
    }
    days.add(localDay(i.end - 1, timezone));
  }
  return days;
}

export interface Persistence {
  /** True when the spec's rule is met: one stretch of at least `minMs`, or recurrence on at least `minDays` days. */
  qualifies: boolean;
  longestMs: number;
  totalMs: number;
  days: number;
}

/**
 * The spec's persistence filter: "only flag conditions lasting at least 30
 * minutes during occupied hours, or recurring on 2 or more days. Ignore
 * single spikes." `intervals` are already restricted to the hours that
 * count (occupied, or the whole period for a question that is not about
 * comfort).
 */
export function persistence(
  intervals: Interval[],
  timezone: string,
  minMs: number = 30 * MINUTE_MS,
  minDays = 2,
): Persistence {
  const merged = normalise(intervals);
  const longest = longestMs(merged);
  // Recurrence counts only stretches that are more than a spike themselves.
  const notSpikes = merged.filter((i) => i.end - i.start >= 5 * MINUTE_MS);
  const days = daysTouched(notSpikes, timezone).size;
  return {
    qualifies: longest >= minMs || days >= minDays,
    longestMs: longest,
    totalMs: totalMs(merged),
    days,
  };
}

/** Occupied intervals from a boolean series: true (1) is occupied. */
export function occupiedFromSeries(series: PointSeries, range: Interval): Interval[] {
  return whereTrue(segments(series, range), (v) => v >= 0.5);
}

export interface OccupancyRow {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

/**
 * Occupied intervals from the building's manual schedule, in its zone. Walks
 * each local day the range touches, converting the day's start and end
 * minutes through the zone, so a clock change makes the day 23 or 25 hours
 * long rather than shifting the hours.
 */
export function occupiedFromSchedule(rows: OccupancyRow[], range: Interval, timezone: string): Interval[] {
  if (rows.length === 0) return [];
  const byWeekday = new Map(rows.map((r) => [r.weekday, r]));
  const out: Interval[] = [];
  // Start a day early so a range beginning mid-day sees that day's hours.
  let t = range.start - DAY_MS;
  const seen = new Set<string>();
  while (t < range.end + DAY_MS) {
    const p = localParts(new Date(t), timezone);
    const key = `${p.year}-${p.month}-${p.day}`;
    if (!seen.has(key)) {
      seen.add(key);
      const row = byWeekday.get(p.weekday);
      if (row !== undefined) {
        const start = localMinuteToUtc(p.year, p.month, p.day, row.startMinute, timezone);
        const end = localMinuteToUtc(p.year, p.month, p.day, row.endMinute, timezone);
        out.push({ start, end });
      }
    }
    t += DAY_MS;
  }
  return clip(out, range);
}

/** Minutes after local midnight on a local date, as a UTC instant. */
function localMinuteToUtc(year: number, month: number, day: number, minute: number, timezone: string): number {
  // 1440 is the end of the day: midnight of the next day.
  if (minute >= 1440) {
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    return zoned(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, timezone);
  }
  return zoned(year, month, day, Math.floor(minute / 60), minute % 60, timezone);
}

function zoned(year: number, month: number, day: number, hour: number, minute: number, timezone: string): number {
  // Inline rather than importing zonedDateTimeToUtc, to keep this module's
  // dependency on schedule.ts to localParts alone - but the arithmetic is the
  // same two-offset approach.
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offsetAt = (instant: number) => {
    const p = localParts(new Date(instant), timezone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instant / 1000) * 1000;
  };
  const first = offsetAt(guess);
  const candidates = new Set([first, offsetAt(guess - first)]);
  const instants = [...candidates].map((o) => guess - o);
  const matches = instants.filter((i) => {
    const p = localParts(new Date(i), timezone);
    return p.year === year && p.month === month && p.day === day && p.hour === hour && p.minute === minute;
  });
  return matches.length > 0 ? Math.min(...matches) : Math.max(...instants);
}

/** Minutes per local hour of day (0..23) that the intervals cover. */
export function hourOfDayProfile(intervals: Interval[], timezone: string): number[] {
  const minutes = new Array<number>(24).fill(0);
  for (const i of normalise(intervals)) {
    let t = i.start;
    while (t < i.end) {
      const p = localParts(new Date(t), timezone);
      const hourEnd = t + (60 - p.minute) * MINUTE_MS - p.second * 1000;
      const end = Math.min(hourEnd, i.end);
      minutes[p.hour] = (minutes[p.hour] ?? 0) + (end - t) / MINUTE_MS;
      t = end;
    }
  }
  return minutes;
}

/** "14:00-16:00" - the two-hour window with the most minutes, or null. */
export function busiestWindow(profile: number[]): string | null {
  let best = -1;
  let bestAt = -1;
  for (let h = 0; h < 24; h += 1) {
    const sum = (profile[h] ?? 0) + (profile[(h + 1) % 24] ?? 0);
    if (sum > best) {
      best = sum;
      bestAt = h;
    }
  }
  if (best <= 0) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(bestAt)}:00-${pad((bestAt + 2) % 24)}:00`;
}

/** "2 h 15 min", "45 min", "3.5 days". */
export function describeDuration(ms: number): string {
  if (ms >= 2 * DAY_MS) return `${(ms / DAY_MS).toFixed(1)} days`;
  const minutes = Math.round(ms / MINUTE_MS);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** The period with the hold applied: when, inside the range, a value was known. */
export function knownIntervals(series: PointSeries, range: Interval): Interval[] {
  return known(segments(series, range));
}
