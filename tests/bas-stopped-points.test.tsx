import { readFile } from "node:fs/promises";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// The two screens are client components whose modules need a router to import.
vi.mock("next/navigation", () => ({
  usePathname: () => "/bas",
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(""),
}));

import { auth } from "@/auth";
import type { Viewer } from "@/lib/authz";
import { describeAuditEvent } from "@/lib/admin/audit-describe";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
import { runAutoAssignPass } from "@/lib/modules/bas/auto-assign";
import { runStoppedPass } from "@/lib/modules/bas/auto-hide-stopped";
import {
  EMPTY_MIN_LISTED_DAYS,
  PASS_STATUSES_THAT_COLLECTED,
  STATION_ANSWER_WINDOW_HOURS,
  STOPPED_HORIZON_MULTIPLE,
  STOPPED_MIN_SILENCE_DAYS,
  judgeStopped,
  planStoppedActions,
  type StoppedFacts,
} from "@/lib/modules/bas/stopped-points";
import { getCollectionHealth, getDashboard, getPointExplorer, HIDDEN_POINT_MESSAGE } from "@/lib/modules/bas/service";
import { resolveScope, type DefinitionForRun } from "@/lib/modules/bas/reports/engine/scope";
import { hiddenLine } from "@/lib/modules/bas/reports/engine/render";
import {
  AT_RISK_ROLL_RISKS,
  atRiskCount,
  isAtRisk,
  isStoppedAtStation,
  stoppedAtStationCount,
  type BasSettingsTree,
  type StationAssignment,
  type StationPointsList,
} from "@/lib/modules/bas/types";
import {
  RISK_LABEL,
  basRiskTone,
  describeHiddenStopped,
  describeStoppedAtStation,
  describeStoppedPoint,
  reportingPoints,
} from "@/app/(modules)/bas/health-client";
import { StoppedAtStationLine } from "@/app/(modules)/bas/collection-health";
import {
  NO_POINT_FILTERS,
  PointsTable,
  describeStoppedRow,
  shownPoints,
} from "@/app/(modules)/bas/settings-points";
import { GET as settingsRoute } from "@/app/api/modules/bas/settings/route";
import { GET as pointsRoute } from "@/app/api/modules/bas/settings/stations/[stationId]/points/route";
import { POST as runNowRoute } from "@/app/api/modules/bas/settings/stations/[stationId]/auto-assign/route";
import { PATCH as pointRoute } from "@/app/api/modules/bas/settings/points/[pointId]/route";
import {
  createEmployee,
  disconnectDb,
  grantModule,
  grantModuleAdmin,
  resetDb,
  seedBasModule,
  seedChangeOrdersModule,
  testDb,
} from "./db";

/**
 * A history that has STOPPED AT THE STATION (2026-12-07): the rules in
 * lib/modules/bas/stopped-points.ts, the step in auto-hide-stopped.ts, and
 * every screen that shows the result.
 *
 * The fixture is CEI as production read on 2026-12-07, one point per shape:
 *
 *   AHU_7_Clg_Sig      a busy change-of-value history: 500 records, a full
 *                      buffer measured at 50.4 h, newest record 334 days ago,
 *                      and the station answering for it with nothing newer.
 *                                                         -> STOPPED, hidden
 *   AHU_07_Oa_Temp     the same with a 24.9 h buffer, 336 days silent.
 *                                                         -> STOPPED, hidden
 *   AHU_7_Frz_Alm      an alarm: ONE record from January, a buffer that never
 *                      filled, so no measured horizon. Nothing says it should
 *                      have changed.                      -> left alone
 *   AHU_7_Zero_Temp    an interval sensor logging 0 every 15 minutes. It is
 *                      recording; the stuck-value check owns it.
 *                                                         -> left alone, flagged stuck
 *   AHU_7_Silent_10d   silent 10 days, 120 horizons. Not 30 days yet.
 *                                                         -> left alone, Data lost
 *   AHU_8_Slow         silent 40 days against a 3-day buffer: 13 horizons.
 *                                                         -> left alone, Data lost
 *   AHU_8_Zn_Press     the station holds records NEWER than the platform's
 *                      newest: a backfill, not a stopped history.
 *                                                         -> left alone
 *   AHU_8_History_Gone the collector's last attempt on the history failed
 *                      (the station no longer lists it).  -> left alone
 *   AHU_7_Ra_Fan_DP_1  listed 45 days, never a record, station count 0.
 *                                                         -> EMPTY, hidden
 *   AHU_7_Ra_Fan_DP_2  the same, listed 17 days - production's six on the
 *                      day this was built.                -> left alone
 *   AHU_7_Never_Asked  no checkpoint at all: nothing shows the station was
 *                      ever asked.                        -> left alone
 *   AHU_8_Clg_Sig      the first shape, on a station whose latest pass
 *                      FAILED.                            -> left alone
 *
 * Every point is `assignment_source = 'manual'`, so the assignment half of
 * the scheduler's pass has nothing to do and this file needs no vocabulary;
 * the roles it does use are its own and are deleted afterwards. The step
 * never reads that column.
 *
 * A person's side goes through the real PATCH route: "a person's choice
 * always wins" is a statement about the request the Shown box sends.
 */

const authMock = vi.mocked(auth);
function signedInAs(entraOid: string) {
  authMock.mockResolvedValue({
    entraOid,
    issuedAt: Math.floor(Date.now() / 1000),
    user: {},
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  } as unknown as Session as never);
}

const PREFIX = "ZZSTOP_";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const ROLE_TEMP = "zzstop_outside_air_temp";
const ROLE_VALVE = "zzstop_cooling_valve_cmd";
const ROLE_ALARM = "zzstop_freeze_alarm";

const STATION_A = `${PREFIX}CEI_AHU_7`;
const STATION_FAILING = `${PREFIX}CEI_AHU_8`;

interface Checkpoint {
  /** Newest committed record; null for none. */
  lastRecordAgoMs: number | null;
  stationCount: number | null;
  observedSpanS?: number;
  shortestFullSpanS?: number;
  lastStatus?: string;
  lastRunAgoMs?: number;
  /**
   * When the station last answered for this history (`completeness_checked_at`).
   * Defaults to the last run. A point whose requests fail, or whose station
   * cannot be reached, keeps the time of its last good answer - the collector
   * records a check only when the station answers.
   */
  checkedAgoMs?: number;
  /** The station's own newest record; defaults to ours. */
  stationEndAgoMs?: number;
}
interface Spec {
  name: string;
  station: "a" | "failing";
  role: string | null;
  dataType?: string;
  intervalS?: number | null;
  /** Days since the collector first listed the history. */
  listedDays?: number;
  checkpoint: Checkpoint | null;
}

/** A full 500-record buffer whose span was measured, last written `days` ago, the station answering now. */
const stoppedShape = (days: number, spanS: number): Checkpoint => ({
  lastRecordAgoMs: days * DAY,
  stationCount: 500,
  observedSpanS: spanS,
  shortestFullSpanS: spanS,
});

