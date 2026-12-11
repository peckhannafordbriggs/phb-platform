import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

// Only the session is mocked, exactly as in bas-module.test.ts. The guard, the
// wrapper, the service, the SQL and the views are all the real ones - the whole
// value of this file is that it runs the real queries against real rows.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { auth } from "@/auth";
import type { Viewer } from "@/lib/authz";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { BasError } from "@/lib/modules/bas/errors";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
import {
  DEFAULT_WINDOW_DAYS,
  MAX_WINDOW_DAYS,
  clampWindowDays,
  getCollectionHealth,
  getPointExplorer,
  parseSiteId,
} from "@/lib/modules/bas/service";
import type { CollectionHealth } from "@/lib/modules/bas/types";
import { describeHiddenRisk } from "@/lib/modules/bas/types";
import { atRiskTone, describeCollectorSilence, splitHiddenPoints } from "@/app/(modules)/bas/health-client";
import { testDb } from "./db";
import { GET as collectionHealthRoute } from "@/app/api/modules/bas/collection-health/route";
import {
  ROLES,
  SITE_B_NAME,
  SITE_NAME,
  createHealthFixture,
  expectBasTablesEmpty,
  type HealthFixture,
} from "./bas-fixture";
import {
  createEmployee,
  disconnectDb,
  grantModule,
  grantModuleAdmin,
  resetDb,
  seedBasModule,
  seedChangeOrdersModule,
} from "./db";

const authMock = vi.mocked(auth);

function signedInAs(entraOid: string) {
  authMock.mockResolvedValue({
    entraOid,
    issuedAt: Math.floor(Date.now() / 1000),
    user: {},
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  } as unknown as Session as never);
}

const request = (query = "") =>
  new Request(`http://localhost/api/modules/bas/collection-health${query}`);

let fixture: HealthFixture;
let viewer: Viewer;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetBasAvailabilityCache();

  await resetDb();
  await seedChangeOrdersModule();
  await seedBasModule();
  await expectBasTablesEmpty();
  fixture = await createHealthFixture();

  const employee = await createEmployee({ entraOid: "oid-health" });
  await grantModule(employee.id, BAS_MODULE_KEY);
  // A module admin since 2026-12-07: the route this file calls is the module
  // admins' alone. The flag changes nothing the service computes - every
  // assertion below is the one it was. That a granted employee WITHOUT the
  // flag is refused is tests/bas-collection-health-admin-only.test.tsx.
  await grantModuleAdmin(employee.id, BAS_MODULE_KEY);
  signedInAs("oid-health");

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
  await fixture.cleanup();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await disconnectDb();
});

/**
 * The service's own answer, scoped to the FIRST building by default.
 *
 * The fixture builds two, so "all buildings" is a union and the one-point-per-
 * risk-state property that most of these assertions rest on only holds inside
 * site A. Scoping here keeps each test about the thing it names; the union and
 * the filtering itself get their own block below.
 */
const health = (options?: { windowDays?: number }) =>
  getCollectionHealth(viewer, { ...options, siteId: fixture.siteId });

/** Every building this employee may see. */
const allSites = (options?: { windowDays?: number }) =>
  getCollectionHealth(viewer, options);

describe("the five tiles", () => {
  it("counts active points, ignoring the inactive ones", async () => {
    const result = await health();

    // Grafana: count(*) FROM v_collection_health WHERE is_active.
    expect(result.totals.activePoints).toBe(5);
  });

  it("shows no reading total for one building", async () => {
    const result = await health();

    // Until 2026-12-11 this was a count of every reading in the building (3).
    // The total is now an estimate from the table's statistics, which know
    // nothing about a building, so under a filter there is none - see
    // tests/bas-health-reading-totals.test.tsx for the tile in every case.
    expect(result.totals.readingsEstimate).toBeNull();
  });

  it("counts points with no role", async () => {
    const result = await health();

    // Four of the fixture's five points carry a zztest role; one does not.
    expect(result.totals.unclassifiedPoints).toBe(1);
  });

  it("counts a real roll risk as at risk, and an unknown history size beside it", async () => {
    const result = await health();

    // One point of the fixture in each state. Grafana counted
    // roll_horizon_unknown in the at-risk tile; since 2026-11-20 it is the
    // muted "history size unknown" count beside the figure, never in it.
    expect(result.totals.riskCounts).toEqual({
      ok: 1,
      at_risk: 1,
      data_lost: 1,
      short_horizon: 0,
      buffer_not_full: 0,
      roll_horizon_unknown: 1,
      never_collected: 1,
      // 2026-12-07: their own counts, never in the at-risk figure.
      stopped_at_station: 0,
      empty_at_station: 0,
    });
    expect(result.totals.pointsAtRisk).toBe(3);
    expect(result.totals.pointsHistoryUnknown).toBe(1);
  });

  it("does not let an unknown roll horizon count as ok", async () => {
    const result = await health();

    // The point with no capacity and no interval. If this ever lands in `ok`,
    // the tile goes green while the station may be destroying data.
    const unknown = result.points.find(
      (point) => point.rollHorizonHours === null,
    );

    expect(unknown?.risk).toBe("roll_horizon_unknown");
    expect(result.totals.riskCounts.ok).toBe(1);
  });

  it("measures staleness from the newest reading", async () => {
    const result = await health();

    // The newest fixture reading is five minutes old.
    expect(result.totals.minutesSinceNewestReading).not.toBeNull();
    expect(result.totals.minutesSinceNewestReading ?? 0).toBeGreaterThan(4);
    expect(result.totals.minutesSinceNewestReading ?? 0).toBeLessThan(7);
  });

  /**
   * The completeness check, read (2026-09-17). Five active points in site A:
   * sat complete, satSp incomplete, fanCmd backfilling, `unknown` at the
   * column default, and fanStatus with no checkpoint row at all.
   */
  it("counts every completeness state, and counts an unchecked point as unknown", async () => {
    const result = await health();

    expect(result.totals.completenessCounts).toEqual({
      complete: 1,
      incomplete: 1,
      backfilling: 1,
      unknown: 2,
    });
    expect(result.totals.pointsIncomplete).toBe(1);
  });

  it("never lets a point with no checkpoint row read as complete", async () => {
    const result = await health();

    // fanStatus: never collected, no checkpoint, NULL through the LEFT JOIN.
    // "Never checked" rendering as "checked and fine" is the failure the whole
    // check exists to prevent, one level up.
    const never = result.points.find((point) => point.risk === "never_collected");
    expect(never?.completeness).toBe("unknown");
    expect(result.points.filter((p) => p.completeness === "complete")).toHaveLength(1);
  });
});

