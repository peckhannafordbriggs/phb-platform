import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

// Only the session is mocked. The service, its SQL, the view and the screen
// helpers are the real ones: the point of this file is that they agree.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { auth } from "@/auth";
import type { Viewer } from "@/lib/authz";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
import { getCollectionHealth, getDashboard } from "@/lib/modules/bas/service";
import { basFigure } from "@/lib/home/bas-figure";
import {
  AT_RISK_ROLL_RISKS,
  atRiskCount,
  describeHiddenRisk,
  isAtRisk,
  isHistoryUnknown,
  isStoppedAtStation,
  stoppedAtStationCount,
  type CollectionHealth,
  type PointHealthRow,
  type RollRisk,
} from "@/lib/modules/bas/types";
import {
  atRiskShape,
  atRiskTone,
  computeHeadroom,
  describeAtRisk,
  describeHeadroom,
  reportingPoints,
  riskBreakdown,
} from "@/app/(modules)/bas/health-client";
import {
  createEmployee,
  disconnectDb,
  grantModule,
  resetDb,
  seedBasModule,
  seedChangeOrdersModule,
  testDb,
} from "./db";

/**
 * ONE QUESTION, ONE ANSWER: is this point at risk of data loss?
 *
 * On 2026-09-18 the live Collection Health screen read, in one block, on one
 * set of rows:
 *
 *     "4 more points are at risk but hidden from the table below."
 *     "Points at risk of data loss - 0 - Nothing at risk"
 *
 * The four hidden points were OccupancyCommand, Occupied, OperatingState and
 * OperatingStateOR, all with a buffer below capacity. The tile counted at-risk
 * states from a list; the hidden-point sentence counted `roll_risk <> 'ok'` in
 * SQL. Two definitions of the same question, and the roll-horizon change moved
 * one of them. That they disagreed in the harmless direction was luck: the
 * sentence exists so that hiding a point cannot make the screen look healthier
 * than the system is, and the failure that matters is the other way round.
 *
 * Every surface that answers the question now answers it from
 * AT_RISK_ROLL_RISKS through `isAtRisk` / `atRiskCount`.
 *
 * 2026-11-20: the list no longer holds `roll_horizon_unknown` - it is the
 * muted "history size unknown" count beside the figure - and gains
 * `short_horizon`, a horizon under four collector polls. The fixture has a
 * point in each, and every surface below is held to both. This file drives all
 * of them from ONE fixture holding a point in every horizon state - configured,
 * measured, not full, unknown, plus never collected - with some hidden, and
 * asserts that:
 *
 *   1. they agree with each other, and
 *   2. each one gives the answer the list says, per state.
 *
 * (2) is what makes (1) worth having: mutate the list and every surface's
 * expectation fails together. If only one test in here fails after a change,
 * something has grown a second definition.
 *
 * 2026-12-07: two statuses the list deliberately does not hold -
 * `stopped_at_station` and `empty_at_station`. A history the platform hid
 * because it stopped (or is empty) on a station that still answers for it is
 * losing nothing, so it is not at risk: it is its own count, beside the
 * figure and never in it. The fixture has one of each - a full buffer last
 * written 334 days ago, and a history with no record - and every surface
 * below is held to NOT counting them.
 *
 * 2026-12-09: the VIEW produces those two itself, and `data_lost` is evidence
 * of an overwrite (CfgLost: the station's oldest record is newer than our
 * newest), never the age of the newest record. The services still read the
 * risk through one relation, lib/modules/bas/shown-risk.ts, which now only
 * renames the view's column; the source guard fails on a read of `roll_risk`
 * anywhere else, and on that relation growing a rule of its own.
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

const PREFIX = "ZZRISK_";
const HOUR = 3_600_000;

/**
 * One active point per state the view can produce, named for what it is.
 * `hidden` is the visibility the screen's table would apply.
 */
interface Shape {
  name: string;
  expectRisk: RollRisk;
  hidden: boolean;
  capacity: number | null;
  intervalS: number | null;
  /** null: no checkpoint row at all */
  checkpoint: null | {
    agoMs: number;
    stationCount?: number;
    observedSpanS?: number;
    shortestFullSpanS?: number;
    /**
     * The oldest record the station still held at the last check. Later than
     * our newest record is the evidence of an overwrite (2026-12-09).
     */
    stationStartAgoMs?: number;
  };
  /** 2026-12-07: hidden by the stopped-at-the-station step, as which. */
  stopped?: "stopped_at_station" | "empty_at_station";
}

