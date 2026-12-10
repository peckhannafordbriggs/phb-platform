import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

// Only the session is mocked. The guards, the wrappers, the services, the
// helper and PostgreSQL are the real ones.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));

import { auth } from "@/auth";
import type { Viewer } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { getHomeData } from "@/lib/home/service";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import {
  HOME_GAPS_LIST_LIMIT,
  countGapsDetectedSince,
  getNewestReadingAge,
} from "@/lib/modules/bas/home-reads";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
import { getCollectionHealth, getDashboard } from "@/lib/modules/bas/service";
import { BAS_ROUTE_TIMING_EVENT } from "@/lib/modules/bas/timed-read";
import { GET as collectionHealthRoute } from "@/app/api/modules/bas/collection-health/route";
import { GET as dashboardRoute } from "@/app/api/modules/bas/dashboard/route";
import { GET as pointExplorerRoute } from "@/app/api/modules/bas/point-explorer/route";
import { GET as pointReadingsRoute } from "@/app/api/modules/bas/point-readings/route";
import { createHealthFixture, expectBasTablesEmpty, type HealthFixture } from "./bas-fixture";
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
 * WHICH READ GETS WHICH LIMIT (the owner's rule, 2026-12-10).
 *
 *   A page a person opens on purpose and waits for: 20 seconds.
 *     Collection Health, Point Explorer, the readings table, Projects.
 *   A card on a landing page gives up early and fails soft: 5 seconds.
 *     Home's Building Automation card and Home's "new data gaps" line, and
 *     nothing else. (Projects had the card's limit for a few hours; the live
 *     read was then measured at 4.57 s, past the card's 4.5 s stop.)
 *
 * The limits themselves, the database-side stop and the timing line's fields
 * are tests/bas-health-read-timing.test.ts. That a slow Home read fails soft
 * is tests/bas-home-soft-failure.test.ts. This file is the assignment: each
 * read is OPENED with the limit the rule gives it - read off what the
 * transaction was opened with, so nothing here waits - and Home asks for its
 * two numbers and not for the Collection Health screen.
 */

const HOUR = 3_600_000;
const PAGE = { timeout: 20_000, maxWait: 2_000 };
const CARD = { timeout: 5_000, maxWait: 2_000 };

const authMock = vi.mocked(auth);

function signedInAs(entraOid: string) {
  authMock.mockResolvedValue({
    entraOid,
    issuedAt: Math.floor(Date.now() / 1000),
    user: {},
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  } as unknown as Session as never);
}

interface TimingLine {
  event: string;
  route: string;
  outcome: string;
  limitMs: number;
  sectionsMs: Record<string, number>;
}

let logged: string[] = [];

function timingLines(): TimingLine[] {
  return logged
    .filter((raw) => raw.includes(`"event":"${BAS_ROUTE_TIMING_EVENT}"`))
    .map((raw) => JSON.parse(raw) as TimingLine);
}

let fixture: HealthFixture;
let admin: Viewer;
let plain: Viewer;

async function employeeWithBas(entraOid: string, moduleAdmin: boolean): Promise<Viewer> {
  const employee = await createEmployee({ entraOid });
  await grantModule(employee.id, BAS_MODULE_KEY);
  if (moduleAdmin) await grantModuleAdmin(employee.id, BAS_MODULE_KEY);
  // Home builds "since you were last here" from the frozen anchor, and builds
  // no list at all without one.
  await testDb.employee.update({
    where: { id: employee.id },
    data: { previousActiveAt: new Date(Date.now() - 48 * HOUR), lastActiveAt: new Date(Date.now() - HOUR) },
  });
  return {
    id: employee.id,
    email: employee.email,
    firstName: employee.firstName,
    lastName: employee.lastName,
    profileCompleted: true,
    isPlatformAdmin: false,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  logged = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => {
    logged.push(String(line));
  });
  vi.spyOn(console, "error").mockImplementation((line: unknown) => {
    logged.push(String(line));
  });
  resetBasAvailabilityCache();

  await resetDb();
  await seedChangeOrdersModule();
  await seedBasModule();
  await expectBasTablesEmpty();
  fixture = await createHealthFixture();

  admin = await employeeWithBas("oid-limits-admin", true);
  plain = await employeeWithBas("oid-limits-plain", false);
  signedInAs("oid-limits-admin");
});

afterEach(async () => {
  await fixture.cleanup();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prisma.$disconnect();
  await disconnectDb();
});

/** What every interactive transaction opened during `run` was opened with. */
async function openedWith(run: () => Promise<unknown>): Promise<unknown[]> {
  const opened = vi.spyOn(prisma, "$transaction");
  await run();
  const options = opened.mock.calls
    .filter(([first]) => typeof first === "function")
    .map(([, second]) => second);
  opened.mockRestore();
  return options;
}

const url = (route: string, query = "") => new Request(`http://localhost${route}${query}`);

describe("a page a person opens and waits for: 20 seconds", () => {
  it("Collection Health", async () => {
    const route = "/api/modules/bas/collection-health";
    const options = await openedWith(async () => {
      expect((await collectionHealthRoute(url(route))).status).toBe(200);
    });

    expect(options).toEqual([PAGE]);
    expect(timingLines()).toHaveLength(1);
    expect(timingLines()[0]).toMatchObject({ route, outcome: "ok", limitMs: 20_000 });
  });

  it("Point Explorer", async () => {
    const route = "/api/modules/bas/point-explorer";
    const options = await openedWith(async () => {
      expect((await pointExplorerRoute(url(route, `?point=${fixture.sat}`))).status).toBe(200);
    });

    expect(options).toEqual([PAGE]);
    const lines = timingLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ route, outcome: "ok", limitMs: 20_000 });
    // Every statement of the read, in the order they run, for one line.
    expect(Object.keys(lines[0]!.sectionsMs)).toEqual([
      "begin",
      "now",
      "selection",
      "point_options",
      "range",
      "calendar",
      "value_kind",
      "series",
      "extent",
      "breaks",
      "recorded_gaps",
      "history",
      "data_gaps",
      "commit",
    ]);
  });

  it("Point Explorer with a second line: its sections are named too, and summed", async () => {
    const route = "/api/modules/bas/point-explorer";
    const response = await pointExplorerRoute(
      url(route, `?point=${fixture.sat}&compare=${fixture.satSp}`),
    );
    expect(response.status).toBe(200);

    const sections = Object.keys(timingLines()[0]!.sectionsMs);
    expect(sections).toContain("compare_points");
    expect(sections).toContain("compare_series");
    // Two lines' value kinds are one name on the line, not two.
    expect(sections.filter((name) => name === "value_kind")).toHaveLength(1);
  });

  it("Point Explorer refusing a point says so on the line, and where", async () => {
    const route = "/api/modules/bas/point-explorer";
    const response = await pointExplorerRoute(url(route, "?point=987654321"));
    expect(response.status).toBe(404);

    expect(timingLines()).toHaveLength(1);
    expect(timingLines()[0]).toMatchObject({ route, outcome: "refused", limitMs: 20_000 });
  });

  it("the readings table", async () => {
    const route = "/api/modules/bas/point-readings";
    const from = new Date(Date.now() - 7 * 24 * HOUR).toISOString();
    const to = new Date().toISOString();
    const options = await openedWith(async () => {
      const response = await pointReadingsRoute(
        url(route, `?point=${fixture.sat}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
      );
      expect(response.status).toBe(200);
    });

    expect(options).toEqual([PAGE]);
    const lines = timingLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ route, outcome: "ok", limitMs: 20_000 });
    expect(Object.keys(lines[0]!.sectionsMs)).toEqual([
      "begin",
      "point",
      "value_kind",
      "count",
      "rows",
      "commit",
    ]);
  });

  it("Projects: the tab a person opens the module on", async () => {
    const route = "/api/modules/bas/dashboard";
    const options = await openedWith(async () => {
      expect((await dashboardRoute()).status).toBe(200);
    });

    expect(options).toEqual([PAGE]);
    const lines = timingLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ route, outcome: "ok", limitMs: 20_000 });
    expect(Object.keys(lines[0]!.sectionsMs)).toEqual([
      "begin",
      "now",
      "cards",
      "project_count",
      "commit",
    ]);
  });
});

describe("a card on a landing page: 5 seconds", () => {
  it("Home, for a module admin: the card's read and the gaps line's read", async () => {
    const options = await openedWith(() => getHomeData(admin));

    // Two reads, each a card's. Neither is a page's.
    expect(options).toEqual([CARD, CARD]);

    const lines = timingLines().sort((a, b) => a.route.localeCompare(b.route));
    expect(lines.map((line) => line.route)).toEqual(["home:bas-card", "home:new-gaps"]);
    for (const line of lines) expect(line).toMatchObject({ outcome: "ok", limitMs: 5_000 });

    // ONE STATEMENT EACH. Not the sixteen of the Collection Health screen:
    // until 2026-12-10 Home ran that whole read twice per page load.
    expect(Object.keys(lines[0]!.sectionsMs)).toEqual(["begin", "newest_reading", "commit"]);
    expect(Object.keys(lines[1]!.sectionsMs)).toEqual(["begin", "new_gaps", "commit"]);
  });

  it("Home, for everyone else: the card's read alone", async () => {
    const options = await openedWith(() => getHomeData(plain));

    expect(options).toEqual([CARD]);
    expect(timingLines().map((line) => line.route)).toEqual(["home:bas-card"]);
  });
});

describe("Home's two numbers are the ones it showed before", () => {
  it("the newest reading's age is Collection Health's tile", async () => {
    const health = await getCollectionHealth(admin, {});
    const age = await getNewestReadingAge(admin, { route: "test:age" });

    expect(health.totals.minutesSinceNewestReading).not.toBeNull();
    expect(age).not.toBeNull();
    // Two transactions, so two now()s a few milliseconds apart: equal to
    // within three seconds, on a fixture whose reading is minutes old.
    expect(Math.abs(age! - health.totals.minutesSinceNewestReading!)).toBeLessThan(0.05);
  });

  it("is null, not zero, when there is no reading at all", async () => {
    await testDb.basReading.deleteMany({});

    expect((await getCollectionHealth(admin, {})).totals.minutesSinceNewestReading).toBeNull();
    expect(await getNewestReadingAge(admin, { route: "test:age" })).toBeNull();
  });

  it("the gap count is the count over Collection Health's list, by the same comparison", async () => {
    const now = Date.now();
    const since = new Date(now - 48 * HOUR);
    const fresh = async () =>
      (await getCollectionHealth(admin, {})).dataGaps.filter(
        (gap) => new Date(gap.detectedAt).getTime() > since.getTime(),
      ).length;
    // The fixture records gaps of its own; count from where it starts.
    const before = await fresh();
    await testDb.basDataGap.createMany({
      data: [
        // Detected after `since`: counted, however long ago it happened.
        { pointId: fixture.sat, gapStart: new Date(now - 900 * HOUR), gapEnd: new Date(now - 890 * HOUR), detectedAt: new Date(now - HOUR), cause: "collector_down" },
        { pointId: fixture.satSp, gapStart: new Date(now - 30 * HOUR), gapEnd: new Date(now - 26 * HOUR), detectedAt: new Date(now - 2 * HOUR), cause: "collector_down" },
        // Detected before it: not news.
        { pointId: fixture.fanCmd, gapStart: new Date(now - 80 * HOUR), gapEnd: new Date(now - 70 * HOUR), detectedAt: new Date(now - 60 * HOUR), cause: "collector_down" },
      ],
    });

    const listed = await fresh();

    expect(listed).toBe(before + 2);
    expect(await countGapsDetectedSince(admin, since, { route: "test:gaps" })).toBe(listed);
  });

  it("keeps that list's cap of 100, so the line says what it said before", async () => {
    const now = Date.now();
    const since = new Date(now - 48 * HOUR);
    // 110 gaps, every one detected an hour ago. Collection Health lists the
    // newest 100 by start; the ten that started longest ago are not on it.
    await testDb.basDataGap.deleteMany({});
    await testDb.basDataGap.createMany({
      data: Array.from({ length: 110 }, (_, i) => ({
        pointId: fixture.sat,
        gapStart: new Date(now - (200 + i) * HOUR),
        gapEnd: new Date(now - (200 + i) * HOUR + 600_000),
        detectedAt: new Date(now - HOUR),
        cause: "collector_down",
      })),
    });

    const listed = (await getCollectionHealth(admin, {})).dataGaps.filter(
      (gap) => new Date(gap.detectedAt).getTime() > since.getTime(),
    ).length;

    expect(HOME_GAPS_LIST_LIMIT).toBe(100);
    expect(listed).toBe(100);
    expect(await countGapsDetectedSince(admin, since, { route: "test:gaps" })).toBe(100);
  });
});

describe("Projects: each project's newest reading is the one the old statement gave", () => {
  const P = "ZZLIMITS_";

  afterEach(async () => {
    await testDb.basPoint.deleteMany({ where: { niagaraHistoryName: { startsWith: P } } });
    await testDb.basStation.deleteMany({ where: { niagaraStationName: { startsWith: P } } });
    await testDb.basSite.deleteMany({ where: { name: { startsWith: P } } });
    await testDb.basProject.deleteMany({ where: { name: { startsWith: P } } });
    await testDb.basOrg.deleteMany({ where: { name: { startsWith: P } } });
  });

  /**
   * THE OLD STATEMENT'S ANSWER, per project: max(ts) over the join to
   * bas_readings, exactly as getDashboard computed it until 2026-12-10, as
   * the instant itself (epoch milliseconds, microseconds kept).
   */
  const oldNewestByProject = async (): Promise<Map<string, number | null>> => {
    const rows = await testDb.$queryRaw<Array<{ project_id: bigint; newest_ms: number | null }>>`
      SELECT pr.project_id,
        (SELECT (EXTRACT(EPOCH FROM max(r.ts)) * 1000.0)::float8
           FROM bas_readings r
           JOIN bas_points rp USING (point_id)
           JOIN bas_stations rst USING (station_id)
           JOIN bas_sites rs ON rs.site_id = rst.site_id
          WHERE rs.project_id = pr.project_id) AS newest_ms
      FROM bas_projects pr
    `;
    return new Map(rows.map((row) => [row.project_id.toString(), row.newest_ms]));
  };

  it("across projects in every state: several buildings, an uncollected point holding the newest, a hidden point, no readings, no points, no buildings", async () => {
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
          ts: new Date(now - minutes * 60_000 - 137 * (i + 1)),
          valueNum: 70 + i,
        })),
      });

    // TWO BUILDINGS, and the newest reading is on a point that is NOT
    // COLLECTED any more: the old statement counted it, so this one must.
    const wide = await project("Wide");
    const wideNorth = await station((await site(wide.projectId, "WideNorth")).siteId, "WideNorthJACE");
    const wideSouth = await station((await site(wide.projectId, "WideSouth")).siteId, "WideSouthJACE");
    await readings(await point(wideNorth.stationId, "WideA"), [600, 240, 95]);
    await readings(await point(wideSouth.stationId, "WideB"), [900, 300]);
    await readings(
      await point(wideSouth.stationId, "WideGone", { isActive: false, inactiveReason: "manual" }),
      [50, 42],
    );

    // The newest reading is on a HIDDEN point: hidden is still collected.
    const hidden = await project("Hidden");
    const hiddenStation = await station((await site(hidden.projectId, "HiddenSite")).siteId, "HiddenJACE");
    await readings(await point(hiddenStation.stationId, "HiddenShown"), [3000, 2000]);
    await readings(await point(hiddenStation.stationId, "HiddenHidden", { isVisible: false }), [1500, 17]);

    // Points, and not one reading: NULL, not zero and not somebody else's.
    const silent = await project("Silent");
    const silentStation = await station((await site(silent.projectId, "SilentSite")).siteId, "SilentJACE");
    await point(silentStation.stationId, "SilentA");
    await point(silentStation.stationId, "SilentB");

    // A JACE with nothing discovered, and a project with no building.
    const bare = await project("Bare");
    await station((await site(bare.projectId, "BareSite")).siteId, "BareJACE");
    const empty = await project("Empty");

    const old = await oldNewestByProject();
    const dashboard = await getDashboard(admin);
    const observedAt = Date.parse(dashboard.observedAt);

    // Every project the old statement saw has a card, and no other.
    expect(dashboard.projects.map((card) => card.projectId).sort()).toEqual([...old.keys()].sort());
    expect(dashboard.projectsInDatabase).toBe(old.size);

    // EACH PROJECT'S AGE IS now() LESS THE OLD STATEMENT'S NEWEST READING.
    // `observedAt` is that now() to the millisecond, so the instant the card's
    // age stands for is held to the old answer within 2 ms - against readings
    // that are minutes, hours and days apart from each other.
    let compared = 0;
    for (const card of dashboard.projects) {
      const oldNewest = old.get(card.projectId)!;
      if (card.newestReading === null) continue; // no collected point: no age shown, then or now
      if (oldNewest === null) {
        expect(card.newestReading.minutesAgo, card.name).toBeNull();
      } else {
        expect(card.newestReading.minutesAgo, card.name).not.toBeNull();
        const newest = observedAt - card.newestReading.minutesAgo! * 60_000;
        expect(Math.abs(newest - oldNewest), card.name).toBeLessThan(2);
      }
      compared += 1;
    }

    // And the cases above are the ones that were compared, by name.
    const card = (id: bigint) => dashboard.projects.find((c) => c.projectId === id.toString())!;
    const ageOf = (id: bigint) => card(id).newestReading?.minutesAgo ?? null;
    expect(ageOf(wide.projectId)).toBeGreaterThan(42);
    expect(ageOf(wide.projectId)).toBeLessThan(42.1); // the uncollected point's, not WideA's 95
    expect(ageOf(hidden.projectId)).toBeGreaterThan(17);
    expect(ageOf(hidden.projectId)).toBeLessThan(17.1); // the hidden point's
    expect(card(silent.projectId).newestReading).toEqual({ minutesAgo: null });
    expect(card(bare.projectId).newestReading).toBeNull();
    expect(card(empty.projectId).newestReading).toBeNull();
    // The health fixture's own project is among them, with its real reading.
    expect(compared).toBeGreaterThanOrEqual(4);
  });
});

describe("the source", () => {
  const read = async (file: string) =>
    (await readFile(path.join(process.cwd(), file), "utf8")).replace(/\r\n/g, "\n");

  /**
   * Everything that touches the database inside a read takes `tx`: a raw
   * query, or a helper that runs its own. Each such use must sit directly
   * behind `section("name", () =>`, so a statement added outside one - which
   * production could not time, and PostgreSQL would not stop - fails here.
   */
  function expectEveryStatementInASection(body: string, helpers: string[], statements: number) {
    const call = `tx\\.\\$queryRaw|\\b(?:${helpers.join("|")})\\(tx`;
    const uses = body.match(new RegExp(call, "g")) ?? [];
    const timed = body.match(new RegExp(`section\\("[a-z_]+", \\(\\) =>\\s*(?:${call})`, "g")) ?? [];

    expect(body).toContain("await timedRead(");
    expect(body).not.toContain("prisma.$transaction");
    expect(uses.length).toBe(statements);
    expect(timed.length).toBe(uses.length);
    // + the callback's own parameter. Nothing else may hold `tx`.
    expect(body.match(/\btx\b/g)?.length).toBe(uses.length + 1);
  }

  const slice = (source: string, from: string, to: string) => {
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    return source.slice(start, end);
  };

  it("Point Explorer runs every statement inside a section, on a page's limit", async () => {
    const body = slice(
      await read("lib/modules/bas/service.ts"),
      "export async function getPointExplorer(",
      "const intervalS = result.selectedPoint",
    );
    expectEveryStatementInASection(
      body,
      ["resolveSelection", "loadHiddenDuplicate", "resolveValueKind", "loadSeries", "breaksOver"],
      18,
    );
    expect(body).toContain("limit: BAS_PAGE_READ_LIMIT");
  });

  it("the readings table does, on a page's limit", async () => {
    const body = slice(
      await read("lib/modules/bas/readings.ts"),
      "export async function getPointReadings(",
      'logger.info("bas.point_readings"',
    );
    expectEveryStatementInASection(body, ["loadPoint", "resolveValueKind"], 4);
    expect(body).toContain("limit: BAS_PAGE_READ_LIMIT");
  });

  it("Projects does, on a page's limit, and asks each point for its newest reading", async () => {
    const body = slice(
      await read("lib/modules/bas/service.ts"),
      "export async function getDashboard(",
      "const dashboard: BasDashboard",
    );
    expectEveryStatementInASection(body, [], 3);
    expect(body).toContain("limit: BAS_PAGE_READ_LIMIT");
    expect(body).not.toContain("BAS_CARD_READ_LIMIT");

    // The lookup, not the scan: bas_readings is reached only inside the
    // per-point probe, never as the table the points are joined to.
    const sql = body.replace(/\s+/g, " ");
    expect(sql).toContain(
      "CROSS JOIN LATERAL ( SELECT max(r.ts) AS ts FROM bas_readings r WHERE r.point_id = rp.point_id ) newest",
    );
    expect(sql.match(/bas_readings/g)).toHaveLength(1);
    expect(sql).not.toMatch(/FROM bas_readings r JOIN/);
  });

  it("only Home's two reads use the card's limit, anywhere in the application", async () => {
    const users: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(path.join(process.cwd(), dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
          if (entry.name !== "generated" && entry.name !== "node_modules") await walk(rel);
        } else if (/\.(ts|tsx)$/.test(entry.name) && (await read(rel)).includes("BAS_CARD_READ_LIMIT")) {
          users.push(rel);
        }
      }
    };
    for (const root of ["lib", "app", "scripts", "components"]) await walk(root);

    // Where it is defined, and the one file that uses it.
    expect(users.sort()).toEqual(["lib/modules/bas/home-reads.ts", "lib/modules/bas/timed-read.ts"]);
  });

  it("Home's two reads are a card's, and Home does not import the Collection Health read", async () => {
    const reads = await read("lib/modules/bas/home-reads.ts");
    expect(reads.match(/limit: BAS_CARD_READ_LIMIT/g)).toHaveLength(2);
    expect(reads).not.toContain("BAS_PAGE_READ_LIMIT");
    expect(reads).not.toContain("getCollectionHealth(");

    const home = await read("lib/home/service.ts");
    expect(home).not.toMatch(/import[^;]*getCollectionHealth[^;]*;/);
    expect(home).not.toContain("getCollectionHealth(");
  });

  it("Collection Health itself is on a page's limit", async () => {
    const body = slice(
      await read("lib/modules/bas/service.ts"),
      "export async function getCollectionHealth(",
      "const riskCounts: Record<RollRisk, number>",
    );
    expect(body).toContain("limit: BAS_PAGE_READ_LIMIT");
    expect(body).not.toContain("BAS_CARD_READ_LIMIT");
  });
});
