import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// collection-health.tsx is a client component whose top-level hooks need a
// router; the tile row calls none of them, but the module has to import.
vi.mock("next/navigation", () => ({
  usePathname: () => "/bas/health",
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(""),
}));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SummaryTiles } from "@/app/(modules)/bas/collection-health";
import { ESTIMATE_QUALIFIER, formatEstimate } from "@/app/(modules)/bas/health-client";
import type { Viewer } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { tableRowEstimate } from "@/lib/modules/bas/row-estimate";
import { getCollectionHealth } from "@/lib/modules/bas/service";
import type { BasSelectionRequest } from "@/lib/modules/bas/service";
import type { CollectionHealth } from "@/lib/modules/bas/types";
import { createHealthFixture, expectBasTablesEmpty, type HealthFixture } from "./bas-fixture";
import { createEmployee, disconnectDb, resetDb, seedBasModule, testDb } from "./db";

/**
 * COLLECTION HEALTH'S `reading_totals` NO LONGER READS THE READINGS TABLE
 * (2026-12-11).
 *
 * Until this date one statement gave two tiles - "Total readings" and "Since
 * newest reading" - as count(*) and max(ts) over every row of bas_readings
 * joined to its points. In production it was 2.9 seconds of a 3.5-second warm
 * load and 6.0 of an 8.4-second cold one. This file holds what replaced it:
 *
 *   1. THE AGE IS THE SAME NUMBER. Each point is asked for its newest reading
 *      through the primary key and the tile takes the newest of those. Held
 *      here to the OLD STATEMENT'S answer - run by this file, as it was
 *      written - with no filter and under every project, building and JACE,
 *      alone and together.
 *
 *   2. THE TOTAL IS AN ESTIMATE, OR IT IS NOT SHOWN. With no filter it is
 *      PostgreSQL's statistics for the table - the planner's own number, held
 *      here to EXPLAIN - and under any filter there is none, because the
 *      statistics are the whole table's. A table the statistics cannot speak
 *      for gives no figure either. Never a guess, never a whole-table number
 *      beside a filter.
 *
 *   3. THE SOURCE. The statement reaches bas_readings only inside the
 *      per-point probe, and counts nothing.
 *
 * Mutations run on 2026-12-11, each failing a named test below, are listed in
 * the pull request.
 */

const P = "ZZTOTALS_";
const MINUTE = 60_000;

let fixture: HealthFixture;
let viewer: Viewer;

beforeEach(async () => {
  await resetDb();
  await seedBasModule();
  await expectBasTablesEmpty();
  // The table is empty here, so this loses nothing; it puts the statistics in
  // the one state every test can start from - never analysed - whatever the
  // file before this one left in pg_class.
  await testDb.$executeRawUnsafe("TRUNCATE TABLE bas_readings");
  fixture = await createHealthFixture();

  const employee = await createEmployee({ entraOid: "oid-reading-totals" });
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
  await testDb.basPoint.deleteMany({ where: { niagaraHistoryName: { startsWith: P } } });
  await testDb.basStation.deleteMany({ where: { niagaraStationName: { startsWith: P } } });
  await testDb.basSite.deleteMany({ where: { name: { startsWith: P } } });
  await testDb.basProject.deleteMany({ where: { name: { startsWith: P } } });
  await testDb.basOrg.deleteMany({ where: { name: { startsWith: P } } });
  await fixture.cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await disconnectDb();
});

const analyze = () => testDb.$executeRawUnsafe("ANALYZE bas_readings");