const SHAPES: Shape[] = [
  // configured: 500 x 900 s = 125 h; half is 62.5 h
  { name: "CfgOk", expectRisk: "ok", hidden: false, capacity: 500, intervalS: 900,
    checkpoint: { agoMs: 5 * 60_000 } },
  { name: "CfgAtRisk", expectRisk: "at_risk", hidden: false, capacity: 500, intervalS: 900,
    checkpoint: { agoMs: 100 * HOUR } },
  // Lost, by evidence: our newest record is 200 h old and the station's
  // oldest is 120 h old, so 80 h of records were overwritten uncollected.
  { name: "CfgLost", expectRisk: "data_lost", hidden: true, capacity: 500, intervalS: 900,
    checkpoint: { agoMs: 200 * HOUR, stationStartAgoMs: 120 * HOUR } },
  // measured: Unit_Status_Mode's shape, full, shortest 2 h, today 10.1 h, fresh
  { name: "MeasuredOk", expectRisk: "ok", hidden: false, capacity: 500, intervalS: null,
    checkpoint: { agoMs: 10 * 60_000, stationCount: 500, observedSpanS: 36_470, shortestFullSpanS: 7200 } },
  // not full: OperatingState and OccupancyCommand. Nothing overwritten.
  { name: "NotFullHidden", expectRisk: "buffer_not_full", hidden: true, capacity: 500, intervalS: null,
    checkpoint: { agoMs: 400 * 24 * HOUR, stationCount: 320, observedSpanS: 78_000_000 } },
  { name: "NotFullShown", expectRisk: "buffer_not_full", hidden: false, capacity: 500, intervalS: null,
    checkpoint: { agoMs: 207 * 24 * HOUR, stationCount: 71, observedSpanS: 17_000_000 } },
  // unknown: nothing entered, nothing measured, and NO count from the station.
  // (With a count of 500 the station's assumed capacity of 500 would judge it
  // full and measure its span - the 2026-11-20 change.) Not at risk: its own
  // muted count.
  { name: "Unknown", expectRisk: "roll_horizon_unknown", hidden: true, capacity: null, intervalS: null,
    checkpoint: { agoMs: 5 * 60_000 } },
  // short horizon: 50 records x 60 s = 50 min, under four 15-minute polls, and
  // collected 5 minutes ago - inside half of it, so not at_risk, still red.
  { name: "Short", expectRisk: "short_horizon", hidden: false, capacity: 50, intervalS: 60,
    checkpoint: { agoMs: 5 * 60_000 } },
  // never collected: no checkpoint row
  { name: "Never", expectRisk: "never_collected", hidden: false, capacity: 500, intervalS: 900,
    checkpoint: null },
  // stopped at the station (2026-12-07): CEI's AHU_07_Zn_Press - a full buffer
  // measured at 24.9 h, last written 334 days ago.
  { name: "Stopped", expectRisk: "stopped_at_station", hidden: true, capacity: 500, intervalS: null,
    checkpoint: { agoMs: 334 * 24 * HOUR, stationCount: 500, observedSpanS: 89_819, shortestFullSpanS: 89_819 },
    stopped: "stopped_at_station" },
  // empty at the station: listed, never a record.
  { name: "Empty", expectRisk: "empty_at_station", hidden: true, capacity: 500, intervalS: 900,
    checkpoint: null, stopped: "empty_at_station" },
];

let viewer: Viewer;
let siteId: bigint;
const pointIds = new Map<string, bigint>();

