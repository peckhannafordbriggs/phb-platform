import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { COLLECTION_GAP, COLLECTION_STOPPED, TREND_GAPS, dataHealth, incidentMinute, incidentPoints } from "@/lib/modules/bas/reports/engine/analysis";
import { fingerprintOf } from "@/lib/modules/bas/reports/engine/compare";
import { createFixedNarrator } from "@/lib/modules/bas/reports/engine/narrative";
import { executeReportRun } from "@/lib/modules/bas/reports/engine/run";
import { segments, withCoverage } from "@/lib/modules/bas/reports/engine/series";
import type { Interval, PointSeries, ReportDocument, ScheduleResult, ZoneResult } from "@/lib/modules/bas/reports/engine/types";
import { coverageNotJudgedNote, periodJudgedLine, positiveAnswer } from "@/lib/modules/bas/reports/engine/wording";
import {
  DAY,
  END,
  HOUR,
  MIN,
  NY,
  PERIOD_END,
  START,
  at,
  buildCoverageFixture,
  coverageDigest,
  removeCoverageFixture,
  type CoverageFixture,
} from "./bas-reports-coverage-fixture";
import { disconnectDb, testDb } from "./db";

/**
 * Reports and holes in the trend data (2026-12-04).
 *
 * THE FAULT. The engine read a point's logging interval only from what
 * somebody had entered in Workbench or the scheduler had stored. A point
 * with neither - every point of a newly added station - was taken to log on
 * change: its last value was carried across any silence and it was reported
 * as 100% covered. A value read on Tuesday afternoon was judged against
 * setpoint all of Wednesday; a fan last seen on was "on" all night.
 *
 * THE RULE NOW is one rule, lib/modules/bas/coverage.ts, read by the reports,
 * Point Explorer and the trend summary (tests/bas-coverage.test.ts holds it
 * as pure functions). This file is the reports' side of it, end to end
 * against the real test database, on a building made for the purpose
 * (tests/bas-reports-coverage-fixture.ts):
 *
 *   - a point with no interval and a five-day hole is measured from its own
 *     readings, covered well under 100%, and Data Health is not good;
 *   - a point with an interval and a hole has its gaps named;
 *   - a point that logs on change holds its value across a quiet spell (not
 *     a hole), loses what the collector RECORDED as lost (a hole), and its
 *     coverage is "not judged" - never 100%, never "reporting";
 *   - a complete point's result is exactly what it was;
 *   - two time-weighted figures - the share of occupied hours in band, and
 *     the hours a unit ran outside its schedule - no longer move when a
 *     value could have been carried across a hole.
 *
 * `BEFORE` is what the engine on `main` said about the same building, the
 * day this changed, captured from a run and kept here so the difference is
 * a test and not a recollection.
 */

const BEFORE = {
  buildingStatus: "action_needed",
  dataHealthStatus: "good",
  dataHealthMetrics: { judged: 14, flagged: 0, findings: 0 },
  // One reading of 78 °F on Wednesday at 07:30, carried across the missing day.
  holeZone: { occupiedHoursJudged: 50, percentInBand: 80, maxDeviationF: 6 },
  holeZoneFinding: "VAV-HOLE-1D: action_needed: out of range 20% of occupied hours, up to 6.0 °F over",
  // Thirty-nine hours of readings, judged as fifty occupied hours.
  stoppedZone: { occupiedHoursJudged: 50, percentInBand: 100 },
  // The fan, last seen on at 17:30, "on" until 08:00 the next morning.
  fan: { hoursOutside: 26, days: 5, finding: "RV: action_needed: Supply_Fan_Status on for 26 h while unoccupied, on 5 days" },
  normalZone: { occupiedHoursJudged: 50, percentInBand: 60, maxDeviationF: 4 },
  normalFinding: "VAV-NORMAL: watch: out of range 40% of occupied hours, up to 4.0 °F over",
};

let f: CoverageFixture;
let doc: ReportDocument;
let html: string;
let digest: ReturnType<typeof coverageDigest>;
const week: Interval = { start: START, end: END };

