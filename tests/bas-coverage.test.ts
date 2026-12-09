import { describe, expect, it } from "vitest";
import { LOGS_ON_CHANGE_FACTOR, coverageOf, heldSpans, noIntervalReason, resolveInterval } from "@/lib/modules/bas/coverage";
import { gapsBetween, isBreak, knownUntil, summariseBreaks, summariseGaps } from "@/lib/modules/bas/interval";
import { totalMs, type Span } from "@/lib/modules/bas/spans";

/**
 * The one coverage rule (lib/modules/bas/coverage.ts, 2026-12-04), as pure
 * functions: what a break is, how far a reading speaks for its point, where
 * a point's value is known, and when its coverage can be judged at all.
 *
 * The reports engine, Point Explorer and the trend summary all read these
 * functions; the last block holds the page's arithmetic (`summariseBreaks`,
 * fed break rows) to the engine's (`coverageOf`, fed every reading) on the
 * same series, so the two cannot drift apart again.
 */

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
/** Monday 2 November 2026 00:00 EST. */
const START = Date.UTC(2026, 10, 2, 5);
const WEEK: Span = { start: START, end: START + 7 * DAY };
const NONE = { gaps: 0, medianS: null, withinTolerance: 0 };

/** Readings every `stepMin` over the week, less those `skip` rejects. */
function every(stepMin: number, skip: (t: number) => boolean = () => false): number[] {
  const out: number[] = [];
  for (let t = WEEK.start; t < WEEK.end; t += stepMin * MIN) if (!skip(t)) out.push(t);
  return out;
}

const spacing = (times: number[]) => summariseGaps(gapsBetween(times));
const periodS = (WEEK.end - WEEK.start) / 1000;

describe("a break, and how far a reading speaks for its point", () => {
  it("is a silence longer than twice the expected interval - the page's threshold - and never silence alone when there is none", () => {
    expect(isBreak(30 * MIN, 900)).toBe(false); // exactly two intervals: one reading late
    expect(isBreak(30 * MIN + 1, 900)).toBe(true);
    expect(isBreak(3 * DAY, null)).toBe(false);
  });

  it("holds across an ordinary gap, for one interval into a break, and without bound with no interval", () => {
    const t = WEEK.start;
    expect(knownUntil(t, t + 15 * MIN, 900)).toBe(t + 15 * MIN);
    expect(knownUntil(t, t + 30 * MIN, 900)).toBe(t + 30 * MIN);
    // A two-day silence: the reading speaks for 15 minutes, not two days.
    expect(knownUntil(t, t + 2 * DAY, 900)).toBe(t + 15 * MIN);
    // Logs on change: the value may simply not have changed.
    expect(knownUntil(t, t + 2 * DAY, null)).toBe(t + 2 * DAY);
  });
});

describe("the expected interval for the reports, the page and the trend summary", () => {
  it("measures a point nobody entered an interval for from the readings in the period: 30 minutes, with a five-day hole", () => {
    // The newly added station: readings every 30 min for two days, then nothing.
    const times = every(30, (t) => t > WEEK.start + 39 * HOUR);
    const expected = resolveInterval({ enteredS: null, storedMeasuredS: null, spacing: spacing(times), readings: times.length, periodS });
    expect(expected).toMatchObject({ seconds: 1800, source: "measured", spacing: "even" });
    expect(noIntervalReason(expected)).toBeNull();
  });

  it("takes Workbench's interval first, and the scheduler's stored one when the period holds too few readings", () => {
    const times = every(30);
    expect(resolveInterval({ enteredS: 900, storedMeasuredS: 600, spacing: spacing(times), readings: times.length, periodS })).toMatchObject({ seconds: 900, source: "workbench" });
    expect(resolveInterval({ enteredS: null, storedMeasuredS: 600, spacing: NONE, readings: 3, periodS })).toMatchObject({ seconds: 600, source: "measured" });
  });

  it("gives a point that logs on change no interval, whatever interval is declared for it", () => {
    // The office's damper: 900 s declared, 1,454 uneven readings in a week.
    const times: number[] = [];
    let t = WEEK.start;
    for (let i = 0; i < 1454; i += 1) {
      times.push(t);
      t += (i % 7 === 0 ? 47 : 1 + (i % 5)) * MIN;
    }
    const inWeek = times.filter((x) => x < WEEK.end);
    expect(inWeek.length).toBeGreaterThan(LOGS_ON_CHANGE_FACTOR * (periodS / 900));
    const expected = resolveInterval({ enteredS: 900, storedMeasuredS: null, spacing: spacing(inWeek), readings: inWeek.length, periodS });
    expect(expected).toMatchObject({ seconds: null, source: null, spacing: "uneven" });
    expect(noIntervalReason(expected)).toBe("logs_on_change");
  });

  it("keeps an entered interval when the readings are EVEN and merely faster: a wrong number entered is not a point that logs on change", () => {
    const times = every(5); // entered 900, really every 5 minutes
    const expected = resolveInterval({ enteredS: 900, storedMeasuredS: null, spacing: spacing(times), readings: times.length, periodS });
    expect(expected).toMatchObject({ seconds: 900, source: "workbench", spacing: "even" });
  });

  it("says too few readings when there is nothing to measure and nothing entered", () => {
    const expected = resolveInterval({ enteredS: null, storedMeasuredS: null, spacing: spacing([WEEK.start, WEEK.start + HOUR]), readings: 2, periodS });
    expect(expected.seconds).toBeNull();
    expect(noIntervalReason(expected)).toBe("too_few_readings");
  });
});