async function seed(): Promise<void> {
  const org = await testDb.basOrg.create({ data: { name: `${PREFIX}ORG` } });
  const project = await testDb.basProject.create({
    data: { orgId: org.orgId, name: `${PREFIX}PROJECT` },
  });
  const site = await testDb.basSite.create({
    data: { orgId: org.orgId, projectId: project.projectId, name: `${PREFIX}SITE`, timezone: "America/New_York" },
  });
  siteId = site.siteId;
  const station = await testDb.basStation.create({
    data: { siteId: site.siteId, niagaraStationName: `${PREFIX}Station`, connectionMode: "direct", baseUrl: "https://198.51.100.30" },
  });
  const now = Date.now();
  for (const shape of SHAPES) {
    const lastRecordTs = shape.checkpoint === null ? null : new Date(now - shape.checkpoint.agoMs);
    const point = await testDb.basPoint.create({
      data: {
        stationId: station.stationId,
        niagaraHistoryName: `${PREFIX}${shape.name}`,
        niagaraDisplayName: shape.name,
        dataType: "real",
        capacity: shape.capacity,
        collectionIntervalS: shape.intervalS,
        fullPolicy: "roll",
        isVisible: !shape.hidden,
        // As the step leaves a point it hid: the reason, and - for a stopped
        // history - the newest record it was hidden on.
        ...(shape.stopped === undefined
          ? {}
          : {
              hiddenSource: "auto",
              hiddenReason: shape.stopped,
              stoppedSince: shape.stopped === "stopped_at_station" ? lastRecordTs : null,
            }),
        ...(shape.checkpoint === null
          ? {}
          : {
              checkpoint: {
                create: {
                  lastRecordTs,
                  lastRunAt: new Date(now - shape.checkpoint.agoMs),
                  lastStatus: "ok",
                  stationCount: shape.checkpoint.stationCount ?? null,
                  stationStart:
                    shape.checkpoint.stationStartAgoMs === undefined
                      ? null
                      : new Date(now - shape.checkpoint.stationStartAgoMs),
                  observedSpanS: shape.checkpoint.observedSpanS ?? null,
                  shortestFullSpanS: shape.checkpoint.shortestFullSpanS ?? null,
                },
              },
            }),
      },
    });
    pointIds.set(shape.name, point.pointId);
  }
}

