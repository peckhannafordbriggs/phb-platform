import { unitSymbol } from "../../../units";
import {
  align,
  busiestWindow,
  hourOfDayProfile,
  intersect,
  normalise,
  persistence,
  segments,
  type Segment,
} from "../series";
import type { EquipmentUnit, Interval, RawFinding, ZoneResult } from "../types";
import { ReadLog, type PeriodJudged } from "./common";

/**
 * Questions 3 and 4, Space Comfort (Reports, Phase 2).
 *
 *   q03  What percent of occupied hours did each zone hold within ±2°F of
 *        setpoint?
 *   q04  Which 10 zones were out of range the most, how far off, and at what
 *        times of day?
 *
 * One computation answers both: per zone, the occupied minutes where both
 * the temperature and its setpoint were known, how many of those were in
 * band, the largest deviation, and which hours of the day the misses fell
 * in. The setpoint is the active one (zone_temp_sp) or the pair: in band is
 * then from two degrees under the heating setpoint to two degrees over the
 * cooling one, and the deviation is the distance outside that.
 *
 * "Judge comfort during occupied hours only": nothing here looks at an
 * unoccupied minute. "Every finding must include actual value, expected
 * value, and duration or percent of time": the evidence carries all four
 * and the table draws from it.
 *
 * Thresholds, named so they can be argued with:
 *   BAND_F             2 - the spec's ±2°F
 *   WATCH_PERCENT     10 - out of band for a tenth of occupied hours or more
 *   ACTION_PERCENT    50 - out of band for half of occupied hours or more
 *   ACTION_DEVIATION_F 5 - or five degrees off at any point that persisted
 * A zone under WATCH_PERCENT raises no finding: it is in tolerance.
 */

export const COMFORT_QUESTION = "q03_zone_comfort";
export const WORST_ZONES_QUESTION = "q04_worst_zones";
export const BAND_F = 2;
export const WATCH_PERCENT = 10;
export const ACTION_PERCENT = 50;
export const ACTION_DEVIATION_F = 5;
export const WORST_ZONES = 10;

interface Setpoint {
  kind: "single" | "dual";
  single: Segment[] | null;
  heating: Segment[] | null;
  cooling: Segment[] | null;
}

export interface ComfortResult {
  zones: ZoneResult[];
  findings: RawFinding[];
  /** Minutes-weighted over every judged zone, or null when nothing was judged. */
  overallPercentInBand: number | null;
  worst: ZoneResult[];
  /** Zones that could not be judged, with why. */
  skipped: Array<{ name: string; reason: string }>;
  /**
   * The headline numbers for the page's one-line answer when no zone
   * raised a finding (2026-11-13): how many zones were judged, and the
   * smallest share of occupied hours any of them held in band.
   */
  zonesJudged: number;
  lowestPercentInBand: number | null;
  /** How much of the period the temperature and its setpoint were both known, per zone (2026-12-04). */
  periodJudged: PeriodJudged | null;
}

