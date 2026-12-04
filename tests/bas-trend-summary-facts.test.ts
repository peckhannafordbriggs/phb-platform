import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BAS_POINT_ROLES } from "../prisma/bas-vocabularies";
import { DEFAULT_MIN_COVERAGE } from "@/lib/modules/bas/reports/library";
import { BAND_F } from "@/lib/modules/bas/reports/engine/analysis/comfort";
import { DAMPER_FULL_PCT, MAX_STARTS_PER_HOUR, VALVE_OPEN_PCT } from "@/lib/modules/bas/reports/engine/analysis/thresholds";
import type { Interval, PointSeries } from "@/lib/modules/bas/reports/engine/types";
import { expectedInterval, summariseBreaks, type TrendBreak } from "@/lib/modules/bas/interval";
import {
  buildFacts,
  cyclingOf,
  describeDataQuality,
  oscillationOf,
  saturationOf,
  type FactsInput,
  type TrendFacts,
} from "@/lib/modules/bas/trend-summary/facts";
import type { RelatedPick, RelatedSelection, VocabRole } from "@/lib/modules/bas/trend-summary/related";
import { computeTrendStats, longestRuns } from "@/lib/modules/bas/trend-summary/stats";
import { handmade } from "./bas-series-fields";

/**
 * The facts packet (2026-11-30): what code computes before the model is
 * asked anything. Every judgement threshold is the reports engine's own,
 * imported; these tests drive each computation over synthetic series whose
 * answer is known, and hold the thresholds to their source.
 */

const NY = "America/New_York";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
// Monday 16 November 2026, 00:00 in New York.
const T0 = Date.UTC(2026, 10, 16, 5);
const WEEK: Interval = { start: T0, end: T0 + 7 * DAY };
const BEFORE: Interval = { start: T0 - 7 * DAY, end: T0 };

const vocab = new Map<string, VocabRole>(
  BAS_POINT_ROLES.map((r) => [
    r.pointRole,
    {
      pointRole: r.pointRole,
      displayName: r.displayName,
      measurement: r.measurement,
      isSetpoint: r.isSetpoint ?? false,
      isCommand: r.isCommand ?? false,
      isStatus: r.isStatus ?? false,
      setpointFor: r.setpointFor ?? null,
      statusOf: r.statusOf ?? null,
    },
  ]),
);

let ids = 0;
/** A series stepping every `stepMs` over `range`, valued by `at(t)` (null leaves a hole). */
function series(
  at: (t: number) => number | null,
  opts: { range?: Interval; stepMs?: number; role?: string | null; name?: string; unit?: string | null; dataType?: string; intervalS?: number | null; equipmentId?: string | null; coverage?: number } = {},
): PointSeries {
  const range = opts.range ?? WEEK;
  const step = opts.stepMs ?? 15 * MIN;
  const samples: Array<{ t: number; v: number }> = [];
  for (let t = range.start; t < range.end; t += step) {
    const v = at(t);
    if (v !== null) samples.push({ t, v });
  }
  const role = opts.role === undefined ? null : opts.role;
  const v = role === null ? undefined : vocab.get(role);
  ids += 1;
  return handmade({
    pointId: String(ids),
    name: opts.name ?? `P${ids}`,
    role,
    measurement: v?.measurement ?? null,
    isSetpoint: v?.isSetpoint ?? false,
    isStatus: v?.isStatus ?? false,
    isCommand: v?.isCommand ?? false,
    unit: opts.unit === undefined ? null : opts.unit,
    dataType: opts.dataType ?? "real",
    equipmentId: opts.equipmentId === undefined ? "10" : opts.equipmentId,
    equipmentName: "V4_22",
    stationId: "1",
    intervalS: opts.intervalS === undefined ? step / 1000 : opts.intervalS,
    coverage: opts.coverage ?? 1,
    carryIn: null,
    carryInAt: null,
    samples,
    readingCount: samples.length,
    gaps: [],
    bucketMs: null,
  });
}