describe("the per-point table", () => {
  // Exact match, not `includes`. "AHU-1_SupplyAirTemp" is a prefix of
  // "AHU-1_SupplyAirTempSp", and a substring match silently answers with the
  // wrong point - which is how the first draft of this file passed a test that
  // was checking nothing.
  const byName = (result: CollectionHealth, name: string) =>
    result.points.find((point) => point.pointName === `AHU-1_${name}`);

  it("computes each risk state from the view, not from the fixture", async () => {
    const result = await health();

    // Horizon is 500 x 900 = 125 h, so half is 62.5 h.
    expect(byName(result, "SupplyAirTemp")?.risk).toBe("ok"); // 5 min
    expect(byName(result, "SupplyAirTempSp")?.risk).toBe("at_risk"); // 100 h
    expect(byName(result, "FanCmd")?.risk).toBe("data_lost"); // 200 h
    expect(byName(result, "FanStatus")?.risk).toBe("never_collected"); // none
    expect(byName(result, "Unknown")?.risk).toBe("roll_horizon_unknown");
  });

  it("puts the never-collected point first and the freshest last", async () => {
    const result = await health();

    // Grafana: ORDER BY seconds_since_last_record DESC NULLS FIRST. A point we
    // have never read outranks one that is merely late.
    expect(result.points[0]?.risk).toBe("never_collected");
    expect(result.points.at(-1)?.risk).not.toBe("never_collected");
  });

  it("reports the roll horizon in hours, and null when it cannot be computed", async () => {
    const result = await health();

    expect(byName(result, "SupplyAirTemp")?.rollHorizonHours).toBeCloseTo(125, 5);
    expect(byName(result, "SupplyAirTemp")?.horizonSource).toBe("configured");
    expect(byName(result, "SupplyAirTemp")?.horizon).toEqual({
      state: "configured",
      hours: 125,
      currentHours: null,
      stationCount: 500,
      capacity: 500,
      capacitySource: "entered",
      intervalS: 900,
      intervalSource: "entered",
    });
    expect(byName(result, "Unknown")?.rollHorizonHours).toBeNull();
    expect(byName(result, "Unknown")?.horizonSource).toBeNull();
    expect(byName(result, "Unknown")?.horizon.state).toBe("unknown");
    // No capacity entered: the station's assumed one stands in, and says so.
    expect(byName(result, "Unknown")?.horizon.capacity).toBe(500);
    expect(byName(result, "Unknown")?.horizon.capacitySource).toBe("assumed");
  });

  /**
   * The three states, through the service (2026-09-18). The view's arithmetic
   * is proved in tests/bas-views.test.ts; this proves the service carries each
   * state to the screen and that the tile arithmetic treats them differently.
   */
  describe("a buffer below capacity, and the shortest measured span", () => {
    /** Make the fixture's horizon-less point into OperatingState: 320 of 500. */
    const notFull = async (pointId: bigint) => {
      await testDb.basPoint.update({ where: { pointId }, data: { capacity: 500 } });
      await testDb.basSyncCheckpoint.update({
        where: { pointId },
        data: { stationCount: 320, observedSpanS: 78_000_000 },
      });
    };

    it("is its own state, with how full it is, and is not at risk", async () => {
      await notFull(fixture.unknown);
      const result = await health();

      const point = byName(result, "Unknown");
      expect(point?.risk).toBe("buffer_not_full");
      expect(point?.horizon).toEqual({
        state: "not_full",
        hours: null,
        currentHours: null,
        stationCount: 320,
        capacity: 500,
        capacitySource: "entered",
        intervalS: null,
        intervalSource: null,
      });
      expect(result.totals.riskCounts.buffer_not_full).toBe(1);
      expect(result.totals.riskCounts.roll_horizon_unknown).toBe(0);
      // Not at risk either way; and no longer an unknown history size.
      expect(result.totals.pointsAtRisk).toBe(3);
      expect(result.totals.pointsHistoryUnknown).toBe(0);
    });

    it("lets a building whose only non-ok point is not full read as none at risk", async () => {
      // Site B: one ok point and one that read roll_horizon_unknown. The
      // office's shape is six of these beside two rolling points; here it is
      // one, and it is enough to prove the hero goes green for the right
      // reason - nothing is at risk - rather than staying amber for the wrong
      // one.
      await notFull(fixture.bUnknown);
      const b = await getCollectionHealth(viewer, { siteId: fixture.siteBId });

      expect(b.totals.riskCounts.buffer_not_full).toBe(1);
      expect(b.totals.pointsAtRisk).toBe(0);
      expect(atRiskTone(b.totals.riskCounts)).toBe("ok");
    });

    it("guards on the shortest full span and carries today's span beside it", async () => {
      // Unit_Status_Mode: seen at 2 h once, reporting 10.1 h today, and the
      // collector 3 h behind (no check since, so behind since its newest
      // record). Past half of the shortest span: at_risk. Had today's 10.1 h
      // governed, 3 h would be inside half of it and this would read ok. And
      // not data_lost, which since 2026-12-09 needs evidence of an overwrite.
      await testDb.basPoint.update({ where: { pointId: fixture.unknown }, data: { capacity: 500 } });
      await testDb.basSyncCheckpoint.update({
        where: { pointId: fixture.unknown },
        data: {
          stationCount: 500,
          observedSpanS: 36_470,
          shortestFullSpanS: 7200,
          lastRecordTs: new Date(fixture.now.getTime() - 3 * 3_600_000),
        },
      });
      const result = await health();

      const point = byName(result, "Unknown");
      expect(point?.risk).toBe("at_risk");
      expect(point?.horizon.state).toBe("measured");
      expect(point?.horizon.hours).toBe(2);
      expect(point?.rollHorizonHours).toBe(2);
      expect(point?.horizon.currentHours ?? 0).toBeCloseTo(36_470 / 3600, 5);
      expect(point?.horizon.stationCount).toBe(500);
    });
  });

  it("carries the completeness verdict and both counts per point", async () => {
    const result = await health();

    const short = byName(result, "SupplyAirTempSp");
    expect(short?.completeness).toBe("incomplete");
    expect(short?.stationCount).toBe(500);
    expect(short?.heldCount).toBe(430);

    expect(byName(result, "SupplyAirTemp")?.completeness).toBe("complete");
    expect(byName(result, "FanCmd")?.completeness).toBe("backfilling");
    expect(byName(result, "Unknown")?.completeness).toBe("unknown");
    expect(byName(result, "FanStatus")?.completeness).toBe("unknown");
    expect(byName(result, "FanStatus")?.stationCount).toBeNull();
  });

  it("carries the site, the role and the unit through", async () => {
    const result = await health();
    const sat = byName(result, "SupplyAirTemp");

    expect(sat?.siteName).toBe(SITE_NAME);
    expect(sat?.pointRole).toBe(ROLES.sat);
    expect(sat?.unit).toBe("fahrenheit");
    expect(byName(result, "Unknown")?.pointRole).toBeNull();
  });

  it("carries point ids as strings, because a bigint cannot be serialised", async () => {
    const result = await health();

    // JSON.stringify throws on a BigInt. This is the assertion that the route
    // can actually answer at all.
    expect(typeof result.points[0]?.pointId).toBe("string");
    expect(() => JSON.stringify(result)).not.toThrow();
  });

  it("excludes inactive points", async () => {
    const result = await health();

    expect(result.points).toHaveLength(5);
    expect(result.points.every((point) => point.pointName.length > 0)).toBe(true);
  });
});

