import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// No test may reach the model service. The route builds its narrator from
// this module; the service tests inject theirs.
vi.mock("@/lib/modules/bas/trend-summary/narrator", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/modules/bas/trend-summary/narrator")>();
  return {
    ...real,
    createAnthropicTrendNarrator: () => real.createFixedTrendNarrator({ replies: [real.wireReply({ headline: "Route summary." })] }),
  };
});

import { auth } from "@/auth";
import type { Viewer } from "@/lib/authz";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
import { QuestionRateLimiter } from "@/lib/modules/bas/analyze/rate-limit";
import { computeTrendStats, longestRuns, type TrendSample } from "@/lib/modules/bas/trend-summary/stats";
import type { TrendFacts } from "@/lib/modules/bas/trend-summary/facts";
import {
  DIAGNOSIS_CAPS,
  TREND_SUMMARY_SYSTEM,
  TREND_SUMMARY_VERSION,
  allowedNumbers,
  createFixedTrendNarrator,
  inventedNumbers,
  normaliseDiagnosis,
  numbersIn,
  trendUserMessage,
  violationsIn,
  wireReply,
  type DiagnosisWire,
} from "@/lib/modules/bas/trend-summary/narrator";
import { summariseTrend, rangeKeyOf } from "@/lib/modules/bas/trend-summary/service";
import { trendSummaryUsage } from "@/lib/modules/bas/trend-summary/usage";
import { getReportsUsage } from "@/lib/modules/bas/reports/usage";
import { expectedInterval, summariseBreaks } from "@/lib/modules/bas/interval";
import { POST as summaryRoute } from "@/app/api/modules/bas/point-explorer/summary/route";
import { seedBasVocabularies } from "../prisma/bas-vocabularies";
import { createEmployee, disconnectDb, grantModule, resetDb, seedBasModule, seedChangeOrdersModule, testDb } from "./db";
import { createCeiFixture, type CeiFixture } from "./bas-cei-fixture";
import { ROOM_T } from "./bas-live-fixture";

/**
 * The trend summary (2026-11-20; diagnostic since 2026-11-30): code computes,
 * the model interprets, and the
 * model may not invent a number. Every call is metered; a cached summary
 * costs nothing; the module's safety ceiling and a per-person limit come
 * before any token is spent.
 */

const NY = "America/New_York";

// ------------------------------------------------------------------ stats

describe("the stats, on a real week: points_RoomT, 20-27 August 2026, with the -40 fault", () => {
  const from = Date.parse("2026-08-20T04:00:00Z");
  const to = Date.parse("2026-08-27T04:00:00Z");
  const readings = ROOM_T.readings.filter(([ms]) => ms >= from && ms < to) as Array<[number, number]>;
  const samples: TrendSample[] = readings.map(([ms, v]) => ({ tsMs: ms, value: v }));
  const values = readings.map(([, v]) => v);
  const breaks = summariseBreaks({ breaks: [], rangeFromMs: from, rangeToMs: to, earliestMs: from, expectedS: 300 });
  const stats = computeTrendStats({
    pointName: "points_RoomT",
    unit: "fahrenheit",
    valueKind: "numeric",
    states: null,
    timezone: NY,
    range: { fromMs: from, toMs: to },
    samples,
    bucketLabel: null,
    stats: {
      readings: readings.length,
      nullRecords: 0,
      distinctValues: new Set(values).size,
      average: values.reduce((a, b) => a + b, 0) / values.length,
      minimum: Math.min(...values),
      maximum: Math.max(...values),
    },
    stuck: false,
    expected: expectedInterval({ enteredS: null, range: { gaps: 2000, medianS: 300, withinTolerance: 1990 }, storedMeasuredS: null }),
    breaks,
    outOfRange: { label: "a room or return air temperature", min: 35, max: 110, lowest: -40, highest: null },
    occupancy: {
      source: "the building's occupied hours in Settings",
      // Weekdays 08:00-17:00 New York, the week of 24 August.
      intervals: [24, 25, 26].map((d) => ({ start: Date.parse(`2026-08-${d}T12:00:00Z`), end: Date.parse(`2026-08-${d}T21:00:00Z`) })),
    },
  });

  it("finds the lowest reading and when, in the building's zone, and the highest", () => {
    expect(stats.lowest).toEqual({ value: -40, at: "Aug 24, 09:05" });
    expect(stats.highest!.value).toBeCloseTo(Math.max(...values), 1);
    expect(stats.unit).toBe("°F");
    expect(stats.period).toMatchObject({ from: "Aug 20, 00:00", to: "Aug 27, 00:00", days: 7, hours: 168 });
    expect(stats.drawnFrom).toBe("every reading");
  });

  it("gives the daily pattern by local hour, with the highest and lowest hour", () => {
    expect(stats.dailyPattern!.byHour).toHaveLength(24);
    expect(stats.dailyPattern!.byHour[0]!.hour).toBe("00:00");
    const avgs = stats.dailyPattern!.byHour.map((h) => h.average);
    expect(stats.dailyPattern!.highestHour!.average).toBe(Math.max(...avgs));
    expect(stats.dailyPattern!.lowestHour!.average).toBe(Math.min(...avgs));
  });

  it("splits occupied from unoccupied where occupancy is known", () => {
    expect(stats.occupancy?.source).toBe("the building's occupied hours in Settings");
    expect(stats.occupancy!.occupiedPercentOfReadings).toBeGreaterThan(5);
    expect(stats.occupancy!.occupiedPercentOfReadings).toBeLessThan(30);
    // Computed here from the readings, independently: the occupied hours are
    // mostly after the 09:05 fault on the 24th, so they average far below the
    // unoccupied ones.
    const occupied = readings.filter(([ms]) =>
      [24, 25, 26].some((d) => ms >= Date.parse(`2026-08-${d}T12:00:00Z`) && ms < Date.parse(`2026-08-${d}T21:00:00Z`)),
    );
    const mean = occupied.reduce((a, [, v]) => a + v, 0) / occupied.length;
    expect(stats.occupancy!.occupiedAverage).toBeCloseTo(mean, 1);
    expect(stats.occupancy!.occupiedAverage!).toBeLessThan(stats.occupancy!.unoccupiedAverage!);
  });

  it("finds the fall to -40 as the longest fall, and carries the flags and the breaks", () => {
    expect(stats.longestFall).not.toBeNull();
    expect(stats.longestFall!.change).toBeLessThan(-50);
    // It ends where the fall stopped, on the 24th - not three days later
    // after the sensor sat at -40 (the trailing flat is trimmed). It begins
    // with the room's overnight cool-down, which runs straight into the drop.
    expect(stats.longestFall!.to.startsWith("Aug 24")).toBe(true);
    expect(stats.longestFall!.hours).toBeLessThan(24);
    expect(stats.flags.outOfRange).toMatchObject({ lowest: -40, physicalMin: 35 });
    expect(stats.flags.stuck).toBeNull();
    expect(stats.breaks).toEqual({ expected: "Reports about every 5 min (measured)", count: 0, longestHours: null, missingPercent: 0, judged: true, quietSpells: 0 });
  });

  it("finds a sustained rise on a smoothed series, so one noisy reading cannot cut it in two", () => {
    const t0 = Date.UTC(2026, 10, 13);
    const ramp: TrendSample[] = Array.from({ length: 200 }, (_, i) => ({
      tsMs: t0 + i * 30 * 60_000,
      // A rise from 60 to 80 over the first half, with a 0.3-degree wobble, then flat.
      value: i < 100 ? 60 + (i / 100) * 20 + (i % 2 === 0 ? 0.3 : -0.3) : 80,
    }));
    const runs = longestRuns(ramp, { fromMs: t0, toMs: t0 + 200 * 30 * 60_000 }, "UTC");
    expect(runs.rise!.change).toBeGreaterThan(18);
    expect(runs.rise!.hours).toBeGreaterThan(40);
    expect(runs.fall === null || Math.abs(runs.fall.change) < 1).toBe(true);
  });
});