async function drop(): Promise<void> {
  await testDb.basPoint.deleteMany({ where: { niagaraHistoryName: { startsWith: PREFIX } } });
  await testDb.basStation.deleteMany({ where: { niagaraStationName: { startsWith: PREFIX } } });
  await testDb.basSite.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await testDb.basProject.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await testDb.basOrg.deleteMany({ where: { name: { startsWith: PREFIX } } });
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

  const employee = await createEmployee({ entraOid: "oid-risk" });
  await grantModule(employee.id, BAS_MODULE_KEY);
  signedInAs("oid-risk");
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

const health = () => getCollectionHealth(viewer, { siteId });
const byName = (h: CollectionHealth, name: string) =>
  h.points.find((p) => p.pointName === name) as PointHealthRow;

/** What the list says, computed here independently of every surface. */
const EXPECTED_AT_RISK = SHAPES.filter((s) => AT_RISK_ROLL_RISKS.includes(s.expectRisk));
const EXPECTED_HIDDEN_AT_RISK = EXPECTED_AT_RISK.filter((s) => s.hidden);
/** The two the platform hid as stopped or empty at the station: in no at-risk figure. */
const EXPECTED_STOPPED = SHAPES.filter((s) => s.stopped !== undefined);

describe("the fixture holds every state the view can produce", () => {
  it("classifies each point as its shape says, through the real view", async () => {
    const result = await health();
    for (const shape of SHAPES) {
      expect(byName(result, shape.name)?.risk, shape.name).toBe(shape.expectRisk);
      expect(byName(result, shape.name)?.visible, shape.name).toBe(!shape.hidden);
    }
    expect(result.totals.activePoints).toBe(SHAPES.length);
  });
});

describe("the one predicate", () => {
  it("says what each state is, absolutely", () => {
    // These are the answers. Every surface below is held to them, so a change
    // to the list fails here AND on every surface, together.
    expect(isAtRisk("data_lost")).toBe(true);
    expect(isAtRisk("short_horizon")).toBe(true);
    expect(isAtRisk("at_risk")).toBe(true);
    expect(isAtRisk("never_collected")).toBe(true);
    expect(isAtRisk("roll_horizon_unknown")).toBe(false);
    expect(isAtRisk("ok")).toBe(false);
    expect(isAtRisk("buffer_not_full")).toBe(false);
    // Unknown is its own count, and nothing else is in it.
    expect(isHistoryUnknown("roll_horizon_unknown")).toBe(true);
    for (const risk of ["ok", "at_risk", "data_lost", "short_horizon", "buffer_not_full", "never_collected"] as const) {
      expect(isHistoryUnknown(risk)).toBe(false);
    }
    // 2026-12-07: stopped and empty at the station. Not at risk - nothing is
    // being lost - not unknown, and their own count.
    for (const risk of ["stopped_at_station", "empty_at_station"] as const) {
      expect(isAtRisk(risk), risk).toBe(false);
      expect(isHistoryUnknown(risk), risk).toBe(false);
      expect(isStoppedAtStation(risk), risk).toBe(true);
    }
    for (const risk of ["ok", "at_risk", "data_lost", "short_horizon", "buffer_not_full", "never_collected", "roll_horizon_unknown"] as const) {
      expect(isStoppedAtStation(risk), risk).toBe(false);
    }
  });

  it("the view decides, and the services read it through ONE relation", async () => {
    // lib/modules/bas/shown-risk.ts is the only SQL that may read the view's
    // roll_risk; every figure and every row reads `shown_risk` from it. Since
    // 2026-12-09 that relation only renames the view's column - the stopped
    // states are the view's own - but it is still the one door: if a screen
    // ever needs to read a point differently from the view again, a service
    // reading `h.roll_risk` directly is the surface that would not notice.
    // (The view is still joined directly where only a name or a site is read
    // from it - the gaps, the vanished points, the stuck-value rows - which is
    // why the guard is on the column and not on the view.)
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$|--.*$/gm, "");
    for (const f of ["lib/modules/bas/service.ts", "lib/modules/bas/settings-service.ts", "lib/home/service.ts"]) {
      const source = strip(await readFile(path.join(process.cwd(), f), "utf8"));
      expect(source, `${f} reads the view's roll_risk directly`).not.toMatch(/\broll_risk\b/);
    }
    // And the services do read the shown status: the guard above is not
    // passing because the risk is read from somewhere this file never looked.
    const service = strip(await readFile(path.join(process.cwd(), "lib/modules/bas/service.ts"), "utf8"));
    expect(service.match(/\$\{HEALTH_AS_SHOWN\}/g)?.length ?? 0).toBeGreaterThanOrEqual(5);
    expect(service).toMatch(/\bshown_risk\b/);
    const shown = strip(await readFile(path.join(process.cwd(), "lib/modules/bas/shown-risk.ts"), "utf8"));
    expect(shown).toMatch(/hv\.roll_risk AS shown_risk/);
    // And it holds no rule of its own: a CASE here would be a second
    // definition beside the view's, which is what 2026-12-09 removed.
    expect(shown).not.toMatch(/\bCASE\b|\bWHEN\b/);
    // The view itself names the two stopped states and asks for evidence.
    const def =
      (
        await testDb.$queryRaw<Array<{ def: string }>>`
          SELECT pg_get_viewdef('bas_v_collection_health'::regclass, true) AS def`
      )[0]?.def ?? "";
    expect(def).toContain("'stopped_at_station'");
    expect(def).toContain("'empty_at_station'");
    expect(def).toContain("loss_evidence IS NOT NULL");
  });

  it("is defined exactly once in the application source", async () => {
    // The literal list must appear in lib/modules/bas/types.ts and nowhere
    // else, and no source may re-derive at-risk-ness from `ok`. This is the
    // guard against the next second definition.
    const files = [
      "lib/modules/bas/types.ts",
      "lib/modules/bas/service.ts",
      "lib/modules/bas/settings-service.ts",
      "lib/home/service.ts",
      "app/(modules)/bas/health-client.ts",
      "app/(modules)/bas/collection-health.tsx",
      "app/(modules)/bas/settings-view.tsx",
      "app/(modules)/bas/point-explorer.tsx",
      "app/(modules)/bas/dashboard.tsx",
      "lib/home/bas-figure.ts",
      "lib/modules/bas/shown-risk.ts",
      "lib/modules/bas/stopped-points.ts",
      "lib/modules/bas/auto-hide-stopped.ts",
    ];
    const sources = await Promise.all(
      files.map(async (f) => [f, await readFile(path.join(process.cwd(), f), "utf8")] as const),
    );
    const listLiteral = /"data_lost",\s*"short_horizon",\s*"at_risk",\s*"never_collected"/g;
    const definitions = sources.flatMap(([f, s]) => (s.match(listLiteral) ?? []).map(() => f));
    expect(definitions).toEqual(["lib/modules/bas/types.ts"]);

    for (const [f, s] of sources) {
      expect(s, `${f} decides at-risk from 'ok' in SQL`).not.toMatch(/roll_risk\s*<>\s*'ok'/);
      expect(s, `${f} decides at-risk from "ok" in TypeScript`).not.toMatch(/\.risk\s*[!=]==\s*"ok"/);
    }
  });
});