describe("the collector runs", () => {
  it("lists the recent runs newest first", async () => {
    const result = await health({ windowDays: 30 });

    // Site A's four runs plus the unattributed one, which belongs to no
    // building and is therefore shown under every filter.
    expect(result.runs).toHaveLength(5);
    expect(result.runs.at(-1)?.status).toBe("failed");
    expect(result.runs[0]?.recordsWritten).toBe(12);
    expect(result.runs[0]?.collectorHost).toBe("ZZTEST-HOST");

    const started = result.runs.map((run) => Date.parse(run.startedAt));
    expect(started).toEqual([...started].sort((a, b) => b - a));
  });

  it("counts a run's errors without returning the payloads", async () => {
    const result = await health({ windowDays: 30 });

    const failed = result.runs.find((run) => run.status === "failed");

    expect(failed?.errorCount).toBe(1);
    // The count, not the payload. An error array can carry a station address or
    // a stack trace and neither belongs in a browser.
    expect(JSON.stringify(result.runs)).not.toContain("unreachable");
    expect(
      result.runs.filter((run) => run.status === "ok").every((run) => run.errorCount === 0),
    ).toBe(true);
  });

  // 2026-12-09. Since the collector update of 2026-12-04 a pass that
  // registers, re-activates or marks a history leaves one entry with stage
  // "discovery" in bas_ingest_runs.errors - what it did, and the count the
  // next pass reads back. Every entry used to be counted, so a healthy run
  // that had picked up a renamed history read "1 error" in red.
  it("a collector's discovery note is a note, never an error; an entry with an `error` still is", async () => {
    const note = {
      stage: "discovery",
      listing: "ok",
      listed: 33,
      summary: "REGISTERED 1 new history: ZZTEST_Note_History.",
      added: ["ZZTEST_Note_History"],
    };
    const cases: Array<{ host: string; status: string; errors: unknown; errorCount: number; noteCount: number }> = [
      // What the collector writes on the pass that marks a renamed history: ok, and one note.
      { host: "ZZTEST-NOTE-ONLY", status: "ok", errors: [note], errorCount: 0, noteCount: 1 },
      // A note beside a point that really failed: one of each.
      {
        host: "ZZTEST-NOTE-AND-ERROR",
        status: "partial",
        errors: [note, { point: "ZZTEST_SupplyTemp", stage: "history", error: "ZZTEST HTTP 500" }],
        errorCount: 1,
        noteCount: 1,
      },
      // Discovery that went wrong carries `error` (the collector's own rule): an error.
      {
        host: "ZZTEST-DISCOVERY-REFUSED",
        status: "partial",
        errors: [{ stage: "discovery", listing: "refused", summary: "x", error: "ZZTEST listing refused" }],
        errorCount: 1,
        noteCount: 0,
      },
      // `error: null` is no error text, so still a note.
      { host: "ZZTEST-NULL-ERROR", status: "ok", errors: [{ ...note, error: null }], errorCount: 0, noteCount: 1 },
      // Anything that is not a discovery note stays an error, whatever its shape.
      { host: "ZZTEST-ODD-SHAPES", status: "failed", errors: ["a bare string", { stage: "history" }, 7], errorCount: 3, noteCount: 0 },
      // A column that is not an array counts nothing, as before.
      { host: "ZZTEST-NOT-AN-ARRAY", status: "ok", errors: { stage: "discovery" }, errorCount: 0, noteCount: 0 },
    ];

    const created: bigint[] = [];
    try {
      for (const [i, c] of cases.entries()) {
        const row = await testDb.basIngestRun.create({
          data: {
            stationId: fixture.stationId,
            startedAt: new Date(Date.now() - (i + 1) * 60_000),
            finishedAt: new Date(Date.now() - (i + 1) * 60_000 + 5_000),
            status: c.status,
            errors: c.errors as never,
            collectorHost: c.host,
          },
        });
        created.push(row.runId);
      }

      const result = await health({ windowDays: 30 });
      for (const c of cases) {
        const run = result.runs.find((r) => r.collectorHost === c.host);
        expect(run, c.host).toBeDefined();
        expect({ errors: run!.errorCount, notes: run!.noteCount }, c.host).toEqual({ errors: c.errorCount, notes: c.noteCount });
      }
      // The fixture's own failed run is untouched: its discovery entry carries an error.
      expect(result.runs.find((r) => r.collectorHost === "ZZTEST-HOST-B")).toMatchObject({ errorCount: 1, noteCount: 0 });
      // Counts only, as for errors: no history name or summary reaches the browser.
      expect(JSON.stringify(result.runs)).not.toContain("ZZTEST_Note_History");
      expect(JSON.stringify(result.runs)).not.toContain("REGISTERED");
    } finally {
      await testDb.basIngestRun.deleteMany({ where: { runId: { in: created } } });
    }
  });

  it("plots records per run against real time, not run number", async () => {
    const result = await health({ windowDays: 30 });

    expect(result.runRecords).toHaveLength(5);
    // The backfill spike after the outage. A chart that hid this would hide the
    // outage that caused it.
    expect(Math.max(...result.runRecords.map((r) => r.recordsWritten))).toBe(
      2_000,
    );
    // Epoch milliseconds, so the axis can be a time axis.
    expect(typeof result.runRecords[0]?.startedAtMs).toBe("number");
  });

  it("only plots runs inside the requested window", async () => {
    // Site A's runs are 200 h, 190 h, 26 h and 19.75 h old; the unattributed one
    // is 4 h old and is always in scope.
    const day = await health({ windowDays: 1 });
    const week = await health({ windowDays: 7 });
    const month = await health({ windowDays: 30 });

    expect(day.runRecords).toHaveLength(1);
    expect(week.runRecords).toHaveLength(2);
    expect(month.runRecords).toHaveLength(5);
  });

  it("windows the runs LIST as well as the chart", async () => {
    // A divergence from Grafana, and deliberate: its "Recent collector runs"
    // panel carries no $__timeFilter, so with a 24-hour range selected it still
    // shows runs from last week. A table that disagreed with the chart directly
    // beside it about which runs exist is worse than matching Grafana.
    const day = await health({ windowDays: 1 });
    const month = await health({ windowDays: 30 });

    expect(day.runs).toHaveLength(1);
    expect(month.runs).toHaveLength(5);
  });

  it("reports the newest run regardless of the window, so an empty list can explain itself", async () => {
    const day = await health({ windowDays: 1 });
    const month = await health({ windowDays: 30 });

    // Same answer either way. It is what lets the empty state say "the most
    // recent one was X, outside this window" rather than falling silent.
    expect(day.newestRunAt).not.toBeNull();
    expect(day.newestRunAt).toBe(month.newestRunAt);
  });
});