const SPECS: Spec[] = [
  { name: "AHU_7_Clg_Sig", station: "a", role: ROLE_VALVE, checkpoint: stoppedShape(334, 181_619) },
  { name: "AHU_07_Oa_Temp", station: "a", role: ROLE_TEMP, checkpoint: stoppedShape(336, 89_820) },
  { name: "AHU_7_Frz_Alm", station: "a", role: ROLE_ALARM, dataType: "bool",
    checkpoint: { lastRecordAgoMs: 334 * DAY, stationCount: 1, observedSpanS: 0 } },
  { name: "AHU_7_Zero_Temp", station: "a", role: ROLE_TEMP, intervalS: 900,
    checkpoint: { lastRecordAgoMs: 2 * MINUTE, stationCount: 500 } },
  { name: "AHU_7_Silent_10d", station: "a", role: null, checkpoint: stoppedShape(10, 7_200) },
  { name: "AHU_8_Slow", station: "a", role: null, checkpoint: stoppedShape(40, 3 * 86_400) },
  { name: "AHU_8_Zn_Press", station: "a", role: null,
    checkpoint: { ...stoppedShape(334, 89_819), stationEndAgoMs: 1 * DAY } },
  // Its requests have failed for three days: the last good answer is that old.
  { name: "AHU_8_History_Gone", station: "a", role: null,
    checkpoint: { ...stoppedShape(334, 89_819), lastStatus: "error", checkedAgoMs: 3 * DAY } },
  { name: "AHU_7_Ra_Fan_DP_1", station: "a", role: null, listedDays: 45,
    checkpoint: { lastRecordAgoMs: null, stationCount: 0 } },
  { name: "AHU_7_Ra_Fan_DP_2", station: "a", role: null, listedDays: 17,
    checkpoint: { lastRecordAgoMs: null, stationCount: 0 } },
  { name: "AHU_7_Never_Asked", station: "a", role: null, listedDays: 45, checkpoint: null },
  // On the station that answered 30 hours ago and has failed since: its last
  // good answer is from that pass.
  { name: "AHU_8_Clg_Sig", station: "failing", role: ROLE_VALVE,
    checkpoint: { ...stoppedShape(334, 178_379), lastRunAgoMs: 30 * HOUR } },
];

const STOPPED = ["AHU_07_Oa_Temp", "AHU_7_Clg_Sig"];
const EMPTY = ["AHU_7_Ra_Fan_DP_1"];
const HIDDEN = [...STOPPED, ...EMPTY].sort();

let now: Date;
let viewer: Viewer;
let employeeId: string;
let siteId: bigint;
let projectId: bigint;
let stationA: bigint;
let stationFailing: bigint;
const ids = new Map<string, bigint>();
const id = (name: string) => ids.get(name)!;
const ago = (ms: number) => new Date(now.getTime() - ms);

async function seed(): Promise<void> {
  now = new Date();
  ids.clear();
  for (const [pointRole, measurement, extra] of [
    [ROLE_TEMP, "temperature", {}],
    [ROLE_VALVE, "position", { isCommand: true }],
    [ROLE_ALARM, "status", { isStatus: true }],
  ] as const) {
    await testDb.basPointRole.create({
      data: { pointRole, displayName: `${pointRole} (test)`, description: "Fixture role.", measurement, ...extra },
    });
  }
  const org = await testDb.basOrg.create({ data: { name: `${PREFIX}ORG` } });
  const project = await testDb.basProject.create({ data: { orgId: org.orgId, name: `${PREFIX}PROJECT` } });
  projectId = project.projectId;
  const site = await testDb.basSite.create({
    data: { orgId: org.orgId, projectId: project.projectId, name: `${PREFIX}SITE`, timezone: "America/New_York" },
  });
  siteId = site.siteId;
  const station = (name: string, host: string) =>
    testDb.basStation.create({
      data: { siteId: site.siteId, niagaraStationName: name, connectionMode: "direct", baseUrl: `https://${host}` },
    });
  stationA = (await station(STATION_A, "198.51.100.41")).stationId;
  stationFailing = (await station(STATION_FAILING, "198.51.100.42")).stationId;

  for (const spec of SPECS) {
    const c = spec.checkpoint;
    const last = c === null || c.lastRecordAgoMs === null ? null : ago(c.lastRecordAgoMs);
    const point = await testDb.basPoint.create({
      data: {
        stationId: spec.station === "a" ? stationA : stationFailing,
        niagaraHistoryName: `${PREFIX}${spec.name}`,
        niagaraDisplayName: spec.name,
        pointRole: spec.role,
        dataType: spec.dataType ?? "real",
        // Nothing entered, as on CEI: the station's assumed 500 is the capacity.
        capacity: null,
        collectionIntervalS: spec.intervalS ?? null,
        fullPolicy: "roll",
        assignmentSource: "manual",
        firstSeenAt: ago((spec.listedDays ?? 17) * DAY),
        ...(c === null
          ? {}
          : {
              checkpoint: {
                create: {
                  lastRecordTs: last,
                  lastRunAt: ago(c.lastRunAgoMs ?? 5 * MINUTE),
                  lastStatus: c.lastStatus ?? "ok",
                  completeness: "complete",
                  completenessCheckedAt: ago(c.checkedAgoMs ?? c.lastRunAgoMs ?? 5 * MINUTE),
                  stationCount: c.stationCount,
                  heldCount: c.stationCount,
                  stationStart:
                    last === null ? null : new Date(last.getTime() - (c.observedSpanS ?? 0) * 1000),
                  stationEnd: c.stationEndAgoMs !== undefined ? ago(c.stationEndAgoMs) : last,
                  observedSpanS: c.observedSpanS ?? null,
                  shortestFullSpanS: c.shortestFullSpanS ?? null,
                },
              },
            }),
      },
    });
    ids.set(spec.name, point.pointId);
    // The newest record, so Point Explorer and the stuck check have a reading.
    if (last !== null && spec.name !== "AHU_7_Zero_Temp") {
      await testDb.basReading.create({ data: { pointId: point.pointId, ts: last, valueNum: 42.5 } });
    }
  }
  // The interval sensor: 0 every 15 minutes for nine hours, the newest two minutes ago.
  await testDb.basReading.createMany({
    data: Array.from({ length: 37 }, (_, i) => ({
      pointId: id("AHU_7_Zero_Temp"),
      ts: ago(2 * MINUTE + i * 15 * MINUTE),
      valueNum: 0,
    })),
  });

  const run = (stationId: bigint, finishedAgoMs: number, status: string) =>
    testDb.basIngestRun.create({
      data: {
        stationId,
        startedAt: ago(finishedAgoMs + 30_000),
        finishedAt: ago(finishedAgoMs),
        status,
        pointsAttempted: 11,
        pointsSucceeded: status === "ok" ? 11 : 0,
        collectorHost: "ZZSTOP-HOST",
      },
    });
  await run(stationA, 20 * MINUTE, "ok");
  await run(stationA, 5 * MINUTE, "ok");
  // The other station answered yesterday and has failed since.
  await run(stationFailing, 30 * HOUR, "ok");
  await run(stationFailing, 20 * MINUTE, "failed");
  await run(stationFailing, 5 * MINUTE, "failed");
}

async function drop(): Promise<void> {
  await testDb.basIngestRun.deleteMany({ where: { collectorHost: "ZZSTOP-HOST" } });
  await testDb.basPoint.deleteMany({ where: { niagaraHistoryName: { startsWith: PREFIX } } });
  await testDb.basStation.deleteMany({ where: { niagaraStationName: { startsWith: PREFIX } } });
  await testDb.basSite.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await testDb.basProject.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await testDb.basOrg.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await testDb.basPointRole.deleteMany({ where: { pointRole: { in: [ROLE_TEMP, ROLE_VALVE, ROLE_ALARM] } } });
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetBasAvailabilityCache();
  await drop();
  await resetDb();
  await seedChangeOrdersModule();
  await seedBasModule();
  await seed();

  const employee = await createEmployee({ entraOid: "oid-stopped" });
  employeeId = employee.id;
  await grantModule(employee.id, BAS_MODULE_KEY);
  await grantModuleAdmin(employee.id, BAS_MODULE_KEY);
  signedInAs("oid-stopped");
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
  await drop();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await disconnectDb();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function data<T>(pending: Promise<Response>): Promise<T> {
  const response = await pending;
  const body = (await response.json()) as { data?: T; error?: { code: string; message: string } };
  if (body.error !== undefined) throw new Error(`${response.status} ${body.error.code}: ${body.error.message}`);
  return body.data as T;
}
const stationParams = (stationId: bigint) => ({ params: Promise.resolve({ stationId: stationId.toString() }) });
const runNow = (stationId: bigint) =>
  data<StationAssignment>(runNowRoute(new Request("http://localhost", { method: "POST" }), stationParams(stationId)));
const setVisible = (pointId: bigint, visible: boolean) =>
  data<unknown>(
    pointRoute(
      new Request("http://localhost", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visible }),
      }),
      { params: Promise.resolve({ pointId: pointId.toString() }) },
    ),
  );