/** Local hour of day in New York. */
const hourOf = (t: number) => Number(new Date(t).toLocaleString("en-US", { hour: "2-digit", hour12: false, timeZone: NY })) % 24;
const dayOf = (t: number) => Math.floor((t - T0) / DAY);

// ---------------------------------------------------------- own behaviour

describe("time at full and closed, by the reports' own lines", () => {
  it("a damper at 100% from noon to 22:00 every day is at full 41.7% of the time, ten hours at a stretch", () => {
    const damper = series((t) => (hourOf(t) >= 12 && hourOf(t) < 22 ? 100 : 40), { role: "vav_damper_cmd", unit: "percent" });
    const s = saturationOf(damper, WEEK);
    expect(s).toMatchObject({ fullAtOrAbovePercent: DAMPER_FULL_PCT, closedAtOrBelowPercent: VALVE_OPEN_PCT, atFullPercentOfTime: 41.7, longestAtFullHours: 10, atClosedPercentOfTime: 0 });
  });
});

describe("cycling", () => {
  it("counts state changes and starts, the share on and the typical run", () => {
    const fan = series((t) => (hourOf(t) >= 8 && hourOf(t) < 18 ? 1 : 0), { role: "supply_fan_status", dataType: "bool" });
    const c = cyclingOf(fan, WEEK, NY);
    expect(c.starts).toBe(7);
    expect(c.stateChanges).toBe(14);
    expect(c.changesPerDay).toBe(2);
    expect(c.onPercentOfTime).toBe(41.7);
    expect(c.medianOnMinutes).toBe(600);
    expect(c.shortCycling).toBeUndefined();
  });

  it("judges a compressor's starts against the spec's limit, and refuses a trend too coarse to show them", () => {
    // One-minute readings; on day 2 from 14:00 a 5-minutes-on, 5-off pattern for an hour: six starts.
    const at = (t: number) => {
      if (dayOf(t) === 2 && hourOf(t) === 14) return Math.floor((t % (10 * MIN)) / (5 * MIN)) === 0 ? 1 : 0;
      return 0;
    };
    const fine = series(at, { role: "compressor_status", dataType: "bool", stepMs: MIN, intervalS: 60 });
    const c = cyclingOf(fine, WEEK, NY);
    expect(c.shortCycling).toMatchObject({ judged: true, limitStartsPerHour: MAX_STARTS_PER_HOUR, peakStartsInAnHour: 6, daysOverLimit: 1, reportsLevel: "watch" });

    const coarse = series(at, { role: "compressor_status", dataType: "bool", stepMs: MIN, intervalS: 900 });
    expect(cyclingOf(coarse, WEEK, NY).shortCycling).toMatchObject({ judged: false });
  });
});

describe("oscillation (hunting), measured and never judged", () => {
  const day: Interval = { start: T0, end: T0 + DAY };
  it("counts about two reversals per cycle on a one-minute trend", () => {
    const dat = series((t) => 55 + 2 * Math.sin((2 * Math.PI * (t - T0)) / (10 * MIN)), { range: day, stepMs: MIN, intervalS: 60, role: "supply_air_temp", unit: "fahrenheit" });
    const o = oscillationOf(dat, day);
    expect(o.measured).toBe(true);
    if (!o.measured) return;
    expect(o.reversalsPerHour).toBeGreaterThan(10);
    expect(o.reversalsPerHour).toBeLessThanOrEqual(12);
    expect(o.typicalSwing).toBeGreaterThan(3);
  });

  it("does not count one-count sensor flicker as hunting", () => {
    const flicker = series((t) => (Math.floor((t - T0) / MIN) % 2 === 0 ? 55 : 55.1), { range: day, stepMs: MIN, intervalS: 60, role: "supply_air_temp" });
    const o = oscillationOf(flicker, day);
    expect(o).toMatchObject({ measured: true, reversalsPerHour: 0 });
  });

  it("says a thirty-minute trend is too coarse to show it", () => {
    const coarse = series(() => 55, { range: day, stepMs: 30 * MIN, intervalS: 1800, role: "supply_air_temp" });
    expect(oscillationOf(coarse, day)).toEqual({ measured: false, reason: "logged every 30 min, too coarse to show hunting" });
  });
});