describe("every surface answers from the one predicate, and they agree", () => {
  it("the tile: pointsAtRisk is the list applied to the per-point rows", async () => {
    const result = await health();
    const fromRows = result.points.filter((p) => isAtRisk(p.risk)).length;

    expect(result.totals.pointsAtRisk).toBe(EXPECTED_AT_RISK.length);
    expect(result.totals.pointsAtRisk).toBe(fromRows);
    expect(result.totals.pointsAtRisk).toBe(atRiskCount(result.totals.riskCounts));
    // Two not-full points are active, hidden or not, and neither is counted.
    expect(result.totals.riskCounts.buffer_not_full).toBe(2);
    expect(result.totals.pointsAtRisk).toBe(4);
    // The unknown point is not in the figure; it is the muted count beside it.
    expect(result.totals.pointsHistoryUnknown).toBe(1);
    expect(result.totals.pointsHistoryUnknown).toBe(result.points.filter((p) => isHistoryUnknown(p.risk)).length);
    // Nor are the two stopped at the station (2026-12-07), which the view
    // alone would have made the fifth and sixth: their own count, their own list.
    expect(result.totals.pointsStoppedAtStation).toBe(EXPECTED_STOPPED.length);
    expect(result.totals.pointsStoppedAtStation).toBe(2);
    expect(result.totals.pointsStoppedAtStation).toBe(result.points.filter((p) => isStoppedAtStation(p.risk)).length);
    expect(result.totals.pointsStoppedAtStation).toBe(stoppedAtStationCount(result.totals.riskCounts));
    expect(result.stopped.map((p) => p.pointName).sort()).toEqual(["Empty", "Stopped"]);
    expect(result.totals.riskCounts.data_lost).toBe(1);
    expect(result.totals.riskCounts.never_collected).toBe(1);
  });

  it("the breakdown: sums to the tile and names only states the list names", async () => {
    const result = await health();
    const breakdown = riskBreakdown(result.totals.riskCounts);

    expect(breakdown.reduce((sum, e) => sum + e.count, 0)).toBe(result.totals.pointsAtRisk);
    expect(breakdown.map((e) => e.risk).sort()).toEqual(
      [...new Set(EXPECTED_AT_RISK.map((s) => s.expectRisk))].sort(),
    );
    expect(breakdown.map((e) => e.risk)).not.toContain("buffer_not_full");
    expect(atRiskShape(result.totals.riskCounts)).toBe("losing");
    expect(describeAtRisk(result.totals.riskCounts)).toBe("1 of 4 points losing data");
  });

  it("the hidden-point sentence: counts hidden points by the same predicate", async () => {
    const result = await health();
    const fromRows = result.points.filter((p) => !p.visible && isAtRisk(p.risk)).length;

    // Five points are hidden: one lost, one unknown, one not full, and (since
    // 2026-12-07) one stopped and one empty at the station. One is at risk.
    expect(result.totals.hiddenPoints).toBe(5);
    expect(result.totals.hiddenPointsAtRisk).toBe(EXPECTED_HIDDEN_AT_RISK.length);
    expect(result.totals.hiddenPointsAtRisk).toBe(1);
    expect(result.totals.hiddenPointsAtRisk).toBe(fromRows);
    expect(result.totals.hiddenPointsAtRisk).toBeLessThanOrEqual(result.totals.pointsAtRisk);
    expect(describeHiddenRisk(result)).toBe(
      "1 more point is at risk but hidden from the table below.",
    );
  });

  it("the headroom badge: the unknown share is the at-risk points with no number", async () => {
    const result = await health();
    const headroom = computeHeadroom(result.points);
    const noNumber = (p: PointHealthRow) => p.rollHorizonHours === null || p.minutesBehind === null;

    const unknownShare = (p: PointHealthRow) => isAtRisk(p.risk) || isHistoryUnknown(p.risk);
    // 2026-12-07: a history stopped at the station is in neither share - it
    // has no headroom to have. Without this the Empty point, which has no
    // number and is not at risk, would be filed as "not full yet".
    const judged = result.points.filter((p) => !isStoppedAtStation(p.risk));
    expect(judged).toHaveLength(result.points.length - EXPECTED_STOPPED.length);
    expect(headroom.unknown).toBe(judged.filter((p) => noNumber(p) && unknownShare(p)).length);
    expect(headroom.notFull).toBe(judged.filter((p) => noNumber(p) && !unknownShare(p)).length);
    // Absolutely: unknown + never collected are the unknown share - an
    // unknown history size is still unknown here, though it left the figure;
    // the two not-full points are named as not full, never as unknown. The
    // two stopped at the station are not in the badge at all: 9 of the 11.
    expect(result.points).toHaveLength(11);
    expect(headroom).toMatchObject({ known: 5, unknown: 2, notFull: 2, total: 9 });
    expect(describeHeadroom(headroom)).toMatch(/across 5 of 9 points, 2 unknown, 2 not full yet$/);
  });

  it("the reporting ratio: reporting is not-at-risk, the tile inverted", async () => {
    const result = await health();

    // 2026-12-07: and not stopped at the station. A history that ended in
    // January is not at risk and is not "reporting" either.
    expect(reportingPoints(result.points)).toBe(
      result.totals.activePoints - result.totals.pointsAtRisk - result.totals.pointsStoppedAtStation,
    );
    expect(reportingPoints(result.points)).toBe(5);
  });

  it("the Projects card: the project's figure is Collection Health filtered to that project", async () => {
    /**
     * The fifth surface (2026-09-30). The card has its own SQL - per-project
     * per-state counts - and its own opportunity to grow a private
     * definition, which is exactly what this holds it against: the card's
     * number must be the number Collection Health shows when filtered to the
     * same project, and both must be the list applied to the same rows.
     * Hidden points are in it, as everywhere - CfgLost is hidden and lost.
     */
    const dashboard = await getDashboard(viewer);
    const card = dashboard.projects.find((p) => p.name === `${PREFIX}PROJECT`);
    expect(card).toBeDefined();
    expect(card!.health).not.toBeNull();

    const filtered = await getCollectionHealth(viewer, {
      projectId: BigInt(card!.projectId),
    });
    expect(filtered.scope.filtered).toBe(true);

    expect(card!.health!.pointsAtRisk).toBe(filtered.totals.pointsAtRisk);
    expect(card!.health!.riskCounts).toEqual(filtered.totals.riskCounts);
    expect(card!.health!.activePoints).toBe(filtered.totals.activePoints);
    // By the one list, and absolutely: the four at-risk shapes, not the two
    // not-full ones.
    expect(card!.health!.pointsAtRisk).toBe(atRiskCount(card!.health!.riskCounts));
    expect(card!.health!.pointsAtRisk).toBe(EXPECTED_AT_RISK.length);
    expect(card!.health!.pointsAtRisk).toBe(4);
    // The muted line's count is Collection Health's too, and never in the figure.
    expect(card!.health!.pointsHistoryUnknown).toBe(filtered.totals.pointsHistoryUnknown);
    expect(card!.health!.pointsHistoryUnknown).toBe(1);
    // The card's own SQL reads the shown status too: the two stopped at the
    // station are counted as that, and not as lost or never collected.
    expect(card!.health!.riskCounts).toMatchObject({ stopped_at_station: 1, empty_at_station: 1, data_lost: 1, never_collected: 1 });
    // And the words on the card are the Home tile's words for the same number.
    expect(basFigure(card!.health!)).toMatchObject({
      value: "4 points at risk of data loss",
      alarm: true,
    });
  });
});

