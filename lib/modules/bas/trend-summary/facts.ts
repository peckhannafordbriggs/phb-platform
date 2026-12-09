import { DEFAULT_MIN_COVERAGE } from "../reports/library";
import { classify } from "../reports/engine/inventory";
import {
  DAY_MS,
  HOUR_MS,
  MINUTE_MS,
  afterFirst,
  align,
  daysTouched,
  intersect,
  known,
  longestMs,
  normalise,
  persistence,
  segments,
  slicesMean,
  slicesMs,
  slicesWhere,
  subtract,
  totalMs,
  whereTrue,
  type Segment,
  type Slice,
} from "../reports/engine/series";
import type { Interval, PointSeries } from "../reports/engine/types";
import { ACTION_DEVIATION_F, ACTION_PERCENT, BAND_F, WATCH_PERCENT } from "../reports/engine/analysis/comfort";
import { anyActive, isCelsius, percentSegments } from "../reports/engine/analysis/common";
import { COOLING_ROLES, HEATING_ROLES, datBand, staticTolerance } from "../reports/engine/analysis/air-handlers";
import { cannotCountStarts, slidingStarts, stageStarts } from "../reports/engine/analysis/dx";
import {
  ACTION_SHARE_PERCENT,
  AIRFLOW_FRACTION,
  CHWS_BAND_F,
  DAMPER_FULL_PCT,
  ENERGY_ACTION_HOURS,
  FAN_SETTLE_MS,
  HWS_BAND_F,
  MAX_STARTS_PER_HOUR,
  PA_PER_INWC,
  SHORT_CYCLE_ACTION_DAYS,
  SHORT_CYCLE_MAX_INTERVAL_S,
  VALVE_OPEN_PCT,
} from "../reports/engine/analysis/thresholds";
import { unitSymbol } from "../units";
import { PLANT_SUPPLY_WATER, type RelatedPick, type RelatedSelection, type Relationship, type VocabRole } from "./related";
import { formatLocal, roundValue, type TrendStats } from "./stats";

/**
 * The facts packet (2026-11-30): everything the diagnostic trend summary's
 * model call is given, computed here, in code. CODE DETECTS, THE MODEL
 * INTERPRETS - the model is never handed a reading and asked to find a
 * problem; it is handed what code already found and asked what it means.
 * Pure, so a fixture series proves every figure without a database or a
 * model.
 *
 * THE THRESHOLDS ARE THE REPORTS' OWN, imported from the reports engine and
 * nowhere else written down, so this card and a report cannot disagree about
 * what "off setpoint" or "short cycling" means:
 *
 *   zone temperature vs setpoint   comfort.ts BAND_F (±2 °F), Watch at
 *                                  WATCH_PERCENT, Action Needed at
 *                                  ACTION_PERCENT or ACTION_DEVIATION_F (Q3)
 *   discharge / supply air temp    air-handlers.ts datBand (Q9), judged while
 *                                  the fan is proven on, after FAN_SETTLE_MS
 *   duct static                    staticTolerance (Q10), same judging
 *   chilled / hot water supply     CHWS_BAND_F, HWS_BAND_F (Q13, Q14)
 *   airflow                        AIRFLOW_FRACTION of setpoint (Q6)
 *   at full / closed               DAMPER_FULL_PCT, VALVE_OPEN_PCT
 *   short cycling                  MAX_STARTS_PER_HOUR, SHORT_CYCLE_* (Q15),
 *                                  through dx.ts's own start counting
 *   heating and cooling together   Q11's role lists, ENERGY_ACTION_HOURS
 *   sustained                      the spec's persistence rule (series.ts)
 *   enough data                    DEFAULT_MIN_COVERAGE, the reports' floor
 *
 * Where the reports have no threshold - humidity against its setpoint, CO2,
 * hunting - the packet carries the measurement and NO judgement, and the
 * model is told it may describe the behaviour but not call it out of range.
 *
 * Two numbers here are measurement definitions, not judgements, and say so:
 * OSCILLATION_SWING_FRACTION and OSCILLATION_MIN_READINGS decide what counts
 * as one swing when reversals are counted. Nothing is flagged from them.
 */

/**
 * MEASUREMENT, not a judgement. A reversal is counted only after the value
 * has moved back by at least this share of its own middle 90% spread (and
 * at least two steps of its own resolution), so sensor flicker of one count
 * is not counted as hunting. No threshold says how many reversals an hour
 * is too many; the packet carries the count and judges nothing.
 */
export const OSCILLATION_SWING_FRACTION = 0.1;
/** MEASUREMENT. Fewer readings than this in the period and reversals are not counted. */
export const OSCILLATION_MIN_READINGS = 12;

/** The judgement levels, in the reports' words. */
export type ReportsLevel = "none" | "watch" | "action_needed";

export interface TrendFacts {
  version: number;
  point: {
    name: string;
    /** The role's display name; null when no role is assigned. */
    role: string | null;
    unit: string | null;
    kind: "numeric" | "boolean";
    states: { on: string; off: string } | null;
    equipment: string | null;
    servingUnit: string | null;
  };
  period: { from: string; to: string; days: number; timezone: string };
  dataQuality: {
    verdict: "good" | "gaps" | "poor";
    readings: number;
    expected: string;
    /**
     * The share of the period with readings, by the one coverage rule
     * (lib/modules/bas/coverage.ts) the page and the reports read. NULL when
     * the point has no expected interval: its coverage is NOT JUDGED, and is
     * never called 100% (it was, until 2026-12-04).
     */
    coveredPercent: number | null;
    coverageBasis: "interval trend" | "not judged: logs on change" | "not judged: too few readings to measure an interval";
    /** The share of the period inside gaps the collector recorded as lost; the only loss a not-judged point can show. */
    recordedLossPercent: number;
    reportsMinimumCoveredPercent: number;
    collectionBreaks: number;
    longestBreakHours: number | null;
    missingPercent: number;
    recordsWithNoValue: number;
    stuck: { distinctValues: number; readings: number } | null;
    outOfPhysicalRange: { label: string; physicalMin: number; physicalMax: number; lowest: number | null; highest: number | null } | null;
  };
  level: {
    drawnFrom: string;
    average: number | null;
    lowest: { value: number; at: string } | null;
    highest: { value: number; at: string } | null;
    /** Boolean points: the average is the percent of readings on. */
    averageIs: "value" | "percent of readings on";
    byHour: Array<[string, number]> | null;
    highestHour: [string, number] | null;
    lowestHour: [string, number] | null;
    largestRise: TrendStats["longestRise"];
    largestFall: TrendStats["longestFall"];
  };
  behaviour: {
    saturation?: Saturation;
    cycling?: Cycling;
    oscillation?: Oscillation;
  };
  schedule:
    | { configured: false }
    | { configured: true; source: string; occupiedPercentOfReadings: number; occupiedAverage: number | null; unoccupiedAverage: number | null };
  previousPeriod: PreviousPeriod;
  related: RelatedFacts[];
  crossChecks: CrossCheck[];
  /** Short labels for what code flagged; empty when nothing was. */
  detected: string[];
  notTrended: string[];
  trendedNotUsed: string[];
  limitations: string[];
}