const questions = () => doc.sections.flatMap((s) => s.questions);
const question = (key: string) => questions().find((q) => q.key === key)!;
const section = (key: string) => doc.sections.find((s) => s.key === key)!;
const zone = (name: string) => (question("q03_zone_comfort").metrics.zones as ZoneResult[]).find((z) => z.name === name);

beforeAll(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  f = await buildCoverageFixture();
  const outcome = await executeReportRun(f.reportId, { periodEnd: PERIOD_END, trigger: "manual", startedById: f.owner.id, narrator: createFixedNarrator() });
  doc = outcome.document;
  digest = coverageDigest(doc);
  html = (await testDb.basReportRun.findUniqueOrThrow({ where: { runId: BigInt(outcome.runId) }, select: { reportHtml: true } })).reportHtml ?? "";
}, 240_000);

afterAll(async () => {
  await removeCoverageFixture(f);
  await disconnectDb();
});

describe("a point with no interval entered or stored, and a five-day hole", () => {
  it("is measured from its own readings, is covered well below 100%, and Data Health is not good", () => {
    const health = section("data_health");
    expect(BEFORE.dataHealthStatus).toBe("good");
    expect(health.status).toBe("watch");
    const stopped = health.findings.filter((x) => x.subjectName.startsWith("VAV-STOPPED"));
    expect(stopped.map((x) => [x.subjectName, x.issueCode, x.priority])).toEqual([
      ["VAV-STOPPED_Setpoint", "stale", "watch"],
      ["VAV-STOPPED_ZoneTemperature", "stale", "watch"],
    ]);
    // "A reading every 30 min": the interval nobody entered, measured from Monday and Tuesday.
    expect(stopped[0]!.evidence.expected).toBe("a reading every 30 min");
    expect(stopped[0]!.evidence.actual).toBe("no readings for the last 5.4 days of the period");
  });

  it("is a data problem, so its zone is not judged on two days of readings as if they were a week", () => {
    expect(BEFORE.stoppedZone).toEqual({ occupiedHoursJudged: 50, percentInBand: 100 });
    expect(zone("VAV-STOPPED")).toBeUndefined();
    expect(question("q03_zone_comfort").skipped).toContainEqual({
      name: "VAV-STOPPED",
      reason: "missing space temp; active setpoint (or heating and cooling setpoints)",
    });
  });
});

describe("a point with an entered interval and a two-day hole", () => {
  it("has its gaps named under Data Health, where nothing was said before", () => {
    const gaps = section("data_health").findings.filter((x) => x.issueCode === TREND_GAPS);
    expect(gaps.map((x) => x.subjectName)).toEqual(["VAV-GAP-2D_Setpoint", "VAV-GAP-2D_ZoneTemperature"]);
    const g = gaps[1]!;
    expect(g).toMatchObject({ issue: "Gaps in trend", priority: "watch", subjectKey: `point:${f.pointIds["VAV-GAP-2D_ZoneTemperature"]}` });
    expect(g.evidence).toMatchObject({
      actual: "trend data for 71% of the period; the longest hole 2.0 days",
      expected: "a reading every 15 min, and data for at least 80% of the period",
      duration: "2.0 days",
      percent: 29,
      coveredPercent: 71,
      when: "4 Nov, 00:00 to 6 Nov, 00:00",
    });
    // A new kind of finding has a new fingerprint; it changes nobody else's.
    expect(g.fingerprint).toBe(fingerprintOf("q20_data_health", g.subjectKey, "gaps"));
  });

  it("still fails the 80% rule, by a hole one interval longer than the old hold made it", () => {
    // 72% on main: the old hold spoke for three intervals after the last reading. The page's rule speaks for one.
    expect(question("q03_zone_comfort").skipped).toContainEqual({
      name: "VAV-GAP-2D",
      reason: "missing space temp (coverage 71%); active setpoint (or heating and cooling setpoints) (coverage 71%)",
    });
    expect(doc.inventory.lowCoverage.map((p) => [p.name, Math.round(p.coverage * 100)])).toEqual([
      ["VAV-GAP-2D_ZoneTemperature", 71],
      ["VAV-GAP-2D_Setpoint", 71],
    ]);
    // Its readings are good where it has them: not excluded, so Step 2 names the coverage.
    expect(question("q20_data_health").metrics).toMatchObject({ judged: 14, flagged: 4, findings: 4 });
  });
});