describe("the headroom badge asks the predicate, not the horizon", () => {
  /**
   * On real rows "not at risk and numberless" and "horizon state not_full" are
   * the same points, so a badge that decided from the horizon state would
   * pass every fixture above and still be a second definition - one refactor
   * away from disagreeing with the tile. These rows are deliberately
   * incoherent so that only the risk can decide.
   */
  const row = (over: Partial<PointHealthRow>): PointHealthRow => ({
    pointId: "x",
    pointName: "x",
    siteName: "s",
    pointRole: null,
    unit: null,
    risk: "ok",
    lastReadingAt: null,
    minutesAgo: 60,
    minutesBehind: 60,
    rollHorizonHours: null,
    horizonSource: null,
    horizon: { state: "unknown", hours: null, currentHours: null, stationCount: null, capacity: null, capacitySource: "entered", intervalS: null, intervalSource: null },
    completeness: "unknown",
    stationCount: null,
    heldCount: null,
    visible: true,
    ...over,
  });

  it("files a numberless AT-RISK point as unknown even if its horizon state says not full", () => {
    const h = computeHeadroom([
      row({ risk: "roll_horizon_unknown", horizon: { state: "not_full", hours: null, currentHours: null, stationCount: 320, capacity: 500, capacitySource: "entered", intervalS: null, intervalSource: null } }),
    ]);
    expect(h.unknown).toBe(1);
    expect(h.notFull).toBe(0);
  });

  it("files a numberless NEVER-COLLECTED point as unknown too", () => {
    const h = computeHeadroom([row({ risk: "never_collected" })]);
    expect(h.unknown).toBe(1);
    expect(h.notFull).toBe(0);
  });

  it("files a numberless NOT-at-risk point as not full even if its horizon state says unknown", () => {
    const h = computeHeadroom([row({ risk: "buffer_not_full" })]);
    expect(h.notFull).toBe(1);
    expect(h.unknown).toBe(0);
  });
});