export interface Saturation {
  fullAtOrAbovePercent: number;
  atFullPercentOfTime: number;
  longestAtFullHours: number;
  closedAtOrBelowPercent: number;
  atClosedPercentOfTime: number;
  longestAtClosedHours: number;
}

export type Cycling = {
  stateChanges: number;
  changesPerDay: number;
  starts: number;
  onPercentOfTime: number;
  medianOnMinutes: number | null;
  medianOffMinutes: number | null;
  shortCycling?:
    | { judged: true; limitStartsPerHour: number; peakStartsInAnHour: number; daysOverLimit: number; reportsLevel: ReportsLevel }
    | { judged: false; reason: string };
};

export type Oscillation =
  | { measured: true; reversalsPerHour: number; peakReversalsInAnHour: number; typicalSwing: number | null; swingCountedFrom: number }
  | { measured: false; reason: string };

export interface PreviousPeriod {
  note: string;
  from: string;
  to: string;
  readings: number;
  /** Null when the point's coverage was not judged in that period. */
  coveragePercent?: number | null;
  average?: number | null;
  lowest?: number | null;
  highest?: number | null;
  onPercentOfTime?: number;
  atFullPercentOfTime?: number;
  atClosedPercentOfTime?: number;
  changesPerDay?: number;
  reversalsPerHour?: number;
  occupiedAverage?: number | null;
  unoccupiedAverage?: number | null;
}

export interface Tracking {
  measured: string;
  setpoint: string;
  judgedOver: string;
  judgedHours: number;
  /** Measured minus setpoint, time-weighted, in `offsetUnit`. */
  averageOffset: number | null;
  offsetUnit: string | null;
  /** The reports' tolerance in words; null when the reports have none for this quantity. */
  band: string | null;
  outsidePercent?: number;
  hoursOutside?: number;
  longestOutsideHours?: number;
  mostly?: "above" | "below" | null;
  sustained?: boolean;
  reportsLevel?: ReportsLevel;
  note?: string;
  previous?: { averageOffset: number | null; outsidePercent: number | null };
}

export interface RelatedFacts {
  name: string;
  role: string;
  relationship: Relationship;
  equipment: string | null;
  /**
   * Set on a "building-wide plant" point (related.ts, the plant fallback):
   * the building's only point of its kind, read because no serving unit is
   * recorded - NOT linked to this unit, so supporting evidence only. `water`
   * is what it reads, for the narrator's cap on causes.
   */
  buildingWide?: { onlyOneInBuilding: true; notLinkedTo: string; supportingEvidenceOnly: true; water: string };
  unit: string | null;
  kind: "numeric" | "boolean" | "text";
  /** Null when the related point's coverage was not judged: it logs on change, or has too few readings. */
  coveragePercent: number | null;
  readings: number;
  average?: number | null;
  lowest?: number | null;
  highest?: number | null;
  onPercentOfTime?: number;
  changesPerDay?: number;
  atFullPercentOfTime?: number;
  atClosedPercentOfTime?: number;
  setpointTracking?: Tracking;
  commandVsStatus?: CommandVsStatus;
  /** Its change, in its own unit, over the window of this point's largest rise / fall. */
  changeDuringThisPointsLargestRise?: number | null;
  changeDuringThisPointsLargestFall?: number | null;
  /** This (numeric) point's average while the related (boolean) point is on / off. */
  thisPointAverageWhileItIsOn?: number | null;
  thisPointAverageWhileItIsOff?: number | null;
  /** The related (numeric) point's average while this (boolean) point is on / off. */
  itsAverageWhileThisPointIsOn?: number | null;
  itsAverageWhileThisPointIsOff?: number | null;
}

export interface CommandVsStatus {
  command: string;
  status: string;
  judgedHours: number;
  commandedOnNotRunningHours: number;
  runningWithoutCommandHours: number;
  sustained: boolean;
}

export type CrossCheck =
  | {
      check: "output at full while off setpoint";
      output: string;
      measured: string;
      setpoint: string;
      fullAtOrAbovePercent: number;
      hours: number;
      percentOfJudged: number;
      sustained: boolean;
      reportsLevel: ReportsLevel;
    }
  | {
      check: "heating and cooling on together";
      heating: string;
      cooling: string;
      hours: number;
      days: number;
      sustained: boolean;
      reportsLevel: ReportsLevel;
    };

// ------------------------------------------------------------ small helpers

const r1 = (n: number) => Math.round(n * 10) / 10;
const pct = (part: number, whole: number) => (whole <= 0 ? 0 : r1((part / whole) * 100));
const hoursOf = (ms: number) => r1(ms / HOUR_MS);

function held(p: PointSeries, range: Interval): Segment[] {
  return segments(p, range);
}

/** A series that holds two states. A declared `bool`, or an undeclared one whose every value is 0 or 1. */
export function isBooleanSeries(p: PointSeries): boolean {
  if (p.dataType === "bool") return true;
  return p.dataType === "unknown" && p.samples.length > 0 && p.samples.every((s) => s.v === 0 || s.v === 1);
}

function isTextSeries(p: PointSeries): boolean {
  return p.dataType === "str" || p.dataType === "enum";
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[i]!;
}

function samplesIn(p: PointSeries, range: Interval): Array<{ t: number; v: number }> {
  return p.samples.filter((s) => s.t >= range.start && s.t < range.end);
}

function meanOf(values: number[]): number | null {
  return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;
}

/** The held value at an instant, or null where nothing is known. */
function valueAt(segs: Segment[], t: number): number | null {
  for (const s of segs) if (t >= s.start && t < s.end) return s.v;
  // The end of the range is exclusive; the last segment's value holds at it.
  const last = segs[segs.length - 1];
  return last !== undefined && last.end === t ? last.v : null;
}

/** A reports-style level from the comfort rule (Q3). */
function comfortLevel(percentOut: number, qualifies: boolean, maxDeviation: number): ReportsLevel {
  if (percentOut < WATCH_PERCENT || !qualifies) return "none";
  return percentOut >= ACTION_PERCENT || Math.abs(maxDeviation) >= ACTION_DEVIATION_F ? "action_needed" : "watch";
}