// ------------------------------------------------- what the model may say

/** A small packet, enough for the checks; the full one is built in bas-trend-summary-facts.test.ts. */
function packet(over: Partial<TrendFacts> = {}): TrendFacts {
  return {
    version: TREND_SUMMARY_VERSION,
    point: { name: "V4_22/SpaceTemp", role: "Zone Temperature", unit: "°F", kind: "numeric", states: null, equipment: "V4_22 (VAV Box)", servingUnit: null },
    period: { from: "Aug 20, 00:00", to: "Aug 27, 00:00", days: 7, timezone: NY },
    dataQuality: {
      verdict: "good",
      readings: 1440,
      expected: "Reports about every 5 min (measured)",
      coveredPercent: 100,
      coverageBasis: "interval trend",
      recordedLossPercent: 0,
      reportsMinimumCoveredPercent: 80,
      collectionBreaks: 0,
      longestBreakHours: null,
      missingPercent: 0,
      recordsWithNoValue: 0,
      stuck: null,
      outOfPhysicalRange: null,
    },
    level: {
      drawnFrom: "every reading",
      average: 72.43,
      lowest: { value: -40, at: "Aug 24, 09:05" },
      highest: null,
      averageIs: "value",
      byHour: null,
      highestHour: null,
      lowestHour: null,
      largestRise: null,
      largestFall: null,
    },
    behaviour: {},
    schedule: { configured: false },
    previousPeriod: { note: "the period of equal length just before this one; one period back only", from: "Aug 13, 00:00", to: "Aug 20, 00:00", readings: 0 },
    related: [
      { name: "V4_22/SpaceTempSp", role: "Zone Temperature Setpoint", relationship: "setpoint", equipment: "V4_22", unit: "°F", kind: "numeric", coveragePercent: 100, readings: 1440 },
    ],
    crossChecks: [],
    detected: [],
    notTrended: ["Supply Air Flow on V4_22"],
    trendedNotUsed: [],
    limitations: [],
    ...over,
  };
}

const lookReply = (over: Partial<DiagnosisWire> = {}): DiagnosisWire =>
  wireReply({
    assessment: "worth_a_look",
    headline: "The space ran warm against its setpoint.",
    findings: [{ seen: "It sat above its setpoint.", meaning: "The box is not keeping up.", matters_for: "comfort", could_be_normal: "possibly", normal_if: "a hot week" }],
    causes: [{ cause: "The damper may be at its limit.", evidence: "possible" }],
    checks: [{ check: "Look at the setpoint.", point: null }],
    limitations: ["Airflow is not trended."],
    evidence: [{ label: "Setpoint", value: "72 °F" }],
    ...over,
  });