describe("no value is carried across a hole", () => {
  it("Q3: one reading of 78 °F before a missing day no longer makes the zone 20% out of range", () => {
    expect(BEFORE.holeZone).toEqual({ occupiedHoursJudged: 50, percentInBand: 80, maxDeviationF: 6 });
    expect(BEFORE.holeZoneFinding).toContain("action_needed");
    // Forty occupied hours judged - Wednesday is not - and every one of them in band.
    expect(zone("VAV-HOLE-1D")).toMatchObject({ judgedMinutes: 40 * 60, inBandMinutes: 40 * 60, percentInBand: 100, maxDeviationF: null });
    expect(section("space_comfort").findings.map((x) => x.subjectName)).not.toContain("VAV-HOLE-1D");
    // And the question says how much of the period it could judge.
    expect(question("q03_zone_comfort").metrics.periodJudged).toEqual({ subjects: 4, full: 2, lowest: { name: "VAV-HOLE-1D", percent: 86 } });
    expect(html).toContain(
      "Trend data covered the whole period for 2 of 4, and 86% for the least covered (VAV-HOLE-1D). Time with no trend data is left out of the figures here, not filled in.",
    );
  });

  it("Q19: a fan last seen on before a missing night no longer ran 26 hours outside its schedule", () => {
    expect(BEFORE.fan).toMatchObject({ hoursOutside: 26, days: 5 });
    const rows = question("q19_run_outside_schedule").metrics.schedules as ScheduleResult[];
    // Three hours before occupancy on the four mornings that have readings; Thursday's are inside the hole.
    expect(rows).toEqual([expect.objectContaining({ name: "RV", hoursOutside: 12, days: 4 })]);
    const finding = section("schedules").findings[0]!;
    expect(finding).toMatchObject({ subjectName: "RV", issueCode: "ran_unoccupied", priority: "watch" });
    expect(finding.evidence.actual).toBe("Supply_Fan_Status on for 12 h while unoccupied, on 4 days");
    expect(question("q19_run_outside_schedule").metrics.periodJudged).toEqual({ subjects: 1, full: 0, lowest: { name: "RV", percent: 92 } });
    expect(html).toContain("Trend data covered 92% of the period for RV. Time with no trend data is left out of the figures here, not filled in.");
  });

  it("so the building is Watch on what is true, where it was Action Needed on two carried values", () => {
    expect(BEFORE.buildingStatus).toBe("action_needed");
    expect(doc.summary.status).toBe("watch");
  });

  it("is a property of the one function every question reads values through", async () => {
    // The fan's series as the engine built it: no segment reaches into the hole.
    const rows = await testDb.basReading.findMany({ where: { pointId: f.pointIds["Supply_Fan_Status"] }, orderBy: { ts: "asc" }, select: { ts: true, valueBool: true } });
    const fan: PointSeries = withCoverage(
      {
        pointId: "1", name: "fan", role: "supply_fan_status", measurement: "status", isSetpoint: false, isStatus: true, isCommand: false,
        unit: null, dataType: "bool", equipmentId: null, equipmentName: null, stationId: "1", carryIn: null, carryInAt: null,
        samples: rows.map((r) => ({ t: r.ts.getTime(), v: r.valueBool ? 1 : 0 })), readingCount: rows.length, gaps: [], bucketMs: null,
      },
      { enteredS: null, storedMeasuredS: null },
      week,
    );
    expect(fan).toMatchObject({ intervalS: 1800, coverageJudged: true, noInterval: null });
    const hole: Interval = { start: at(2, 18), end: at(3, 8) };
    expect(fan.longestHole).toEqual(hole);
    for (const seg of segments(fan, week)) expect(seg.end <= hole.start || seg.start >= hole.end).toBe(true);
    // The last reading before it, at 17:30, speaks for its own half hour and no more.
    expect(segments(fan, week).filter((s) => s.end === hole.start)).toEqual([{ start: at(2, 17, 30), end: at(2, 18), v: 1 }]);
  });
});