/** A reports-style level from the Phase 5 rule: Watch once persistent, Action Needed at half the judged time. */
function shareLevel(percentOut: number, qualifies: boolean): ReportsLevel {
  if (!qualifies || percentOut <= 0) return "none";
  return percentOut >= ACTION_SHARE_PERCENT ? "action_needed" : "watch";
}

// -------------------------------------------------- the point's own behaviour

export function saturationOf(p: PointSeries, range: Interval): Saturation {
  const segs = percentSegments(p, range);
  const knownMs = totalMs(known(segs));
  const full = whereTrue(segs, (v) => v >= DAMPER_FULL_PCT);
  const closed = whereTrue(segs, (v) => v <= VALVE_OPEN_PCT);
  return {
    fullAtOrAbovePercent: DAMPER_FULL_PCT,
    atFullPercentOfTime: pct(totalMs(full), knownMs),
    longestAtFullHours: hoursOf(longestMs(full)),
    closedAtOrBelowPercent: VALVE_OPEN_PCT,
    atClosedPercentOfTime: pct(totalMs(closed), knownMs),
    longestAtClosedHours: hoursOf(longestMs(closed)),
  };
}

/** The roles Q15 counts compressor starts on (dx.ts `stagePoints`). */
export const SHORT_CYCLE_ROLES: readonly string[] = ["compressor_status", "compressor_cmd", "cooling_stage_cmd"];

export function cyclingOf(p: PointSeries, range: Interval, timezone: string): Cycling {
  const segs = held(p, range);
  const knownIntervals = known(segs);
  const knownMs = totalMs(knownIntervals);
  let changes = 0;
  let starts = 0;
  for (let i = 1; i < segs.length; i += 1) {
    const prev = segs[i - 1]!;
    const cur = segs[i]!;
    // A gap is not a change: only touching segments are compared.
    if (prev.end !== cur.start) continue;
    const wasOn = prev.v >= 0.5;
    const isOn = cur.v >= 0.5;
    if (wasOn !== isOn) {
      changes += 1;
      if (isOn) starts += 1;
    }
  }
  const on = whereTrue(segs, (v) => v >= 0.5);
  const off = subtract(knownIntervals, on);
  const minutes = (list: Interval[]) => list.map((i) => (i.end - i.start) / MINUTE_MS);
  const days = knownMs / DAY_MS;
  const out: Cycling = {
    stateChanges: changes,
    changesPerDay: days <= 0 ? 0 : r1(changes / days),
    starts,
    onPercentOfTime: pct(totalMs(on), knownMs),
    medianOnMinutes: on.length === 0 ? null : Math.round(median(minutes(on))!),
    medianOffMinutes: off.length === 0 ? null : Math.round(median(minutes(off))!),
  };
  if (p.role !== null && SHORT_CYCLE_ROLES.includes(p.role)) {
    const why = cannotCountStarts(p);
    if (why !== null) {
      out.shortCycling = { judged: false, reason: why };
    } else {
      let peak = 0;
      const over: Interval[] = [];
      for (const stage of stageStarts(p, range)) {
        const s = slidingStarts(stage.starts, range);
        peak = Math.max(peak, s.peak);
        over.push(...s.over);
      }
      const daysOver = daysTouched(normalise(over), timezone).size;
      out.shortCycling = {
        judged: true,
        limitStartsPerHour: MAX_STARTS_PER_HOUR,
        peakStartsInAnHour: peak,
        daysOverLimit: daysOver,
        reportsLevel: daysOver >= SHORT_CYCLE_ACTION_DAYS ? "action_needed" : daysOver >= 1 ? "watch" : "none",
      };
    }
  }
  return out;
}

/**
 * Direction reversals: a zigzag over the readings, a swing counted once the
 * value has come back by `swingMin` from its last extreme. Only on readings
 * fine enough to show it - the same five-minute line Q15 draws for counting
 * starts - and never on averaged buckets.
 */
export function oscillationOf(p: PointSeries, range: Interval): Oscillation {
  if (p.bucketMs !== null) return { measured: false, reason: "readings were averaged into buckets for this long a period" };
  if (p.intervalS !== null && p.intervalS > SHORT_CYCLE_MAX_INTERVAL_S) {
    return { measured: false, reason: `logged every ${Math.round(p.intervalS / 60)} min, too coarse to show hunting` };
  }
  const pts = samplesIn(p, range);
  if (pts.length < OSCILLATION_MIN_READINGS) return { measured: false, reason: "too few readings" };
  const sorted = pts.map((s) => s.v).sort((a, b) => a - b);
  const spread = quantile(sorted, 0.95) - quantile(sorted, 0.05);
  let step = Number.POSITIVE_INFINITY;
  for (let i = 1; i < pts.length; i += 1) {
    const d = Math.abs(pts[i]!.v - pts[i - 1]!.v);
    if (d > 1e-9 && d < step) step = d;
  }
  const knownHours = totalMs(known(held(p, range))) / HOUR_MS;
  if (spread <= 0 || !Number.isFinite(step) || knownHours <= 0) {
    return { measured: true, reversalsPerHour: 0, peakReversalsInAnHour: 0, typicalSwing: null, swingCountedFrom: 0 };
  }
  const swingMin = Math.max(OSCILLATION_SWING_FRACTION * spread, 2 * step);

  let dir = 0;
  let pivot = pts[0]!.v;
  let ext = pts[0]!.v;
  let extT = pts[0]!.t;
  const swings: number[] = [];
  const reversalTimes: number[] = [];
  for (const s of pts.slice(1)) {
    if (dir === 0) {
      if (s.v - pivot >= swingMin) dir = 1;
      else if (pivot - s.v >= swingMin) dir = -1;
      if (dir !== 0) {
        ext = s.v;
        extT = s.t;
      }
      continue;
    }
    if ((s.v - ext) * dir > 0) {
      ext = s.v;
      extT = s.t;
    } else if ((ext - s.v) * dir >= swingMin) {
      swings.push(Math.abs(ext - pivot));
      reversalTimes.push(extT);
      pivot = ext;
      dir = -dir;
      ext = s.v;
      extT = s.t;
    }
  }
  // slidingStarts counts events in any sliding hour; here the events are reversals.
  const peak = slidingStarts(reversalTimes, range).peak;
  const typical = median(swings);
  return {
    measured: true,
    reversalsPerHour: r1(reversalTimes.length / knownHours),
    peakReversalsInAnHour: peak,
    typicalSwing: typical === null ? null : roundValue(typical),
    swingCountedFrom: roundValue(swingMin),
  };
}

// ------------------------------------------------------- setpoint tracking