export function zoneComfort(
  units: EquipmentUnit[],
  occupied: Interval[],
  range: Interval,
  timezone: string,
  excluded: Set<string>,
): ComfortResult {
  const zones: ZoneResult[] = [];
  const findings: RawFinding[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];
  const occupiedIn = normalise(intersect(occupied, [range]));
  const reads = new ReadLog();

  for (const unit of units) {
    const temp = unit.points.find((p) => p.role === "zone_temp" && !excluded.has(p.pointId));
    if (temp === undefined) continue;

    const single = unit.points.find((p) => p.role === "zone_temp_sp" && !excluded.has(p.pointId)) ?? null;
    const heating = unit.points.find((p) => p.role === "zone_temp_heating_sp" && !excluded.has(p.pointId)) ?? null;
    const cooling = unit.points.find((p) => p.role === "zone_temp_cooling_sp" && !excluded.has(p.pointId)) ?? null;

    let setpoint: Setpoint;
    if (single !== null) {
      setpoint = { kind: "single", single: segments(single, range), heating: null, cooling: null };
    } else if (heating !== null && cooling !== null) {
      setpoint = {
        kind: "dual",
        single: null,
        heating: segments(heating, range),
        cooling: segments(cooling, range),
      };
    } else {
      skipped.push({ name: unit.name, reason: "no setpoint trended" });
      zones.push({
        equipmentId: unit.equipmentId,
        name: unit.name,
        judgedMinutes: 0,
        inBandMinutes: 0,
        percentInBand: null,
        maxDeviationF: null,
        worstHour: null,
        setpointKind: "missing",
      });
      continue;
    }

    const subject = { key: unit.equipmentId, name: unit.name };
    for (const point of [temp, single, ...(single === null ? [heating, cooling] : [])]) if (point !== null) reads.record(subject, point);
    const tempSegs = segments(temp, range);
    const lists = setpoint.kind === "single" ? [tempSegs, setpoint.single!] : [tempSegs, setpoint.heating!, setpoint.cooling!];
    const aligned = align(lists, occupiedIn);

    let judgedMs = 0;
    let inBandMs = 0;
    let maxDev = 0;
    let maxDevAt: number | null = null;
    const outIntervals: Interval[] = [];
    let expectedText = "";

    for (const slice of aligned) {
      const ms = slice.end - slice.start;
      const t = slice.values[0]!;
      let deviation: number;
      if (setpoint.kind === "single") {
        const sp = slice.values[1]!;
        deviation = Math.abs(t - sp) <= BAND_F ? 0 : t - sp;
        expectedText = `within ±${BAND_F} °F of the ${fmtF(sp)} setpoint`;
      } else {
        const heat = slice.values[1]!;
        const cool = slice.values[2]!;
        deviation = t > cool + BAND_F ? t - cool : t < heat - BAND_F ? t - heat : 0;
        expectedText = `between ${fmtF(heat - BAND_F)} and ${fmtF(cool + BAND_F)} (the heating and cooling setpoints ±${BAND_F} °F)`;
      }
      judgedMs += ms;
      if (deviation === 0) {
        inBandMs += ms;
      } else {
        outIntervals.push({ start: slice.start, end: slice.end });
        if (Math.abs(deviation) > Math.abs(maxDev)) {
          maxDev = deviation;
          maxDevAt = slice.start;
        }
      }
    }

    const judgedMinutes = judgedMs / 60_000;
    const inBandMinutes = inBandMs / 60_000;
    const percentInBand = judgedMs > 0 ? Math.round((inBandMs / judgedMs) * 1000) / 10 : null;
    const profile = hourOfDayProfile(outIntervals, timezone);
    const worstHour = profile.some((m) => m > 0) ? profile.indexOf(Math.max(...profile)) : null;

    zones.push({
      equipmentId: unit.equipmentId,
      name: unit.name,
      judgedMinutes,
      inBandMinutes,
      percentInBand,
      maxDeviationF: maxDevAt === null ? null : Math.round(maxDev * 10) / 10,
      worstHour,
      setpointKind: setpoint.kind,
    });

    if (judgedMs === 0) {
      skipped.push({ name: unit.name, reason: "no occupied minutes with both temperature and setpoint known" });
      continue;
    }

    const percentOut = Math.round(((judgedMs - inBandMs) / judgedMs) * 100);
    const persisted = persistence(outIntervals, timezone);
    if (percentOut < WATCH_PERCENT || !persisted.qualifies) continue;

    const action = percentOut >= ACTION_PERCENT || Math.abs(maxDev) >= ACTION_DEVIATION_F;
    const direction = maxDev > 0 ? "warm" : "cold";
    findings.push({
      questionKey: COMFORT_QUESTION,
      section: "space_comfort",
      subjectKey: `equipment:${unit.equipmentId}`,
      equipmentId: unit.equipmentId,
      subjectName: unit.name,
      issueCode: `zone_${direction}`,
      issue: direction === "warm" ? "Zone above setpoint" : "Zone below setpoint",
      priority: action ? "action_needed" : "watch",
      evidence: {
        actual: `out of range ${percentOut}% of occupied hours, up to ${Math.abs(maxDev).toFixed(1)} °F ${maxDev > 0 ? "over" : "under"}`,
        expected: expectedText,
        percent: percentOut,
        duration: describeMinutes(persisted.totalMs / 60_000),
        durationMs: persisted.totalMs,
        when: busiestWindow(profile) ?? "across the day",
        maxDeviationF: Math.round(maxDev * 10) / 10,
        occupiedHoursJudged: Math.round(judgedMinutes / 6) / 10,
      },
    });
  }

  const totalJudged = zones.reduce((s, z) => s + z.judgedMinutes, 0);
  const totalIn = zones.reduce((s, z) => s + z.inBandMinutes, 0);
  const worst = zones
    .filter((z) => z.percentInBand !== null)
    .sort((a, b) => a.percentInBand! - b.percentInBand! || (b.maxDeviationF ?? 0) - (a.maxDeviationF ?? 0))
    .slice(0, WORST_ZONES);

  findings.sort((a, b) => (b.evidence.percent ?? 0) - (a.evidence.percent ?? 0) || a.subjectName.localeCompare(b.subjectName));

  const judgedZones = zones.filter((z) => z.percentInBand !== null);
  return {
    zones,
    findings,
    overallPercentInBand: totalJudged > 0 ? Math.round((totalIn / totalJudged) * 1000) / 10 : null,
    worst,
    skipped,
    zonesJudged: judgedZones.length,
    lowestPercentInBand: judgedZones.length === 0 ? null : Math.min(...judgedZones.map((z) => z.percentInBand as number)),
    periodJudged: reads.summarise(range),
  };
}

function fmtF(value: number): string {
  return `${value.toFixed(1)} ${unitSymbol("fahrenheit") ?? "°F"}`;
}

function describeMinutes(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)} min`;
  return `${(minutes / 60).toFixed(1)} h`;
}