// ---------------------------------------------------------------- assembly

const pick = (s: PointSeries, relationship: RelatedPick["relationship"]): RelatedPick => ({
  pointId: s.pointId,
  name: s.name,
  role: s.role!,
  equipmentId: s.equipmentId,
  equipmentName: s.equipmentName,
  readings: s.readingCount,
  relationship,
});

interface Build {
  primary: PointSeries;
  before?: PointSeries | null;
  kind?: "numeric" | "boolean";
  related?: Array<{ series: PointSeries; before?: PointSeries | null; relationship: RelatedPick["relationship"] }>;
  occupied?: Interval[] | null;
  breaks?: TrendBreak[];
  stuck?: boolean;
  selection?: Partial<RelatedSelection>;
  /** A change-of-value trend: judged by recorded gaps, not the missing share. */
  cov?: boolean;
}

/** The packet as the service builds it, over fixture series. */
function facts(b: Build): TrendFacts {
  const p = b.primary;
  const kind = b.kind ?? (p.dataType === "bool" ? "boolean" : "numeric");
  const values = p.samples.map((s) => s.v);
  const samples = p.samples.map((s) => ({ tsMs: s.t, value: s.v }));
  const range = { fromMs: WEEK.start, toMs: WEEK.end };
  const stats = computeTrendStats({
    pointName: p.name,
    unit: p.unit,
    valueKind: kind,
    states: kind === "boolean" ? { on: "On", off: "Off" } : null,
    timezone: NY,
    range,
    samples,
    bucketLabel: null,
    stats: {
      readings: values.length,
      nullRecords: 0,
      distinctValues: new Set(values).size,
      average: values.length === 0 ? null : values.reduce((a, c) => a + c, 0) / values.length,
      minimum: values.length === 0 ? null : Math.min(...values),
      maximum: values.length === 0 ? null : Math.max(...values),
    },
    stuck: b.stuck ?? false,
    expected: expectedInterval({ enteredS: p.intervalS, range: { gaps: 0, medianS: null, withinTolerance: 0 }, storedMeasuredS: null }),
    // As the page does: by the point's expected interval, with what the collector recorded as lost.
    breaks: summariseBreaks({ breaks: b.breaks ?? [], rangeFromMs: WEEK.start, rangeToMs: WEEK.end, earliestMs: WEEK.start, expectedS: p.intervalS, recordedGaps: p.gaps }),
    outOfRange: null,
    occupancy: b.occupied === undefined || b.occupied === null ? null : { source: "the building's occupied hours in Settings", intervals: b.occupied },
  });
  const runs = kind === "boolean" ? null : longestRuns(samples, range, NY);
  const related = b.related ?? [];
  const input: FactsInput = {
    version: 2,
    timezone: NY,
    current: WEEK,
    previous: BEFORE,
    primary: {
      series: p,
      previous: b.before ?? null,
      name: p.name,
      role: p.role,
      roleLabel: p.role === null ? null : (vocab.get(p.role)?.displayName ?? null),
      kind,
      states: kind === "boolean" ? { on: "On", off: "Off" } : null,
      equipmentLabel: "V4_22 (VAV Box)",
      servingUnitLabel: "AHU_7 (Air Handling Unit)",
    },
    stats,
    primaryExpectedS: b.cov === true ? null : p.intervalS,
    runWindows: { rise: runs?.riseWindow ?? null, fall: runs?.fallWindow ?? null },
    related: related.map((r) => ({ pick: pick(r.series, r.relationship), roleLabel: vocab.get(r.series.role!)!.displayName, series: r.series, previous: r.before ?? null })),
    selection: {
      selected: related.map((r) => pick(r.series, r.relationship)),
      notTrended: [],
      overCap: [],
      reason: null,
      noServingUnit: false,
      plantFallback: [],
      ...b.selection,
    },
    vocab,
    equipment: { roles: [p, ...related.map((r) => r.series)].map((s) => s.role).filter((r): r is string => r !== null), type: "vav" },
    occupied: b.occupied ?? null,
    scheduleSource: b.occupied === undefined || b.occupied === null ? null : "the building's occupied hours in Settings",
  };
  return buildFacts(input);
}