interface TrackingRule {
  band: string | null;
  note?: string;
  /** Whether a slice is outside tolerance; values [measured, setpoint]. */
  outside: ((v: number[]) => boolean) | null;
  /** Converts a slice's values before the test (duct static to in. w.c.). */
  convert?: (v: number[]) => number[];
  /** "occupied" | "fan" | "plant" | "all". */
  judge: "occupied" | "fan" | "plant" | "all";
  level: "comfort" | "share";
}

const AIR_TEMP_ROLES = ["supply_air_temp", "discharge_air_temp"];
const PLANT_STATUS_ROLES = ["chiller_status", "boiler_status", "pump_status"];

function inWcFactor(unit: string | null): number {
  const u = (unit ?? "").toLowerCase();
  return /kilopascal|kpa/.test(u) ? 1000 / PA_PER_INWC : /pascal|^pa$/.test(u) ? 1 / PA_PER_INWC : 1;
}

function trackingRule(m: PointSeries, s: PointSeries, equipment: { roles: string[]; type: string | null }): TrackingRule {
  const mr = m.role ?? "";
  const sr = s.role ?? "";
  const celsius = isCelsius(m) || isCelsius(s);
  if (mr === "zone_temp") {
    if (celsius) return { band: null, note: "trended in °C; the reports judge comfort in °F only", outside: null, judge: "occupied", level: "comfort" };
    if (sr === "zone_temp_cooling_sp") {
      return { band: `more than ${BAND_F} °F above the cooling setpoint`, outside: (v) => v[0]! > v[1]! + BAND_F, judge: "occupied", level: "comfort" };
    }
    if (sr === "zone_temp_heating_sp") {
      return { band: `more than ${BAND_F} °F below the heating setpoint`, outside: (v) => v[0]! < v[1]! - BAND_F, judge: "occupied", level: "comfort" };
    }
    return { band: `±${BAND_F} °F`, outside: (v) => Math.abs(v[0]! - v[1]!) > BAND_F, judge: "occupied", level: "comfort" };
  }
  if (AIR_TEMP_ROLES.includes(mr)) {
    if (celsius) return { band: null, note: "trended in °C; the reports judge discharge air in °F only", outside: null, judge: "fan", level: "share" };
    const unit = classify(equipment.roles.map((role) => ({ role }) as PointSeries));
    const { band, kind } = datBand({ dx: unit.dx, hydronic: unit.hydronic, equipType: equipment.type });
    return { band: `±${band} °F (${kind})`, outside: (v) => Math.abs(v[0]! - v[1]!) > band, judge: "fan", level: "share" };
  }
  if (mr === "duct_static_pressure") {
    const fm = inWcFactor(m.unit);
    const fs = inWcFactor(s.unit);
    return {
      band: "±0.1 in. w.c. or 10% of setpoint, whichever is larger",
      convert: (v) => [v[0]! * fm, v[1]! * fs],
      outside: (v) => Math.abs(v[0]! - v[1]!) > staticTolerance(v[1]!),
      judge: "fan",
      level: "share",
    };
  }
  if (mr === "chw_supply_temp" && !celsius) {
    return { band: `±${CHWS_BAND_F} °F`, outside: (v) => Math.abs(v[0]! - v[1]!) > CHWS_BAND_F, judge: "plant", level: "share" };
  }
  if (mr === "hw_supply_temp" && !celsius) {
    return { band: `±${HWS_BAND_F} °F`, outside: (v) => Math.abs(v[0]! - v[1]!) > HWS_BAND_F, judge: "plant", level: "share" };
  }
  if (mr === "supply_air_flow") {
    return {
      band: `below ${Math.round(AIRFLOW_FRACTION * 100)}% of setpoint`,
      outside: (v) => v[1]! > 0 && v[0]! < AIRFLOW_FRACTION * v[1]!,
      judge: "occupied",
      level: "share",
    };
  }
  return { band: null, note: "the reports have no tolerance for this quantity", outside: null, judge: "all", level: "share" };
}

interface TrackingContext {
  range: Interval;
  timezone: string;
  /** Occupied intervals, or null when the building's occupied hours are not set. */
  occupied: Interval[] | null;
  /** Every series in the set, for the fan or plant status the judging needs. */
  all: PointSeries[];
  equipment: { roles: string[]; type: string | null };
}

/** Where a pair is judged, in words, and the intervals. */
function judging(rule: TrackingRule, m: PointSeries, ctx: TrackingContext): { words: string; within: Interval[] } {
  const sameEquipment = (roles: string[]) =>
    ctx.all.find((p) => p.role !== null && roles.includes(p.role) && p.equipmentId === m.equipmentId && p.pointId !== m.pointId) ?? null;
  if (rule.judge === "occupied") {
    if (ctx.occupied === null) return { words: "all hours (occupied hours are not set for this building)", within: [ctx.range] };
    return { words: "occupied hours", within: intersect(ctx.occupied, [ctx.range]) };
  }
  if (rule.judge === "fan") {
    const fan = sameEquipment(["supply_fan_status"]);
    if (fan === null) return { words: "all hours (no supply fan status among the points read)", within: [ctx.range] };
    const on = whereTrue(held(fan, ctx.range), (v) => v >= 0.5);
    return { words: `fan-on hours, after the first ${FAN_SETTLE_MS / MINUTE_MS} min of each run`, within: afterFirst(on, FAN_SETTLE_MS) };
  }
  if (rule.judge === "plant") {
    const status = sameEquipment(PLANT_STATUS_ROLES);
    if (status === null) return { words: "all hours (no plant status among the points read)", within: [ctx.range] };
    return { words: "hours the plant ran", within: whereTrue(held(status, ctx.range), (v) => v >= 0.5) };
  }
  return { words: "all hours", within: [ctx.range] };
}

interface TrackedSlices {
  rule: TrackingRule;
  words: string;
  within: Interval[];
  slices: Slice[];
}

function trackedSlices(m: PointSeries, s: PointSeries, ctx: TrackingContext, extra: Segment[][] = []): TrackedSlices {
  const rule = trackingRule(m, s, ctx.equipment);
  const { words, within } = judging(rule, m, ctx);
  const raw = align([held(m, ctx.range), held(s, ctx.range), ...extra], normalise(within));
  const slices = rule.convert === undefined ? raw : raw.map((x) => ({ ...x, values: [...rule.convert!(x.values.slice(0, 2)), ...x.values.slice(2)] }));
  return { rule, words, within, slices };
}