describe("a collector silence longer than the roll horizon", () => {
  it("is reported as a gap that destroyed data", async () => {
    const result = await health({ windowDays: 30 });

    // The fixture's hole: 190 h ago to 26 h ago is 164 h, against a 125 h
    // horizon. This is the shape of the real outage - the laptop closed over a
    // weekend - and the assertion that the screen cannot render it as calm.
    expect(result.longestRunGap).not.toBeNull();
    expect(result.longestRunGap?.hours ?? 0).toBeCloseTo(164, 1);
    expect(result.longestRunGap?.rollHorizonHours ?? 0).toBeCloseTo(125, 5);
    expect(result.longestRunGap?.exceedsRollHorizon).toBe(true);
  });

  it("is not raised when the silence fits inside the horizon", async () => {
    // Inside 7 days only site A's last two runs survive, 6.25 hours apart.
    const result = await health({ windowDays: 7 });

    expect(result.longestRunGap?.hours ?? 0).toBeCloseTo(6.25, 2);
    expect(result.longestRunGap?.exceedsRollHorizon).toBe(false);
  });

  it("has nothing to measure when fewer than two runs are in the window", async () => {
    // One run inside 24 hours. An interval needs two, and reporting a gap of
    // zero would read as "the collector never stopped".
    const result = await health({ windowDays: 1 });

    expect(result.runRecords).toHaveLength(1);
    expect(result.longestRunGap).toBeNull();
  });
});

describe("recorded data gaps", () => {
  it("reports the gap, its cause and how many hours it cost", async () => {
    const result = await health();

    expect(result.dataGaps).toHaveLength(1);
    expect(result.dataGaps[0]?.cause).toBe("roll_overwrite");
    expect(result.dataGaps[0]?.hoursLost).toBeCloseTo(23, 1);
    expect(result.dataGaps[0]?.siteName).toBe(SITE_NAME);
  });
});

describe("the window is bounded", () => {
  it("defaults to the Grafana dashboard's seven days", async () => {
    const result = await health();

    expect(result.windowDays).toBe(DEFAULT_WINDOW_DAYS);
  });

  it("clamps anything outside the range rather than trusting it", () => {
    expect(clampWindowDays(undefined)).toBe(DEFAULT_WINDOW_DAYS);
    expect(clampWindowDays(0)).toBe(1);
    expect(clampWindowDays(-5)).toBe(1);
    expect(clampWindowDays(10_000)).toBe(MAX_WINDOW_DAYS);
    expect(clampWindowDays(Number.NaN)).toBe(DEFAULT_WINDOW_DAYS);
    expect(clampWindowDays(7.9)).toBe(7);
  });
});

describe("every figure is measured from one instant", () => {
  it("reports the observation time the whole payload was computed at", async () => {
    const before = Date.now();
    const result = await health();
    const after = Date.now();

    const observed = Date.parse(result.observedAt);

    // now() is the transaction's start time in PostgreSQL, so this is also the
    // instant the tiles, the per-point minutes and the view's roll_risk were all
    // measured from. Allow a second either side for clock skew between the
    // application and the database.
    expect(observed).toBeGreaterThan(before - 1_000);
    expect(observed).toBeLessThan(after + 1_000);
  });
});

describe("the route is behind the module grant", () => {
  it("returns 401 when unauthenticated", async () => {
    authMock.mockResolvedValue(null as never);

    expect((await collectionHealthRoute(request())).status).toBe(401);
  });

  it("returns 404 - not 403 - without the grant", async () => {
    await createEmployee({ entraOid: "oid-health-nogrant" });
    signedInAs("oid-health-nogrant");

    const response = await collectionHealthRoute(request());

    expect(response.status).toBe(404);
    expect(response.status).not.toBe(403);
  });

  it("tells an ungranted caller nothing about the building data", async () => {
    await createEmployee({ entraOid: "oid-health-quiet" });
    signedInAs("oid-health-quiet");

    const raw = JSON.stringify(
      await (await collectionHealthRoute(request())).json(),
    ).toLowerCase();

    for (const leak of ["bas", "niagara", "point", "collector", "roll"]) {
      expect(raw, `the denial must not mention "${leak}"`).not.toContain(leak);
    }
  });

  it("answers the granted caller with the whole screen in one payload", async () => {
    const response = await collectionHealthRoute(request("?days=30"));
    const body = (await response.json()) as { data: CollectionHealth };

    expect(response.status).toBe(200);
    // No site parameter, so both buildings.
    expect(body.data.totals.activePoints).toBe(7);
    expect(body.data.points).toHaveLength(7);
    expect(body.data.runs).toHaveLength(7);
    expect(body.data.dataGaps).toHaveLength(2);
    expect(body.data.sites).toHaveLength(2);
    expect(body.data.selectedSiteId).toBeNull();
  });

  it("rejects a window it does not serve instead of quietly serving another", async () => {
    const response = await collectionHealthRoute(request("?days=400"));

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "validation_failed",
        message: "days must be a whole number between 1 and 90.",
      },
    });
  });

  it("rejects a window that is not a number", async () => {
    expect((await collectionHealthRoute(request("?days=lots"))).status).toBe(422);
  });

  it("honours a valid window", async () => {
    const response = await collectionHealthRoute(
      request(`?days=30&site=${fixture.siteId}`),
    );
    const body = (await response.json()) as { data: CollectionHealth };

    expect(body.data.windowDays).toBe(30);
    expect(body.data.runRecords).toHaveLength(5);
    expect(body.data.selectedSiteName).toBe(SITE_NAME);
  });
});