describe("the live shape of 2026-09-18: only not-full points hidden, nothing at risk", () => {
  /**
   * Four not-full points hidden, everything else collecting inside its
   * horizon. Before the fix the sentence said four were at risk over a tile
   * saying none were. Reproduced against the live database inside a
   * rolled-back transaction before this file was written: tile 0, sentence 4.
   */
  beforeEach(async () => {
    // Take the at-risk points out of collection, so the only non-ok states
    // left are the two not-full ones - and hide both, like the live screen.
    // The unknown point goes too: this is the shape of 18 September, when
    // nothing on the office read unknown.
    for (const shape of [...EXPECTED_AT_RISK, SHAPES.find((s) => s.name === "Unknown")!]) {
      await testDb.basPoint.update({
        where: { pointId: pointIds.get(shape.name)! },
        data: { isActive: false, inactiveReason: "manual" },
      });
    }
    await testDb.basPoint.update({
      where: { pointId: pointIds.get("NotFullShown")! },
      data: { isVisible: false },
    });
  });

  it("says nothing about hidden risk, and the tile, badge and ratio agree", async () => {
    const result = await health();

    // The two not-full points, MeasuredOk and CfgOk - and, since 2026-12-07,
    // the two stopped at the station, hidden and still collected. They are
    // left in on purpose: with them present the screen must read exactly as
    // calm as it did without them.
    expect(result.totals.activePoints).toBe(6);
    expect(result.totals.hiddenPoints).toBe(4);
    expect(result.totals.pointsStoppedAtStation).toBe(2);
    expect(result.totals.riskCounts.buffer_not_full).toBe(2);

    // The tile.
    expect(result.totals.pointsAtRisk).toBe(0);
    expect(atRiskShape(result.totals.riskCounts)).toBe("none");
    expect(atRiskTone(result.totals.riskCounts)).toBe("ok");
    expect(describeAtRisk(result.totals.riskCounts)).toBe("None at risk");
    expect(riskBreakdown(result.totals.riskCounts)).toEqual([]);

    // The sentence: nothing at all, not "0 hidden points are at risk".
    expect(result.totals.hiddenPointsAtRisk).toBe(0);
    expect(describeHiddenRisk(result)).toBeNull();

    // The badge and the ratio.
    // MeasuredOk: a 2 h shortest span, collected 10 minutes ago -> 1.8 h left,
    // and it is the smaller of the two known points.
    expect(describeHeadroom(computeHeadroom(result.points))).toBe(
      "1.8 h headroom across 2 of 4 points, 2 not full yet",
    );
    expect(computeHeadroom(result.points).unknown).toBe(0);
    expect(reportingPoints(result.points)).toBe(4);

    // The Projects card, same shape: two not-full points, hidden, are not
    // at risk. The card reads calm and carries no mark.
    const card = (await getDashboard(viewer)).projects.find(
      (p) => p.name === `${PREFIX}PROJECT`,
    );
    expect(card?.health?.pointsAtRisk).toBe(0);
    expect(card?.health?.riskCounts.buffer_not_full).toBe(2);
    expect(basFigure(card!.health!)).toEqual({
      state: "none",
      value: "No points at risk",
      status: expect.stringMatching(/^(No readings yet|newest reading .* ago)$/),
    });
  });
});