export function trackingOf(m: PointSeries, s: PointSeries, ctx: TrackingContext): Tracking {
  const { rule, words, slices } = trackedSlices(m, s, ctx);
  const judgedMs = slicesMs(slices);
  const offset = slicesMean(slices, (v) => v[0]! - v[1]!);
  const base: Tracking = {
    measured: m.name,
    setpoint: s.name,
    judgedOver: words,
    judgedHours: hoursOf(judgedMs),
    averageOffset: offset === null ? null : roundValue(offset),
    offsetUnit: rule.convert !== undefined ? "in. w.c." : unitSymbol(m.unit),
    band: rule.band,
  };
  if (rule.outside === null || judgedMs === 0) return rule.note === undefined ? base : { ...base, note: rule.note };
  const out = slices.filter((x) => rule.outside!(x.values));
  const outMs = slicesMs(out);
  const outIntervals = slicesWhere(out, () => true);
  const aboveMs = slicesMs(out.filter((x) => x.values[0]! > x.values[1]!));
  const persisted = persistence(outIntervals, ctx.timezone);
  let maxDev = 0;
  for (const x of out) {
    const d = x.values[0]! - x.values[1]!;
    if (Math.abs(d) > Math.abs(maxDev)) maxDev = d;
  }
  const percentOut = pct(outMs, judgedMs);
  return {
    ...base,
    outsidePercent: percentOut,
    hoursOutside: hoursOf(outMs),
    longestOutsideHours: hoursOf(longestMs(outIntervals)),
    mostly: outMs === 0 ? null : aboveMs >= outMs / 2 ? "above" : "below",
    sustained: persisted.qualifies && outMs > 0,
    reportsLevel: rule.level === "comfort" ? comfortLevel(percentOut, persisted.qualifies, maxDev) : shareLevel(percentOut, persisted.qualifies),
  };
}

export function commandVsStatusOf(cmd: PointSeries, status: PointSeries, range: Interval, timezone: string): CommandVsStatus {
  const slices = align([held(cmd, range), held(status, range)], [range]);
  const notRunning = slices.filter((x) => x.values[0]! >= 0.5 && x.values[1]! < 0.5);
  const uncommanded = slices.filter((x) => x.values[0]! < 0.5 && x.values[1]! >= 0.5);
  const disagree = normalise([...slicesWhere(notRunning, () => true), ...slicesWhere(uncommanded, () => true)]);
  return {
    command: cmd.name,
    status: status.name,
    judgedHours: hoursOf(slicesMs(slices)),
    commandedOnNotRunningHours: hoursOf(slicesMs(notRunning)),
    runningWithoutCommandHours: hoursOf(slicesMs(uncommanded)),
    sustained: disagree.length > 0 && persistence(disagree, timezone).qualifies,
  };
}

// ------------------------------------------------------------ cross checks

/** The quantity each control output acts on - Q7's damper and zone, Q9's valves and discharge air, Q10's fan and static. */
export const OUTPUT_CONTROLS: Readonly<Record<string, readonly string[]>> = {
  vav_damper_cmd: ["zone_temp"],
  reheat_valve_cmd: ["zone_temp"],
  cooling_valve_cmd: AIR_TEMP_ROLES,
  heating_valve_cmd: AIR_TEMP_ROLES,
  supply_fan_speed: ["duct_static_pressure"],
};

/** For a reheat valve the heating setpoint is the one it answers to; for the rest a single setpoint first. */
function setpointPreference(outputRole: string): string[] {
  return outputRole === "reheat_valve_cmd"
    ? ["zone_temp_sp", "zone_temp_heating_sp", "zone_temp_cooling_sp"]
    : ["zone_temp_sp", "zone_temp_cooling_sp", "zone_temp_heating_sp", "supply_air_temp_sp", "discharge_air_temp_sp", "duct_static_pressure_sp"];
}

// ---------------------------------------------------------------- assembly

export interface FactsInput {
  version: number;
  timezone: string;
  current: Interval;
  previous: Interval;
  primary: {
    series: PointSeries;
    previous: PointSeries | null;
    name: string;
    role: string | null;
    roleLabel: string | null;
    kind: "numeric" | "boolean";
    states: { on: string; off: string } | null;
    equipmentLabel: string | null;
    servingUnitLabel: string | null;
  };
  /** The page-consistent numbers: level, daily shape, breaks, flags, largest rise and fall. */
  stats: TrendStats;
  /** The page's expected interval for the point, seconds; null is a change-of-value trend. */
  primaryExpectedS: number | null;
  /** The windows of the largest rise and fall, for "did the related point move with it". */
  runWindows: { rise: Interval | null; fall: Interval | null };
  related: Array<{ pick: RelatedPick; roleLabel: string; series: PointSeries | null; previous: PointSeries | null }>;
  selection: RelatedSelection;
  vocab: ReadonlyMap<string, VocabRole>;
  equipment: { roles: string[]; type: string | null };
  /** Occupied intervals over both periods; null when the building's occupied hours are not set. */
  occupied: Interval[] | null;
  scheduleSource: string | null;
}