describe("a timestamp written through Prisma survives a comparison in SQL", () => {
  /**
   * The regression test for the defect this phase found. See runbook.md,
   * *Timestamps written through Prisma were four hours out*.
   *
   * Prisma's driver adapter moves a `timestamptz` as a naive wall-clock string
   * with the offset dropped, and the session timezone supplies a new one. Writes
   * gained the offset and reads lost it, so a Prisma round trip was unchanged
   * and nothing caught it - while every `now()` comparison on this screen was
   * out by four hours. `lib/db/adapter.ts` pins the session to UTC.
   *
   * The assertion has to cross the boundary in BOTH directions to have teeth: a
   * JS Date written by Prisma, compared against `now()` inside PostgreSQL. A
   * test that only wrote and read back through Prisma passes either way.
   */
  it("agrees with now() to within a second, not within four hours", async () => {
    const result = await health();

    // The fixture wrote these readings five minutes ago, from JavaScript.
    // PostgreSQL did the subtraction.
    const minutes = result.totals.minutesSinceNewestReading ?? 0;

    expect(minutes).toBeGreaterThan(4.5);
    expect(minutes).toBeLessThan(6);
  });

  it("reads the server clock back as the same instant the process sees", async () => {
    const result = await health();

    const skewMinutes = Math.abs(
      (Date.now() - Date.parse(result.observedAt)) / 60_000,
    );

    // Under a minute. Before the fix this was 240 - the machine's UTC offset -
    // and it would have been 300 in winter.
    expect(skewMinutes).toBeLessThan(1);
  });
});

describe("the building filter", () => {
  /**
   * The fixture builds two buildings for this block alone.
   *
   * With one site every filter passes: "All" and "the only building" return the
   * same rows, so a panel that ignored the filter entirely would look correct.
   * Each assertion below therefore checks that a panel EXCLUDED something, not
   * merely that it returned something.
   *
   * Site A: 5 active points, 3 readings, 1 unclassified, 4 at risk, 1 gap.
   * Site B: 2 active points, 2 readings, 1 unclassified, 1 at risk, 1 gap.
   */
  const siteA = (options?: { windowDays?: number }) =>
    getCollectionHealth(viewer, { ...options, siteId: fixture.siteId });
  const siteB = (options?: { windowDays?: number }) =>
    getCollectionHealth(viewer, { ...options, siteId: fixture.siteBId });

  it("offers every building, whichever one is selected", async () => {
    const all = await allSites();
    const one = await siteB();

    // The option list must not narrow to the selection. A dropdown that lost
    // its other options once you picked one could not be used to pick again.
    expect(all.sites.map((site) => site.name)).toEqual([SITE_NAME, SITE_B_NAME]);
    expect(one.sites.map((site) => site.name)).toEqual([SITE_NAME, SITE_B_NAME]);
    expect(one.selectedSiteId).toBe(fixture.siteBId.toString());
    expect(one.selectedSiteName).toBe(SITE_B_NAME);
  });

  it("reports All as no selection rather than as a site", async () => {
    const all = await allSites();

    expect(all.selectedSiteId).toBeNull();
    expect(all.selectedSiteName).toBeNull();
  });

  it("filters the tiles", async () => {
    const [all, a, b] = [await allSites(), await siteA(), await siteB()];

    expect([
      all.totals.activePoints,
      a.totals.activePoints,
      b.totals.activePoints,
    ]).toEqual([7, 5, 2]);
    // No reading total under a filter (2026-12-11): the estimate is the whole
    // table's. What it reads with no filter is the statistics' to say, and is
    // held in tests/bas-health-reading-totals.test.tsx.
    expect([a.totals.readingsEstimate, b.totals.readingsEstimate]).toEqual([null, null]);
    expect([
      all.totals.unclassifiedPoints,
      a.totals.unclassifiedPoints,
      b.totals.unclassifiedPoints,
    ]).toEqual([2, 1, 1]);
    expect([
      all.totals.pointsAtRisk,
      a.totals.pointsAtRisk,
      b.totals.pointsAtRisk,
    ]).toEqual([3, 3, 0]);
    expect([
      all.totals.pointsHistoryUnknown,
      a.totals.pointsHistoryUnknown,
      b.totals.pointsHistoryUnknown,
    ]).toEqual([2, 1, 1]);

    // A tile that silently ignored the filter is worse than no filter, so the
    // point is the inequality: every one of these must differ per building.
    expect(a.totals.activePoints).not.toBe(all.totals.activePoints);
    expect(b.totals.activePoints).not.toBe(all.totals.activePoints);
  });

  it("filters the risk breakdown, not just its total", async () => {
    const b = await siteB();

    // Site B is one ok point and one with no capacity at all.
    expect(b.totals.riskCounts).toEqual({
      ok: 1,
      at_risk: 0,
      data_lost: 0,
      short_horizon: 0,
      buffer_not_full: 0,
      roll_horizon_unknown: 1,
      never_collected: 0,
      stopped_at_station: 0,
      empty_at_station: 0,
    });
  });

  it("filters the staleness tile", async () => {
    const [a, b] = [await siteA(), await siteB()];

    // Site A's newest reading is 5 minutes old, site B's is 2.
    expect(a.totals.minutesSinceNewestReading ?? 0).toBeGreaterThan(4);
    expect(b.totals.minutesSinceNewestReading ?? 0).toBeLessThan(4);
  });

  it("filters the per-point table", async () => {
    const [all, a, b] = [await allSites(), await siteA(), await siteB()];

    expect(all.points).toHaveLength(7);
    expect(a.points).toHaveLength(5);
    expect(b.points).toHaveLength(2);

    expect(new Set(a.points.map((p) => p.siteName))).toEqual(
      new Set([SITE_NAME]),
    );
    expect(new Set(b.points.map((p) => p.siteName))).toEqual(
      new Set([SITE_B_NAME]),
    );
  });

  it("filters the run chart and the run list", async () => {
    const [all, a, b] = [
      await allSites({ windowDays: 30 }),
      await siteA({ windowDays: 30 }),
      await siteB({ windowDays: 30 }),
    ];

    // 4 site-A runs + 2 site-B runs + 1 unattributed = 7.
    expect(all.runs).toHaveLength(7);
    expect(a.runs).toHaveLength(5);
    expect(b.runs).toHaveLength(3);
    expect(all.runRecords).toHaveLength(7);
    expect(a.runRecords).toHaveLength(5);
    expect(b.runRecords).toHaveLength(3);

    expect(new Set(b.runs.map((run) => run.collectorHost))).toEqual(
      new Set(["ZZTEST-HOST-B"]),
    );
  });

  it("keeps a run that belongs to no building under every filter", async () => {
    const [all, a, b] = [
      await allSites({ windowDays: 30 }),
      await siteA({ windowDays: 30 }),
      await siteB({ windowDays: 30 }),
    ];

    // Grafana does the same (`OR st.site_id IS NULL`), and it is right: a run
    // that failed before it identified a station cannot be attributed to a
    // building, and it is exactly the run worth seeing. Hiding it behind a
    // filter would hide the failures.
    const hasUnattributed = (result: CollectionHealth) =>
      result.runs.some((run) => run.status === "failed" && run.errorCount === 1);

    expect(hasUnattributed(all)).toBe(true);
    expect(hasUnattributed(a)).toBe(true);
    expect(hasUnattributed(b)).toBe(true);
  });

  it("filters the recorded data gaps", async () => {
    const [all, a, b] = [await allSites(), await siteA(), await siteB()];

    expect(all.dataGaps).toHaveLength(2);
    expect(a.dataGaps).toHaveLength(1);
    expect(b.dataGaps).toHaveLength(1);

    expect(a.dataGaps[0]?.cause).toBe("roll_overwrite");
    expect(a.dataGaps[0]?.siteName).toBe(SITE_NAME);
    expect(b.dataGaps[0]?.cause).toBe("collector_down");
    expect(b.dataGaps[0]?.siteName).toBe(SITE_B_NAME);
  });

  it("filters the collector-silence calculation", async () => {
    const [a, b] = [
      await siteA({ windowDays: 30 }),
      await siteB({ windowDays: 30 }),
    ];

    // Site A carries the 164 h hole. Site B's own runs are 3 h and 2 h old, so
    // its longest silence is the stretch back to the unattributed run 210 h ago
    // - a different number entirely, which is the point.
    expect(a.longestRunGap?.exceedsRollHorizon).toBe(true);
    expect(a.longestRunGap?.hours ?? 0).toBeCloseTo(164, 1);
    expect(b.longestRunGap?.hours ?? 0).toBeCloseTo(207, 1);
  });

  it("filters in SQL, not by returning everything and hiding rows", async () => {
    const b = await siteB();

    // The serialised payload is the check that matters: at ten buildings, rows
    // filtered in the browser would still be in the response. Nothing belonging
    // only to site A may appear anywhere in it.
    const payload = JSON.stringify(b);

    expect(payload).toContain(SITE_B_NAME);
    expect(payload).not.toContain("ZZTEST-HOST-A");
    expect(payload).not.toContain("roll_overwrite");
    expect(payload).not.toContain("SupplyAirTempSp");
    expect(payload).not.toContain("FanCmd");
  });
});