describe("coverage of one point over one period", () => {
  it("a complete 15-minute trend is judged and fully covered", () => {
    const c = coverageOf({ range: WEEK, times: every(15), previousMs: WEEK.start - 15 * MIN, expectedS: 900, recordedGaps: [] });
    expect(c).toMatchObject({ judged: true, knownShare: 1, missingShare: 0, holes: [], beforeFirst: null, longestHole: null });
  });

  it("a point with NO interval entered and a five-day hole is judged from its own spacing, and is well below 100%", () => {
    const times = every(30, (t) => t > WEEK.start + 39 * HOUR);
    const expectedS = resolveInterval({ enteredS: null, storedMeasuredS: null, spacing: spacing(times), readings: times.length, periodS }).seconds;
    const c = coverageOf({ range: WEEK, times, previousMs: null, expectedS, recordedGaps: [] });
    expect(c.judged).toBe(true);
    // Known from Monday 00:00 to Tuesday 15:30 - the last reading and one interval.
    expect(c.knownShare).toBeCloseTo(39.5 / 168, 6);
    expect(c.holes).toEqual([{ start: WEEK.start + 39.5 * HOUR, end: WEEK.end }]);
    expect(c.longestHole).toEqual({ start: WEEK.start + 39.5 * HOUR, end: WEEK.end });
    expect(c.missingShare).toBeCloseTo(128.5 / 168, 6);
  });

  it("a point with an interval and a two-day hole: the hole starts one interval after the last reading", () => {
    const hole = (t: number) => t >= WEEK.start + 2 * DAY && t < WEEK.start + 4 * DAY;
    const c = coverageOf({ range: WEEK, times: every(15, hole), previousMs: WEEK.start - 15 * MIN, expectedS: 900, recordedGaps: [] });
    expect(c.judged).toBe(true);
    expect(c.holes).toEqual([{ start: WEEK.start + 2 * DAY, end: WEEK.start + 4 * DAY }]);
    expect(c.knownShare).toBeCloseTo(120 / 168, 6);
  });

  it("a point that logs on change and is quiet for five days: NOT a hole, and NOT judged - never 100%", () => {
    const times = [0, 7, 19, 26, 48, 55, 83, 90, 131, 139, 180, 201, 260, 300].map((m) => WEEK.start + m * MIN);
    const c = coverageOf({ range: WEEK, times, previousMs: null, expectedS: null, recordedGaps: [] });
    expect(c.judged).toBe(false);
    expect(c.holes).toEqual([]);
    expect(c.missingShare).toBe(0);
    // The last reading holds to the end of the period: the value may simply not have changed.
    expect(c.known).toEqual([{ start: WEEK.start, end: WEEK.end }]);
  });

  it("a point that logs on change with a RECORDED gap: the gap is a hole, the rest still not judged", () => {
    const times = [0, 7, 19, 26, 48, 55, 83, 90, 131, 139, 180, 201, 260, 300].map((m) => WEEK.start + m * MIN);
    const gap = { start: WEEK.start + 3 * DAY, end: WEEK.start + 3 * DAY + 12 * HOUR };
    const c = coverageOf({ range: WEEK, times, previousMs: null, expectedS: null, recordedGaps: [gap] });
    expect(c.judged).toBe(false);
    expect(c.holes).toEqual([gap]);
    expect(c.longestHole).toEqual(gap);
    expect(c.knownShare).toBeCloseTo(156 / 168, 6); // an upper bound, not a coverage
    expect(c.missingShare).toBeCloseTo(12 / 168, 6);
  });

  it("nothing is known before a point's first reading, and that stretch is not a hole", () => {
    // Added on Wednesday: complete since then.
    const times = every(15, (t) => t < WEEK.start + 2 * DAY);
    const c = coverageOf({ range: WEEK, times, previousMs: null, expectedS: 900, recordedGaps: [] });
    expect(c.beforeFirst).toEqual({ start: WEEK.start, end: WEEK.start + 2 * DAY });
    expect(c.holes).toEqual([]);
    expect(c.missingShare).toBe(0); // of the time since it began
    expect(c.knownShare).toBeCloseTo(5 / 7, 6); // of the period: the reports' 80% rule
  });

  it("a point that never reported covers nothing; a reading from long before the period speaks for one interval only", () => {
    const never = coverageOf({ range: WEEK, times: [], previousMs: null, expectedS: 900, recordedGaps: [] });
    expect(never).toMatchObject({ knownShare: 0, missingShare: 0, holes: [] });
    expect(never.beforeFirst).toEqual(WEEK);
    const stale = coverageOf({ range: WEEK, times: [], previousMs: WEEK.start - 3 * DAY, expectedS: 900, recordedGaps: [] });
    expect(stale.knownShare).toBe(0);
    expect(stale.holes).toEqual([WEEK]);
    // With no interval the same old reading holds: it logs on change.
    const held = coverageOf({ range: WEEK, times: [], previousMs: WEEK.start - 3 * DAY, expectedS: null, recordedGaps: [] });
    expect(held.known).toEqual([WEEK]);
    expect(held.judged).toBe(false);
  });

  it("extends no reading across a hole: every held span ends by the next reading or one interval into a break", () => {
    const times = every(15, (t) => t >= WEEK.start + DAY && t < WEEK.start + 2 * DAY);
    const spans = heldSpans({ range: WEEK, times, previousMs: null, expectedS: 900 });
    expect(spans.every((s) => s.end - s.start <= 15 * MIN)).toBe(true);
    expect(totalMs(spans)).toBe(6 * DAY);
  });
});