describe("the model may not invent a number, a point or a schedule", () => {
  const stats = { point: "X", average: 72.43, lowest: { value: -40, at: "Aug 24, 09:05" }, readings: 1440 };

  it("reads numbers the way they are written", () => {
    expect(numbersIn("72.4°F, -40 °F, 1,440 readings at 09:05")).toEqual(["72.4", "40", "1440", "9", "5"]);
  });

  it("allows every number in the facts, and each one rounded", () => {
    const allowed = allowedNumbers(stats);
    for (const n of ["72.43", "72.4", "72", "40", "1440", "24", "9", "5"]) expect(allowed.has(n), n).toBe(true);
    expect(inventedNumbers("It averaged 72.4 °F and fell to -40 °F at 09:05 on Aug 24 over 1,440 readings.", stats)).toEqual([]);
  });

  it("names a number that is not there", () => {
    expect(inventedNumbers("It peaked at 83.2 °F, 11 degrees above the average.", stats)).toEqual(["83.2", "11"]);
  });

  it("rejects, in any field, a number that is not in the facts", () => {
    expect(violationsIn(lookReply(), packet())).toEqual({ numbers: [], points: [], schedule: [], buildingWide: [] });
    expect(violationsIn(lookReply({ headline: "It peaked at 99.9 °F." }), packet()).numbers).toEqual(["99.9"]);
    expect(violationsIn(lookReply({ evidence: [{ label: "Peak", value: "83.2 °F" }] }), packet()).numbers).toEqual(["83.2"]);
    expect(violationsIn(lookReply({ causes: [{ cause: "It ran 11 hours late.", evidence: "possible" }] }), packet()).numbers).toEqual(["11"]);
  });

  it("rejects a check that names a point the facts do not hold", () => {
    const v = violationsIn(lookReply({ checks: [{ check: "Check the airflow.", point: "V4_22/Airflow" }] }), packet());
    expect(v.points).toEqual(["V4_22/Airflow"]);
  });

  it("refuses schedule words only when the building has no occupied hours set, and never for a point's own name", () => {
    const unoccupied = lookReply({ findings: [{ seen: "It ran warm while unoccupied.", meaning: "Setback may be off.", matters_for: "energy", could_be_normal: "no", normal_if: null }] });
    expect(violationsIn(unoccupied, packet()).schedule).toEqual(["It ran warm while unoccupied.", "Setback may be off."]);
    const configured = packet({ schedule: { configured: true, source: "the building's occupied hours in Settings", occupiedPercentOfReadings: 27, occupiedAverage: 72, unoccupiedAverage: 70 } });
    expect(violationsIn(unoccupied, configured).schedule).toEqual([]);

    // The office JACE has a point called "Occupied"; naming it is not a schedule claim.
    const named = packet({ related: [{ ...packet().related[0]!, name: "Occupied" }] });
    expect(violationsIn(lookReply({ checks: [{ check: "Compare Occupied with the fan.", point: "Occupied" }] }), named).schedule).toEqual([]);
    // An occupancy point may say "occupied"; "weekend" is still a schedule claim.
    const occ = packet({ point: { ...packet().point, role: "Occupancy Status" } });
    expect(violationsIn(lookReply({ headline: "It read occupied most days." }), occ).schedule).toEqual([]);
    expect(violationsIn(lookReply({ headline: "It read occupied at the weekend." }), occ).schedule).toEqual(["It read occupied at the weekend."]);
  });

  it("normalises: a normal point is its headline alone; poor data is never normal; no role, no causes; lists capped", () => {
    const normal = normaliseDiagnosis(lookReply({ assessment: "normal" }), packet())!;
    expect(normal).toEqual({ assessment: "normal", headline: "The space ran warm against its setpoint.", findings: [], causes: [], checks: [], limitations: [], evidence: [] });

    const poor = packet({ dataQuality: { ...packet().dataQuality, verdict: "poor" } });
    expect(normaliseDiagnosis(lookReply({ assessment: "normal" }), poor)!.assessment).toBe("inconclusive");

    const noRole = packet({ point: { ...packet().point, role: null } });
    expect(normaliseDiagnosis(lookReply(), noRole)!.causes).toEqual([]);

    const many = lookReply({ checks: Array.from({ length: 9 }, () => ({ check: "Look.", point: null })) });
    expect(normaliseDiagnosis(many, packet())!.checks).toHaveLength(DIAGNOSIS_CAPS.checks);
  });

  it("holds the prompt to the rules the brief set", () => {
    for (const rule of [
      /Use only numbers that appear in the facts/,
      /Data quality first/,
      /never read it as the equipment stopping/,
      /If schedule\.configured is false, say nothing about occupied or unoccupied hours/,
      /one period back only/,
      /never claim a long-term trend or deterioration/,
      /do not guess what the point is from its name/,
      /"observed".+"likely".+"possible".+"cannot_tell"/s,
      /Never state that equipment is faulty or broken/,
      /set assessment "normal", write the headline only, and leave every list empty/,
      /Add no comfort ranges or industry figures of your own/,
      /There is no weather feed and no alarm-limit data/,
    ]) {
      expect(TREND_SUMMARY_SYSTEM).toMatch(rule);
    }
    const message = trendUserMessage(packet());
    expect(message).toContain("<data>");
    // Compact: the facts are one line of JSON, not pretty-printed.
    expect(message.split("\n")).toHaveLength(4);
  });
});