describe("a building the employee cannot see", () => {
  it("is refused rather than silently widened to all buildings", async () => {
    // Falling back to "all" would be the worst possible answer: the screen
    // would show every building while its own control claimed one.
    await expect(
      getCollectionHealth(viewer, { siteId: 9_999_999n }),
    ).rejects.toThrow(BasError);
  });

  it("answers 404 through the route, the same as a missing grant", async () => {
    const response = await collectionHealthRoute(request("?site=9999999"));

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: { code: "not_found", message: "That building is not available." },
    });
  });

  it("refuses a site id that is not a number at all", async () => {
    expect((await collectionHealthRoute(request("?site=1;DROP"))).status).toBe(
      404,
    );
    expect(() => parseSiteId("nonsense")).toThrow(BasError);
  });

  it("treats an absent, empty or 'all' site as all buildings", async () => {
    expect(parseSiteId(undefined)).toBeNull();
    expect(parseSiteId(null)).toBeNull();
    expect(parseSiteId("")).toBeNull();
    expect(parseSiteId("  ")).toBeNull();
    expect(parseSiteId("all")).toBeNull();

    const response = await collectionHealthRoute(request("?site="));
    const body = (await response.json()) as { data: CollectionHealth };

    expect(response.status).toBe(200);
    expect(body.data.selectedSiteId).toBeNull();
    expect(body.data.totals.activePoints).toBe(7);
  });

  it("reads a site id past 2^53 without rounding it", () => {
    // bas_sites.site_id is a bigint. Parsed through a JS number this rounds to
    // ...992 and would select a different building.
    expect(parseSiteId("9007199254740993")).toBe(9_007_199_254_740_993n);
  });
});

describe("the per-point table has a stable order", () => {
  it("returns the same order twice when rows tie", async () => {
    // seconds_since_last_record is whole seconds, and a collector that writes
    // every point in one poll makes them all tie. PostgreSQL orders tied rows
    // however it likes and does not pick the same order twice, so without a
    // tie-break the table reshuffles on every one-minute refresh under the
    // reader. Found by scripts/bas-health-oracle.ts on the real data.
    const first = await health();
    const second = await health();

    expect(second.points.map((p) => p.pointName)).toEqual(
      first.points.map((p) => p.pointName),
    );
  });

  it("breaks a tie by name, so the order is predictable and not merely stable", async () => {
    const result = await allSites();

    const tied = new Map<number, string[]>();
    for (const point of result.points) {
      if (point.minutesAgo === null) continue;
      tied.set(point.minutesAgo, [
        ...(tied.get(point.minutesAgo) ?? []),
        point.pointName,
      ]);
    }

    for (const [, names] of tied) {
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    }
  });
});

// ---------------------------------------------------------------------------
// B8.3 - a hidden point leaves the table, never a total
// ---------------------------------------------------------------------------

/**
 * Site B holds exactly two active points, one of them at risk. That is why it
 * is the scope here: "hide the ONLY at-risk point" has to be literal, and in
 * site A there are three. B_Unknown used to be that point as
 * roll_horizon_unknown; since 2026-11-20 an unknown history size is not in
 * the at-risk figure, so this block gives it a configured horizon and a
 * collector 100 hours behind it - at_risk - first.
 */