async function stateOf(name: string) {
  const p = await testDb.basPoint.findUniqueOrThrow({
    where: { pointId: id(name) },
    select: {
      isVisible: true,
      isActive: true,
      hiddenSource: true,
      hiddenReason: true,
      stoppedSince: true,
      pointRole: true,
      equipmentId: true,
      label: true,
      assignmentSource: true,
    },
  });
  return {
    visible: p.isVisible,
    active: p.isActive,
    source: p.hiddenSource,
    reason: p.hiddenReason,
    since: p.stoppedSince,
    role: p.pointRole,
    equipmentId: p.equipmentId,
    label: p.label,
    assignmentSource: p.assignmentSource,
  };
}
async function hiddenNow(): Promise<string[]> {
  const rows = await testDb.basPoint.findMany({
    where: { niagaraHistoryName: { startsWith: PREFIX }, isVisible: false },
    select: { niagaraDisplayName: true },
  });
  return rows.map((r) => r.niagaraDisplayName!).sort();
}
const audits = (action: string) => testDb.auditEvent.findMany({ where: { action }, orderBy: { occurredAt: "asc" } });
const auditFor = async (action: string, name: string) =>
  (await audits(action)).filter((r) => (r.metadata as { pointId: string }).pointId === id(name).toString());
const sentence = (row: { action: string; moduleKey: string | null; metadata: unknown }) =>
  describeAuditEvent({ action: row.action, moduleKey: row.moduleKey, metadata: row.metadata as never, actor: null, target: null }).sentence;

const health = () => getCollectionHealth(viewer, { siteId });
const riskOf = async (name: string) => (await health()).points.find((p) => p.pointId === id(name).toString())?.risk;

/** The collector commits a new record for a history: checkpoint and reading, as one pass would. */
async function newReading(name: string, agoMs = MINUTE): Promise<void> {
  await testDb.basSyncCheckpoint.update({
    where: { pointId: id(name) },
    data: { lastRecordTs: ago(agoMs), stationEnd: ago(agoMs), lastRunAt: ago(agoMs), stationCount: 500, heldCount: 500 },
  });
  await testDb.basReading.create({ data: { pointId: id(name), ts: ago(agoMs), valueNum: 43 } });
}

const day = (d: Date) => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// The definition, as rules
// ---------------------------------------------------------------------------