export function buildFacts(input: FactsInput): TrendFacts {
  const { stats, timezone, current, previous } = input;
  const primary = input.primary.series;
  const role = input.primary.role !== null && input.primary.role !== "unclassified" ? input.primary.role : null;
  const vocabRole = role === null ? undefined : input.vocab.get(role);
  const measurement = vocabRole?.measurement ?? null;
  const isPosition = role !== null && (measurement === "position" || measurement === "speed");
  const isControlled = role !== null && [...input.vocab.values()].some((v) => v.setpointFor === role);
  const isOutput = role !== null && vocabRole?.isCommand === true && isPosition;
  const isCycling = input.primary.kind === "boolean" || measurement === "status";
  const boolean = input.primary.kind === "boolean";

  // --- data quality first, by the one coverage rule (coverage.ts). A point
  // with an expected interval is judged by the page's own missing share,
  // which the Data health tile shows. A point with none is NOT JUDGED: no
  // change is its normal week, so its covered share is null - never 100% -
  // and only what the collector recorded as lost can put it under the floor.
  const interval = stats.breaks.judged;
  const coveredPercent = interval ? r1(100 - stats.breaks.missingPercent) : null;
  const underFloor = 100 - stats.breaks.missingPercent < DEFAULT_MIN_COVERAGE * 100;
  const stuck = stats.flags.stuck;
  const outOfRange = stats.flags.outOfRange;
  const poor = underFloor || stuck !== null || outOfRange !== null;
  // A break in an interval trend, a stretch the collector recorded as lost, or a record with no value.
  const gaps = stats.breaks.count > 0 || stats.breaks.missingPercent > 0 || stats.flags.recordsWithNoValue > 0;
  const dataQuality: TrendFacts["dataQuality"] = {
    verdict: poor ? "poor" : gaps ? "gaps" : "good",
    readings: stats.readings,
    expected: stats.breaks.expected,
    coveredPercent,
    coverageBasis: interval
      ? "interval trend"
      : primary.noInterval === "too_few_readings"
        ? "not judged: too few readings to measure an interval"
        : "not judged: logs on change",
    recordedLossPercent: interval ? 0 : stats.breaks.missingPercent,
    reportsMinimumCoveredPercent: Math.round(DEFAULT_MIN_COVERAGE * 100),
    collectionBreaks: stats.breaks.count,
    longestBreakHours: stats.breaks.longestHours,
    missingPercent: stats.breaks.missingPercent,
    recordsWithNoValue: stats.flags.recordsWithNoValue,
    stuck,
    outOfPhysicalRange: outOfRange,
  };

  // --- level and shape, as the page computes them
  const pattern = stats.dailyPattern;
  const level: TrendFacts["level"] = {
    drawnFrom: stats.drawnFrom,
    average: stats.average,
    lowest: stats.lowest,
    highest: stats.highest,
    averageIs: boolean ? "percent of readings on" : "value",
    byHour: pattern === null ? null : pattern.byHour.map((h) => [h.hour, h.average]),
    highestHour: pattern?.highestHour ? [pattern.highestHour.hour, pattern.highestHour.average] : null,
    lowestHour: pattern?.lowestHour ? [pattern.lowestHour.hour, pattern.lowestHour.average] : null,
    largestRise: stats.longestRise,
    largestFall: stats.longestFall,
  };

  // --- behaviour, only what applies to the role and the data type
  const behaviour: TrendFacts["behaviour"] = {};
  if (isPosition && !boolean) behaviour.saturation = saturationOf(primary, current);
  if (isCycling) behaviour.cycling = cyclingOf(primary, current, timezone);
  if ((isOutput || isControlled) && !boolean) behaviour.oscillation = oscillationOf(primary, current);

  // --- the schedule, only when the building has occupied hours set
  const schedule: TrendFacts["schedule"] =
    input.occupied === null || stats.occupancy === null
      ? { configured: false }
      : {
          configured: true,
          source: input.scheduleSource ?? stats.occupancy.source,
          occupiedPercentOfReadings: stats.occupancy.occupiedPercentOfReadings,
          occupiedAverage: stats.occupancy.occupiedAverage,
          unoccupiedAverage: stats.occupancy.unoccupiedAverage,
        };

  // --- related points
  const all: PointSeries[] = [primary, ...input.related.map((r) => r.series).filter((s): s is PointSeries => s !== null)];
  const ctx: TrackingContext = { range: current, timezone, occupied: input.occupied, all, equipment: input.equipment };
  const prevAll: PointSeries[] = [
    ...(input.primary.previous === null ? [] : [input.primary.previous]),
    ...input.related.map((r) => r.previous).filter((s): s is PointSeries => s !== null),
  ];
  const prevCtx: TrackingContext = { ...ctx, range: previous, all: prevAll };
  const prevOf = (id: string) => prevAll.find((p) => p.pointId === id) ?? null;
  const setpointFor = (p: PointSeries) => (p.role === null ? null : (input.vocab.get(p.role)?.setpointFor ?? null));
  const statusOf = (p: PointSeries) => (p.role === null ? null : (input.vocab.get(p.role)?.statusOf ?? null));

  const related: RelatedFacts[] = [];
  for (const r of input.related) {
    const s = r.series;
    const base: RelatedFacts = {
      name: r.pick.name,
      role: r.roleLabel,
      relationship: r.pick.relationship,
      equipment: r.pick.equipmentName,
      ...(r.pick.relationship === "building-wide plant"
        ? {
            buildingWide: {
              onlyOneInBuilding: true,
              notLinkedTo: input.selection.plantFallback.find((f) => f.used?.pointId === r.pick.pointId)?.forEquipment ?? "this unit",
              supportingEvidenceOnly: true,
              water: PLANT_SUPPLY_WATER[r.pick.role] ?? r.roleLabel.toLowerCase(),
            },
          }
        : {}),
      unit: s === null ? null : unitSymbol(s.unit),
      kind: s === null || isTextSeries(s) ? "text" : isBooleanSeries(s) ? "boolean" : "numeric",
      coveragePercent: s === null ? 0 : s.coverageJudged ? r1(s.coverage * 100) : null,
      readings: s?.readingCount ?? 0,
    };
    if (s === null || base.kind === "text" || s.samples.length === 0) {
      related.push(base);
      continue;
    }
    const values = samplesIn(s, current).map((x) => x.v);
    if (base.kind === "numeric") {
      const avg = meanOf(values);
      base.average = avg === null ? null : roundValue(avg);
      base.lowest = values.length === 0 ? null : roundValue(Math.min(...values));
      base.highest = values.length === 0 ? null : roundValue(Math.max(...values));
      const m = s.role === null ? null : (input.vocab.get(s.role)?.measurement ?? null);
      if (m === "position" || m === "speed") {
        const sat = saturationOf(s, current);
        base.atFullPercentOfTime = sat.atFullPercentOfTime;
        base.atClosedPercentOfTime = sat.atClosedPercentOfTime;
      }
    } else {
      const c = cyclingOf(s, current, timezone);
      base.onPercentOfTime = c.onPercentOfTime;
      base.changesPerDay = c.changesPerDay;
    }

    // Setpoint tracking, when the pair is the primary and this point, or two related points.
    const pair = pairWith(s, all, setpointFor);
    if (pair !== null && (pair.measured.pointId === primary.pointId || pair.setpoint.pointId === primary.pointId || pair.setpoint.pointId === s.pointId)) {
      const t = trackingOf(pair.measured, pair.setpoint, ctx);
      const pm = prevOf(pair.measured.pointId);
      const ps = prevOf(pair.setpoint.pointId);
      if (pm !== null && ps !== null) {
        const p = trackingOf(pm, ps, prevCtx);
        if (p.judgedHours > 0) t.previous = { averageOffset: p.averageOffset, outsidePercent: p.outsidePercent ?? null };
      }
      base.setpointTracking = t;
    }

    // Command against status, when this point and the primary are the pair.
    if (statusOf(s) === input.primary.role && role !== null) base.commandVsStatus = commandVsStatusOf(primary, s, current, timezone);
    else if (statusOf(primary) === s.role && s.role !== null) base.commandVsStatus = commandVsStatusOf(s, primary, current, timezone);

    // Did it move with this point?
    const relBoolean = base.kind === "boolean";
    if (!boolean && !relBoolean) {
      const segs = held(s, current);
      const change = (w: Interval | null) => {
        if (w === null) return undefined;
        const a = valueAt(segs, w.start);
        const b = valueAt(segs, w.end);
        return a === null || b === null ? null : roundValue(b - a);
      };
      const rise = change(input.runWindows.rise);
      const fall = change(input.runWindows.fall);
      if (rise !== undefined) base.changeDuringThisPointsLargestRise = rise;
      if (fall !== undefined) base.changeDuringThisPointsLargestFall = fall;
    } else if (!boolean && relBoolean) {
      const split = splitBy(primary, s, current);
      base.thisPointAverageWhileItIsOn = split.on;
      base.thisPointAverageWhileItIsOff = split.off;
    } else if (boolean && !relBoolean) {
      const split = splitBy(s, primary, current);
      base.itsAverageWhileThisPointIsOn = split.on;
      base.itsAverageWhileThisPointIsOff = split.off;
    }
    related.push(base);
  }

  // The primary's own setpoint tracking shows on its setpoint's entry above;
  // a primary that is the setpoint shows it on the measured point's entry.

  // --- cross checks
  const crossChecks = crossChecksFor(primary, all, ctx, input);

  // --- the previous period, the same measures, one period back
  const prev = input.primary.previous;
  const previousPeriod: PreviousPeriod = {
    note: "the period of equal length just before this one; one period back only",
    from: formatLocal(previous.start, timezone),
    to: formatLocal(previous.end, timezone),
    readings: prev?.readingCount ?? 0,
  };
  if (prev !== null && prev.readingCount > 0) {
    const values = samplesIn(prev, previous).map((x) => x.v);
    previousPeriod.coveragePercent = prev.coverageJudged ? r1(prev.coverage * 100) : null;
    if (boolean) {
      previousPeriod.onPercentOfTime = cyclingOf(prev, previous, timezone).onPercentOfTime;
    } else {
      const avg = meanOf(values);
      previousPeriod.average = avg === null ? null : roundValue(avg);
      previousPeriod.lowest = values.length === 0 ? null : roundValue(Math.min(...values));
      previousPeriod.highest = values.length === 0 ? null : roundValue(Math.max(...values));
    }
    if (behaviour.saturation !== undefined) {
      const sat = saturationOf(prev, previous);
      previousPeriod.atFullPercentOfTime = sat.atFullPercentOfTime;
      previousPeriod.atClosedPercentOfTime = sat.atClosedPercentOfTime;
    }
    if (behaviour.cycling !== undefined) previousPeriod.changesPerDay = cyclingOf(prev, previous, timezone).changesPerDay;
    if (behaviour.oscillation?.measured === true) {
      const o = oscillationOf(prev, previous);
      if (o.measured) previousPeriod.reversalsPerHour = o.reversalsPerHour;
    }
    if (schedule.configured && input.occupied !== null) {
      const occ = intersect(input.occupied, [previous]);
      const inOcc = (t: number) => occ.some((i) => t >= i.start && t < i.end);
      const pts = samplesIn(prev, previous);
      const o = meanOf(pts.filter((x) => inOcc(x.t)).map((x) => x.v));
      const u = meanOf(pts.filter((x) => !inOcc(x.t)).map((x) => x.v));
      const scale = (n: number | null) => (n === null ? null : boolean ? r1(n * 100) : roundValue(n));
      previousPeriod.occupiedAverage = scale(o);
      previousPeriod.unoccupiedAverage = scale(u);
    }
  }

  // --- what code flagged
  const detected: string[] = [];
  if (underFloor) detected.push("data: coverage under the reports' minimum");
  if (stuck !== null) detected.push("data: value stopped changing");
  if (outOfRange !== null) detected.push("data: reading outside physical range");
  for (const r of related) {
    const t = r.setpointTracking;
    if (t?.reportsLevel !== undefined && t.reportsLevel !== "none") detected.push(`setpoint tracking: ${t.measured} (${t.reportsLevel.replace("_", " ")})`);
    if (r.commandVsStatus?.sustained === true) detected.push(`command and status disagree: ${r.commandVsStatus.command}`);
  }
  for (const c of crossChecks) if (c.reportsLevel !== "none") detected.push(`${c.check} (${c.reportsLevel.replace("_", " ")})`);
  const sc = behaviour.cycling?.shortCycling;
  if (sc?.judged === true && sc.reportsLevel !== "none") detected.push(`short cycling (${sc.reportsLevel.replace("_", " ")})`);

  // --- what the data could not show, known to code
  const limitations: string[] = [];
  if (role === null) limitations.push("No role is assigned to this point, so it is described, not diagnosed. Assigning one in Settings -> Points would allow a diagnosis.");
  else if (input.selection.reason === "no_equipment") limitations.push("The point is not assigned to equipment, so its setpoint and partner points cannot be found.");
  if (input.selection.noServingUnit) limitations.push(`No serving unit is recorded for ${input.primary.equipmentLabel ?? "its equipment"}.`);
  for (const f of input.selection.plantFallback) {
    const what = (input.vocab.get(f.role)?.displayName ?? f.role).toLowerCase();
    const unit = f.forEquipment ?? "this unit";
    if (f.used !== null && f.used.relationship === "building-wide plant") {
      const on = f.used.equipmentName === null ? "" : `, on ${f.used.equipmentName}`;
      limitations.push(`The ${what} read is the building's only one${on}. It is not linked to ${unit}, so it can support a cause but not confirm one.`);
    } else if (f.inBuilding > 1) {
      limitations.push(`The building has ${f.inBuilding} ${what} points and none is linked to ${unit}, so none was read.`);
    }
  }
  if (!schedule.configured) limitations.push("Occupied hours are not set for this building, so nothing here can say whether it should run at night or at weekends.");
  if (primary.bucketMs !== null) limitations.push("The period is long enough that readings were averaged into buckets.");

  return {
    version: input.version,
    point: {
      name: input.primary.name,
      role: role === null ? null : input.primary.roleLabel,
      unit: boolean ? null : unitSymbol(primary.unit),
      kind: input.primary.kind,
      states: input.primary.states,
      equipment: input.primary.equipmentLabel,
      servingUnit: input.primary.servingUnitLabel,
    },
    period: { from: stats.period.from, to: stats.period.to, days: stats.period.days, timezone },
    dataQuality,
    level,
    behaviour,
    schedule,
    previousPeriod,
    related,
    crossChecks,
    detected,
    notTrended: input.selection.notTrended,
    trendedNotUsed: input.selection.overCap,
    limitations,
  };
}