describe("a building-wide plant point is supporting evidence, Likely at most", () => {
  /** A cooling valve on AHU_7 (no serving unit), reading the building's one chilled water supply. */
  const plantPacket = (): TrendFacts =>
    packet({
      point: { name: "AHU_7_Clg_Sig", role: "Cooling Valve Command", unit: "%", kind: "numeric", states: null, equipment: "AHU_7 (Air Handling Unit)", servingUnit: null },
      related: [
        { name: "AHU_7_Da_Temp", role: "Supply Air Temperature", relationship: "same equipment", equipment: "AHU_7", unit: "°F", kind: "numeric", coveragePercent: 100, readings: 336 },
        {
          name: "Clg_Plant_Chws_Temp",
          role: "Chilled Water Supply Temperature",
          relationship: "building-wide plant",
          equipment: "PLANT",
          buildingWide: { onlyOneInBuilding: true, notLinkedTo: "AHU_7", supportingEvidenceOnly: true, water: "chilled water" },
          unit: "°F",
          kind: "numeric",
          coveragePercent: 100,
          readings: 336,
        },
      ],
      notTrended: [],
    });
  const valveReply = (over: Partial<DiagnosisWire> = {}): DiagnosisWire =>
    lookReply({
      headline: "The cooling valve sits at full most afternoons while the supply air stays warm.",
      findings: [{ seen: "AHU_7_Clg_Sig was at full for long stretches.", meaning: "The coil is not keeping up.", matters_for: "comfort", could_be_normal: "possibly", normal_if: "a hot week" }],
      causes: [{ cause: "The coil may be short of capacity.", evidence: "possible" }],
      checks: [{ check: "Compare with the plant's supply temperature.", point: "Clg_Plant_Chws_Temp" }],
      ...over,
    });

  it("passes a reply that keeps it to a check and a hedged cause", () => {
    const reply = valveReply({ causes: [{ cause: "Warm chilled water from Clg_Plant_Chws_Temp may be starving the coil.", evidence: "likely" }] });
    expect(violationsIn(reply, plantPacket())).toEqual({ numbers: [], points: [], schedule: [], buildingWide: [] });
  });

  it("sends back a headline or a finding that names it or its equipment - both read as Observed on the card", () => {
    expect(violationsIn(valveReply({ headline: "Clg_Plant_Chws_Temp ran warm, so the valve sat at full." }), plantPacket()).buildingWide).toEqual(["Clg_Plant_Chws_Temp"]);
    const finding = { seen: "The valve sat at full.", meaning: "PLANT was not making cold enough water.", matters_for: "comfort" as const, could_be_normal: "no" as const, normal_if: null };
    expect(violationsIn(valveReply({ findings: [finding] }), plantPacket()).buildingWide).toEqual(["Clg_Plant_Chws_Temp"]);
    // The same reply on a unit whose plant point is its serving unit's is fine.
    const linked = plantPacket();
    linked.related[1] = { ...linked.related[1]!, relationship: "serving unit" };
    delete linked.related[1].buildingWide;
    expect(violationsIn(valveReply({ findings: [finding] }), linked).buildingWide).toEqual([]);
  });

  it("caps a cause that rests on it at Likely: by its name, its equipment or the water it reads", () => {
    const causes = [
      { cause: "Clg_Plant_Chws_Temp averaged warm, so the coil could not cool.", evidence: "observed" as const },
      { cause: "PLANT may be running warm water.", evidence: "observed" as const },
      { cause: "The chilled water reaching the coil is too warm.", evidence: "observed" as const },
      { cause: "Warm chilled-water supply.", evidence: "possible" as const },
    ];
    const d = normaliseDiagnosis(valveReply({ causes }), plantPacket())!;
    expect(d.causes.map((c) => c.evidence)).toEqual(["likely", "likely", "likely"]);
    // DIAGNOSIS_CAPS keeps three; a cause below Likely is never raised.
    const low = normaliseDiagnosis(valveReply({ causes: [causes[3]!] }), plantPacket())!;
    expect(low.causes[0]!.evidence).toBe("possible");
    // An observed cause that does not lean on it stays Observed.
    const own = normaliseDiagnosis(valveReply({ causes: [{ cause: "The supply fan was off while the valve was open.", evidence: "observed" }] }), plantPacket())!;
    expect(own.causes[0]!.evidence).toBe("observed");
    // With no building-wide point in the facts, nothing is capped.
    const none = normaliseDiagnosis(valveReply({ causes: [causes[2]!] }), packet())!;
    expect(none.causes[0]!.evidence).toBe("observed");
  });

  it("withholds a reply that does it twice, says why, and takes a retry that keeps to the rule", async () => {
    const bad = valveReply({ headline: "Clg_Plant_Chws_Temp ran warm, so the valve sat at full." });
    const twice = createFixedTrendNarrator({ replies: [bad, bad] });
    const withheld = await twice.narrate(plantPacket());
    expect(withheld.diagnosis).toBeNull();
    expect(withheld.declined).toBe("The summary was withheld: it used findings resting on a point not linked to this unit (Clg_Plant_Chws_Temp).");

    const retried = createFixedTrendNarrator({ replies: [bad, valveReply({ causes: [{ cause: "Warm water from Clg_Plant_Chws_Temp starved the coil.", evidence: "observed" }] })] });
    const ok = await retried.narrate(plantPacket());
    expect(ok.diagnosis!.causes).toEqual([{ cause: "Warm water from Clg_Plant_Chws_Temp starved the coil.", evidence: "likely" }]);
    expect(retried.calls).toHaveLength(2);
  });

  it("holds the prompt to the rule", () => {
    expect(TREND_SUMMARY_SYSTEM).toMatch(/A related point with buildingWide set is the building's only point of its kind/);
    expect(TREND_SUMMARY_SYSTEM).toMatch(/do not name it or its equipment in the headline or a finding, and a cause that rests on it is "likely" at most, never "observed"/);
  });
});

// ----------------------------------------------------------- the service

const authMock = vi.mocked(auth);
let fx: CeiFixture;
let viewer: Viewer;
let employeeId: string;

describe("the service: related points, cache, refresh, metering and the gates", () => {
  beforeAll(async () => {
    await seedBasVocabularies(testDb);
  });

  // The test database is migrated and never seeded; tests/bas-vocabularies
  // depends on finding it that way, so the vocabulary goes when this file is done.
  afterAll(async () => {
    await testDb.$executeRaw`UPDATE bas_point_roles SET setpoint_for = NULL, status_of = NULL`;
    await testDb.basPointRole.deleteMany();
    await testDb.basEquipmentType.deleteMany();
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    resetBasAvailabilityCache();
    await resetDb();
    await seedChangeOrdersModule();
    await seedBasModule();
    fx = await createCeiFixture();
    const employee = await createEmployee({ entraOid: "oid-summary" });
    employeeId = employee.id;
    await grantModule(employee.id, BAS_MODULE_KEY);
    authMock.mockResolvedValue({
      entraOid: "oid-summary",
      issuedAt: Math.floor(Date.now() / 1000),
      user: {},
      expires: new Date(Date.now() + 3_600_000).toISOString(),
    } as unknown as Session as never);
    viewer = {
      id: employee.id,
      email: employee.email,
      firstName: employee.firstName,
      lastName: employee.lastName,
      profileCompleted: true,
      isPlatformAdmin: false,
    };
  });

  afterEach(async () => {
    await testDb.basReportSettings.deleteMany({});
    await testDb.basSiteOccupancy.deleteMany({ where: { siteId: fx.siteId } });
    await fx.cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const ask = (narrator: ReturnType<typeof createFixedTrendNarrator>, extra: Partial<Parameters<typeof summariseTrend>[1]> = {}, limiter?: QuestionRateLimiter) =>
    summariseTrend(
      viewer,
      { pointId: fx.spaceTemp, windowDays: 7, range: null, refresh: false, ...extra },
      { narrator, limiter: limiter ?? new QuestionRateLimiter({ limit: 100, windowMs: 60_000 }) },
    );

  /** Give the CEI fixture's points the roles a person would in Settings. */
  const classify = async () => {
    await testDb.basPoint.update({ where: { pointId: fx.spaceTempSp }, data: { pointRole: "zone_temp_sp" } });
    await testDb.basPoint.update({ where: { pointId: fx.damper }, data: { pointRole: "vav_damper_cmd" } });
    await testDb.basPoint.update({ where: { pointId: fx.otherOat }, data: { pointRole: "outside_air_temp" } });
  };

  it("writes once, meters the call, then serves the same data from the cache for nothing", async () => {
    const narrator = createFixedTrendNarrator({ replies: [lookReply({ checks: [{ check: "Trend the setpoint.", point: null }], findings: [], evidence: [] })] });
    const first = await ask(narrator);
    expect(first).toMatchObject({ state: "written", cached: false, costUsd: 0.01 });
    expect(first.diagnosis?.headline).toBe("The space ran warm against its setpoint.");
    expect(narrator.calls).toHaveLength(1);

    // What the model was given: the page's own numbers, and the rules' finding that nothing related is classified.
    const facts = narrator.calls[0]!;
    expect(facts.dataQuality).toMatchObject({ collectionBreaks: 1, longestBreakHours: 3, expected: "Reports about every 30 min (measured)", coverageBasis: "interval trend" });
    expect(facts.point).toMatchObject({ name: "V4_22/SpaceTemp", unit: "°F", role: "Zone Temperature", equipment: "V4_22" });
    expect(facts.related).toEqual([]);
    expect(facts.notTrended).toContain("Zone Temperature Setpoint on V4_22");
    expect(facts.notTrended).toContain("Outside Air Temperature at this building");
    expect(first.basedOn).toEqual([]);
    expect(first.limitations).toContain("Occupied hours are not set for this building, so nothing here can say whether it should run at night or at weekends.");

    const rows = await testDb.basTrendSummary.findMany({ where: { pointId: fx.spaceTemp } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rangeKey: "days:7", model: "fixed", inputTokens: 1000, outputTokens: 100, requestedById: employeeId });
    expect(Number(rows[0]!.costUsd)).toBeCloseTo(0.01, 4);
    expect(rows[0]!.newestReadingAt?.getTime()).toBe(fx.newestMs);
    expect((rows[0]!.stats as { signature: string }).signature).toBe(`v${TREND_SUMMARY_VERSION}|role:zone_temp|sched:0|rel:`);
    expect(JSON.parse(rows[0]!.summary!)).toEqual(first.diagnosis);

    const second = await ask(narrator);
    expect(second).toMatchObject({ state: "written", cached: true, costUsd: 0, diagnosis: first.diagnosis });
    expect(second.facts?.dataQuality.collectionBreaks).toBe(1);
    expect(narrator.calls).toHaveLength(1);
    expect(await testDb.basTrendSummary.count()).toBe(1);
  });

  it("reads the related points the rules choose, leaves hidden and inactive points out, and keys the cache on the set", async () => {
    await classify();
    const narrator = createFixedTrendNarrator({ replies: [wireReply({ headline: "The space held its setpoint." })] });
    const first = await ask(narrator);
    expect(first.basedOn.map((b) => `${b.name}:${b.relationship}`)).toEqual([
      "V4_22/SpaceTempSp:setpoint",
      "V4_22/DamperPos:same equipment",
      "Other/OAT:outdoor air",
    ]);
    const tracking = narrator.calls[0]!.related[0]!.setpointTracking!;
    expect(tracking).toMatchObject({ measured: "V4_22/SpaceTemp", setpoint: "V4_22/SpaceTempSp", band: "±2 °F", judgedOver: "all hours (occupied hours are not set for this building)" });
    // The space swings 69-73 °F around a 72 °F setpoint: under it by more than 2 °F about a sixth of the time.
    expect(tracking.outsidePercent).toBeGreaterThan(5);
    expect(tracking.mostly).toBe("below");

    // Hide the damper: a different set, so the stored summary does not answer.
    await testDb.basPoint.update({ where: { pointId: fx.damper }, data: { isVisible: false } });
    const second = await ask(narrator);
    expect(second.cached).toBe(false);
    expect(second.basedOn.map((b) => b.name)).toEqual(["V4_22/SpaceTempSp", "Other/OAT"]);

    // An inactive setpoint is not collected: not trended, as far as the rules know.
    await testDb.basPoint.update({ where: { pointId: fx.spaceTempSp }, data: { isActive: false } });
    const third = await ask(narrator);
    expect(third.basedOn.map((b) => b.name)).toEqual(["Other/OAT"]);
    expect(narrator.calls[2]!.notTrended).toContain("Zone Temperature Setpoint on V4_22");
    expect(narrator.calls).toHaveLength(3);
  });

  it("never serves a summary written under the earlier, descriptive prompt", async () => {
    await testDb.basTrendSummary.create({
      data: {
        pointId: fx.spaceTemp,
        rangeKey: "days:7",
        rangeFrom: new Date(fx.newestMs - 7 * 86_400_000),
        rangeTo: new Date(fx.newestMs),
        newestReadingAt: new Date(fx.newestMs),
        summary: "The space swung between 69 °F and 73 °F each day.",
        stats: { point: "V4_22/SpaceTemp", average: 71 },
        model: "claude-opus-5-5",
      },
    });
    const narrator = createFixedTrendNarrator();
    const result = await ask(narrator);
    expect(result.cached).toBe(false);
    expect(narrator.calls).toHaveLength(1);
  });

  it("writes a new one on Refresh, and when a newer reading arrives", async () => {
    const narrator = createFixedTrendNarrator();
    await ask(narrator);
    await ask(narrator, { refresh: true });
    expect(narrator.calls).toHaveLength(2);
    await testDb.basReading.create({ data: { pointId: fx.spaceTemp, ts: new Date(fx.newestMs + 60_000), valueNum: 71 } });
    const fresh = await ask(narrator);
    expect(fresh.cached).toBe(false);
    expect(narrator.calls).toHaveLength(3);
    expect(await testDb.basTrendSummary.count()).toBe(3);
  });

  it("keys a custom range by its two dates", () => {
    expect(rangeKeyOf({ windowDays: 7, range: null })).toBe("days:7");
    expect(rangeKeyOf({ windowDays: 7, range: { from: "2026-11-01", to: "2026-11-07" } })).toBe("dates:2026-11-01..2026-11-07");
  });

  it("sends a reply with an invented number back once, and withholds it the second time - metered both times", async () => {
    const narrator = createFixedTrendNarrator({ replies: [wireReply({ headline: "It peaked at 99.9 °F." }), wireReply({ headline: "It peaked at 88.8 °F." })] });
    const result = await ask(narrator);
    expect(result.state).toBe("withheld");
    expect(result.diagnosis).toBeNull();
    expect(result.message).toBe("The summary was withheld: it used numbers that are not in the data (88.8).");
    expect(result.costUsd).toBeCloseTo(0.02, 6);
    // The facts are still shown: code's word on the data does not depend on the model.
    expect(result.dataQuality?.verdict).toBe("gaps");
    const row = await testDb.basTrendSummary.findFirstOrThrow({ where: { pointId: fx.spaceTemp } });
    expect(row.summary).toBeNull();
    expect(row.declined).toContain("not in the data");
    // A withheld summary is never served from the cache.
    const narrator2 = createFixedTrendNarrator();
    expect((await ask(narrator2)).cached).toBe(false);
  });

  it("sends back a check that names a point that does not exist, and takes the retry that keeps to the data", async () => {
    await classify();
    const narrator = createFixedTrendNarrator({
      replies: [
        lookReply({ checks: [{ check: "Check the airflow.", point: "V4_22/Airflow" }] }),
        lookReply({ checks: [{ check: "Airflow is not trended on this box; add it.", point: null }, { check: "Watch the damper.", point: "V4_22/DamperPos" }] }),
      ],
    });
    const result = await ask(narrator);
    expect(result.state).toBe("written");
    expect(result.diagnosis!.checks).toEqual([
      { check: "Airflow is not trended on this box; add it.", point: null },
      { check: "Watch the damper.", point: "V4_22/DamperPos" },
    ]);
    expect(result.costUsd).toBeCloseTo(0.02, 6);
  });

  it("with no occupied hours set: no schedule in the facts, and a reply that talks of one is withheld", async () => {
    const speaks = lookReply({ headline: "The space runs cool when unoccupied." });
    const narrator = createFixedTrendNarrator({ replies: [speaks, speaks] });
    const result = await ask(narrator);
    expect(narrator.calls[0]!.schedule).toEqual({ configured: false });
    expect(JSON.stringify(narrator.calls[0])).not.toMatch(/occupiedAverage|unoccupiedAverage|occupiedPercent/);
    expect(result).toMatchObject({ state: "withheld", message: "The summary was withheld: it used statements about a schedule this building does not have set." });

    // With the building's occupied hours set, the split is computed and the same words are allowed.
    await testDb.basSiteOccupancy.createMany({
      data: [1, 2, 3, 4, 5].map((weekday) => ({ siteId: fx.siteId, weekday, startMinute: 8 * 60, endMinute: 17 * 60 })),
    });
    const narrator2 = createFixedTrendNarrator({ replies: [speaks] });
    const second = await ask(narrator2);
    expect(narrator2.calls[0]!.schedule).toMatchObject({ configured: true, source: "the building's occupied hours in Settings" });
    expect(second.state).toBe("written");
    expect(second.limitations.join(" ")).not.toMatch(/Occupied hours are not set/);
  });

  it("a normal point comes back short: an assessment and a headline, no findings, causes or checks", async () => {
    const narrator = createFixedTrendNarrator({ replies: [lookReply({ assessment: "normal", headline: "The space held its usual daily swing." })] });
    const result = await ask(narrator);
    expect(result.diagnosis).toEqual({
      assessment: "normal",
      headline: "The space held its usual daily swing.",
      findings: [],
      causes: [],
      checks: [],
      limitations: [],
      evidence: [],
    });
  });

  it("a range that is mostly gaps leads with data quality, and poor data is never called normal", async () => {
    // Five of the seven days lost from the middle of the week.
    await testDb.basReading.deleteMany({
      where: { pointId: fx.spaceTemp, ts: { gt: new Date(fx.newestMs - 6 * 86_400_000), lt: new Date(fx.newestMs - 86_400_000) } },
    });
    const narrator = createFixedTrendNarrator({ replies: [wireReply({ headline: "Too little data this week to say how the space ran." })] });
    const result = await ask(narrator);
    const facts = narrator.calls[0]!;
    expect(facts.dataQuality.verdict).toBe("poor");
    expect(facts.detected[0]).toBe("data: coverage under the reports' minimum");
    expect(result.dataQuality?.verdict).toBe("poor");
    expect(result.dataQuality?.note).toMatch(/^Readings cover [\d.]+% of this period; the reports need 80% to judge\./);
    expect(result.dataQuality?.note).toContain("it does not mean the equipment stopped");
    expect(result.diagnosis?.assessment).toBe("inconclusive");
  });

  it("an unclassified point: no related points, and the limitation says a role would allow a diagnosis", async () => {
    const narrator = createFixedTrendNarrator();
    const result = await summariseTrend(
      viewer,
      { pointId: fx.damper, windowDays: 7, range: null, refresh: false },
      { narrator, limiter: new QuestionRateLimiter({ limit: 100, windowMs: 60_000 }) },
    );
    expect(result.basedOn).toEqual([]);
    expect(narrator.calls[0]!.point.role).toBeNull();
    expect(narrator.calls[0]!.behaviour).toEqual({});
    expect(result.limitations[0]).toMatch(/^No role is assigned to this point/);
  });

  // ------------------------------------------- the plant fallback, end to end

  /**
   * CEI's shape: the valve (the fixture's damper, given the role) on AHU_7,
   * which has no parent; the plant is equipment of its own, its points on the
   * fixture's other station, as CEI_PLANT's are.
   */
  const valveOnAhu = async () => {
    const ahu = await testDb.basEquipment.create({ data: { siteId: fx.siteId, name: "AHU_7" } });
    const plant = await testDb.basEquipment.create({ data: { siteId: fx.siteId, name: "PLANT" } });
    await testDb.basPoint.update({ where: { pointId: fx.damper }, data: { pointRole: "cooling_valve_cmd", equipmentId: ahu.equipmentId } });
    const plantPoint = async (name: string, data: { isVisible?: boolean; isActive?: boolean; equipmentId?: bigint } = {}) => {
      const pointId = (
        await testDb.basPoint.create({
          data: {
            stationId: fx.otherStationId,
            niagaraHistoryName: name,
            unit: "fahrenheit",
            dataType: "real",
            pointRole: "chw_supply_temp",
            equipmentId: data.equipmentId ?? plant.equipmentId,
            isVisible: data.isVisible ?? true,
            isActive: data.isActive ?? true,
            fullPolicy: "roll",
          },
        })
      ).pointId;
      // Every 30 minutes, beside the fixture's own series: 44 °F, steady.
      await testDb.$executeRaw`INSERT INTO bas_readings (point_id, ts, value_num) SELECT ${pointId}, ts, 44 FROM bas_readings WHERE point_id = ${fx.spaceTempSp}`;
      return pointId;
    };
    const askValve = (narrator: ReturnType<typeof createFixedTrendNarrator>) =>
      summariseTrend(
        viewer,
        { pointId: fx.damper, windowDays: 7, range: null, refresh: false },
        { narrator, limiter: new QuestionRateLimiter({ limit: 100, windowMs: 60_000 }) },
      );
    return { ahu, plant, plantPoint, askValve };
  };
  const NO_SERVING_UNIT = "No serving unit is recorded for AHU_7.";
  const plantLine = (r: { basedOn: Array<{ name: string; relationship: string }> }) => r.basedOn.find((b) => b.relationship === "building-wide plant");

  it("plant fallback, one plant point: read, labelled building-wide and not linked to AHU_7, and the cache keyed on it", async () => {
    const { plantPoint, askValve } = await valveOnAhu();
    const chws = await plantPoint("Clg_Plant_Chws_Temp");
    const narrator = createFixedTrendNarrator();
    const result = await askValve(narrator);
    expect(result.basedOn).toEqual([
      {
        pointId: chws.toString(),
        name: "Clg_Plant_Chws_Temp",
        role: "Chilled Water Supply Temperature",
        relationship: "building-wide plant",
        buildingWide: { equipment: "PLANT", notLinkedTo: "AHU_7" },
      },
    ]);
    const facts = narrator.calls[0]!;
    expect(facts.related[0]).toMatchObject({
      name: "Clg_Plant_Chws_Temp",
      relationship: "building-wide plant",
      equipment: "PLANT",
      buildingWide: { onlyOneInBuilding: true, notLinkedTo: "AHU_7", supportingEvidenceOnly: true, water: "chilled water" },
      average: 44,
    });
    expect(result.limitations.slice(0, 2)).toEqual([
      NO_SERVING_UNIT,
      "The chilled water supply temperature read is the building's only one, on PLANT. It is not linked to AHU_7, so it can support a cause but not confirm one.",
    ]);
    expect(facts.notTrended.join(" ")).not.toMatch(/Chilled Water Supply Temperature/);
    const row = await testDb.basTrendSummary.findFirstOrThrow({ where: { pointId: fx.damper } });
    expect((row.stats as { signature: string }).signature).toBe(`v${TREND_SUMMARY_VERSION}|role:cooling_valve_cmd|sched:0|rel:${chws}|plant:chw_supply_temp=1`);
  });

  it("plant fallback, two plant points: neither is read, the limitation says why, and the earlier summary is not served", async () => {
    const { plantPoint, askValve } = await valveOnAhu();
    await plantPoint("Clg_Plant_Chws_Temp");
    const first = createFixedTrendNarrator();
    await askValve(first);
    // A second plant point with many more readings: still neither is read.
    const second = await plantPoint("PLANT_2/CHWS");
    await testDb.$executeRaw`INSERT INTO bas_readings (point_id, ts, value_num) SELECT ${second}, ts + interval '10 minutes', 45 FROM bas_readings WHERE point_id = ${second}`;
    const narrator = createFixedTrendNarrator();
    const result = await askValve(narrator);
    expect(result.cached).toBe(false);
    expect(result.basedOn).toEqual([]);
    expect(narrator.calls[0]!.related).toEqual([]);
    expect(result.limitations.slice(0, 2)).toEqual([
      NO_SERVING_UNIT,
      "The building has 2 chilled water supply temperature points and none is linked to AHU_7, so none was read.",
    ]);
    expect(narrator.calls[0]!.notTrended.join(" ")).not.toMatch(/Chilled Water Supply Temperature/);
  });

  it("plant fallback, no plant point: listed as not trended at this building, and the card says only that no serving unit is recorded", async () => {
    const { askValve } = await valveOnAhu();
    const narrator = createFixedTrendNarrator();
    const result = await askValve(narrator);
    expect(result.basedOn).toEqual([]);
    expect(narrator.calls[0]!.notTrended).toContain("Chilled Water Supply Temperature at this building");
    expect(result.limitations).toEqual([NO_SERVING_UNIT, "Occupied hours are not set for this building, so nothing here can say whether it should run at night or at weekends."]);
  });

  it("plant fallback: a hidden or an inactive plant point is not counted and never read", async () => {
    const { plantPoint, askValve } = await valveOnAhu();
    const shown = await plantPoint("Clg_Plant_Chws_Temp");
    await plantPoint("PLANT/CHWS_hidden", { isVisible: false });
    await plantPoint("PLANT/CHWS_off", { isActive: false });
    // One shown, collected plant point: the other two do not make it "several".
    const one = await askValve(createFixedTrendNarrator());
    expect(plantLine(one)).toMatchObject({ pointId: shown.toString(), name: "Clg_Plant_Chws_Temp" });

    // Hide that one too: nothing left, so not trended at this building.
    await testDb.basPoint.update({ where: { pointId: shown }, data: { isVisible: false } });
    const narrator = createFixedTrendNarrator();
    const none = await askValve(narrator);
    expect(none.basedOn).toEqual([]);
    expect(narrator.calls[0]!.notTrended).toContain("Chilled Water Supply Temperature at this building");
    expect(none.limitations.join(" ")).not.toMatch(/none is linked/);
  });

  it("plant fallback: equipment that has a parent is unchanged - the parent is read as the serving unit, or its absence is said", async () => {
    const { ahu, plant, plantPoint, askValve } = await valveOnAhu();
    const chws = await plantPoint("Clg_Plant_Chws_Temp");
    const other = await testDb.basEquipment.create({ data: { siteId: fx.siteId, name: "PLANT_2" } });
    try {
      await testDb.basEquipment.update({ where: { equipmentId: ahu.equipmentId }, data: { parentEquipmentId: plant.equipmentId } });
      const served = await askValve(createFixedTrendNarrator());
      expect(served.basedOn).toEqual([{ pointId: chws.toString(), name: "Clg_Plant_Chws_Temp", role: "Chilled Water Supply Temperature", relationship: "serving unit" }]);
      expect(served.limitations.join(" ")).not.toMatch(/serving unit is recorded|not linked/);

      // A parent with no such point: the building's one elsewhere is NOT read.
      await testDb.basEquipment.update({ where: { equipmentId: ahu.equipmentId }, data: { parentEquipmentId: other.equipmentId } });
      const narrator = createFixedTrendNarrator();
      const unserved = await askValve(narrator);
      expect(unserved.basedOn).toEqual([]);
      expect(narrator.calls[0]!.notTrended).toContain("Chilled Water Supply Temperature on PLANT_2, the unit serving AHU_7");
      expect(unserved.limitations.join(" ")).not.toMatch(/serving unit is recorded|not linked|none is linked/);
    } finally {
      // bas_equipment's parent is ON DELETE RESTRICT: unlink before the fixture's cleanup.
      await testDb.basEquipment.updateMany({ where: { siteId: fx.siteId }, data: { parentEquipmentId: null } });
    }
  });

  it("respects the module's safety ceiling: an estimate over it is not asked, and nothing is written", async () => {
    await testDb.basReportSettings.upsert({
      where: { settingsId: 1 },
      update: { ceilingUsd: 0.01 },
      create: { settingsId: 1, ceilingUsd: 0.01, ceilingMinutes: 25 },
    });
    const narrator = createFixedTrendNarrator({ costPerCall: 0.05 });
    const result = await ask(narrator);
    expect(result.state).toBe("over_ceiling");
    expect(result.message).toMatch(/safety ceiling of \$0\.01 and 25 minutes per run/);
    expect(narrator.calls).toHaveLength(0);
    expect(await testDb.basTrendSummary.count()).toBe(0);
  });

  it("limits each person, and a cache hit does not count", async () => {
    const limiter = new QuestionRateLimiter({ limit: 1, windowMs: 60_000 });
    const narrator = createFixedTrendNarrator();
    await ask(narrator, {}, limiter);
    expect((await ask(narrator, {}, limiter)).cached).toBe(true);
    const limited = await ask(narrator, { refresh: true }, limiter);
    expect(limited.state).toBe("rate_limited");
    expect(narrator.calls).toHaveLength(1);
  });

  it("says not configured when the BAS key is missing, and asks nothing", async () => {
    const result = await summariseTrend(viewer, { pointId: fx.spaceTemp, windowDays: 7, range: null, refresh: false }, { apiKey: null });
    expect(result.state).toBe("not_configured");
    expect(await testDb.basTrendSummary.count()).toBe(0);
  });

  it("refuses a text point, and a range with no readings, without asking", async () => {
    await testDb.basPoint.update({ where: { pointId: fx.occ }, data: { dataType: "str" } });
    const narrator = createFixedTrendNarrator();
    expect((await summariseTrend(viewer, { pointId: fx.occ, windowDays: 7, range: null, refresh: false }, { narrator })).state).toBe(
      "not_summarisable",
    );
    await testDb.basReading.deleteMany({ where: { pointId: fx.damper, ts: { gt: new Date(fx.newestMs - 2 * 86_400_000) } } });
    expect((await summariseTrend(viewer, { pointId: fx.damper, windowDays: 1, range: null, refresh: false }, { narrator })).state).toBe("no_data");
    expect(narrator.calls).toHaveLength(0);
  });

  it("puts every call on the Usage page under its own line, written and withheld", async () => {
    await ask(createFixedTrendNarrator());
    await ask(createFixedTrendNarrator({ replies: [wireReply({ headline: "99.9" }), wireReply({ headline: "88.8" })] }), { refresh: true });
    const usage = await trendSummaryUsage(new Date(Date.now() - 86_400_000), new Date(Date.now() + 1000));
    expect(usage).toMatchObject({ written: 1, withheld: 1, tokens: 3300 });
    expect(usage.spend).toBeCloseTo(0.03, 4);
    const page = await getReportsUsage(viewer, "7d", new Date(Date.now() + 1000));
    expect(page.trendSummaries).toMatchObject({ written: 1, withheld: 1 });
    // Not in the run figures, which are report runs.
    expect(page.totals.spend).toBe(0);
  });

  const post = (body: unknown) =>
    summaryRoute(new Request("http://localhost/api/modules/bas/point-explorer/summary", { method: "POST", body: JSON.stringify(body) }));

  it("answers through the route for anyone with the module, and 404 for anyone without", async () => {
    // The route reads the BAS key from the environment, as in production.
    // A stand-in, never a real one: the narrator module is mocked above, so
    // nothing leaves the process whatever this holds, and the test does not
    // depend on a developer's .env.local (CI has no key at all).
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test-not-a-real-key");

    const ok = await post({ point: fx.spaceTemp.toString(), days: 7 });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { data: { state: string; diagnosis: { headline: string } } };
    expect(body.data).toMatchObject({ state: "written", diagnosis: { headline: "Route summary." } });

    expect((await post({ point: fx.spaceTemp.toString(), days: 7, model: "x" })).status).toBe(422);
    expect((await post({ point: fx.spaceTemp.toString(), from: "2026-11-01" })).status).toBe(422);

    await testDb.moduleGrant.deleteMany({ where: { employeeId } });
    expect((await post({ point: fx.spaceTemp.toString(), days: 7 })).status).toBe(404);
  });

  it("says not configured through the route when the BAS key is not set, and writes nothing", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const response = await post({ point: fx.spaceTemp.toString(), days: 7 });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { state: string; diagnosis: unknown } };
    expect(body.data).toMatchObject({ state: "not_configured", diagnosis: null });
    expect(await testDb.basTrendSummary.count()).toBe(0);
  });
});

afterAll(async () => {
  await disconnectDb();
});