describe("a point that logs on change", () => {
  it("holds its value across a quiet spell: five days without a change is not a hole", () => {
    // The setpoint was last written on Monday at 05:00; the zone is judged against it all week.
    expect(zone("VAV-QUIET")).toMatchObject({ judgedMinutes: 50 * 60, percentInBand: 100 });
    expect(section("data_health").findings.map((x) => x.subjectName)).not.toContain("VAV-QUIET_Setpoint");
  });

  it("loses what the collector RECORDED as lost: that stretch is a hole, and is not judged", () => {
    // Thursday 00:00 to 12:00 is in bas_data_gaps: four of Thursday's occupied hours are not judged.
    expect(zone("VAV-LOST")).toMatchObject({ judgedMinutes: 46 * 60, percentInBand: 100 });
  });

  it("is never counted as covered or as reporting: its coverage is not judged, and the report says so", () => {
    const tally = { judged: 12, notJudged: 2, logsOnChange: 2, tooFewReadings: 0, below: 4 };
    expect(question("q20_data_health").metrics.coverage).toEqual(tally);
    expect(doc.inventory.coverage).toEqual(tally);
    const note = "Trend coverage was not judged for 2 points that log on change: a quiet spell there cannot be told from missing data, so they are not counted as reporting.";
    expect(coverageNotJudgedNote(tally)).toBe(note);
    // Under Data Health's table, and in the Point Inventory beside "under 80%".
    expect(html.split(note).length - 1).toBe(2);
    // With no findings the line would say who was judged, and never "all 14 points were reporting".
    expect(positiveAnswer({ key: "q20_data_health", equipment: [], metrics: { judged: 14, coverage: { ...tally, below: 0 } } })).toBe(
      "All 12 points on a known logging interval were reporting, with trend data for at least 80% of the period, and none of the 14 points was flat-lined or out of physical range. " +
        note,
    );
  });
});

describe("a complete point", () => {
  it("has exactly the result it had", async () => {
    expect(digest.comfort.zones.find((z) => z.name === "VAV-NORMAL")).toEqual({ name: "VAV-NORMAL", ...BEFORE.normalZone });
    expect(digest.comfort.findings).toEqual([BEFORE.normalFinding]);
    const finding = section("space_comfort").findings.find((x) => x.subjectName === "VAV-NORMAL")!;
    expect(finding.evidence).toMatchObject({ percent: 40, maxDeviationF: 4, occupiedHoursJudged: 50 });
    // The same finding, so the same fingerprint: nothing reads New that was Still open.
    const unit = await testDb.basEquipment.findFirstOrThrow({ where: { siteId: f.siteId, name: "VAV-NORMAL" }, select: { equipmentId: true } });
    expect(finding.fingerprint).toBe(fingerprintOf("q03_zone_comfort", `equipment:${unit.equipmentId}`, "zone_warm"));
  });
});

describe("the line under a question", () => {
  it("is absent when the trend data covered the whole period, and on a document stored before the figure was kept", () => {
    expect(periodJudgedLine({ metrics: {} })).toBeNull();
    expect(periodJudgedLine({ metrics: { periodJudged: null } })).toBeNull();
    expect(periodJudgedLine({ metrics: { periodJudged: { subjects: 3, full: 3, lowest: { name: "VAV-1", percent: 100 } } } })).toBeNull();
    expect(periodJudgedLine({ metrics: { periodJudged: { subjects: 1, full: 0, lowest: { name: "AHU-1", percent: 64 } } } })).toBe(
      "Trend data covered 64% of the period for AHU-1. Time with no trend data is left out of the figures here, not filled in.",
    );
  });
});