/** The measured / setpoint pair `p` belongs to among `all`, if any. */
function pairWith(
  p: PointSeries,
  all: PointSeries[],
  setpointFor: (p: PointSeries) => string | null,
): { measured: PointSeries; setpoint: PointSeries } | null {
  const target = setpointFor(p);
  if (target !== null) {
    const m = all.find((x) => x.role === target && x.equipmentId === p.equipmentId && x.pointId !== p.pointId);
    return m === undefined ? null : { measured: m, setpoint: p };
  }
  const sp = all.find((x) => setpointFor(x) === p.role && p.role !== null && x.equipmentId === p.equipmentId && x.pointId !== p.pointId);
  return sp === undefined ? null : { measured: p, setpoint: sp };
}

/** The numeric series' time-weighted average while the boolean one is on, and off. */
function splitBy(numeric: PointSeries, flag: PointSeries, range: Interval): { on: number | null; off: number | null } {
  const slices = align([held(numeric, range), held(flag, range)], [range]);
  const on = slicesMean(slices.filter((x) => x.values[1]! >= 0.5), (v) => v[0]!);
  const off = slicesMean(slices.filter((x) => x.values[1]! < 0.5), (v) => v[0]!);
  return { on: on === null ? null : roundValue(on), off: off === null ? null : roundValue(off) };
}