describe("hiding a point leaves the table and never a total (B8.3)", () => {
  const siteB = () => getCollectionHealth(viewer, { siteId: fixture.siteBId });
  beforeEach(async () => {
    await testDb.basPoint.update({
      where: { pointId: fixture.bUnknown },
      data: { capacity: 500, collectionIntervalS: 900 },
    });
    await testDb.basSyncCheckpoint.update({
      where: { pointId: fixture.bUnknown },
      data: { lastRecordTs: new Date(Date.now() - 100 * 3_600_000) },
    });
  });
  const hide = (pointId: bigint) =>
    testDb.basPoint.update({ where: { pointId }, data: { isVisible: false } });

  it("starts with one at-risk point, nothing hidden, and no sentence to say", async () => {
    const before = await siteB();
    expect(before.totals.pointsAtRisk).toBe(1);
    expect(before.totals.hiddenPoints).toBe(0);
    expect(before.totals.hiddenPointsAtRisk).toBe(0);
    expect(before.points.every((p) => p.visible)).toBe(true);
    // Site B is itself a filter, so the B7.6 sentence about site A's four is
    // present; the point is that nothing about HIDDEN points is.
    expect(describeHiddenRisk(before)).not.toContain("hidden");
  });

  /**
   * THE ASSERTION THE PHASE EXISTS FOR. Hide the only at-risk point. The tile
   * must still say 1, the hero must not turn green, the table must not draw
   * the row, and the screen must have the sentence that joins those facts.
   */
  it("does NOT read as all clear when the only at-risk point is hidden", async () => {
    await hide(fixture.bUnknown);
    const result = await siteB();

    // Not one total moved.
    expect(result.totals.pointsAtRisk).toBe(1);
    expect(result.totals.activePoints).toBe(2);
    expect(result.totals.riskCounts.at_risk).toBe(1);
    expect(result.totals.unclassifiedPoints).toBe(1);
    expect(result.totals.completenessCounts.unknown).toBe(2);
    // And the hero keeps its warning tone.
    expect(atRiskTone(result.totals.riskCounts)).not.toBe("ok");

    // What did change: the payload knows how many rows the table will not draw.
    expect(result.totals.hiddenPoints).toBe(1);
    expect(result.totals.hiddenPointsAtRisk).toBe(1);

    // The table draws the visible point only, and no at-risk row is left in it.
    const { listed, hidden } = splitHiddenPoints(result.points);
    expect(listed.map((p) => p.pointName)).toEqual(["B_SupplyAirTemp"]);
    expect(hidden.map((p) => p.pointName)).toEqual(["B_Unknown"]);
    expect(listed.some((p) => p.risk !== "ok")).toBe(false);

    // Which is exactly the state the sentence exists for.
    const warning = describeHiddenRisk(result);
    expect(warning).toContain("No points at risk are listed in the table below");
    expect(warning).toContain("1 hidden point is at risk");
    expect(warning).toContain("still collected and still counted");
  });

  it("keeps a hidden point inside the completeness figures", async () => {
    // satSp is the fixture's one `incomplete` point.
    await hide(fixture.satSp);
    const result = await health();
    expect(result.totals.completenessCounts.incomplete).toBe(1);
    expect(result.totals.pointsIncomplete).toBe(1);
    // The card lists names from `points`, so the hidden row has to still be there.
    expect(result.points.some((p) => !p.visible && p.completeness === "incomplete")).toBe(true);
  });

  it("phrases a partial hide as more, like the filter sentence", async () => {
    await hide(fixture.fanCmd); // data_lost, one of three at risk in site A
    const result = await health();
    expect(result.totals.pointsAtRisk).toBe(3);
    expect(result.totals.hiddenPointsAtRisk).toBe(1);
    // Composed with the filter sentence, because health() is scoped to site A.
    expect(describeHiddenRisk(result)).toContain(
      "1 more point is at risk but hidden from the table below.",
    );
  });

  it("does not change the unfiltered comparison either", async () => {
    await hide(fixture.bUnknown);
    const scoped = await health(); // site A, so the comparison is computed
    expect(scoped.unfiltered?.pointsAtRisk).toBe(4);
    expect(scoped.unfiltered?.activePoints).toBe(7);
  });

  it("leaves Point Explorer's picker, and says hidden rather than gone when asked for by id", async () => {
    await hide(fixture.bOk);
    const explorer = await getPointExplorer(viewer, { siteId: fixture.siteBId });
    expect(explorer.points.map((p) => p.pointName)).toEqual(["B_Unknown"]);

    await expect(
      getPointExplorer(viewer, { siteId: fixture.siteBId, pointId: fixture.bOk }),
    ).rejects.toMatchObject({
      code: "point_not_found",
      message: expect.stringContaining("hidden from Point Explorer"),
    });

    // A point that really is not there keeps the plain message.
    await expect(
      getPointExplorer(viewer, { siteId: fixture.siteBId, pointId: BigInt(1) }),
    ).rejects.toMatchObject({ code: "point_not_found", message: "That point is not available." });
  });
});

// ---------------------------------------------------------------------------
// A point the station stopped reporting is not allowed to vanish (18 Sep 2026)
// ---------------------------------------------------------------------------

/**
 * Before this, every figure on the screen was FILTER (WHERE is_active), and
 * the collector sets is_active = false when a station stops reporting a
 * history. So a deleted trend made the at-risk count go DOWN. Verified on the
 * live database inside a rolled-back transaction: 6 roll_horizon_unknown
 * became 5 the moment `Occupied` was marked no_longer_reported.
 */