describe("Data Health, as a function", () => {
  const stationNames = new Map([["7", "CEI_JCI_N2"]]);
  let id = 100;
  /** A 30-minute point on station 7 with nothing entered, missing between `from` and `to`. */
  const holed = (name: string, from: number, to: number): PointSeries => {
    const samples: Array<{ t: number; v: number }> = [];
    for (let t = START; t < END; t += 30 * MIN) if (t <= from || t >= to) samples.push({ t, v: 70 + ((t / (30 * MIN)) % 5) });
    id += 1;
    return withCoverage(
      {
        pointId: String(id), name, role: "zone_temp", measurement: "temperature", isSetpoint: false, isStatus: false, isCommand: false,
        unit: "fahrenheit", dataType: "real", equipmentId: null, equipmentName: null, stationId: "7", carryIn: 70, carryInAt: START - 30 * MIN,
        samples, readingCount: samples.length, gaps: [], bucketMs: null,
      },
      { enteredS: null, storedMeasuredS: null },
      week,
    );
  };

  it("carries several points that share one hole as ONE collection gap, the points inside it", () => {
    // The collector was down from Tuesday 10:00 to Thursday 16:00: every point has the same hole.
    const from = at(1, 10);
    const to = at(3, 16);
    const points = ["V4_20/SpaceTemp", "V4_21/SpaceTemp", "V4_22/SpaceTemp", "V4_23/SpaceTemp"].map((n) => holed(n, from, to));
    const result = dataHealth(points, week, NY, stationNames);
    expect(result.findings).toHaveLength(1);
    const gap = result.findings[0]!;
    expect(gap).toMatchObject({ issueCode: COLLECTION_GAP, issue: "Gap in collection", priority: "watch", subjectName: "CEI_JCI_N2", equipmentId: null });
    // The hole begins one interval after the last reading at 10:00.
    expect(gap.subjectKey).toBe(`station:7@${incidentMinute(from + 30 * MIN)}`);
    expect(gap.evidence.actual).toBe("4 points have the same hole in their trend, beginning 3 Nov, 10:30; the least covered has data for 68% of the period");
    expect(incidentPoints(gap.evidence).map((p) => [p.name, p.issueCode])).toEqual(points.map((p) => [p.name, "gaps"]));
    // Flagged, and not excluded: their readings are good where they have them.
    expect(result.flagged).toBe(4);
    expect(result.excluded.size).toBe(0);
    expect(result.coverage).toEqual({ judged: 4, notJudged: 0, logsOnChange: 0, tooFewReadings: 0, below: 4 });
  });

  it("keeps a stop and a gap apart, so an incident that was already reported keeps its subject and its fingerprint", () => {
    const stop = at(4, 9);
    const stopped = ["AHU_7/DA_T", "AHU_7/MA_T", "AHU_7/RA_T"].map((n) => holed(n, stop, END + DAY));
    const alone = dataHealth(stopped, week, NY, stationNames).findings;
    expect(alone.map((x) => x.issueCode)).toEqual([COLLECTION_STOPPED]);
    // The same three points, beside four that share a hole which began within the same quarter hour.
    const gapped = ["V4_20/SpaceTemp", "V4_21/SpaceTemp", "V4_22/SpaceTemp", "V4_23/SpaceTemp"].map((n) => holed(n, stop - 10 * MIN, stop + 50 * HOUR));
    const together = dataHealth([...stopped, ...gapped], week, NY, stationNames).findings;
    expect(together.map((x) => x.issueCode).sort()).toEqual([COLLECTION_GAP, COLLECTION_STOPPED]);
    const incident = together.find((x) => x.issueCode === COLLECTION_STOPPED)!;
    expect(incident.subjectKey).toBe(alone[0]!.subjectKey);
    expect(incidentPoints(incident.evidence).map((p) => p.name)).toEqual(incidentPoints(alone[0]!.evidence).map((p) => p.name));
  });

  it("names a point that logs on change only for what the collector RECORDED as lost, and says it that way", () => {
    // Uneven readings on Monday morning, quiet since - and two days in bas_data_gaps.
    const times = [0, 7, 19, 26, 48, 55, 83, 90, 131, 139, 180, 201, 260, 300].map((m) => START + m * MIN);
    const base = {
      pointId: "900", name: "RF_S", role: "return_fan_status", measurement: "status", isSetpoint: false, isStatus: true, isCommand: false,
      unit: null, dataType: "bool", equipmentId: null, equipmentName: null, stationId: "7", carryIn: null, carryInAt: null,
      samples: times.map((t, i) => ({ t, v: i % 2 })), readingCount: times.length, bucketMs: null,
    };
    const quiet = withCoverage({ ...base, gaps: [] }, { enteredS: null, storedMeasuredS: null }, week);
    expect(quiet).toMatchObject({ intervalS: null, coverageJudged: false, noInterval: "logs_on_change", missingShare: 0, longestHole: null });
    expect(dataHealth([quiet], week, NY, stationNames)).toMatchObject({ findings: [], coverage: { judged: 0, notJudged: 1, logsOnChange: 1, below: 0 } });

    const lost = withCoverage({ ...base, gaps: [{ start: at(2, 0), end: at(4, 0) }] }, { enteredS: null, storedMeasuredS: null }, week);
    expect(lost.coverageJudged).toBe(false);
    expect(lost.missingShare).toBeCloseTo(48 / (168 - 0), 3);
    const result = dataHealth([lost], week, NY, stationNames);
    expect(result.findings.map((x) => [x.issueCode, x.evidence.actual, x.evidence.expected])).toEqual([
      [
        TREND_GAPS,
        "the collector recorded 2.0 days of lost data, 29% of the period; the longest stretch 2.0 days",
        "no recorded loss, and data for at least 80% of the period",
      ],
    ]);
    expect(result.coverage).toMatchObject({ judged: 0, notJudged: 1, below: 1 });
  });

  it("does not call a point added mid-week gappy, and does not call a small hole a finding", () => {
    // First reading on Wednesday, complete since: nothing is missing of the time it has existed.
    const late = holed("V4_30/SpaceTemp", START - DAY, at(2, 0));
    late.carryIn = null;
    late.carryInAt = null;
    const fresh = withCoverage({ ...late }, { enteredS: null, storedMeasuredS: null }, week);
    expect(fresh.coverage).toBeCloseTo(5 / 7, 3);
    expect(fresh.missingShare).toBe(0);
    // Six hours missing of a week: 96% covered.
    const small = holed("V4_31/SpaceTemp", at(2, 0), at(2, 6));
    expect(dataHealth([fresh, small], week, NY, stationNames).findings).toEqual([]);
  });
});