function crossChecksFor(primary: PointSeries, all: PointSeries[], ctx: TrackingContext, input: FactsInput): CrossCheck[] {
  const out: CrossCheck[] = [];
  const setpointFor = (p: PointSeries) => (p.role === null ? null : (input.vocab.get(p.role)?.setpointFor ?? null));

  // A control output at full while the quantity it controls is off setpoint (Q7's shape).
  for (const o of all) {
    const controls = o.role === null ? undefined : OUTPUT_CONTROLS[o.role];
    if (controls === undefined) continue;
    const m = all.find((x) => x.role !== null && controls.includes(x.role) && x.equipmentId === o.equipmentId);
    if (m === undefined) continue;
    const prefs = setpointPreference(o.role!);
    const s = prefs
      .map((pr) => all.find((x) => x.role === pr && setpointFor(x) === m.role && x.equipmentId === m.equipmentId))
      .find((x) => x !== undefined);
    if (s === undefined) continue;
    if (![o.pointId, m.pointId, s.pointId].includes(primary.pointId)) continue;
    const t = trackedSlices(m, s, ctx, [percentSegments(o, ctx.range)]);
    if (t.rule.outside === null) continue;
    const judgedMs = slicesMs(t.slices);
    if (judgedMs === 0) continue;
    const hit = t.slices.filter((x) => x.values[2]! >= DAMPER_FULL_PCT && t.rule.outside!(x.values));
    const hitMs = slicesMs(hit);
    const intervals = slicesWhere(hit, () => true);
    const qualifies = hitMs > 0 && persistence(intervals, ctx.timezone).qualifies;
    const percent = pct(hitMs, judgedMs);
    out.push({
      check: "output at full while off setpoint",
      output: o.name,
      measured: m.name,
      setpoint: s.name,
      fullAtOrAbovePercent: DAMPER_FULL_PCT,
      hours: hoursOf(hitMs),
      percentOfJudged: percent,
      sustained: qualifies,
      reportsLevel: shareLevel(percent, qualifies),
    });
  }

  // Heating and cooling on together (Q11), when the primary is one side.
  const isHeat = (p: PointSeries) => p.role !== null && HEATING_ROLES.includes(p.role);
  const isCool = (p: PointSeries) => p.role !== null && COOLING_ROLES.includes(p.role);
  if (isHeat(primary) || isCool(primary)) {
    const heat = all.filter((p) => isHeat(p) && p.equipmentId === primary.equipmentId);
    const cool = all.filter((p) => isCool(p) && p.equipmentId === primary.equipmentId);
    if (heat.length > 0 && cool.length > 0) {
      const both = intersect(anyActive(heat, ctx.range, VALVE_OPEN_PCT), anyActive(cool, ctx.range, VALVE_OPEN_PCT));
      const ms = totalMs(both);
      const persisted = persistence(both, ctx.timezone);
      const hours = hoursOf(ms);
      const sustained = ms > 0 && persisted.qualifies;
      out.push({
        check: "heating and cooling on together",
        heating: heat.map((p) => p.name).join(", "),
        cooling: cool.map((p) => p.name).join(", "),
        hours,
        days: persisted.days,
        sustained,
        reportsLevel: !sustained ? "none" : hours >= ENERGY_ACTION_HOURS ? "action_needed" : "watch",
      });
    }
  }
  return out;
}

/**
 * Code's own sentence on the data, shown on the card BEFORE anything the
 * model wrote: why the data is poor (under the reports' coverage floor, a
 * value that stopped changing, a reading outside physical range), then the
 * collection breaks, which are never the equipment stopping. Null when there
 * is nothing to say.
 */
export function describeDataQuality(facts: TrendFacts): { verdict: TrendFacts["dataQuality"]["verdict"]; note: string | null } {
  const q = facts.dataQuality;
  const unit = facts.point.unit === null ? "" : ` ${facts.point.unit}`;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const parts: string[] = [];
  if (q.stuck !== null) {
    parts.push(`The value has stopped changing: ${plural(q.stuck.distinctValues, "distinct value")} in ${plural(q.stuck.readings, "reading")}. Treat it as a sensor or data problem before an equipment one.`);
  }
  if (q.outOfPhysicalRange !== null) {
    const r = q.outOfPhysicalRange;
    const seen = r.lowest !== null ? `as low as ${r.lowest}${unit}` : `as high as ${r.highest}${unit}`;
    parts.push(`Readings ${seen} are outside what ${r.label} can physically read: a sensor or wiring problem, not a real condition.`);
  }
  if (q.coveredPercent !== null && q.coveredPercent < q.reportsMinimumCoveredPercent) {
    parts.push(`Readings cover ${q.coveredPercent}% of this period; the reports need ${q.reportsMinimumCoveredPercent}% to judge.`);
  }
  if (q.coveredPercent === null) {
    // Not judged is said, never left to read as complete.
    parts.push(
      q.coverageBasis === "not judged: logs on change"
        ? "This point logs on change, so its coverage is not judged: a quiet spell is taken as no change, not as missing data."
        : "There are too few readings to measure a logging interval, so its coverage is not judged: a quiet spell cannot be told from missing data.",
    );
    if (q.recordedLossPercent > 0) {
      parts.push(`${q.recordedLossPercent}% of the period is inside gaps the collector recorded as lost.`);
    }
  }
  if (q.collectionBreaks > 0) {
    parts.push(
      `${plural(q.collectionBreaks, "collection break")}, the longest ${q.longestBreakHours ?? 0} h; ${q.missingPercent}% of the period has no readings. A gap means the platform received nothing - it does not mean the equipment stopped.`,
    );
  }
  if (q.recordsWithNoValue > 0) parts.push(`${plural(q.recordsWithNoValue, "record")} logged with no value.`);
  return { verdict: q.verdict, note: parts.length === 0 ? null : parts.join(" ") };
}