/** Weekdays 08:00-17:00 New York over both weeks. */
const weekdayHours: Interval[] = [];
for (let d = -7; d < 7; d += 1) {
  const day = new Date(T0 + d * DAY);
  const weekday = (day.getUTCDay() + 6) % 7; // T0 is a Monday
  if ((weekday + 7) % 7 >= 5) continue;
  weekdayHours.push({ start: T0 + d * DAY + 8 * HOUR, end: T0 + d * DAY + 17 * HOUR });
}

describe("the packet", () => {
  // A zone that runs four degrees warm every afternoon against a 72 °F setpoint.
  const zone = () => series((t) => (hourOf(t) >= 13 && hourOf(t) < 17 ? 76 : 72), { role: "zone_temp", unit: "fahrenheit", name: "V4_22/SpaceTemp" });
  const zoneSp = () => series(() => 72, { role: "zone_temp_sp", unit: "fahrenheit", name: "V4_22/SpaceTempSp" });

  it("judges setpoint tracking by the comfort band the reports use, over occupied hours when they are set", () => {
    const f = facts({ primary: zone(), related: [{ series: zoneSp(), relationship: "setpoint" }], occupied: weekdayHours });
    const t = f.related[0]!.setpointTracking!;
    expect(t.band).toBe(`±${BAND_F} °F`);
    expect(t.judgedOver).toBe("occupied hours");
    // 13:00-17:00 of 08:00-17:00 on weekdays: 4 of 9 hours.
    expect(t.outsidePercent).toBe(44.4);
    expect(t.mostly).toBe("above");
    expect(t.sustained).toBe(true);
    expect(t.reportsLevel).toBe("watch");
    expect(f.detected).toContain("setpoint tracking: V4_22/SpaceTemp (watch)");
    expect(f.schedule).toMatchObject({ configured: true, source: "the building's occupied hours in Settings" });
  });

  it("with no occupied hours set: schedule not configured, every hour judged, and no occupied or unoccupied figure anywhere", () => {
    const f = facts({ primary: zone(), related: [{ series: zoneSp(), relationship: "setpoint" }], occupied: null });
    expect(f.schedule).toEqual({ configured: false });
    expect(f.related[0]!.setpointTracking!.judgedOver).toBe("all hours (occupied hours are not set for this building)");
    const json = JSON.stringify(f);
    expect(json).not.toMatch(/occupiedAverage|unoccupiedAverage|occupiedPercent/);
    expect(f.limitations).toContain("Occupied hours are not set for this building, so nothing here can say whether it should run at night or at weekends.");
  });

  it("compares the same measures with the period just before, and says it is one period back", () => {
    const before = series((t) => (hourOf(t) >= 13 && hourOf(t) < 17 ? 73 : 71), { range: BEFORE, role: "zone_temp", unit: "fahrenheit", name: "V4_22/SpaceTemp" });
    const sp = zoneSp();
    const spBefore = series(() => 72, { range: BEFORE, role: "zone_temp_sp", unit: "fahrenheit", name: "V4_22/SpaceTempSp" });
    spBefore.pointId = sp.pointId;
    const p = zone();
    before.pointId = p.pointId;
    const f = facts({ primary: p, before, related: [{ series: sp, before: spBefore, relationship: "setpoint" }], occupied: weekdayHours });
    expect(f.previousPeriod.note).toBe("the period of equal length just before this one; one period back only");
    expect(f.previousPeriod.average).toBe(71.3);
    expect(f.level.average).toBe(72.7);
    expect(f.related[0]!.setpointTracking!.previous).toEqual({ averageOffset: -0.11, outsidePercent: 0 });
    expect(f.previousPeriod.occupiedAverage).toBeDefined();
  });

  it("reads a command against its status, and flags a sustained disagreement", () => {
    const cmd = series((t) => (hourOf(t) >= 6 && hourOf(t) < 18 ? 1 : 0), { role: "supply_fan_cmd", dataType: "bool", name: "AHU_7/SF_C" });
    // The fan proves off for four hours on day 3 while commanded on.
    const status = series((t) => (hourOf(t) >= 6 && hourOf(t) < 18 && !(dayOf(t) === 3 && hourOf(t) >= 10 && hourOf(t) < 14) ? 1 : 0), {
      role: "supply_fan_status",
      dataType: "bool",
      name: "AHU_7/SF_S",
    });
    const f = facts({ primary: status, related: [{ series: cmd, relationship: "command" }] });
    expect(f.related[0]!.commandVsStatus).toEqual({
      command: "AHU_7/SF_C",
      status: "AHU_7/SF_S",
      judgedHours: 168,
      commandedOnNotRunningHours: 4,
      runningWithoutCommandHours: 0,
      sustained: true,
    });
    expect(f.detected).toContain("command and status disagree: AHU_7/SF_C");
    expect(f.behaviour.cycling).toBeDefined();
  });

  it("finds a damper at full while its zone is still off setpoint (the reports' Q7 shape)", () => {
    const damper = series((t) => (hourOf(t) >= 13 && hourOf(t) < 17 ? 100 : 45), { role: "vav_damper_cmd", unit: "percent", name: "V4_22/DamperPos" });
    const f = facts({
      primary: damper,
      related: [
        { series: zone(), relationship: "same equipment" },
        { series: zoneSp(), relationship: "same equipment" },
      ],
    });
    expect(f.behaviour.saturation).toMatchObject({ atFullPercentOfTime: 16.7, longestAtFullHours: 4 });
    expect(f.crossChecks).toEqual([
      {
        check: "output at full while off setpoint",
        output: "V4_22/DamperPos",
        measured: "V4_22/SpaceTemp",
        setpoint: "V4_22/SpaceTempSp",
        fullAtOrAbovePercent: DAMPER_FULL_PCT,
        hours: 28,
        percentOfJudged: 16.7,
        sustained: true,
        reportsLevel: "watch",
      },
    ]);
    // And the zone moved with the damper: over the damper's largest rise the zone rose four degrees.
    expect(f.related[0]!.changeDuringThisPointsLargestRise).toBe(4);
  });

  it("splits a numeric point by a boolean partner's state", () => {
    const fan = series((t) => (hourOf(t) >= 6 && hourOf(t) < 18 ? 1 : 0), { role: "supply_fan_status", dataType: "bool" });
    const dat = series((t) => (hourOf(t) >= 6 && hourOf(t) < 18 ? 55 : 68), { role: "supply_air_temp", unit: "fahrenheit" });
    const f = facts({ primary: dat, related: [{ series: fan, relationship: "same equipment" }] });
    expect(f.related[0]).toMatchObject({ thisPointAverageWhileItIsOn: 55, thisPointAverageWhileItIsOff: 68 });
  });

  it("a stuck value: poor data first, as a data problem", () => {
    const f = facts({ primary: series(() => 70.5, { role: "zone_temp", unit: "fahrenheit" }), stuck: true });
    expect(f.dataQuality.verdict).toBe("poor");
    expect(f.detected).toContain("data: value stopped changing");
    expect(describeDataQuality(f).note).toMatch(/^The value has stopped changing: 1 distinct value in 672 readings\./);
  });

  it("a range that is mostly gaps: poor data, said before anything else, and never read as the equipment stopping", () => {
    const p = series((t) => (dayOf(t) < 2 ? 72 : null), { role: "zone_temp", unit: "fahrenheit" });
    const f = facts({ primary: p, breaks: [{ fromMs: T0 + 2 * DAY - 15 * MIN, toMs: WEEK.end, hours: 120.25, ongoing: true }] });
    expect(f.dataQuality).toMatchObject({
      verdict: "poor",
      coverageBasis: "interval trend",
      reportsMinimumCoveredPercent: Math.round(DEFAULT_MIN_COVERAGE * 100),
      collectionBreaks: 1,
    });
    // Covered is the page's own missing share, turned round - what the Data health tile shows.
    expect(f.dataQuality.coveredPercent).toBe(Math.round((100 - f.dataQuality.missingPercent) * 10) / 10);
    expect(f.dataQuality.coveredPercent).toBeLessThan(30);
    expect(f.detected[0]).toBe("data: coverage under the reports' minimum");
    const note = describeDataQuality(f).note!;
    expect(note).toMatch(/^Readings cover 2\d\.\d% of this period; the reports need 80% to judge\./);
    expect(note).toContain("it does not mean the equipment stopped");
  });

  it("a point that logs on change is NOT JUDGED for coverage: a quiet stretch is not a gap, and it is never called 100% covered", () => {
    // Logs on change: two readings in the week, nothing recorded lost. Until
    // 2026-12-04 this read coveredPercent 100 with the quiet stretch counted
    // as a collection break - complete and broken at once.
    const p = series((t) => (t === T0 ? 1 : t === T0 + 3 * DAY ? 0 : null), { role: "supply_fan_status", dataType: "bool", stepMs: 15 * MIN, intervalS: null });
    const f = facts({ primary: p, cov: true, breaks: [{ fromMs: T0, toMs: T0 + 3 * DAY, hours: 72 }] });
    expect(f.dataQuality).toMatchObject({
      coverageBasis: "not judged: logs on change",
      coveredPercent: null,
      collectionBreaks: 0,
      missingPercent: 0,
      recordedLossPercent: 0,
      verdict: "good",
    });
    expect(f.detected).not.toContain("data: coverage under the reports' minimum");
    expect(describeDataQuality(f).note).toBe(
      "This point logs on change, so its coverage is not judged: a quiet spell is taken as no change, not as missing data.",
    );
  });

  it("a point that logs on change with a RECORDED gap: the gap is the loss, said as such, and enough of it is poor data", () => {
    const p = series((t) => (t === T0 ? 1 : t === T0 + 3 * DAY ? 0 : null), { role: "supply_fan_status", dataType: "bool", stepMs: 15 * MIN, intervalS: null });
    p.gaps = [{ start: T0 + DAY, end: T0 + 1.5 * DAY }];
    const some = facts({ primary: p, cov: true });
    expect(some.dataQuality).toMatchObject({ coveredPercent: null, recordedLossPercent: 7.1, verdict: "gaps" });
    expect(describeDataQuality(some).note).toContain("7.1% of the period is inside gaps the collector recorded as lost.");
    // Two days of seven recorded as lost: under the reports' floor whatever else is true.
    p.gaps = [{ start: T0 + DAY, end: T0 + 3 * DAY }];
    const much = facts({ primary: p, cov: true });
    expect(much.dataQuality).toMatchObject({ coveredPercent: null, verdict: "poor" });
    expect(much.detected[0]).toBe("data: coverage under the reports' minimum");
  });

  it("a point with no role: shape only, no behaviour judged, and the limitation says a role would allow a diagnosis", () => {
    const f = facts({ primary: series((t) => 20 + (t % 7), { role: null, unit: "percent" }), selection: { reason: "no_role" } });
    expect(f.point.role).toBeNull();
    expect(f.behaviour).toEqual({});
    expect(f.related).toEqual([]);
    expect(f.limitations[0]).toBe("No role is assigned to this point, so it is described, not diagnosed. Assigning one in Settings -> Points would allow a diagnosis.");
  });

  describe("the plant fallback (a unit with no serving unit recorded)", () => {
    const valve = () => series((t) => (hourOf(t) >= 13 && hourOf(t) < 17 ? 100 : 40), { role: "cooling_valve_cmd", unit: "percent", name: "AHU_7_Clg_Sig" });
    const chws = () => {
      const s = series(() => 44, { role: "chw_supply_temp", unit: "fahrenheit", name: "Clg_Plant_Chws_Temp", equipmentId: "30" });
      s.equipmentName = "PLANT";
      return s;
    };

    it("one plant point: labelled building-wide and not linked to this unit, naming its equipment, with the limitation that says what that means", () => {
      const plant = chws();
      const used = { ...pick(plant, "building-wide plant") };
      const f = facts({
        primary: valve(),
        related: [{ series: plant, relationship: "building-wide plant" }],
        selection: { noServingUnit: true, plantFallback: [{ role: "chw_supply_temp", forEquipment: "AHU_7", inBuilding: 1, used }] },
      });
      expect(f.related[0]).toMatchObject({
        name: "Clg_Plant_Chws_Temp",
        relationship: "building-wide plant",
        equipment: "PLANT",
        buildingWide: { onlyOneInBuilding: true, notLinkedTo: "AHU_7", supportingEvidenceOnly: true, water: "chilled water" },
        average: 44,
      });
      expect(f.limitations).toEqual([
        "No serving unit is recorded for V4_22 (VAV Box).",
        "The chilled water supply temperature read is the building's only one, on PLANT. It is not linked to AHU_7, so it can support a cause but not confirm one.",
        "Occupied hours are not set for this building, so nothing here can say whether it should run at night or at weekends.",
      ]);
    });

    it("two plant points: none read, and the limitation says the building has more than one and none is linked", () => {
      const f = facts({
        primary: valve(),
        selection: { noServingUnit: true, plantFallback: [{ role: "chw_supply_temp", forEquipment: "AHU_7", inBuilding: 2, used: null }] },
      });
      expect(f.related).toEqual([]);
      expect(f.limitations).toContain("The building has 2 chilled water supply temperature points and none is linked to AHU_7, so none was read.");
    });

    it("no plant point: no limitation of its own; the role travels as not trended at this building", () => {
      const f = facts({
        primary: valve(),
        selection: {
          noServingUnit: true,
          notTrended: ["Chilled Water Supply Temperature at this building"],
          plantFallback: [{ role: "chw_supply_temp", forEquipment: "AHU_7", inBuilding: 0, used: null }],
        },
      });
      expect(f.notTrended).toEqual(["Chilled Water Supply Temperature at this building"]);
      expect(f.limitations.join(" ")).not.toMatch(/chilled water/i);
      expect(f.limitations).toContain("No serving unit is recorded for V4_22 (VAV Box).");
    });

    it("a serving unit's point carries no building-wide label", () => {
      const f = facts({ primary: valve(), related: [{ series: chws(), relationship: "serving unit" }] });
      expect(f.related[0]!.buildingWide).toBeUndefined();
      expect(f.limitations.join(" ")).not.toMatch(/not linked/);
    });
  });

  it("a normal point: nothing detected", () => {
    const f = facts({ primary: series(() => 72, { role: "zone_temp", unit: "fahrenheit" }), related: [{ series: zoneSp(), relationship: "setpoint" }], occupied: weekdayHours });
    expect(f.detected).toEqual([]);
    expect(f.related[0]!.setpointTracking).toMatchObject({ outsidePercent: 0, reportsLevel: "none", sustained: false });
  });
});

describe("thresholds come from the reports engine, and only from it", () => {
  const src = readFileSync("lib/modules/bas/trend-summary/facts.ts", "utf8");

  it("imports them rather than writing its own", () => {
    expect(src).toMatch(/from "\.\.\/reports\/engine\/analysis\/thresholds"/);
    expect(src).toMatch(/from "\.\.\/reports\/engine\/analysis\/comfort"/);
    expect(src).toMatch(/from "\.\.\/reports\/library"/);
    // Its own constants: the two measurement definitions, and two role lists
    // (which output controls what; which roles count compressor starts, dx.ts's).
    const own = [...src.matchAll(/export const ([A-Z_]+)\b/g)].map((m) => m[1]).sort();
    expect(own).toEqual(["OSCILLATION_MIN_READINGS", "OSCILLATION_SWING_FRACTION", "OUTPUT_CONTROLS", "SHORT_CYCLE_ROLES"]);
  });
});