describe("a building where no point's coverage can be judged", () => {
  it("is not given a good Data Health: the section is Not Monitored and says why", async () => {
    // Leave only the two setpoints that log on change.
    const keep = [f.pointIds["VAV-QUIET_Setpoint"]!, f.pointIds["VAV-LOST_Setpoint"]!];
    await testDb.basPoint.updateMany({ where: { stationId: f.stationId, pointId: { notIn: keep } }, data: { isActive: false, inactiveReason: "manual" } });
    try {
      const outcome = await executeReportRun(f.reportId, { periodEnd: PERIOD_END, trigger: "manual", startedById: f.owner.id, narrator: createFixedNarrator() });
      const health = outcome.document.sections.find((s) => s.key === "data_health")!;
      expect(health.findings.filter((x) => x.state !== "cleared")).toEqual([]);
      expect(health.status).toBe("not_monitored");
      expect(health.statusSentence).toBe(
        "Trend coverage could not be judged for any point (2 points that log on change). A quiet point cannot be told from a missing one, so nothing here says the data is complete.",
      );
      const q20 = health.questions.find((q) => q.key === "q20_data_health")!;
      expect(positiveAnswer(q20)).toBe(
        "None of the 2 points was flat-lined or out of physical range. Trend coverage was not judged for 2 points that log on change: " +
          "a quiet spell there cannot be told from missing data, so they are not counted as reporting.",
      );
      // Not Monitored never moves the building status.
      expect(outcome.document.summary.status).toBe("good");
    } finally {
      await testDb.basPoint.updateMany({ where: { stationId: f.stationId }, data: { isActive: true, inactiveReason: null } });
    }
  });
});