const exactCount = async (): Promise<number> =>
  (await testDb.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM bas_readings`)[0]!.n;

/** The row count the planner would use for the whole table: EXPLAIN's `rows=`. */
async function plannerRows(): Promise<number> {
  const rows = await testDb.$queryRawUnsafe<Array<{ "QUERY PLAN": Array<{ Plan: { "Plan Rows": number } }> }>>(
    "EXPLAIN (FORMAT JSON) SELECT * FROM bas_readings",
  );
  return rows[0]!["QUERY PLAN"][0]!.Plan["Plan Rows"];
}

/** `count` readings on one point, a minute apart, ending `endMinutesAgo` ago. */
async function writeReadings(pointId: bigint, count: number, endMinutesAgo = 30): Promise<void> {
  const now = Date.now();
  await testDb.basReading.createMany({
    data: Array.from({ length: count }, (_, i) => ({
      pointId,
      ts: new Date(now - (endMinutesAgo + i) * MINUTE - 211),
      valueNum: 70 + (i % 7),
    })),
  });
}

// ============================================================ 1. the age

describe("Since newest reading: the old statement's answer, under every filter", () => {
  interface Selection {
    name: string;
    request: BasSelectionRequest;
  }

  /**
   * THE OLD STATEMENT, as getCollectionHealth ran it until 2026-12-11:
   * max(ts) over bas_readings joined to its points and their stations, under
   * the selection. The instant itself, in epoch milliseconds with the
   * microseconds kept, so nothing is lost to a rounding the two sides share.
   *
   * The selection is written here from the ids, not with the service's own
   * helpers: a project is its buildings, a building is itself, a JACE is
   * itself, and they narrow together.
   */
  async function oldNewest(request: BasSelectionRequest): Promise<number | null> {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (request.projectId != null) {
      conditions.push(
        Prisma.sql`st.site_id IN (SELECT s.site_id FROM bas_sites s WHERE s.project_id = ${request.projectId})`,
      );
    }
    if (request.siteId != null) conditions.push(Prisma.sql`st.site_id = ${request.siteId}`);
    if (request.stationId != null) conditions.push(Prisma.sql`st.station_id = ${request.stationId}`);

    const rows = await testDb.$queryRaw<Array<{ newest_ms: number | null }>>`
      SELECT (EXTRACT(EPOCH FROM max(r.ts)) * 1000.0)::float8 AS newest_ms
      FROM bas_readings r
      JOIN bas_points p USING (point_id)
      JOIN bas_stations st USING (station_id)
      WHERE ${Prisma.join(conditions, " AND ")}
    `;
    return rows[0]!.newest_ms;
  }

  /** The instant the tile's age stands for: the read's own now() less the age. */
  function shownNewest(health: CollectionHealth): number | null {
    const minutes = health.totals.minutesSinceNewestReading;
    return minutes === null ? null : Date.parse(health.observedAt) - minutes * MINUTE;
  }

  it("with no filter, and for every project, building and JACE alone and together", async () => {
    const now = Date.now();
    const org = await testDb.basOrg.create({ data: { name: `${P}ORG` } });
    const project = (name: string) =>
      testDb.basProject.create({ data: { orgId: org.orgId, name: `${P}${name}` } });
    const site = (projectId: bigint, name: string) =>
      testDb.basSite.create({
        data: { orgId: org.orgId, projectId, name: `${P}${name}`, timezone: "America/New_York" },
      });
    const station = (siteId: bigint, name: string) =>
      testDb.basStation.create({
        data: { siteId, niagaraStationName: `${P}${name}`, connectionMode: "direct" },
      });
    const point = async (
      stationId: bigint,
      name: string,
      over: { isActive?: boolean; inactiveReason?: string; isVisible?: boolean } = {},
    ) =>
      (
        await testDb.basPoint.create({
          data: { stationId, niagaraHistoryName: `${P}${name}`, dataType: "real", ...over },
        })
      ).pointId;
    const readings = (pointId: bigint, agoMinutes: number[]) =>
      testDb.basReading.createMany({
        data: agoMinutes.map((minutes, i) => ({
          pointId,
          // Not on a round second, so a comparison that rounded would show.
          ts: new Date(now - minutes * MINUTE - 137 * (i + 1)),
          valueNum: 70 + i,
        })),
      });

    // ONE PROJECT, TWO BUILDINGS. The first building has TWO JACEs, so a
    // building and its JACEs are three different answers.
    const wide = await project("Wide");
    const north = await site(wide.projectId, "North");
    const south = await site(wide.projectId, "South");
    const northA = await station(north.siteId, "NorthA");
    const northB = await station(north.siteId, "NorthB");
    const southA = await station(south.siteId, "SouthA");
    await readings(await point(northA.stationId, "NorthA1"), [600, 240, 95]);
    await readings(await point(northA.stationId, "NorthA2"), [900, 300]);
    // NorthB's newest reading is on a point that is NOT COLLECTED any more:
    // the old statement counted it, so this one must.
    await readings(await point(northB.stationId, "NorthB1"), [4000, 3000]);
    await readings(
      await point(northB.stationId, "NorthBGone", { isActive: false, inactiveReason: "manual" }),
      [50, 42],
    );
    // SouthA's newest reading is on a HIDDEN point: hidden is still collected.
    await readings(await point(southA.stationId, "SouthAShown"), [3000, 2000]);
    await readings(await point(southA.stationId, "SouthAHidden", { isVisible: false }), [1500, 17]);

    // A SECOND PROJECT with points and not one reading, and a JACE with
    // nothing discovered: NULL, not zero and not somebody else's.
    const silent = await project("Silent");
    const quiet = await site(silent.projectId, "Quiet");
    const quietA = await station(quiet.siteId, "QuietA");
    await point(quietA.stationId, "QuietA1");
    await point(quietA.stationId, "QuietA2");
    await station(quiet.siteId, "QuietBare");

    // EVERY SELECTION THE PAGE CAN MAKE over what is in the database - the
    // health fixture's own project, buildings and JACEs included.
    const projects = await testDb.basProject.findMany({ select: { projectId: true, name: true } });
    const sites = await testDb.basSite.findMany({ select: { siteId: true, projectId: true, name: true } });
    const stations = await testDb.basStation.findMany({
      select: { stationId: true, siteId: true, niagaraStationName: true },
    });
    const siteOf = (siteId: bigint) => sites.find((s) => s.siteId === siteId)!;

    const selections: Selection[] = [
      { name: "no filter", request: {} },
      ...projects.map((p) => ({ name: `project ${p.name}`, request: { projectId: p.projectId } })),
      ...sites.map((s) => ({ name: `building ${s.name}`, request: { siteId: s.siteId } })),
      ...stations.map((s) => ({ name: `JACE ${s.niagaraStationName}`, request: { stationId: s.stationId } })),
      ...sites
        .filter((s) => s.projectId !== null)
        .map((s) => ({
          name: `project + building ${s.name}`,
          request: { projectId: s.projectId, siteId: s.siteId },
        })),
      ...stations.map((s) => ({
        name: `building + JACE ${s.niagaraStationName}`,
        request: { siteId: s.siteId, stationId: s.stationId },
      })),
      ...stations
        .filter((s) => siteOf(s.siteId).projectId !== null)
        .map((s) => ({
          name: `project + building + JACE ${s.niagaraStationName}`,
          request: { projectId: siteOf(s.siteId).projectId, siteId: s.siteId, stationId: s.stationId },
        })),
    ];
    // 1 + 3 projects + 5 buildings + 7 JACEs, then the combinations.
    expect(selections.length).toBeGreaterThanOrEqual(30);

    const shown = new Map<string, number | null>();
    for (const selection of selections) {
      const old = await oldNewest(selection.request);
      const health = await getCollectionHealth(viewer, selection.request);
      const newest = shownNewest(health);
      shown.set(selection.name, health.totals.minutesSinceNewestReading);

      if (old === null) {
        expect(newest, selection.name).toBeNull();
      } else {
        expect(newest, selection.name).not.toBeNull();
        // `observedAt` is the read's now() to the millisecond, so the instant
        // is held to the old answer within 2 ms - against readings that are
        // minutes, hours and days apart from each other.
        expect(Math.abs(newest! - old), selection.name).toBeLessThan(2);
      }
    }

    // AND THE FILTERS REALLY NARROWED: a read that ignored its selection
    // would give one age everywhere, and agree with nothing below.
    const age = (name: string) => shown.get(name)!;
    const near = (name: string, minutes: number) => {
      expect(age(name), name).toBeGreaterThan(minutes);
      expect(age(name), name).toBeLessThan(minutes + 0.1);
    };
    near(`JACE ${P}NorthA`, 95);
    near(`JACE ${P}NorthB`, 42); // the uncollected point's, not NorthB1's 3,000
    near(`JACE ${P}SouthA`, 17); // the hidden point's
    near(`building ${P}North`, 42); // the newer of its two JACEs
    near(`building ${P}South`, 17);
    near(`project ${P}Wide`, 17); // the newest across both buildings
    expect(age(`project ${P}Silent`)).toBeNull();
    expect(age(`JACE ${P}QuietA`)).toBeNull();
    expect(age(`JACE ${P}QuietBare`)).toBeNull();
    // "No filter" is the newest reading anywhere: the youngest of the
    // buildings' ages (each read has its own now(), a few milliseconds on),
    // and it is the health fixture's, newer than everything written above.
    const buildingAges = sites.map((s) => age(`building ${s.name}`)).filter((a): a is number => a !== null);
    expect(buildingAges.length).toBeGreaterThanOrEqual(3);
    expect(Math.abs(age("no filter") - Math.min(...buildingAges))).toBeLessThan(0.05);
    expect(age("no filter")).toBeLessThan(17);
  });

  it("is null, not zero, when there is no reading at all - with and without a filter", async () => {
    await testDb.basReading.deleteMany({});

    for (const request of [{}, { siteId: fixture.siteId }, { stationId: fixture.stationBId }]) {
      expect(await oldNewest(request)).toBeNull();
      expect((await getCollectionHealth(viewer, request)).totals.minutesSinceNewestReading).toBeNull();
    }
  });
});

// ========================================================== 2. the total

describe("Total readings: an estimate from the table's statistics, or nothing", () => {
  it("with no filter, once analysed: the planner's own number for the table", async () => {
    await writeReadings(fixture.sat, 400);
    await analyze();

    const health = await getCollectionHealth(viewer, {});
    const estimate = health.totals.readingsEstimate;

    expect(estimate).not.toBeNull();
    // What EXPLAIN prints as rows= for the whole table, by the same arithmetic.
    expect(Math.abs(estimate! - (await plannerRows()))).toBeLessThanOrEqual(1);
    // A table analysed a moment ago and not written since: the count itself.
    expect(estimate).toBe(await exactCount());
  });

  it("keeps up with a table that has grown since it was last analysed", async () => {
    await writeReadings(fixture.sat, 2_000);
    await analyze();
    const analysedAt = await exactCount();

    // Three times as many again, and nobody analyses.
    await writeReadings(fixture.satSp, 6_000);
    const count = await exactCount();
    expect(count).toBe(analysedAt + 6_000);

    const estimate = (await getCollectionHealth(viewer, {})).totals.readingsEstimate;

    // Rows per page as analysed, times the pages on disk now: within five
    // percent of a count it never made. (The statistics' own row figure, read
    // alone, would still say a quarter of this.)
    expect(estimate).not.toBeNull();
    expect(Math.abs(estimate! - count) / count).toBeLessThan(0.05);
    expect(Math.abs(estimate! - (await plannerRows()))).toBeLessThanOrEqual(1);
  });

  it("under a project, a building or a JACE: no figure, although the statistics could give one", async () => {
    await writeReadings(fixture.sat, 400);
    await analyze();

    // The statistics can speak...
    expect((await getCollectionHealth(viewer, {})).totals.readingsEstimate).not.toBeNull();

    // ...and they are the whole table's, so no selection gets a number.
    const selections: BasSelectionRequest[] = [
      { projectId: fixture.projectId },
      { siteId: fixture.siteId },
      { siteId: fixture.siteBId },
      { stationId: fixture.stationBId },
      { projectId: fixture.projectId, siteId: fixture.siteBId, stationId: fixture.stationBId },
    ];
    for (const request of selections) {
      const health = await getCollectionHealth(viewer, request);
      expect(health.scope.filtered, JSON.stringify(request, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toBe(true);
      expect(health.totals.readingsEstimate).toBeNull();
      // The age is still there: only the total left.
      expect(health.totals.minutesSinceNewestReading).not.toBeNull();
    }
  });

  it("a table never analysed: no figure, not a guess", async () => {
    // beforeEach left the statistics as a new table has them, and the fixture
    // then wrote readings. reltuples is -1: nothing has ever counted.
    const stats = await testDb.$queryRaw<Array<{ reltuples: number }>>`
      SELECT reltuples::float8 AS reltuples FROM pg_class WHERE oid = 'bas_readings'::regclass
    `;
    expect(stats[0]!.reltuples).toBe(-1);
    expect(await exactCount()).toBeGreaterThan(0);

    const health = await getCollectionHealth(viewer, {});

    expect(health.totals.readingsEstimate).toBeNull();
    expect(health.totals.minutesSinceNewestReading).not.toBeNull();
  });

  it("analysed while empty and written since: no figure; analysed and still empty: 0", async () => {
    await testDb.basReading.deleteMany({});
    await testDb.$executeRawUnsafe("TRUNCATE TABLE bas_readings");
    await analyze();

    // Empty, and the statistics know it: zero pages hold zero rows.
    expect((await getCollectionHealth(viewer, {})).totals.readingsEstimate).toBe(0);

    // Rows now, and no rows-per-page was ever measured to scale by.
    await writeReadings(fixture.sat, 300);
    expect((await getCollectionHealth(viewer, {})).totals.readingsEstimate).toBeNull();

    // The next ANALYZE is what brings the tile back.
    await analyze();
    expect((await getCollectionHealth(viewer, {})).totals.readingsEstimate).toBe(await exactCount());
  });
});

describe("the estimate over a partitioned table: the sum of its leaves", () => {
  /**
   * bas_readings is one ordinary table today. This is the case where it is
   * not, on a scratch table that lives and dies inside one transaction on one
   * connection (a temporary table is the session's own, and autovacuum never
   * touches one, so every number here is exact).
   */
  it("NULL until every leaf is analysed, then the sum; the parent alone says nothing", async () => {
    const estimateOf = async (tx: Prisma.TransactionClient, relation: string) =>
      (await tx.$queryRaw<Array<{ estimate: number | null }>>`SELECT ${tableRowEstimate(relation)} AS estimate`)[0]!
        .estimate;

    const seen = await testDb.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        "CREATE TEMP TABLE zz_estimate_parts (id int NOT NULL, note text) PARTITION BY RANGE (id)",
      );
      await tx.$executeRawUnsafe(
        "CREATE TEMP TABLE zz_estimate_p1 PARTITION OF zz_estimate_parts FOR VALUES FROM (1) TO (1001)",
      );
      await tx.$executeRawUnsafe(
        "CREATE TEMP TABLE zz_estimate_p2 PARTITION OF zz_estimate_parts FOR VALUES FROM (1001) TO (5001)",
      );
      await tx.$executeRawUnsafe(
        "INSERT INTO zz_estimate_parts SELECT g, 'reading ' || g FROM generate_series(1, 5000) g",
      );

      const beforeAnalyze = await estimateOf(tx, "zz_estimate_parts");
      await tx.$executeRawUnsafe("ANALYZE zz_estimate_parts");
      const analysed = await estimateOf(tx, "zz_estimate_parts");

      // Why the leaves and not the parent: a partitioned parent has no pages.
      const parent = (
        await tx.$queryRaw<Array<{ relkind: string; pages: number }>>`
          SELECT c.relkind::text AS relkind, pg_relation_size(c.oid)::float8 AS pages
          FROM pg_class c WHERE c.oid = 'zz_estimate_parts'::regclass
        `
      )[0]!;

      // A new partition with rows that nothing has analysed yet.
      await tx.$executeRawUnsafe(
        "CREATE TEMP TABLE zz_estimate_p3 PARTITION OF zz_estimate_parts FOR VALUES FROM (5001) TO (9001)",
      );
      await tx.$executeRawUnsafe(
        "INSERT INTO zz_estimate_parts SELECT g, 'reading ' || g FROM generate_series(5001, 6000) g",
      );
      const oneLeafUnknown = await estimateOf(tx, "zz_estimate_parts");
      await tx.$executeRawUnsafe("ANALYZE zz_estimate_p3");
      const allLeaves = await estimateOf(tx, "zz_estimate_parts");

      // And an ordinary table is its own one leaf.
      await tx.$executeRawUnsafe("CREATE TEMP TABLE zz_estimate_plain (id int NOT NULL)");
      await tx.$executeRawUnsafe("INSERT INTO zz_estimate_plain SELECT generate_series(1, 700)");
      const plainBefore = await estimateOf(tx, "zz_estimate_plain");
      await tx.$executeRawUnsafe("ANALYZE zz_estimate_plain");
      const plain = await estimateOf(tx, "zz_estimate_plain");

      await tx.$executeRawUnsafe("DROP TABLE zz_estimate_parts");
      await tx.$executeRawUnsafe("DROP TABLE zz_estimate_plain");
      return { beforeAnalyze, analysed, parent, oneLeafUnknown, allLeaves, plainBefore, plain };
    });

    expect(seen.beforeAnalyze).toBeNull();
    expect(seen.analysed).toBe(5_000);
    expect(seen.parent).toEqual({ relkind: "p", pages: 0 });
    // One leaf that cannot say makes the whole answer NULL - never 5,000.
    expect(seen.oneLeafUnknown).toBeNull();
    expect(seen.allLeaves).toBe(6_000);
    expect(seen.plainBefore).toBeNull();
    expect(seen.plain).toBe(700);
  });
});

// ======================================================= the tile on screen

describe("the tile on screen", () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const tiles = (html: string) => html.match(/class="card tile-wash/g)?.length ?? 0;

  async function payload(readingsEstimate: number | null): Promise<CollectionHealth> {
    const health = await getCollectionHealth(viewer, {});
    return { ...health, totals: { ...health.totals, readingsEstimate } };
  }

  const render = (health: CollectionHealth, suffix = "") =>
    renderToStaticMarkup(createElement(SummaryTiles, { health, suffix }));

  it('an estimate reads "about 5.8 million", never a row count', async () => {
    const html = render(await payload(5_759_600));

    expect(text(html)).toContain("Total readings about 5.8 million");
    expect(html).not.toContain("5,759,600");
    expect(tiles(html)).toBe(4);
    expect(html).toContain("xl:grid-cols-4");
  });

  it("no estimate: no tile, nothing in its place, and the row closes up", async () => {
    for (const suffix of ["", " in Liberty Center"]) {
      const html = render(await payload(null), suffix);

      expect(text(html)).not.toContain("Total readings");
      expect(text(html)).not.toContain(ESTIMATE_QUALIFIER);
      expect(text(html)).not.toMatch(/million|readings in total|not available|unavailable/i);
      expect(tiles(html)).toBe(3);
      expect(html).toContain("xl:grid-cols-3");
      expect(html).not.toContain("xl:grid-cols-4");
      // The other three are untouched.
      expect(text(html)).toContain(`Active points${suffix}`);
      expect(text(html)).toContain(`Unclassified points${suffix}`);
      expect(text(html)).toContain(`Since newest reading${suffix}`);
    }
  });

  it("what the service returns is what is drawn: about N unfiltered, no tile under a filter", async () => {
    await writeReadings(fixture.sat, 995);
    await analyze();
    const count = await exactCount();
    expect(count).toBe(1_000);

    const all = await getCollectionHealth(viewer, {});
    expect(text(render(all))).toContain("Total readings about 1,000");

    const one = await getCollectionHealth(viewer, { siteId: fixture.siteId });
    expect(text(render(one, " in one building"))).not.toContain("Total readings");
  });

  it("two significant figures, rounded before it is named", () => {
    expect(ESTIMATE_QUALIFIER).toBe("about");
    expect(formatEstimate(5_759_600)).toBe("5.8 million");
    expect(formatEstimate(5_700_000)).toBe("5.7 million");
    expect(formatEstimate(87_100)).toBe("87,000");
    expect(formatEstimate(86_942)).toBe("87,000");
    expect(formatEstimate(12_345_678)).toBe("12 million");
    expect(formatEstimate(123_456_789)).toBe("120 million");
    expect(formatEstimate(999_600)).toBe("1 million"); // never "1,000,000"
    expect(formatEstimate(1_250_000_000)).toBe("1.3 billion");
    expect(formatEstimate(1_000)).toBe("1,000");
    expect(formatEstimate(950)).toBe("950");
    expect(formatEstimate(3)).toBe("3");
    expect(formatEstimate(0)).toBe("0");
  });
});

// ============================================================ 3. the source

describe("the source", () => {
  const read = async (file: string) =>
    (await readFile(path.join(process.cwd(), file), "utf8")).replace(/\r\n/g, "\n");

  /** A file's code with its `//` comment lines taken out, on one line. */
  const code = (source: string) =>
    source
      .split("\n")
      .filter((line) => !/^\s*\/\//.test(line))
      .join(" ")
      .replace(/\s+/g, " ");

  it("reading_totals asks each point for its newest reading and counts nothing in bas_readings", async () => {
    const service = await read("lib/modules/bas/service.ts");
    const start = service.indexOf("export async function getCollectionHealth(");
    const end = service.indexOf("const riskCounts: Record<RollRisk, number>", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const body = code(service.slice(start, end));

    // THE STATEMENT ITSELF: everything between the section's opening and the
    // end of its template.
    const opened = body.indexOf('section("reading_totals", () => tx.$queryRaw<ReadingTotalsRow[]>`');
    expect(opened).toBeGreaterThan(0);
    const statement = body.slice(opened, body.indexOf("`)", opened));

    // The lookup, not the scan: bas_readings is reached only inside the
    // per-point probe, never as the table the points are joined to.
    expect(statement).toContain(
      "CROSS JOIN LATERAL ( SELECT max(r.ts) AS ts FROM bas_readings r WHERE r.point_id = p.point_id ) newest",
    );
    expect(statement.match(/bas_readings/g)).toHaveLength(1);
    expect(statement).not.toMatch(/FROM bas_readings r JOIN/);
    expect(statement).toContain("FROM bas_points p JOIN bas_stations st USING (station_id)");
    // No count of anything, and no reading-by-reading aggregate but the probe's.
    expect(statement).not.toMatch(/count\s*\(/i);
    expect(statement).not.toMatch(/\bsum\s*\(/i);

    // The total is the estimate for the whole table, or NULL - decided from
    // the selection, before the statement is built.
    expect(body).toContain("const wholeTable = siteIds === null && stationId === null;");
    expect(body).toContain(
      'const estimatedReadings = wholeTable ? tableRowEstimate("bas_readings") : Prisma.sql`NULL::float8`;',
    );
    expect(statement).toContain("${estimatedReadings} AS estimated_readings");

    // And nowhere in the read is there a count over the join the old
    // statement used. (Plausibility's own per-point lookups are in
    // plausibility-sql.ts and were not changed.)
    expect(body).not.toMatch(/count\(\*\)(?:::bigint)? AS total_readings/);
    expect(body).not.toMatch(/FROM bas_readings r JOIN bas_points/);
  });

  it("the estimate reads the catalog and no table of the platform's", async () => {
    const estimate = code(await read("lib/modules/bas/row-estimate.ts"));
    const sql = estimate.slice(estimate.indexOf("Prisma.sql`("), estimate.lastIndexOf("`"));

    // Every relation the fragment names after FROM or JOIN.
    const relations = [...sql.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/g)].map((match) => match[1]);
    expect([...new Set(relations)].sort()).toEqual(["pg_class", "pg_partition_tree"]);
    expect(sql).not.toContain("bas_");
    // The table is a bound parameter cast to regclass, never spliced text.
    expect(sql.match(/\$\{relation\}::regclass/g)).toHaveLength(2);
    expect(sql.match(/\$\{/g)).toHaveLength(2);
  });

  it("the response carries an estimate or null, and no exact total under any name", async () => {
    const types = await read("lib/modules/bas/types.ts");
    expect(types).toContain("readingsEstimate: number | null;");
    expect(types).not.toMatch(/\btotalReadings\b\s*:/);

    const screen = await read("app/(modules)/bas/collection-health.tsx");
    expect(screen).not.toContain("totals.totalReadings");
    expect(screen).toContain("totals.readingsEstimate !== null &&");
    expect(screen).toContain("qualifier={ESTIMATE_QUALIFIER}");
  });
});