describe("a hidden point that IS at risk is never silent", () => {
  /**
   * The failure that matters, the other way round: hiding the only at-risk
   * point must not make the screen read as all clear. Same predicate, so the
   * sentence and the tile move together.
   */
  it("keeps the count and the sentence when the only at-risk point is hidden", async () => {
    // CfgLost - hidden, and losing data - is the one left at risk.
    for (const shape of EXPECTED_AT_RISK.filter((s) => s.name !== "CfgLost")) {
      await testDb.basPoint.update({
        where: { pointId: pointIds.get(shape.name)! },
        data: { isActive: false, inactiveReason: "manual" },
      });
    }
    const result = await health();

    expect(result.totals.pointsAtRisk).toBe(1);
    expect(result.totals.hiddenPointsAtRisk).toBe(1);
    expect(atRiskTone(result.totals.riskCounts)).toBe("bad");
    expect(describeHiddenRisk(result)).toContain(
      "No points at risk are listed in the table below, but 1 hidden point is at risk.",
    );
    // And the not-full and unknown hidden points beside it add nothing to
    // either number - nor do the two stopped at the station.
    expect(result.totals.hiddenPoints).toBe(5);
    expect(result.totals.pointsHistoryUnknown).toBe(1);

    // The Projects card counts the hidden at-risk point too: hiding is a
    // preference of the browsing screens and changes nothing about collection.
    const card = (await getDashboard(viewer)).projects.find(
      (p) => p.name === `${PREFIX}PROJECT`,
    );
    expect(card?.health?.pointsAtRisk).toBe(1);
    expect(basFigure(card!.health!)).toMatchObject({ value: "1 point at risk of data loss", alarm: true });
  });

  it("refuses to build prose over numbers that disagree", () => {
    // Cannot happen from the service any more; if it does, say so rather than
    // render "-4 more points".
    expect(
      describeHiddenRisk({
        totals: { pointsAtRisk: 0, hiddenPointsAtRisk: 4 },
        unfiltered: null,
        scope: { filtered: false, label: null },
      }),
    ).toMatch(/figures disagree/);
  });
});

// =============================================================================
// MUTATIONS - each applied to a clean tree on 2026-09-18 and restored; the
// suites run were this file, bas-collection-health, bas-health-ui,
// bas-headroom and bas-cascade (205 tests, all passing clean).
//
//   P1. AT_RISK_ROLL_RISKS gains "buffer_not_full" (the old sentence's answer)
//       -> 20 failures across FOUR files. In this file: the tile, the
//          breakdown, the hidden-point sentence, the headroom badge, the
//          reporting ratio, the live shape, the absolute predicate and the
//          badge-asks-the-predicate test - every surface, together.
//   P2. AT_RISK_ROLL_RISKS loses "roll_horizon_unknown" (unknown becomes safe)
//       -> 34 failures across four files, every surface in this file included,
//          plus the source-text guard ("defined exactly once") because the
//          literal no longer matches.
//   P3. A second definition: hiddenPointsAtRisk decided by `risk !== "ok"`
//       again -> 4 failures, all here: the sentence test, the live shape, the
//       hidden-at-risk test and the source-text guard. Nothing else moved,
//       which is the point - the other surfaces still shared the list.
//   P4. A second definition: the headroom badge decides its shares from
//       horizon.state instead of the predicate -> 0 failures on the first
//       run. On real rows the two coincide, so every fixture passed. The
//       "asks the predicate, not the horizon" block above was added for it,
//       with rows that are deliberately incoherent; re-run: 2 failures, both
//       there.
//
//   P5. (2026-09-30, the Projects card) A private definition on the new
//       screen: getDashboard's pointsAtRisk becomes `active_points - risk_ok`,
//       the 2026-09-18 sentence's answer -> 3 failures, ALL in this file: the
//       card test (6 vs 4), the live shape (2 vs 0) and hidden-at-risk (2 vs 1).
//       tests/bas-dashboard.test.tsx passed untouched, 31/31 - its fixture has
//       no not-full point, so it cannot tell. That is why the card is held HERE.
//   P6. (same day) The card forgets one state: roll_horizon_unknown zeroed in
//       the card's riskCounts -> 2 failures, both here: the card test (3 vs 4)
//       and hidden-at-risk, where Unknown is the only at-risk point (0 vs 1).
//
// Reproduced on the live database first, inside a rolled-back transaction,
// with the service's SQL verbatim from origin/main and the four office points
// hidden: tile 0, sentence 4. Same transaction, one predicate: tile 0,
// sentence 0, no sentence rendered.
// =============================================================================