describe("a point the station stopped reporting is surfaced, never dropped", () => {
  const deactivate = (pointId: bigint, reason: string) =>
    testDb.basPoint.update({
      where: { pointId },
      data: { isActive: false, inactiveReason: reason },
    });

  it("claims zero out loud when nothing has vanished", async () => {
    const result = await health();
    expect(result.totals.pointsNoLongerReported).toBe(0);
    expect(result.vanished).toEqual([]);
  });

  it("names the point, its station and when a record last arrived", async () => {
    // fanCmd: data_lost, last record 200 h ago. The collector stops reporting it.
    await deactivate(fixture.fanCmd, "no_longer_reported");
    const result = await health();

    // Deliberately NOT in the at-risk figure - it is not lagging a horizon,
    // it is gone - so that figure drops from 3 to 2...
    expect(result.totals.pointsAtRisk).toBe(2);
    expect(result.totals.riskCounts.data_lost).toBe(0);
    // ...and the drop is accounted for here, by name.
    expect(result.totals.pointsNoLongerReported).toBe(1);
    expect(result.vanished).toHaveLength(1);
    const gone = result.vanished[0]!;
    expect(gone.pointId).toBe(fixture.fanCmd.toString());
    expect(gone.siteName).toBe(SITE_NAME);
    expect(gone.stationName.length).toBeGreaterThan(0);
    expect(gone.lastReadingAt).not.toBeNull();
    const hoursAgo = (Date.now() - Date.parse(gone.lastReadingAt!)) / 3_600_000;
    expect(hoursAgo).toBeGreaterThan(199);
    expect(hoursAgo).toBeLessThan(201);
  });

  it.each([["niagara_system_log"], ["alarm_history"], ["reconfigured_cfg0"], ["manual"]])(
    "does not count a point turned off for the deliberate reason %s",
    async (reason) => {
      await deactivate(fixture.fanCmd, reason);
      const result = await health();
      expect(result.totals.pointsNoLongerReported).toBe(0);
      expect(result.vanished).toEqual([]);
      // Still out of the at-risk figure: we chose this, it cannot surprise us.
      expect(result.totals.pointsAtRisk).toBe(2);
    },
  );

  it("carries a vanished point outside the filter in the unfiltered comparison", async () => {
    await deactivate(fixture.bUnknown, "no_longer_reported");
    const scoped = await health(); // site A
    expect(scoped.totals.pointsNoLongerReported).toBe(0);
    expect(scoped.vanished).toEqual([]);
    expect(scoped.unfiltered?.pointsNoLongerReported).toBe(1);

    const all = await allSites();
    expect(all.totals.pointsNoLongerReported).toBe(1);
    expect(all.vanished.map((p) => p.pointName)).toEqual(["B_Unknown"]);
  });

  it("orders several by most recent record first", async () => {
    await deactivate(fixture.fanCmd, "no_longer_reported"); // 200 h ago
    await deactivate(fixture.satSp, "no_longer_reported"); // 100 h ago
    await deactivate(fixture.fanStatus, "no_longer_reported"); // never collected
    const result = await health();
    expect(result.totals.pointsNoLongerReported).toBe(3);
    expect(result.vanished.map((p) => p.pointId)).toEqual([
      fixture.satSp.toString(),
      fixture.fanCmd.toString(),
      fixture.fanStatus.toString(),
    ]);
    expect(result.vanished[2]!.lastReadingAt).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Is the collector completing passes? (2026-11-19)
// ---------------------------------------------------------------------------

describe("whether the collector is completing passes - never narrowed by the filter", () => {
  // From 6 to 19 November 2026 every collector pass died partway through on a
  // refused write. The points ahead of the failing one kept writing, so the
  // tiles stayed calm; the passes' run rows sat at `running`. These assert the
  // facts the banner is built from, against real rows.
  const MIN = 60_000;
  const ago = (ms: number) => new Date(Date.now() - ms);
  const makeDirect = () =>
    testDb.basStation.updateMany({
      where: { stationId: { in: [fixture.stationId, fixture.stationBId] } },
      data: { connectionMode: "direct" },
    });
  const extraRuns: bigint[] = [];
  const run = async (stationId: bigint | null, status: string, finishedAgoMs: number | null) => {
    const row = await testDb.basIngestRun.create({
      data: {
        stationId,
        startedAt: ago((finishedAgoMs ?? 0) + 30_000),
        finishedAt: finishedAgoMs === null ? null : ago(finishedAgoMs),
        status,
        collectorHost: "ZZTEST-HOST",
      },
    });
    extraRuns.push(row.runId);
  };
  afterEach(async () => {
    await testDb.basIngestRun.deleteMany({ where: { runId: { in: extraRuns.splice(0) } } });
  });

  it("counts only active stations the collector connects to directly", async () => {
    // The fixture's stations take the column default, via_parent: reached
    // through a parent, never connected to, so nothing for the collector to do.
    expect((await allSites()).collectorPass.collectableStations).toBe(0);
    await makeDirect();
    expect((await allSites()).collectorPass.collectableStations).toBe(2);
  });

  it("is the newest completed run anywhere, and the SAME under a filter that excludes it", async () => {
    await makeDirect();
    const all = await allSites();
    // Station B's run started 2 h ago and finished 20 s later: the newest
    // completed run in the fixture.
    expect(all.collectorPass.minutesSinceCompleted).toBeCloseTo(120 - 20 / 60, 0);
    // Building A's own newest run is 19.75 h old; filtering to it must not
    // make the collector look as stale as building A, or as fresh, or vanish.
    const siteA = await health();
    expect(siteA.collectorPass.lastCompletedAt).toBe(all.collectorPass.lastCompletedAt);
    expect(siteA.collectorPass.collectableStations).toBe(2);
    const stationA = await getCollectionHealth(viewer, { siteId: fixture.siteId, stationId: fixture.stationId });
    expect(stationA.collectorPass.lastCompletedAt).toBe(all.collectorPass.lastCompletedAt);
  });

  it("does not count a `running` row - the pass that never finished - or a `failed` one", async () => {
    await makeDirect();
    const before = (await allSites()).collectorPass.lastCompletedAt;
    await run(fixture.stationId, "running", null);
    await run(fixture.stationId, "failed", 1 * MIN);
    await run(null, "failed", 1 * MIN);
    expect((await allSites()).collectorPass.lastCompletedAt).toBe(before);

    await run(fixture.stationId, "partial", 1 * MIN);
    const after = (await allSites()).collectorPass;
    expect(after.lastCompletedAt).not.toBe(before);
    expect(after.minutesSinceCompleted).toBeCloseTo(1, 0);
  });

  it("drives the banner: loud at two hours under any filter, quiet a minute after a pass", async () => {
    await makeDirect();
    for (const view of [await allSites(), await health(), await getCollectionHealth(viewer, { siteId: fixture.siteBId })]) {
      expect(describeCollectorSilence(view.collectorPass)).toContain(
        "The collector has not reported a completed pass since",
      );
    }
    await run(fixture.stationBId, "ok", 1 * MIN);
    expect(describeCollectorSilence((await allSites()).collectorPass)).toBeNull();
    expect(describeCollectorSilence((await health()).collectorPass)).toBeNull();
  });

  it("says never when there are stations to collect and no completed pass at all", async () => {
    await makeDirect();
    await testDb.basIngestRun.updateMany({
      where: { runId: { in: fixture.runIds } },
      data: { status: "running", finishedAt: null },
    });
    const pass = (await allSites()).collectorPass;
    expect(pass.lastCompletedAt).toBeNull();
    expect(describeCollectorSilence(pass)).toContain("never reported a completed pass");
  });
});

describe("the empty run list's 'most recent run' belongs to the selection (2026-11-19)", () => {
  it("is null for a building whose station has never been collected - not a run that has no station", async () => {
    const site = await testDb.basSite.create({
      data: {
        orgId: fixture.orgId,
        projectId: fixture.projectId,
        name: "ZZTEST Never Collected",
        timezone: "America/New_York",
      },
    });
    const station = await testDb.basStation.create({
      data: { siteId: site.siteId, niagaraStationName: "ZZTestNeverCollected", connectionMode: "direct" },
    });
    try {
      // Unfiltered, the station-less refusal is still part of the estate's
      // record, and the newest run overall is station B's.
      expect((await allSites()).newestRunAt).not.toBeNull();
      // Filtered to the new building: its own newest run, which does not
      // exist. The old query returned the fixture's station-less run here -
      // the shape of production's "most recent one was 18 September".
      const filtered = await getCollectionHealth(viewer, { siteId: site.siteId, windowDays: 90 });
      expect(filtered.runs.map((r) => r.runId)).toContain(String(fixture.unattributedRunId));
      expect(filtered.newestRunAt).toBeNull();
    } finally {
      await testDb.basStation.delete({ where: { stationId: station.stationId } });
      await testDb.basSite.delete({ where: { siteId: site.siteId } });
    }
  });
});

// ---------------------------------------------------------------------------
// MUTATIONS (B8.3, 2026-09-18), recorded from real runs against this file.
//
//   A. service.ts getCollectionHealth: one risk FILTER gains `AND p.is_visible`
//      (hidden points leave the at-risk count)
//      -> FAIL  does NOT read as all clear when the only at-risk point is hidden
//         (68 passed, 1 failed)
//
//   B. service.ts: `p.inactive_reason = 'no_longer_reported'` -> `IS NOT NULL`
//      (every deliberate exclusion counts as vanished)
//      -> FAIL  does not count a point turned off for the deliberate reason
//               niagara_system_log / alarm_history / reconfigured_cfg0 / manual
//         (65 passed, 4 failed)
// ---------------------------------------------------------------------------