describe("the definition, one condition at a time", () => {
  const at = new Date("2026-12-07T21:00:00Z");
  const before = (ms: number) => new Date(at.getTime() - ms);
  /** AHU_07_Zn_Press as production read on 2026-12-07: a 24.9 h buffer, 334 days silent. */
  const stopped = (over: Partial<StoppedFacts> = {}): StoppedFacts => ({
    pointId: "1",
    collected: true,
    visible: true,
    hiddenSource: null,
    hiddenReason: null,
    newestReadingAt: before(334 * DAY),
    newerThanMarked: false,
    firstSeenAt: before(17 * DAY),
    horizonState: "measured",
    measuredHorizonS: 89_819,
    lastStatus: "ok",
    lastRunAt: before(5 * MINUTE),
    checkedAt: before(5 * MINUTE),
    stationCount: 500,
    stationHasNothingNewer: true,
    stationPass: { finishedAt: before(5 * MINUTE), status: "ok" },
    ...over,
  });
  const empty = (over: Partial<StoppedFacts> = {}): StoppedFacts =>
    stopped({ newestReadingAt: null, horizonState: "unknown", measuredHorizonS: null, stationCount: 0, firstSeenAt: before(45 * DAY), stationHasNothingNewer: false, ...over });
  const why = (f: StoppedFacts) => {
    const v = judgeStopped(f, at);
    return v.kind === "none" ? v.why : v.kind;
  };

  it("names its numbers once", () => {
    // The thresholds the task set, and the two this build had to choose.
    expect(STOPPED_MIN_SILENCE_DAYS).toBe(30);
    expect(STOPPED_HORIZON_MULTIPLE).toBe(20);
    expect(STATION_ANSWER_WINDOW_HOURS).toBe(24);
    expect(EMPTY_MIN_LISTED_DAYS).toBe(30);
    expect(PASS_STATUSES_THAT_COLLECTED).toEqual(["ok", "partial"]);
  });

  it("keeps the numbers in ONE file", async () => {
    // The step, the services and the screens import them; none restates one.
    for (const file of [
      "lib/modules/bas/auto-hide-stopped.ts",
      "lib/modules/bas/shown-risk.ts",
      "lib/modules/bas/service.ts",
      "lib/modules/bas/settings-service.ts",
      "lib/modules/bas/auto-assign.ts",
    ]) {
      const source = (await readFile(path.join(process.cwd(), file), "utf8")).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(source, `${file} restates a threshold`).not.toMatch(/INTERVAL\s*'(30|20)\s|30\s*\*\s*(DAY|86)|\*\s*20\b|>=?\s*20\b/);
    }
  });

  it("calls the real shape stopped, with the numbers it was judged by", () => {
    const verdict = judgeStopped(stopped(), at);
    expect(verdict).toMatchObject({ kind: "stopped", since: before(334 * DAY) });
    if (verdict.kind !== "stopped") throw new Error("unreachable");
    expect(verdict.silentDays).toBeCloseTo(334, 5);
    expect(verdict.horizonMultiple).toBeCloseTo((334 * 86_400) / 89_819, 5);
  });

  it("(a) needs a reading more than 30 days old", () => {
    expect(why(stopped({ newestReadingAt: before(10 * DAY), measuredHorizonS: 7_200 }))).toBe("has_recent_reading");
    expect(why(stopped({ newestReadingAt: before(30 * DAY), measuredHorizonS: 7_200 }))).toBe("has_recent_reading");
    expect(why(stopped({ newestReadingAt: before(30 * DAY + MINUTE), measuredHorizonS: 7_200 }))).toBe("stopped");
  });

  it("(b) needs a MEASURED horizon, and silence of at least 20 of them", () => {
    // The alarm: a buffer that never filled. Not full yet, unknown, configured
    // and estimated never qualify, whatever number sits beside them.
    for (const state of ["not_full", "unknown", "configured", "estimated", null]) {
      expect(why(stopped({ horizonState: state })), String(state)).toBe("no_measured_horizon");
    }
    expect(why(stopped({ measuredHorizonS: null }))).toBe("no_measured_horizon");
    // 40 days against a 3-day buffer is 13 horizons; against a 2-day buffer, exactly 20.
    expect(why(stopped({ newestReadingAt: before(40 * DAY), measuredHorizonS: 3 * 86_400 }))).toBe("silence_under_multiple");
    expect(why(stopped({ newestReadingAt: before(40 * DAY), measuredHorizonS: 2 * 86_400 }))).toBe("stopped");
  });

  it("(c) needs the station to have been asked for THIS history, and to have answered, within a day", () => {
    // The collector's last attempt on the history: its first step is a GET of
    // the history itself, so a history the station no longer lists is an error.
    expect(why(stopped({ lastStatus: "error" }))).toBe("point_not_answered");
    expect(why(stopped({ lastStatus: "never_run" }))).toBe("point_not_answered");
    expect(why(stopped({ lastRunAt: before(25 * HOUR) }))).toBe("point_not_answered");
    expect(why(stopped({ lastRunAt: null }))).toBe("point_not_answered");
    // The station's own count for the history, read on that attempt.
    expect(why(stopped({ stationCount: null }))).toBe("point_not_answered");
    expect(why(stopped({ checkedAt: before(25 * HOUR) }))).toBe("point_not_answered");
    expect(why(stopped({ checkedAt: null }))).toBe("point_not_answered");
    // And what the station answered: nothing newer than the platform holds.
    expect(why(stopped({ stationHasNothingNewer: false }))).toBe("station_holds_newer");
  });

  it("(c) needs the station's latest pass to have collected, within a day", () => {
    expect(why(stopped({ stationPass: null }))).toBe("station_pass_missing_or_failing");
    for (const status of ["failed", "awaiting", "running"]) {
      expect(why(stopped({ stationPass: { finishedAt: before(5 * MINUTE), status } })), status).toBe(
        "station_pass_missing_or_failing",
      );
    }
    expect(why(stopped({ stationPass: { finishedAt: before(25 * HOUR), status: "ok" } }))).toBe(
      "station_pass_missing_or_failing",
    );
    // `partial`: the pass collected, and something else on the station
    // faulted. This point's own attempt is still required to be `ok`.
    expect(why(stopped({ stationPass: { finishedAt: before(5 * MINUTE), status: "partial" } }))).toBe("stopped");
    expect(why(stopped({ stationPass: { finishedAt: before(5 * MINUTE), status: "partial" }, lastStatus: "error" }))).toBe(
      "point_not_answered",
    );
  });

  it("(d) never judges a point a person decided, or one that is not collected", () => {
    expect(why(stopped({ hiddenSource: "manual" }))).toBe("a_person_decided");
    expect(why(stopped({ collected: false }))).toBe("not_collected");
  });

  it("empty at the station: listed over 30 days, a count of zero from the station, and the same evidence", () => {
    expect(judgeStopped(empty(), at)).toMatchObject({ kind: "empty" });
    // Production's six on 2026-12-07: first listed 17 days before.
    expect(why(empty({ firstSeenAt: before(17 * DAY) }))).toBe("listed_too_recently");
    expect(why(empty({ firstSeenAt: before(30 * DAY) }))).toBe("listed_too_recently");
    expect(why(empty({ stationCount: 3 }))).toBe("station_holds_records");
    expect(why(empty({ stationCount: null }))).toBe("point_not_answered");
    expect(why(empty({ lastStatus: "error" }))).toBe("point_not_answered");
    expect(why(empty({ stationPass: { finishedAt: before(5 * MINUTE), status: "failed" } }))).toBe(
      "station_pass_missing_or_failing",
    );
    expect(why(empty({ hiddenSource: "manual" }))).toBe("a_person_decided");
  });

  it("plans a hide for a shown point, a show for a returned one, and nothing for anyone else's hide", () => {
    const hiddenStopped = stopped({ visible: false, hiddenSource: "auto", hiddenReason: "stopped_at_station" });
    const hiddenEmpty = empty({ visible: false, hiddenSource: "auto", hiddenReason: "empty_at_station" });
    expect(planStoppedActions([stopped()], at)).toMatchObject([{ kind: "hide", reason: "stopped_at_station" }]);
    expect(planStoppedActions([empty()], at)).toMatchObject([{ kind: "hide", reason: "empty_at_station" }]);
    // Already hidden by this step and nothing new: left as it is, not hidden twice.
    expect(planStoppedActions([hiddenStopped, hiddenEmpty], at)).toEqual([]);
    // A newer reading than the one it was hidden on; a first reading.
    expect(planStoppedActions([{ ...hiddenStopped, newerThanMarked: true }], at)).toEqual([
      { kind: "show", pointId: "1", previousReason: "stopped_at_station" },
    ]);
    expect(planStoppedActions([{ ...hiddenEmpty, newestReadingAt: before(MINUTE) }], at)).toEqual([
      { kind: "show", pointId: "1", previousReason: "empty_at_station" },
    ]);
    // A person's hide, with a new reading: never shown.
    expect(planStoppedActions([stopped({ visible: false, hiddenSource: "manual", newerThanMarked: true })], at)).toEqual([]);
    // A person's show of a point that still looks stopped: never hidden again.
    expect(planStoppedActions([stopped({ hiddenSource: "manual" })], at)).toEqual([]);
    // A dead duplicate copy that also looks stopped is the duplicate step's.
    expect(
      planStoppedActions([stopped({ visible: false, hiddenSource: "auto", hiddenReason: "duplicate_copy", newerThanMarked: true })], at),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The pass
// ---------------------------------------------------------------------------

describe("the scheduler's pass over the real shapes", () => {
  it("before it runs, none of them reads Data lost: the risk is what the collector's record shows", async () => {
    // Until 2026-12-09 nine of these read Data lost, from the age of the
    // newest record alone. Not one has lost anything. What each reads now:
    //   ok                the station answered five minutes ago and its newest
    //                     record is ours - however old that record is;
    //   at_risk           the collector really is behind: the station holds a
    //                     newer record (Zn_Press), or has not answered for
    //                     this history for longer than half its horizon
    //                     (History_Gone, three days; AHU_8_Clg_Sig, 30 hours);
    //   never_collected   no record yet.
    const result = await health();
    const risks = Object.fromEntries(SPECS.map((s) => [s.name, result.points.find((p) => p.pointId === id(s.name).toString())?.risk]));
    expect(risks).toEqual({
      AHU_7_Clg_Sig: "ok",
      AHU_07_Oa_Temp: "ok",
      AHU_7_Frz_Alm: "buffer_not_full",
      AHU_7_Zero_Temp: "ok",
      AHU_7_Silent_10d: "ok",
      AHU_8_Slow: "ok",
      AHU_8_Zn_Press: "at_risk",
      AHU_8_History_Gone: "at_risk",
      AHU_7_Ra_Fan_DP_1: "never_collected",
      AHU_7_Ra_Fan_DP_2: "never_collected",
      AHU_7_Never_Asked: "never_collected",
      AHU_8_Clg_Sig: "at_risk",
    });
    expect(result.totals.riskCounts.data_lost).toBe(0);
    expect(result.totals.pointsAtRisk).toBe(6);
    expect(result.totals.pointsStoppedAtStation).toBe(0);
    expect(result.stopped).toEqual([]);
  });

  it("hides the stopped and the empty history, each with its reason, and nothing else", async () => {
    const pass = await runAutoAssignPass();
    expect(pass.failed).toEqual([]);
    expect(pass.stopped.error).toBeNull();
    expect(pass.stopped.changes.map((c) => `${c.kind} ${c.reason} ${c.pointName.replace(PREFIX, "")}`).sort()).toEqual([
      "hidden empty_at_station AHU_7_Ra_Fan_DP_1",
      "hidden stopped_at_station AHU_07_Oa_Temp",
      "hidden stopped_at_station AHU_7_Clg_Sig",
    ]);
    expect(await hiddenNow()).toEqual(HIDDEN);
    expect(pass.stations.find((s) => s.stationId === stationA.toString())).toMatchObject({ stoppedHidden: 3, stoppedShown: 0 });
    expect(pass.stations.find((s) => s.stationId === stationFailing.toString())).toMatchObject({ stoppedHidden: 0, stoppedShown: 0 });

    // Hidden, still collected, and the date is the checkpoint's own.
    const checkpoint = await testDb.basSyncCheckpoint.findUniqueOrThrow({ where: { pointId: id("AHU_7_Clg_Sig") } });
    expect(await stateOf("AHU_7_Clg_Sig")).toMatchObject({
      visible: false,
      active: true,
      source: "auto",
      reason: "stopped_at_station",
      since: checkpoint.lastRecordTs,
    });
    expect(await stateOf("AHU_7_Ra_Fan_DP_1")).toMatchObject({
      visible: false,
      active: true,
      source: "auto",
      reason: "empty_at_station",
      since: null,
    });

    // WHAT MUST NOT BE HIDDEN, by name.
    for (const name of SPECS.map((s) => s.name).filter((n) => !HIDDEN.includes(n))) {
      expect(await stateOf(name), name).toMatchObject({ visible: true, source: null, reason: null, since: null });
    }

    // A second pass finds nothing to do and writes nothing.
    const again = await runStoppedPass();
    expect(again).toEqual({ changes: [], error: null });
    expect(await audits("bas.point_auto_hidden")).toHaveLength(3);
  });

  it("changes neither role nor equipment nor label, and nothing about collection", async () => {
    const before = Object.fromEntries(await Promise.all(SPECS.map(async (s) => [s.name, await stateOf(s.name)] as const)));
    const checkpointsBefore = await testDb.basSyncCheckpoint.findMany({ orderBy: { pointId: "asc" } });
    await runStoppedPass();
    for (const spec of SPECS) {
      const after = await stateOf(spec.name);
      expect(after.role, spec.name).toBe(before[spec.name]!.role);
      expect(after.role, spec.name).toBe(spec.role);
      expect(after.equipmentId, spec.name).toBe(before[spec.name]!.equipmentId);
      expect(after.label, spec.name).toBe(before[spec.name]!.label);
      expect(after.assignmentSource, spec.name).toBe("manual");
      expect(after.active, spec.name).toBe(true);
    }
    expect(await testDb.basSyncCheckpoint.findMany({ orderBy: { pointId: "asc" } })).toEqual(checkpointsBefore);
  });

  it("audits each hide with the numbers and the evidence it was judged by", async () => {
    await runStoppedPass();
    const [row] = await auditFor("bas.point_auto_hidden", "AHU_7_Clg_Sig");
    expect(row!.actorEmployeeId).toBeNull();
    expect(row!.metadata).toMatchObject({
      pointId: id("AHU_7_Clg_Sig").toString(),
      stationName: STATION_A,
      trigger: "scheduler",
      reason: "stopped_at_station",
      newestReadingAt: ago(334 * DAY).toISOString(),
      measuredHorizonHours: 50.4,
      role: ROLE_VALVE,
      thresholds: { minSilenceDays: 30, horizonMultiple: 20, answerWindowHours: 24, passStatuses: ["ok", "partial"] },
      station: { lastStatus: "ok", stationCount: 500, stationNewestRecordAt: ago(334 * DAY).toISOString(), passStatus: "ok" },
      collected: true,
    });
    const meta = row!.metadata as { silentDays: number; horizonMultiple: number };
    expect(meta.silentDays).toBeCloseTo(334, 0);
    // 334 days against a 181,619 s buffer.
    expect(meta.horizonMultiple).toBeCloseTo((334 * 86_400) / 181_619, 0);
    expect(Math.round(meta.horizonMultiple)).toBe(159);
    expect(sentence(row!)).toBe(
      `The platform hid the point ${PREFIX}AHU_7_Clg_Sig on ${STATION_A}: its history stopped at the station - its newest reading is from ${day(ago(334 * DAY))}, 334 days ago, 159 times its measured roll horizon, and the station still answers for it with nothing newer (still collected)`,
    );

    const [emptyRow] = await auditFor("bas.point_auto_hidden", "AHU_7_Ra_Fan_DP_1");
    expect(emptyRow!.metadata).toMatchObject({
      reason: "empty_at_station",
      listedDays: 45,
      thresholds: { minListedDays: 30 },
      station: { lastStatus: "ok", stationCount: 0, passStatus: "ok" },
      collected: true,
    });
    expect(sentence(emptyRow!)).toBe(
      `The platform hid the point ${PREFIX}AHU_7_Ra_Fan_DP_1 on ${STATION_A}: its history is empty at the station - listed for 45 days with no record (still collected)`,
    );
  });

  it("Run assignment now runs the same step for its station, in the person's name", async () => {
    const result = await runNow(stationA);
    expect(result).toMatchObject({ stoppedHidden: 3, stoppedShown: 0 });
    expect(await hiddenNow()).toEqual(HIDDEN);
    const [row] = await auditFor("bas.point_auto_hidden", "AHU_7_Clg_Sig");
    expect(row!.actorEmployeeId).toBe(employeeId);
    expect(row!.metadata).toMatchObject({ trigger: "run_now", reason: "stopped_at_station" });
    // The failing station's button hides nothing either.
    expect(await runNow(stationFailing)).toMatchObject({ stoppedHidden: 0 });
    expect(await hiddenNow()).toEqual(HIDDEN);
  });
});

describe("what must not be hidden", () => {
  it("an alarm with one record from January and no measured horizon is not stopped", async () => {
    await runStoppedPass();
    expect(await stateOf("AHU_7_Frz_Alm")).toMatchObject({ visible: true, source: null, reason: null });
    expect(await riskOf("AHU_7_Frz_Alm")).toBe("buffer_not_full");
  });

  it("a sensor logging 0 every 15 minutes is not stopped, and the stuck-value check still flags it", async () => {
    await runStoppedPass();
    expect(await stateOf("AHU_7_Zero_Temp")).toMatchObject({ visible: true, source: null, reason: null });
    const result = await health();
    const flagged = result.plausibility.flat.map((f) => f.pointId);
    expect(flagged).toContain(id("AHU_7_Zero_Temp").toString());
    // And the stuck-value check no longer judges a history hidden as stopped.
    expect(flagged).not.toContain(id("AHU_07_Oa_Temp").toString());
    expect(result.plausibility.notChecked.hidden).toBe(3);
  });

  it("a point silent 10 days is not hidden yet, and is still in the report's scope for Data Health to report", async () => {
    await runStoppedPass();
    expect(await stateOf("AHU_7_Silent_10d")).toMatchObject({ visible: true, source: null, reason: null });
    const result = await health();
    const row = result.points.find((p) => p.pointId === id("AHU_7_Silent_10d").toString())!;
    // Not Data lost and not at risk (2026-12-09): the station answered five
    // minutes ago and has nothing newer, so nothing is being lost. That it
    // has been silent for ten days is the report's finding (offline / stale),
    // which is why it must stay shown and in scope.
    expect(row.risk).toBe("ok");
    expect(isAtRisk(row.risk)).toBe(false);
    const scope = await resolveScope(
      { site: { siteId, name: `${PREFIX}SITE`, timezone: "America/New_York" }, stationIds: [] } as unknown as DefinitionForRun,
      { start: now.getTime() - 7 * DAY, end: now.getTime() },
    );
    expect(scope.points.map((p) => p.pointId)).toContain(id("AHU_7_Silent_10d").toString());
  });

  it("nothing qualifies on a station whose passes are failing", async () => {
    await runStoppedPass();
    expect(await stateOf("AHU_8_Clg_Sig")).toMatchObject({ visible: true, source: null, reason: null });
    // The collector has not reached it for 30 hours, past half its 49.5 h
    // horizon: at risk, and - with no pass to show an overwrite - not lost.
    expect(await riskOf("AHU_8_Clg_Sig")).toBe("at_risk");

    // And the station that qualified: fail its latest pass, and nothing does.
    await drop();
    await seed();
    await testDb.basIngestRun.updateMany({
      where: { stationId: stationA, finishedAt: { gt: ago(10 * MINUTE) } },
      data: { status: "failed" },
    });
    expect(await runStoppedPass()).toEqual({ changes: [], error: null });
    expect(await hiddenNow()).toEqual([]);
    expect((await health()).totals.pointsAtRisk).toBe(6);
  });

  it("nothing qualifies when the station's last pass is more than a day old, or never finished", async () => {
    await testDb.basIngestRun.updateMany({
      where: { stationId: stationA },
      data: { startedAt: ago(26 * HOUR), finishedAt: ago(25 * HOUR) },
    });
    expect(await runStoppedPass()).toEqual({ changes: [], error: null });
    await testDb.basIngestRun.updateMany({
      where: { stationId: stationA },
      data: { startedAt: ago(5 * MINUTE), finishedAt: null, status: "running" },
    });
    expect(await runStoppedPass()).toEqual({ changes: [], error: null });
    expect(await hiddenNow()).toEqual([]);
  });

  it("a partial pass still counts: the pass collected, and this point's own attempt is what is judged", async () => {
    await testDb.basIngestRun.updateMany({
      where: { stationId: stationA, finishedAt: { gt: ago(10 * MINUTE) } },
      data: { status: "partial" },
    });
    await runStoppedPass();
    expect(await hiddenNow()).toEqual(HIDDEN);
    const [row] = await auditFor("bas.point_auto_hidden", "AHU_7_Clg_Sig");
    expect(row!.metadata).toMatchObject({ station: { passStatus: "partial", lastStatus: "ok" } });
  });

  it("the station holding newer records, the history no longer answering, 13 horizons, 17 days listed, never asked: none hidden", async () => {
    await runStoppedPass();
    for (const name of ["AHU_8_Zn_Press", "AHU_8_History_Gone", "AHU_8_Slow", "AHU_7_Ra_Fan_DP_2", "AHU_7_Never_Asked"]) {
      expect(await stateOf(name), name).toMatchObject({ visible: true, source: null, reason: null });
    }
    expect(await riskOf("AHU_7_Ra_Fan_DP_2")).toBe("never_collected");
    expect(await riskOf("AHU_7_Never_Asked")).toBe("never_collected");
  });
});

// ---------------------------------------------------------------------------
// Return, and a person's choice
// ---------------------------------------------------------------------------

describe("a hidden history that records again", () => {
  it("is shown again by the next pass, its status cleared, and the return audited", async () => {
    await runStoppedPass();
    await newReading("AHU_7_Clg_Sig");
    const pass = await runStoppedPass();
    expect(pass.changes).toMatchObject([
      { kind: "shown", reason: "stopped_at_station", pointId: id("AHU_7_Clg_Sig").toString() },
    ]);
    expect(await stateOf("AHU_7_Clg_Sig")).toMatchObject({ visible: true, active: true, source: "auto", reason: null, since: null });
    expect(await riskOf("AHU_7_Clg_Sig")).toBe("ok");
    // The other two are untouched.
    expect(await hiddenNow()).toEqual(["AHU_07_Oa_Temp", "AHU_7_Ra_Fan_DP_1"]);

    const [row] = await auditFor("bas.point_auto_shown", "AHU_7_Clg_Sig");
    expect(row!.metadata).toMatchObject({
      trigger: "scheduler",
      reason: "new_reading",
      previousReason: "stopped_at_station",
      stoppedSince: ago(334 * DAY).toISOString(),
      newestReadingAt: ago(MINUTE).toISOString(),
    });
    expect(sentence(row!)).toBe(
      `The platform showed the point ${PREFIX}AHU_7_Clg_Sig on ${STATION_A} again, no longer hidden as stopped at the station: a new reading arrived (${day(ago(MINUTE))})`,
    );
    // Shown once: the next pass does nothing.
    expect(await runStoppedPass()).toEqual({ changes: [], error: null });
  });

  it("an empty history that gets its first record is shown again", async () => {
    await runStoppedPass();
    await newReading("AHU_7_Ra_Fan_DP_1");
    const pass = await runStoppedPass();
    expect(pass.changes).toMatchObject([{ kind: "shown", reason: "empty_at_station" }]);
    expect(await stateOf("AHU_7_Ra_Fan_DP_1")).toMatchObject({ visible: true, source: "auto", reason: null, since: null });
    const [row] = await auditFor("bas.point_auto_shown", "AHU_7_Ra_Fan_DP_1");
    expect(sentence(row!)).toContain("no longer hidden as empty at the station: a new reading arrived");
  });

  it("the status never outlives the fact: a new record ends it before the pass has run", async () => {
    await runStoppedPass();
    expect(await riskOf("AHU_7_Clg_Sig")).toBe("stopped_at_station");
    await newReading("AHU_7_Clg_Sig");
    // Still hidden - the pass has not run - and already not "stopped".
    expect(await stateOf("AHU_7_Clg_Sig")).toMatchObject({ visible: false, reason: "stopped_at_station" });
    expect(await riskOf("AHU_7_Clg_Sig")).toBe("ok");
    expect((await health()).stopped.map((p) => p.pointId)).not.toContain(id("AHU_7_Clg_Sig").toString());
  });

  it("a returned history that falls silent again is hidden again: the platform's own show is not a person's", async () => {
    await runStoppedPass();
    await newReading("AHU_7_Clg_Sig");
    await runStoppedPass();
    // 31 days later, by moving the record back rather than the clock forward:
    // past (a), but only 15 of its 50.4 h horizons, so not yet.
    const silentFor = (days: number) =>
      testDb.basSyncCheckpoint.update({
        where: { pointId: id("AHU_7_Clg_Sig") },
        data: { lastRecordTs: ago(days * DAY), stationEnd: ago(days * DAY) },
      });
    await silentFor(31);
    expect(await runStoppedPass()).toEqual({ changes: [], error: null });
    expect(await stateOf("AHU_7_Clg_Sig")).toMatchObject({ visible: true, source: "auto", reason: null });
    // 60 days is 29 horizons.
    await silentFor(60);
    const pass = await runStoppedPass();
    expect(pass.changes).toMatchObject([{ kind: "hidden", reason: "stopped_at_station" }]);
    expect(await stateOf("AHU_7_Clg_Sig")).toMatchObject({ visible: false, source: "auto", since: ago(60 * DAY) });
  });
});

describe("a person's choice always wins", () => {
  it("a person unhid an auto-hidden point: it stays shown, pass after pass, and loses the status", async () => {
    await runStoppedPass();
    await setVisible(id("AHU_7_Clg_Sig"), true);
    expect(await stateOf("AHU_7_Clg_Sig")).toMatchObject({ visible: true, source: "manual", reason: null, since: null });

    for (let i = 0; i < 2; i += 1) {
      expect(await runStoppedPass()).toEqual({ changes: [], error: null });
      expect((await runAutoAssignPass()).stopped.changes).toEqual([]);
    }
    expect(await runNow(stationA)).toMatchObject({ stoppedHidden: 0 });
    expect(await stateOf("AHU_7_Clg_Sig")).toMatchObject({ visible: true, source: "manual", reason: null, since: null });

    // It is the person's point now: no longer "stopped at the station", and
    // judged like any other point. The station still answers and has nothing
    // newer, so that is ok - not Data lost, which needs evidence (2026-12-09).
    const result = await health();
    expect(result.points.find((p) => p.pointId === id("AHU_7_Clg_Sig").toString())?.risk).toBe("ok");
    expect(result.totals.pointsStoppedAtStation).toBe(2);
    expect(result.totals.pointsAtRisk).toBe(5);

    // The person's row says what it had been hidden as.
    const [row] = await auditFor("bas.point_visibility_changed", "AHU_7_Clg_Sig");
    expect(row!.actorEmployeeId).toBe(employeeId);
    expect(row!.metadata).toMatchObject({ wasHiddenAs: "stopped_at_station" });
    expect(await auditFor("bas.point_auto_hidden", "AHU_7_Clg_Sig")).toHaveLength(1);
  });

  it("a person hid a point: the pass never claims it, and never shows it when it records again", async () => {
    await setVisible(id("AHU_07_Oa_Temp"), false);
    expect(await stateOf("AHU_07_Oa_Temp")).toMatchObject({ visible: false, source: "manual", reason: null, since: null });

    const pass = await runStoppedPass();
    expect(pass.changes.map((c) => c.pointId)).not.toContain(id("AHU_07_Oa_Temp").toString());
    expect(await stateOf("AHU_07_Oa_Temp")).toMatchObject({ visible: false, source: "manual", reason: null, since: null });
    // A person's hide is not the status: the point is judged like any other,
    // and with the station answering and nothing newer on it, that is ok.
    expect(await riskOf("AHU_07_Oa_Temp")).toBe("ok");

    await newReading("AHU_07_Oa_Temp");
    expect(await runStoppedPass()).toEqual({ changes: [], error: null });
    expect((await runAutoAssignPass()).stopped.changes).toEqual([]);
    expect(await stateOf("AHU_07_Oa_Temp")).toMatchObject({ visible: false, source: "manual" });
    expect(await auditFor("bas.point_auto_shown", "AHU_07_Oa_Temp")).toEqual([]);
  });

  it("a person re-hid a point the platform had hidden and they had shown: it is theirs, with no status", async () => {
    await runStoppedPass();
    await setVisible(id("AHU_7_Clg_Sig"), true);
    await setVisible(id("AHU_7_Clg_Sig"), false);
    await newReading("AHU_7_Clg_Sig");
    expect(await runStoppedPass()).toEqual({ changes: [], error: null });
    expect(await stateOf("AHU_7_Clg_Sig")).toMatchObject({ visible: false, source: "manual", reason: null, since: null });
  });

  it("the database refuses a status without its date, a date without its status, and a reason on a shown point", async () => {
    const pointId = id("AHU_7_Silent_10d");
    await expect(
      testDb.basPoint.update({ where: { pointId }, data: { isVisible: false, hiddenSource: "auto", hiddenReason: "stopped_at_station" } }),
    ).rejects.toThrow(/bas_points_stopped_since_check/);
    await expect(testDb.basPoint.update({ where: { pointId }, data: { stoppedSince: new Date() } })).rejects.toThrow(
      /bas_points_stopped_since_check/,
    );
    await expect(
      testDb.basPoint.update({ where: { pointId }, data: { hiddenSource: "auto", hiddenReason: "empty_at_station" } }),
    ).rejects.toThrow(/bas_points_hidden_reason_check/);
    await expect(
      testDb.basPoint.update({ where: { pointId }, data: { isVisible: false, hiddenSource: "manual", hiddenReason: "empty_at_station" } }),
    ).rejects.toThrow(/bas_points_hidden_reason_check/);
  });
});

// ---------------------------------------------------------------------------
// Where a person sees it
// ---------------------------------------------------------------------------

describe("Collection Health and the Projects card", () => {
  it("takes them out of points at risk, onto their own line, with the list", async () => {
    await runStoppedPass();
    const result = await health();

    // 6 at risk before - three behind, three never collected - and the empty
    // history is no longer among them. The two stopped ones read ok before the
    // pass (2026-12-09) and now say what they are.
    expect(result.totals.pointsAtRisk).toBe(5);
    expect(result.totals.pointsAtRisk).toBe(atRiskCount(result.totals.riskCounts));
    expect(result.totals.riskCounts).toMatchObject({
      data_lost: 0,
      at_risk: 3,
      never_collected: 2,
      stopped_at_station: 2,
      empty_at_station: 1,
      buffer_not_full: 1,
      ok: 3,
    });
    expect(result.totals.pointsStoppedAtStation).toBe(3);
    expect(result.totals.pointsStoppedAtStation).toBe(stoppedAtStationCount(result.totals.riskCounts));
    // Still collected, still active points; hidden, and not hidden-at-risk.
    expect(result.totals.activePoints).toBe(SPECS.length);
    expect(result.totals.hiddenPoints).toBe(3);
    expect(result.totals.hiddenPointsAtRisk).toBe(0);
    // Neither "reporting" nor at risk.
    expect(reportingPoints(result.points)).toBe(SPECS.length - 5 - 3);

    // The per-point rows carry the status, never Data lost or Never collected.
    for (const name of STOPPED) {
      const row = result.points.find((p) => p.pointId === id(name).toString())!;
      expect(row.risk, name).toBe("stopped_at_station");
      expect(isAtRisk(row.risk)).toBe(false);
      expect(isStoppedAtStation(row.risk)).toBe(true);
      expect(row.visible).toBe(false);
    }
    expect(result.points.find((p) => p.pointId === id("AHU_7_Ra_Fan_DP_1").toString())!.risk).toBe("empty_at_station");

    // The list: every one, by name, with its station and the date.
    expect(result.stopped.map((p) => ({ ...p, pointId: undefined, siteName: undefined }))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ pointName: "AHU_7_Clg_Sig", stationName: STATION_A, kind: "stopped", since: ago(334 * DAY).toISOString() }),
        expect.objectContaining({ pointName: "AHU_07_Oa_Temp", stationName: STATION_A, kind: "stopped", since: ago(336 * DAY).toISOString() }),
        expect.objectContaining({ pointName: "AHU_7_Ra_Fan_DP_1", stationName: STATION_A, kind: "empty", since: null }),
      ]),
    );
    expect(result.stopped).toHaveLength(3);
    expect(describeStoppedAtStation(result.stopped)).toBe("2 points stopped at the station · 1 empty at the station");
  });

  it("draws the line and the list, and nothing when there are none", async () => {
    await runStoppedPass();
    const result = await health();
    const html = renderToStaticMarkup(
      createElement(StoppedAtStationLine, { stopped: result.stopped, locale: "en-US", timeZone: "UTC" }),
    );
    expect(html).toContain('data-testid="bas-stopped-at-station"');
    expect(html).toContain("2 points stopped at the station · 1 empty at the station");
    expect(html).toContain("AHU_7_Clg_Sig");
    expect(html).toContain(STATION_A);
    expect(html).toContain(describeStoppedPoint({ kind: "stopped", since: ago(334 * DAY).toISOString() }, "en-US", "UTC"));
    expect(html).toContain("Empty at the station");
    expect(html).not.toContain("Data lost");
    expect(html).not.toContain("Never collected");
    expect(renderToStaticMarkup(createElement(StoppedAtStationLine, { stopped: [] }))).toBe("");
  });

  it("words the status and the counts", () => {
    expect(describeStoppedPoint({ kind: "stopped", since: "2026-01-08T14:03:00.000Z" }, "en-US", "UTC")).toBe(
      "Stopped at the station since Jan 8, 2026",
    );
    expect(describeStoppedPoint({ kind: "empty", since: null })).toBe("Empty at the station");
    expect(RISK_LABEL.stopped_at_station).toBe("Stopped at the station");
    expect(RISK_LABEL.empty_at_station).toBe("Empty at the station");
    // Production on the day this was built, and from 20 December.
    const thirteen = Array.from({ length: 13 }, () => ({ kind: "stopped" as const }));
    const six = Array.from({ length: 6 }, () => ({ kind: "empty" as const }));
    expect(describeStoppedAtStation(thirteen)).toBe("13 points stopped at the station");
    expect(describeStoppedAtStation([...thirteen, ...six])).toBe("13 points stopped at the station · 6 empty at the station");
    expect(describeStoppedAtStation(six)).toBe("6 points empty at the station");
    expect(describeStoppedAtStation([{ kind: "stopped" }])).toBe("1 point stopped at the station");
    expect(describeStoppedAtStation([])).toBeNull();
    expect(describeHiddenStopped(13)).toBe("13 hidden: stopped at the station");
    // Not an alarm colour, and not the calm one either.
    expect(basRiskTone("stopped_at_station")).toBe("neutral");
    expect(basRiskTone("empty_at_station")).toBe("neutral");
    // The one list does not hold them.
    expect(AT_RISK_ROLL_RISKS).not.toContain("stopped_at_station");
    expect(AT_RISK_ROLL_RISKS).not.toContain("empty_at_station");
  });

  it("the Projects card says nothing about them: the figure is Collection Health's alone (2026-12-10)", async () => {
    await runStoppedPass();
    const card = (await getDashboard(viewer)).projects.find((p) => p.projectId === projectId.toString())!;
    const filtered = await getCollectionHealth(viewer, { projectId });
    // Collection Health still counts them apart from the at-risk figure.
    expect(filtered.totals.pointsAtRisk).toBe(5);
    expect(filtered.totals.riskCounts).toMatchObject({ stopped_at_station: 2, empty_at_station: 1 });
    // The card carries no risk state at all - not these two, not any.
    expect(Object.keys(card).sort()).toEqual(
      ["buildings", "name", "newestReading", "orgName", "projectId", "stations"],
    );
  });
});

describe("Settings, Point Explorer and the report", () => {
  it("the station line counts them, and the Points list filters to them, each with Unhide", async () => {
    await runStoppedPass();
    // A person's own hide is not one of them.
    await setVisible(id("AHU_7_Silent_10d"), false);

    const tree = await data<BasSettingsTree>(settingsRoute(new Request("http://localhost/api/modules/bas/settings")));
    const stations = tree.projects.flatMap((p) => p.buildings.flatMap((b) => b.stations));
    const a = stations.find((s) => s.stationId === stationA.toString())!;
    expect(a.hiddenStopped).toBe(3);
    expect(a.hiddenDuplicates).toBe(0);
    expect(describeHiddenStopped(a.hiddenStopped)).toBe("3 hidden: stopped at the station");
    expect(stations.find((s) => s.stationId === stationFailing.toString())!.hiddenStopped).toBe(0);

    const list = await data<StationPointsList>(pointsRoute(new Request("http://localhost"), stationParams(stationA)));
    const stopped = shownPoints(list.points, "", { ...NO_POINT_FILTERS, visibility: "stopped" });
    expect(stopped.map((p) => p.niagaraHistoryName.replace(PREFIX, "")).sort()).toEqual(HIDDEN);
    expect(shownPoints(list.points, "", { ...NO_POINT_FILTERS, visibility: "hidden" })).toHaveLength(4);
    expect(shownPoints(list.points, "", { ...NO_POINT_FILTERS, visibility: "duplicate_copy" })).toEqual([]);
    expect(list.pointsAccountedFor.rendered).toBe(list.pointsAccountedFor.inDatabase);

    const clg = stopped.find((p) => p.niagaraHistoryName === `${PREFIX}AHU_7_Clg_Sig`)!;
    expect(clg).toMatchObject({
      visible: false,
      hiddenSource: "auto",
      hiddenReason: "stopped_at_station",
      stoppedSince: ago(334 * DAY).toISOString(),
      rollRisk: "stopped_at_station",
      pointRole: ROLE_VALVE,
    });
    const dp = stopped.find((p) => p.niagaraHistoryName === `${PREFIX}AHU_7_Ra_Fan_DP_1`)!;
    expect(dp).toMatchObject({ hiddenReason: "empty_at_station", stoppedSince: null, rollRisk: "empty_at_station" });
    expect(describeStoppedRow(clg, "en-US", "UTC")).toBe(
      `stopped at the station since ${describeStoppedPoint({ kind: "stopped", since: clg.stoppedSince }, "en-US", "UTC").slice("Stopped at the station since ".length)}`,
    );
    expect(describeStoppedRow(dp)).toBe("empty at the station");

    const html = renderToStaticMarkup(
      createElement(PointsTable, {
        list: { ...list, points: [clg, dp] },
        expectedTotal: list.pointsAccountedFor.inDatabase,
        onUnhide: async () => {},
      }),
    );
    expect(html).toContain('data-testid="bas-point-stopped"');
    expect(html).toContain(describeStoppedRow(clg));
    expect(html).toContain("empty at the station");
    expect(html.match(/Unhide/g)!.length).toBeGreaterThanOrEqual(2);

    // Unhide is the Shown box's own request.
    await setVisible(id("AHU_7_Clg_Sig"), true);
    const after = await data<BasSettingsTree>(settingsRoute(new Request("http://localhost/api/modules/bas/settings")));
    expect(
      after.projects.flatMap((p) => p.buildings.flatMap((b) => b.stations)).find((s) => s.stationId === stationA.toString())!.hiddenStopped,
    ).toBe(2);
  });

  it("Point Explorer says why the point is hidden, and when its readings ended", async () => {
    await runStoppedPass();
    await expect(getPointExplorer(viewer, { pointId: id("AHU_7_Clg_Sig") })).rejects.toThrow(
      `That point was hidden automatically: its history stopped at the station, and its newest reading is from ${day(ago(334 * DAY))}. It is shown again when a new reading arrives, or under Settings → Points.`,
    );
    await expect(getPointExplorer(viewer, { pointId: id("AHU_7_Ra_Fan_DP_1") })).rejects.toThrow(
      "That point was hidden automatically: its history is empty at the station.",
    );
    // A person's hide keeps the old refusal.
    await setVisible(id("AHU_7_Silent_10d"), false);
    await expect(getPointExplorer(viewer, { pointId: id("AHU_7_Silent_10d") })).rejects.toThrow(HIDDEN_POINT_MESSAGE);
    // And it is out of the picker.
    const explorer = await getPointExplorer(viewer, { pointId: id("AHU_7_Zero_Temp") });
    const listed = explorer.points.map((p) => p.pointId);
    expect(listed).toContain(id("AHU_7_Zero_Temp").toString());
    for (const name of HIDDEN) expect(listed, name).not.toContain(id(name).toString());
  });

  it("the report leaves them out and counts them in its existing hidden-points line", async () => {
    await runStoppedPass();
    const scope = await resolveScope(
      { site: { siteId, name: `${PREFIX}SITE`, timezone: "America/New_York" }, stationIds: [] } as unknown as DefinitionForRun,
      { start: now.getTime() - 7 * DAY, end: now.getTime() },
    );
    const inScope = scope.points.map((p) => p.pointId);
    for (const name of HIDDEN) expect(inScope, name).not.toContain(id(name).toString());
    // Everything still shown is still the report's, the cooling valve on the failing station included.
    for (const name of SPECS.map((s) => s.name).filter((n) => !HIDDEN.includes(n))) {
      expect(inScope, name).toContain(id(name).toString());
    }
    expect(scope.hiddenByStation.get(stationA.toString())).toBe(3);
    expect(scope.duplicateCopiesByStation.get(stationA.toString()) ?? 0).toBe(0);
    expect(hiddenLine({ stationName: STATION_A, count: 3 })).toContain("hidden in Settings");
  });
});

// =============================================================================
// MUTATIONS RUN (2026-12-07), each against this file and
// tests/bas-at-risk-predicate.test.ts, each restored:
//
//   M1.  AT_RISK_ROLL_RISKS gains "stopped_at_station" -> 12 failures, eight in
//        the predicate file (every surface, together) and four here.
//   M2.  shown-risk.ts no longer ties the status to the newest record
//        -> "the status never outlives the fact" fails, and nothing else.
//   M3.  "a person's choice wins" is held in THREE places - the query that
//        loads candidates, the rule, and each UPDATE. Removing the rule alone
//        fails the three rule tests; removing any one or two leaves the
//        database test passing, because the others still refuse. All three
//        removed -> "a person unhid an auto-hidden point" fails.
//   M4.  A failed pass counts as an answer -> 17 failures, the failing station
//        first.
//   M5.  STOPPED_HORIZON_MULTIPLE = 10 -> AHU_8_Slow is hidden; 16 failures.
//   M6.  STOPPED_MIN_SILENCE_DAYS = 7 -> the 10-day point is hidden; 16 failures.
//   M7.  The horizon state is not required to be "measured" -> the (b) rule
//        test fails.
//   M8.  The station may hold newer records -> AHU_8_Zn_Press is hidden; 13
//        failures.
//   M9.  A person's hide is shown on a new reading -> the plan test fails (the
//        UPDATE still refuses it, so the database test does not).
//   M10. The point's own attempt need not be `ok` -> AHU_8_History_Gone is
//        hidden; 15 failures.
// =============================================================================