describe("the page's arithmetic and the engine's agree", () => {
  /** The page's input: the pairs of consecutive readings further apart than the break threshold, plus the open one at the end. */
  function breakRows(times: number[], previousMs: number | null, expectedS: number): Array<{ fromMs: number; toMs: number; ongoing?: boolean }> {
    const all = previousMs === null ? times : [previousMs, ...times];
    const rows: Array<{ fromMs: number; toMs: number; ongoing?: boolean }> = [];
    for (let i = 1; i < all.length; i += 1) if (isBreak(all[i]! - all[i - 1]!, expectedS)) rows.push({ fromMs: all[i - 1]!, toMs: all[i]! });
    const last = all[all.length - 1];
    if (last !== undefined && isBreak(WEEK.end - last, expectedS)) rows.push({ fromMs: last, toMs: WEEK.end, ongoing: true });
    return rows;
  }

  it("give the same missing share for the same readings, over many series with holes", () => {
    let seed = 20261204;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let run = 0; run < 200; run += 1) {
      const stepMin = [5, 15, 30][run % 3]!;
      const holes: Span[] = [];
      for (let h = 0; h < 1 + (run % 4); h += 1) {
        const start = WEEK.start + Math.floor(random() * 6.5 * DAY);
        holes.push({ start, end: start + Math.floor(random() * 30 * HOUR) });
      }
      const times = every(stepMin, (t) => holes.some((h) => t >= h.start && t < h.end));
      if (times.length === 0) continue;
      const previousMs = run % 2 === 0 ? WEEK.start - stepMin * MIN : null;
      const expectedS = stepMin * 60;
      const engine = coverageOf({ range: WEEK, times, previousMs, expectedS, recordedGaps: [] });
      const page = summariseBreaks({
        breaks: breakRows(times, previousMs, expectedS),
        rangeFromMs: WEEK.start,
        rangeToMs: WEEK.end,
        earliestMs: previousMs ?? times[0]!,
        expectedS,
      });
      expect(page.judged).toBe(true);
      expect(page.missingShare, `run ${run}`).toBeCloseTo(engine.missingShare, 9);
    }
  });

  it("agree that a point with no interval is not judged, and that only a recorded gap is missing", () => {
    const times = [WEEK.start, WEEK.start + 3 * HOUR, WEEK.start + 2 * DAY, WEEK.start + 6 * DAY];
    const gap = { start: WEEK.start + 4 * DAY, end: WEEK.start + 4 * DAY + 6 * HOUR };
    const engine = coverageOf({ range: WEEK, times, previousMs: null, expectedS: null, recordedGaps: [gap] });
    const page = summariseBreaks({
      // The page still lists a quiet spell over four hours; it is not a hole.
      breaks: [{ fromMs: WEEK.start + 3 * HOUR, toMs: WEEK.start + 2 * DAY }, { fromMs: WEEK.start + 2 * DAY, toMs: WEEK.start + 6 * DAY }],
      rangeFromMs: WEEK.start,
      rangeToMs: WEEK.end,
      earliestMs: WEEK.start,
      expectedS: null,
      recordedGaps: [gap],
    });
    expect(engine.judged).toBe(false);
    expect(page.judged).toBe(false);
    expect(page.count).toBe(2);
    expect(page.missingShare).toBeCloseTo(engine.missingShare, 9);
    expect(page.missingShare).toBeCloseTo(6 / 168, 9);
  });
});
