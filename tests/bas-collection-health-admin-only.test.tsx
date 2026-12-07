import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Only the session is mocked. The guards, the service, its SQL, the routes,
// the pages and the components are the real ones.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

// The shell and the explorer read the address bar; the pages call the REAL
// notFound(), which is why this is a partial mock and not a replacement.
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => "/bas",
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
}));

import { auth } from "@/auth";
import type { Viewer } from "@/lib/authz";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
import {
  getCollectionHealth,
  getDashboard,
  getPointExplorer,
  narrowDashboard,
} from "@/lib/modules/bas/service";
import type {
  BasDashboard,
  DashboardPayload,
  DashboardProject,
  NarrowBasDashboard,
  NarrowDashboardProject,
} from "@/lib/modules/bas/types";
import { basFigure, newestReadingStatus } from "@/lib/home/bas-figure";
import { BasShell } from "@/app/(modules)/bas/bas-shell";
import { CollectionHealth } from "@/app/(modules)/bas/collection-health";
import { Dashboard, DashboardCards } from "@/app/(modules)/bas/dashboard";
import {
  NO_READINGS_NEXT_STEP,
  PointExplorer,
  TrendPanel,
} from "@/app/(modules)/bas/point-explorer";
import { BAS_TABS, visibleBasTabs } from "@/app/(modules)/bas/tabs";
import { GET as collectionHealthRoute } from "@/app/api/modules/bas/collection-health/route";
import { GET as dashboardRoute } from "@/app/api/modules/bas/dashboard/route";
import { GET as settingsRoute } from "@/app/api/modules/bas/settings/route";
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
 * Collection Health is for BAS module admins only (2026-12-07).
 *
 * It is an operator's screen: collector runs, roll horizons, vanished points.
 * The people who can act on any of it are the module admins, and it alarmed
 * everyone else. So the tab, the page and the one route behind it take the
 * check that already gates Settings - the grant's `is_module_admin` flag,
 * `requireModuleAdmin` - and nothing new was made: no permission, no role, no
 * table, no migration.
 *
 * What is held here, in the order the change was specified:
 *
 *   1. THE TAB is not offered to a BAS user without the flag.
 *   2. THE PAGE answers that user exactly as /bas/settings does: a bare 404.
 *   3. THE ROUTE behind the page refuses that user on the server, before it
 *      reads the query string - and it is the only route behind the page.
 *   4. PROJECTS still loads for that user, and its RESPONSE carries no
 *      at-risk figure of any kind: the narrowing is the server's, so there is
 *      nothing in the browser for the page to hide.
 *   5. AN ADMIN'S VIEW of Projects and of Collection Health is what it was.
 *   6. THE ONE SENTENCE that sent a reader to Collection Health sends a
 *      non-admin to a module admin instead, and the admin's is unchanged.
 *
 * The at-risk rule itself - one predicate on every surface, hidden points
 * counted - is tests/bas-at-risk-predicate.test.ts, unchanged.
 *
 * MUTATION RECORD (2026-12-07). Fourteen changes, each made to the source,
 * the tests run, and the file restored byte for byte. All fourteen were
 * caught; the number is how many tests of THIS file failed, with any other
 * file that failed beside it:
 *
 *   1. `adminOnly` removed from the Collection Health tab            2  (+ bas-tab-bar 1, bas-tabs 1)
 *   2. /bas/health back on `requireModuleAccess`                     3  (+ bas-module 1)
 *   3. the route back on `withBas`                                   4
 *   4. the Projects route serving the full cards to everyone         5
 *   5. the Projects route's admin check inverted                     6  (+ bas-dashboard 1)
 *   6. `narrowDashboard` spreading the full card                     4
 *   7. `narrowDashboard` keeping `pointsAtRisk` beside the age       3
 *   8. `narrowDashboard` giving a reading to a project with no point 2
 *   9. the card inventing "No points at risk" for a narrow payload   2
 *  10. the card not drawing the newest reading's age                 3
 *  11. the two sentences swapped                                     3
 *  12. everyone reading the admin's sentence                         2
 *  13. the explorer page no longer passing the flag                  1
 *  14. a new "See Collection Health" on the Projects cards           1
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

function signedOut() {
  authMock.mockResolvedValue(null as never);
}

/** What notFound() throws - see tests/bas-module.test.ts, where it was verified by running it. */
const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";

async function digestOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return (error as { digest?: unknown }).digest;
  }
  return "rendered";
}

const PREFIX = "ZZCHA_";
const HOUR = 3_600_000;

const PLAIN = "oid-cha-plain";
const ADMIN = "oid-cha-admin";
const NO_GRANT = "oid-cha-nogrant";

interface Fixture {
  liberty: bigint;
  libertyNorthSite: bigint;
  /** A collected point with no readings at all: an empty chart on any range. */
  overduePoint: bigint;
}

let plain: Viewer;
let admin: Viewer;
let fx: Fixture;

/**
 * Two projects with something to say and two without:
 *
 *   Liberty      two buildings, two JACEs, three points: one healthy with a
 *                reading five minutes old, one at risk with NO readings, one
 *                hidden and lost. Two at risk; the hidden one is one of them.
 *   Pointless    one building, one JACE, nothing discovered.
 *   Stationless  one building, no JACE.
 *   Empty        no buildings.
 *
 * Risk states come from moving time, as in tests/bas-dashboard.test.tsx:
 * capacity 500 x 900 s is a 125 h horizon.
 */
async function seed(): Promise<Fixture> {
  const org = await testDb.basOrg.create({ data: { name: `${PREFIX}ORG` } });
  const project = (name: string) =>
    testDb.basProject.create({ data: { orgId: org.orgId, name: `${PREFIX}${name}` } });

  const liberty = await project("Liberty Center");
  const pointless = await project("Pointless");
  const stationless = await project("Stationless");
  await project("Empty");

  const site = (projectId: bigint, name: string) =>
    testDb.basSite.create({
      data: { orgId: org.orgId, projectId, name: `${PREFIX}${name}`, timezone: "America/New_York" },
    });
  const station = (siteId: bigint, name: string) =>
    testDb.basStation.create({
      data: { siteId, niagaraStationName: `${PREFIX}${name}`, connectionMode: "direct" },
    });

  const north = await site(liberty.projectId, "North");
  const south = await site(liberty.projectId, "South");
  const northStation = await station(north.siteId, "NorthJACE");
  const southStation = await station(south.siteId, "SouthJACE");
  const quiet = await site(pointless.projectId, "Quiet");
  await station(quiet.siteId, "QuietJACE");
  await site(stationless.projectId, "Lonely");

  const now = Date.now();
  const point = async (stationId: bigint, name: string, agoMs: number, visible = true) => {
    const row = await testDb.basPoint.create({
      data: {
        stationId,
        niagaraHistoryName: `${PREFIX}${name}`,
        dataType: "real",
        capacity: 500,
        collectionIntervalS: 900,
        fullPolicy: "roll",
        isVisible: visible,
        checkpoint: {
          create: {
            lastRecordTs: new Date(now - agoMs),
            lastRunAt: new Date(now - agoMs),
            lastStatus: "ok",
          },
        },
      },
    });
    return row.pointId;
  };

  const healthy = await point(northStation.stationId, "Healthy", 5 * 60_000);
  const overdue = await point(northStation.stationId, "Overdue", 100 * HOUR);
  await point(southStation.stationId, "LostHidden", 200 * HOUR, false);

  await testDb.basReading.createMany({
    data: [
      { pointId: healthy, ts: new Date(now - 65 * 60_000), valueNum: 70.1 },
      { pointId: healthy, ts: new Date(now - 5 * 60_000), valueNum: 70.4 },
    ],
  });

  return { liberty: liberty.projectId, libertyNorthSite: north.siteId, overduePoint: overdue };
}

async function drop(): Promise<void> {
  await testDb.basPoint.deleteMany({ where: { niagaraHistoryName: { startsWith: PREFIX } } });
  await testDb.basStation.deleteMany({ where: { niagaraStationName: { startsWith: PREFIX } } });
  await testDb.basSite.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await testDb.basProject.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await testDb.basOrg.deleteMany({ where: { name: { startsWith: PREFIX } } });
}

async function viewerFor(entraOid: string, options: { grant: boolean; admin: boolean }): Promise<Viewer> {
  const employee = await createEmployee({ entraOid });
  if (options.grant) await grantModule(employee.id, BAS_MODULE_KEY);
  if (options.admin) await grantModuleAdmin(employee.id, BAS_MODULE_KEY);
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
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetBasAvailabilityCache();
  await drop();
  await resetDb();
  await seedChangeOrdersModule();
  await seedBasModule();
  fx = await seed();

  // The two readers this file is about: the same grant, one flag apart.
  plain = await viewerFor(PLAIN, { grant: true, admin: false });
  admin = await viewerFor(ADMIN, { grant: true, admin: true });
  await viewerFor(NO_GRANT, { grant: false, admin: false });
  signedInAs(PLAIN);
});

afterEach(async () => {
  await drop();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await disconnectDb();
});

const healthRequest = (query = "") =>
  new Request(`http://localhost/api/modules/bas/collection-health${query}`);
const settingsRequest = () => new Request("http://localhost/api/modules/bas/settings");

const byName = <T extends { name: string }>(projects: T[], name: string): T => {
  const found = projects.find((p) => p.name === `${PREFIX}${name}`);
  if (found === undefined) throw new Error(`no project named ${name} in the payload`);
  return found;
};

const repo = (...parts: string[]) => path.join(process.cwd(), ...parts);

/** Source with comments removed, so a rule about what the code SAYS is not met by a comment. */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

async function filesUnder(dir: string, match: RegExp): Promise<string[]> {
  const found: string[] = [];
  async function walk(current: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (match.test(entry.name)) found.push(full);
    }
  }
  await walk(dir);
  return found.sort();
}

const relative = (file: string) => path.relative(process.cwd(), file).split(path.sep).join("/");

// =============================================================================
// 1. The tab
// =============================================================================

describe("1. the Collection Health tab is offered to module admins only", () => {
  const Shell = BasShell as unknown as (props: {
    blurb: string;
    canAdminister?: boolean;
  }) => React.ReactNode;
  const shell = (canAdminister?: boolean) =>
    renderToStaticMarkup(
      createElement(Shell, canAdminister === undefined ? { blurb: "" } : { blurb: "", canAdminister }, "body"),
    );
  const tabsIn = (html: string): string[] => {
    const nav = /<nav[^>]*aria-label="Building Automation sections"[\s\S]*?<\/nav>/.exec(html);
    if (nav === null) throw new Error("no tab bar in the rendered output");
    return [...nav[0].matchAll(/<a[^>]*>([^<]+)<\/a>/g)].map((m) => m[1]!.trim());
  };

  it("is not in the list a non-admin is offered, and is in an admin's, in the place it had", () => {
    expect(visibleBasTabs(false).map((t) => t.href)).toEqual([
      "/bas",
      "/bas/points",
      "/bas/analyze",
      "/bas/reports",
    ]);
    expect(visibleBasTabs(true).map((t) => t.href)).toEqual([
      "/bas",
      "/bas/points",
      "/bas/analyze",
      "/bas/reports",
      "/bas/health",
      "/bas/settings",
    ]);
    // By the flag Settings carries, not by a second mechanism.
    const gated = BAS_TABS.filter((t) => t.adminOnly === true).map((t) => t.label);
    expect(gated).toEqual(["Collection Health", "Settings"]);
  });

  it("is not in a non-admin's rendered bar: neither the label nor the address", () => {
    const html = shell(false);
    expect(tabsIn(html)).toEqual(["Projects", "Point Explorer", "Analyze", "Reports"]);
    // The address too, or the page is discoverable by reading the source.
    expect(html).not.toContain("Collection Health");
    expect(html).not.toContain("/bas/health");
    // And a page that forgets the flag altogether errs the same way.
    expect(shell()).not.toContain("/bas/health");
  });

  it("is in an admin's rendered bar exactly as before", () => {
    const html = shell(true);
    expect(tabsIn(html)).toEqual([
      "Projects",
      "Point Explorer",
      "Analyze",
      "Reports",
      "Collection Health",
      "Settings",
    ]);
    expect(html).toContain('href="/bas/health"');
  });

  it("the pages hand the shell the flag from the grant row: false for a plain user, true for an admin", async () => {
    type Shelled = ReactElement<{ canAdminister?: boolean }>;
    const pages = [
      () => import("@/app/(modules)/bas/page"),
      () => import("@/app/(modules)/bas/points/page"),
    ];
    for (const load of pages) {
      const Page = (await load()).default;
      signedInAs(PLAIN);
      expect(((await Page()) as Shelled).props.canAdminister).toBe(false);
      signedInAs(ADMIN);
      expect(((await Page()) as Shelled).props.canAdminister).toBe(true);
    }
  });
});

// =============================================================================
// 2. The page
// =============================================================================

describe("2. /bas/health answers a non-admin as /bas/settings does", () => {
  const healthPage = async () => (await import("@/app/(modules)/bas/health/page")).default;
  const settingsPage = async () => (await import("@/app/(modules)/bas/settings/page")).default;

  it("404s for a BAS user without the module-admin flag", async () => {
    signedInAs(PLAIN);
    const Page = await healthPage();
    expect(await digestOf(() => Page())).toBe(NOT_FOUND_DIGEST);
  });

  it("gives that user the SAME result as /bas/settings, and the same to a stranger and to nobody", async () => {
    const Health = await healthPage();
    const Settings = await settingsPage();

    for (const who of [PLAIN, NO_GRANT]) {
      signedInAs(who);
      const onSettings = await digestOf(() => Settings());
      expect(onSettings, `${who} on /bas/settings`).toBe(NOT_FOUND_DIGEST);
      expect(await digestOf(() => Health()), `${who} on /bas/health`).toBe(onSettings);
    }

    signedOut();
    const onSettings = await digestOf(() => Settings());
    expect(onSettings).toBe(NOT_FOUND_DIGEST);
    expect(await digestOf(() => Health())).toBe(onSettings);
  });

  it("404s for an admin too when the module row is hidden", async () => {
    await testDb.module.update({ where: { key: BAS_MODULE_KEY }, data: { status: "hidden" } });
    signedInAs(ADMIN);
    const Page = await healthPage();
    expect(await digestOf(() => Page())).toBe(NOT_FOUND_DIGEST);
  });

  it("renders Collection Health inside the shell for a module admin, unchanged", async () => {
    signedInAs(ADMIN);
    const Page = await healthPage();
    const element = (await Page()) as ReactElement<{
      canAdminister?: boolean;
      children: ReactElement<{ canAdminister?: boolean }>;
    }>;

    expect(element.type).toBe(BasShell);
    expect(element.props.canAdminister).toBe(true);
    expect(element.props.children.type).toBe(CollectionHealth);
    expect(element.props.children.props.canAdminister).toBe(true);
  });

  it("uses the Settings guard itself, not a check of its own", async () => {
    const health = withoutComments(await readFile(repo("app/(modules)/bas/health/page.tsx"), "utf8"));
    const settings = withoutComments(await readFile(repo("app/(modules)/bas/settings/page.tsx"), "utf8"));

    for (const source of [health, settings]) {
      expect(source).toContain("requireModuleAdmin(BAS_MODULE_KEY)");
      expect(source).toContain("if (!access.ok) notFound();");
      expect(source).not.toContain("requireModuleAccess");
    }
  });
});

// =============================================================================
// 3. The route behind the page
// =============================================================================

describe("3. every API route behind Collection Health refuses a non-admin on the server", () => {
  it("there is exactly one: the screen makes one request, and one route serves the screen's data", async () => {
    // What the screen fetches.
    const screen = withoutComments(
      await readFile(repo("app/(modules)/bas/collection-health.tsx"), "utf8"),
    );
    const fetchers = new Set([...screen.matchAll(/\bfetch[A-Z]\w*(?=\()/g)].map((m) => m[0]));
    expect([...fetchers]).toEqual(["fetchCollectionHealth"]);
    expect(screen).not.toMatch(/\bfetch\(/);

    // Where that request goes.
    const client = await readFile(repo("app/(modules)/bas/health-client.ts"), "utf8");
    const helper = /export async function fetchCollectionHealth\([\s\S]*?\n}\n/.exec(
      client.replace(/\r\n/g, "\n"),
    );
    expect(helper).not.toBeNull();
    expect(helper![0]).toContain("`${BASE}/collection-health");
    expect([...helper![0].matchAll(/\$\{BASE\}\/[a-z-]+/g)].map((m) => m[0])).toEqual([
      "${BASE}/collection-health",
    ]);

    // Which routes hand the whole screen to a browser.
    const routes = await filesUnder(repo("app/api/modules/bas"), /^route\.ts$/);
    const serving: string[] = [];
    for (const file of routes) {
      if (withoutComments(await readFile(file, "utf8")).includes("getCollectionHealth")) {
        serving.push(relative(file));
      }
    }
    expect(serving).toEqual(["app/api/modules/bas/collection-health/route.ts"]);
  });

  it("that route is wrapped by the Settings guard and by nothing weaker", async () => {
    const source = withoutComments(
      await readFile(repo("app/api/modules/bas/collection-health/route.ts"), "utf8"),
    );
    expect(source).toContain("return withBasSettings(");
    expect(source).not.toMatch(/\bwithBas\(/);
    expect(source).not.toContain("requireModuleAccess");
  });

  it("no screen a non-admin can open calls it", async () => {
    const files = await filesUnder(repo("app/(modules)/bas"), /\.(ts|tsx)$/);
    const callers: string[] = [];
    for (const file of files) {
      const source = withoutComments(await readFile(file, "utf8"));
      if (/\bfetchCollectionHealth\(/.test(source) && !relative(file).endsWith("/health-client.ts")) {
        callers.push(relative(file));
      }
    }
    // The admins' screen, and nothing else.
    expect(callers).toEqual(["app/(modules)/bas/collection-health.tsx"]);
  });

  it("answers a BAS user without the module-admin flag 404, whatever they ask for", async () => {
    signedInAs(PLAIN);
    const queries = [
      "",
      "?days=30",
      `?project=${fx.liberty}`,
      `?site=${fx.libertyNorthSite}`,
      // An admin is answered 422 for this one. A non-admin is refused before
      // the query string is read, so the answer does not depend on it.
      "?days=400",
      "?days=lots",
    ];
    for (const query of queries) {
      const response = await collectionHealthRoute(healthRequest(query));
      expect(response.status, `collection-health${query}`).toBe(404);
    }
  });

  it("tells that user nothing: the refusal is the one a stranger gets, and the one Settings gives", async () => {
    signedInAs(PLAIN);
    const refused = await collectionHealthRoute(healthRequest(`?project=${fx.liberty}`));
    const body = await refused.text();

    for (const leak of ["bas", "niagara", "point", "collector", "roll", "risk", PREFIX.toLowerCase()]) {
      expect(body.toLowerCase(), `the refusal must not mention "${leak}"`).not.toContain(leak);
    }
    expect(JSON.parse(body)).not.toHaveProperty("data");

    // The same bytes Settings answers the same person with.
    const onSettings = await settingsRoute(settingsRequest());
    expect(onSettings.status).toBe(404);
    expect(body).toBe(await onSettings.text());

    // And the same bytes somebody with no grant at all gets here.
    signedInAs(NO_GRANT);
    const stranger = await collectionHealthRoute(healthRequest());
    expect(stranger.status).toBe(404);
    expect(await stranger.text()).toBe(body);
  });

  it("is still 401 with no session", async () => {
    signedOut();
    expect((await collectionHealthRoute(healthRequest())).status).toBe(401);
  });

  it("answers a module admin with the whole screen, as before", async () => {
    signedInAs(ADMIN);
    const response = await collectionHealthRoute(healthRequest(`?project=${fx.liberty}`));
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      data: { totals: { activePoints: number; pointsAtRisk: number; hiddenPointsAtRisk: number } };
    };
    const service = await getCollectionHealth(admin, { projectId: fx.liberty });
    expect(body.data.totals.activePoints).toBe(3);
    expect(body.data.totals.pointsAtRisk).toBe(2);
    expect(body.data.totals.pointsAtRisk).toBe(service.totals.pointsAtRisk);
    // Hidden points still counted, for the reader who is shown the figure.
    expect(body.data.totals.hiddenPointsAtRisk).toBe(1);

    // And an admin is still told when they ask for something it does not serve.
    expect((await collectionHealthRoute(healthRequest("?days=400"))).status).toBe(422);
  });
});

// =============================================================================
// 4. Projects, for a non-admin
// =============================================================================

/** Every word a risk figure could travel under. None may be in a non-admin's response. */
const AT_RISK_WORDS =
  /health|atRisk|at_risk|risk|pointsHistoryUnknown|historyUnknown|activePoints|data_lost|short_horizon|buffer_not_full|roll_horizon|never_collected|hidden/i;

describe("4. Projects still works for a non-admin, on a narrower response", () => {
  it("the page loads: the Projects tab inside the shell, with no admin flag", async () => {
    signedInAs(PLAIN);
    const Page = (await import("@/app/(modules)/bas/page")).default;
    const element = (await Page()) as ReactElement<{
      canAdminister?: boolean;
      children: ReactElement<{ canAdminister?: boolean }>;
    }>;

    expect(element.type).toBe(BasShell);
    expect(element.props.children.type).toBe(Dashboard);
    expect(element.props.canAdminister).toBe(false);
    expect(element.props.children.props.canAdminister).toBe(false);
  });

  it("the route answers 200 with every project: name, building and JACE counts", async () => {
    signedInAs(PLAIN);
    const response = await dashboardRoute();
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as { data: NarrowBasDashboard };

    expect(data.projects).toHaveLength(4);
    expect(data.projectsInDatabase).toBe(4);
    expect(byName(data.projects, "Liberty Center")).toMatchObject({ buildings: 2, stations: 2 });
    expect(byName(data.projects, "Pointless")).toMatchObject({ buildings: 1, stations: 1 });
    expect(byName(data.projects, "Stationless")).toMatchObject({ buildings: 1, stations: 0 });
    expect(byName(data.projects, "Empty")).toMatchObject({ buildings: 0, stations: 0 });

    // The same projects, in the same order, with the same counts an admin gets.
    const full = await getDashboard(plain);
    expect(data.projects.map((p) => [p.projectId, p.name, p.orgName, p.buildings, p.stations])).toEqual(
      full.projects.map((p) => [p.projectId, p.name, p.orgName, p.buildings, p.stations]),
    );
  });

  it("carries the newest reading's age, the same number the admin's card prints", async () => {
    signedInAs(PLAIN);
    const { data } = (await (await dashboardRoute()).json()) as { data: NarrowBasDashboard };
    const liberty = byName(data.projects, "Liberty Center");

    expect(liberty.newestReading).not.toBeNull();
    expect(liberty.newestReading!.minutesAgo).toBeGreaterThanOrEqual(5);
    expect(liberty.newestReading!.minutesAgo!).toBeLessThan(6);

    const full = byName((await getDashboard(admin)).projects, "Liberty Center");
    // Two transactions, two now()s, a few milliseconds apart.
    expect(
      Math.abs(liberty.newestReading!.minutesAgo! - full.health!.minutesSinceNewestReading!),
    ).toBeLessThan(0.5);

    // Nothing to be new or old where the admin's card has no health line.
    for (const name of ["Pointless", "Stationless", "Empty"]) {
      expect(byName(data.projects, name).newestReading, name).toBeNull();
      expect(byName((await getDashboard(admin)).projects, name).health, name).toBeNull();
    }
  });

  it("THE RESPONSE CARRIES NO AT-RISK FIGURE: not under any key, not as any word", async () => {
    // The fixture is a project LOSING data: two points at risk, one of them
    // hidden. If any of that reached a non-admin's browser it would be here.
    const full = byName((await getDashboard(admin)).projects, "Liberty Center");
    expect(full.health!.pointsAtRisk).toBe(2);
    expect(full.health!.riskCounts.data_lost).toBe(1);

    signedInAs(PLAIN);
    const raw = await (await dashboardRoute()).text();
    expect(raw).not.toMatch(AT_RISK_WORDS);

    const { data } = JSON.parse(raw) as { data: Record<string, unknown> & { projects: Array<Record<string, unknown>> } };
    expect(Object.keys(data).sort()).toEqual(["observedAt", "projects", "projectsInDatabase"]);
    for (const project of data.projects) {
      expect(Object.keys(project).sort()).toEqual([
        "buildings",
        "name",
        "newestReading",
        "orgName",
        "projectId",
        "stations",
      ]);
      if (project.newestReading !== null) {
        expect(Object.keys(project.newestReading as object)).toEqual(["minutesAgo"]);
      }
    }
  });

  it("is narrowed for a platform admin without the BAS flag too: the flag is the grant's", async () => {
    const employee = await createEmployee({ entraOid: "oid-cha-platform-admin", isPlatformAdmin: true });
    await grantModule(employee.id, BAS_MODULE_KEY);
    signedInAs("oid-cha-platform-admin");

    expect(await (await dashboardRoute()).text()).not.toMatch(AT_RISK_WORDS);
    expect((await collectionHealthRoute(healthRequest())).status).toBe(404);
  });

  it("is still refused without the grant, and without a session", async () => {
    signedInAs(NO_GRANT);
    expect((await dashboardRoute()).status).toBe(404);
    signedOut();
    expect((await dashboardRoute()).status).toBe(401);
  });

  it("the narrowing is an allowlist: a field the full card gains later does not follow it out", () => {
    const full: BasDashboard = {
      observedAt: "2026-12-07T12:00:00.000Z",
      projects: [
        {
          projectId: "7",
          name: "Liberty Center",
          orgName: "PH+B",
          buildings: 2,
          stations: 2,
          health: {
            activePoints: 26,
            pointsAtRisk: 3,
            pointsHistoryUnknown: 4,
            riskCounts: {
              ok: 19,
              at_risk: 2,
              data_lost: 1,
              short_horizon: 0,
              buffer_not_full: 0,
              roll_horizon_unknown: 4,
              never_collected: 0,
            },
            minutesSinceNewestReading: 4,
          },
          // Something a later change might add to the full card.
          ...({ collectorNote: "3 points at risk" } as object),
        },
        { projectId: "9", name: "Empty", orgName: "PH+B", buildings: 0, stations: 0, health: null },
      ],
      projectsInDatabase: 2,
    };
    const before = JSON.stringify(full);

    expect(narrowDashboard(full)).toEqual({
      observedAt: "2026-12-07T12:00:00.000Z",
      projects: [
        {
          projectId: "7",
          name: "Liberty Center",
          orgName: "PH+B",
          buildings: 2,
          stations: 2,
          newestReading: { minutesAgo: 4 },
        },
        { projectId: "9", name: "Empty", orgName: "PH+B", buildings: 0, stations: 0, newestReading: null },
      ],
      projectsInDatabase: 2,
    });
    expect(JSON.stringify(narrowDashboard(full))).not.toMatch(AT_RISK_WORDS);
    // And the full payload is not touched on the way: the admin's answer is built from it.
    expect(JSON.stringify(full)).toBe(before);
  });

  it("the route decides with the Settings check, on the server, and serves the narrow cards otherwise", async () => {
    const source = withoutComments(await readFile(repo("app/api/modules/bas/dashboard/route.ts"), "utf8"));
    expect(source).toContain("hasModuleAdmin(viewer.id, BAS_MODULE_KEY)");
    expect(source).toContain("narrowDashboard(dashboard)");
    // Nothing the browser sent takes part: the handler takes no request.
    expect(source).toContain("export async function GET()");
  });

  describe("the narrow card as drawn", () => {
    const narrowProject = (over: Partial<NarrowDashboardProject> = {}): NarrowDashboardProject => ({
      projectId: "7",
      name: "Liberty Center",
      orgName: "PH+B",
      buildings: 2,
      stations: 2,
      newestReading: { minutesAgo: 4 },
      ...over,
    });
    const narrow = (projects: NarrowDashboardProject[]): NarrowBasDashboard => ({
      observedAt: "2026-12-07T12:00:00.000Z",
      projects,
      projectsInDatabase: projects.length,
    });
    const draw = (data: DashboardPayload, canAdminister = false) =>
      renderToStaticMarkup(createElement(DashboardCards, { data, canAdminister }));
    const textOf = (html: string, testId: string): string | null => {
      const found = new RegExp(`<p[^>]*data-testid="${testId}"[^>]*>([^<]*)</p>`).exec(html);
      return found === null ? null : found[1]!;
    };

    it("is the name, the newest reading's age and the two counts - and a way in", () => {
      const html = draw(narrow([narrowProject()]));

      expect(html).toContain("Liberty Center");
      expect(textOf(html, "bas-dashboard-newest-reading")).toBe("newest reading 4 min ago");
      expect(textOf(html, "bas-dashboard-counts")).toBe("2 buildings · 2 JACEs");
      expect(html).toContain('href="/bas/points?project=7&amp;point=none"');
    });

    it("has no at-risk badge, calm or alarmed, and no history-size line", () => {
      const html = draw(narrow([narrowProject()]));

      expect(html).not.toContain("bas-dashboard-health");
      expect(html).not.toContain("bas-dashboard-alarm");
      expect(html).not.toContain("card-mark");
      expect(html).not.toContain("bas-dashboard-history-unknown");
      expect(html).not.toMatch(/at risk/i);
      expect(html).not.toMatch(/data loss/i);
      expect(html).not.toMatch(/history size/i);
    });

    it("says the age in the admin card's own words, including when there is no reading", () => {
      for (const minutes of [0.4, 4, 75, 60 * 24 * 13, null]) {
        const html = draw(narrow([narrowProject({ newestReading: { minutesAgo: minutes } })]));
        const said = textOf(html, "bas-dashboard-newest-reading");
        expect(said).toBe(newestReadingStatus(minutes));
        expect(said).toBe(basFigure({ pointsAtRisk: 0, minutesSinceNewestReading: minutes }).status);
      }
      expect(newestReadingStatus(null)).toBe("No readings yet");
      // Stale data reads as stale: the age is the whole statement, never rounded to "current".
      expect(newestReadingStatus(60 * 24 * 13)).toBe("newest reading 13.0 days ago");
    });

    it("says nothing about readings for a project with no active point, as the admin's card does not", () => {
      const html = draw(narrow([narrowProject({ buildings: 1, stations: 0, newestReading: null })]));
      expect(html).not.toContain("bas-dashboard-newest-reading");
      expect(html).not.toContain("newest reading");
      expect(html).not.toContain("No readings yet");
      expect(textOf(html, "bas-dashboard-counts")).toBe("1 building · 0 JACEs");
    });

    it("drawn from what the route really sent a non-admin, the losing project shows no alarm", async () => {
      signedInAs(PLAIN);
      const { data } = (await (await dashboardRoute()).json()) as { data: NarrowBasDashboard };
      const html = draw(data);

      expect([...html.matchAll(/data-testid="bas-dashboard-card"/g)]).toHaveLength(4);
      expect(html).toContain(`${PREFIX}Liberty Center`);
      expect(html).toContain("newest reading 5 min ago");
      expect(html).not.toMatch(/at risk/i);
      expect(html).not.toContain("card-mark");
    });
  });
});

// =============================================================================
// 5. An admin's view is what it was
// =============================================================================

describe("5. a module admin's Projects and Collection Health are unchanged", () => {
  it("the Projects route answers an admin with the full cards, in the shape they always had", async () => {
    signedInAs(ADMIN);
    const response = await dashboardRoute();
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as { data: BasDashboard };

    expect(Object.keys(data).sort()).toEqual(["observedAt", "projects", "projectsInDatabase"]);
    for (const project of data.projects) {
      expect(Object.keys(project).sort()).toEqual([
        "buildings",
        "health",
        "name",
        "orgName",
        "projectId",
        "stations",
      ]);
    }

    const liberty = byName(data.projects, "Liberty Center");
    expect(Object.keys(liberty.health!).sort()).toEqual([
      "activePoints",
      "minutesSinceNewestReading",
      "pointsAtRisk",
      "pointsHistoryUnknown",
      "riskCounts",
    ]);

    // The service's own answer, field for field (two now()s apart on the age).
    const service = byName((await getDashboard(admin)).projects, "Liberty Center");
    expect({ ...liberty.health, minutesSinceNewestReading: 0 }).toEqual({
      ...service.health,
      minutesSinceNewestReading: 0,
    });
  });

  it("an admin's card is the one predicate scoped to the project, hidden points counted", async () => {
    signedInAs(ADMIN);
    const { data } = (await (await dashboardRoute()).json()) as { data: BasDashboard };
    const card = byName(data.projects, "Liberty Center");
    const filtered = await getCollectionHealth(admin, { projectId: fx.liberty });

    expect(card.health!.pointsAtRisk).toBe(2);
    expect(card.health!.pointsAtRisk).toBe(filtered.totals.pointsAtRisk);
    expect(card.health!.riskCounts).toEqual(filtered.totals.riskCounts);
    expect(filtered.totals.hiddenPointsAtRisk).toBe(1);
  });

  it("an admin's card is drawn as before: the figure in its mark, the age under it, the counts", () => {
    const project: DashboardProject = {
      projectId: "7",
      name: "Liberty Center",
      orgName: "PH+B",
      buildings: 2,
      stations: 2,
      health: {
        activePoints: 26,
        pointsAtRisk: 2,
        pointsHistoryUnknown: 3,
        riskCounts: {
          ok: 21,
          at_risk: 1,
          data_lost: 1,
          short_horizon: 0,
          buffer_not_full: 0,
          roll_horizon_unknown: 3,
          never_collected: 0,
        },
        minutesSinceNewestReading: 4,
      },
    };
    const html = renderToStaticMarkup(
      createElement(DashboardCards, {
        data: { observedAt: "2026-12-07T12:00:00.000Z", projects: [project], projectsInDatabase: 1 },
        canAdminister: true,
      }),
    );

    const mark = /<span[^>]*data-testid="bas-dashboard-alarm"[^>]*>([^<]*)<\/span>/.exec(html);
    expect(mark![1]).toBe("2 points at risk of data loss");
    expect(mark![0]).toContain('class="card-mark"');
    expect(html).toContain("newest reading 4 min ago");
    expect(html).toContain("bas-dashboard-history-unknown");
    expect(html).toContain("2 buildings · 2 JACEs");
    // The narrow card's line is the narrow card's: the full one says the age under its figure.
    expect(html).not.toContain("bas-dashboard-newest-reading");
  });

  it("the cards hide nothing themselves: a full payload draws its figure whoever is looking", () => {
    // The refusal is the server's. If the component ever became the thing that
    // withheld the figure, a non-admin's browser would be holding it.
    const source = renderToStaticMarkup(
      createElement(DashboardCards, {
        data: {
          observedAt: "2026-12-07T12:00:00.000Z",
          projects: [
            {
              projectId: "7",
              name: "Liberty Center",
              orgName: "PH+B",
              buildings: 2,
              stations: 2,
              health: {
                activePoints: 1,
                pointsAtRisk: 1,
                pointsHistoryUnknown: 0,
                riskCounts: {
                  ok: 0,
                  at_risk: 1,
                  data_lost: 0,
                  short_horizon: 0,
                  buffer_not_full: 0,
                  roll_horizon_unknown: 0,
                  never_collected: 0,
                },
                minutesSinceNewestReading: 4,
              },
            },
          ],
          projectsInDatabase: 1,
        },
        canAdminister: false,
      }),
    );
    expect(source).toContain("1 point at risk of data loss");
  });
});

// =============================================================================
// 6. The sentence that sent a reader to Collection Health
// =============================================================================

describe("6. what used to point at Collection Health points a non-admin at a module admin", () => {
  /** A real payload: the fixture's overdue point has no readings, on the default 7-day range. */
  async function emptyPreset() {
    const data = await getPointExplorer(plain, { projectId: fx.liberty, pointId: fx.overduePoint });
    expect(data.selectedPoint?.pointName).toBe(`${PREFIX}Overdue`);
    expect(data.trend).toEqual([]);
    expect(data.range.kind).toBe("preset");
    return data;
  }
  const emptyStateOf = (html: string): string => {
    const found = /<p[^>]*data-testid="bas-no-readings"[^>]*>([\s\S]*?)<\/p>/.exec(html);
    if (found === null) throw new Error("the empty state was not rendered");
    return found[1]!.replace(/<!-- -->/g, "");
  };

  it("an admin reads the sentence the screen has always shown", async () => {
    const data = await emptyPreset();
    const html = renderToStaticMarkup(createElement(TrendPanel, { data, unit: null, canAdminister: true }));

    expect(NO_READINGS_NEXT_STEP.admin).toBe(
      "Widen the range, or check Collection Health — this point may not be collecting at all.",
    );
    expect(emptyStateOf(html)).toContain(NO_READINGS_NEXT_STEP.admin);
    expect(emptyStateOf(html)).not.toContain("module admin");
  });

  it("a non-admin is sent to a module admin, with no mention of the screen and no link to it", async () => {
    const data = await emptyPreset();
    const html = renderToStaticMarkup(createElement(TrendPanel, { data, unit: null, canAdminister: false }));

    expect(NO_READINGS_NEXT_STEP.everyoneElse).toBe(
      "Widen the range, or ask a Building Automation module admin — this point may not be collecting at all.",
    );
    expect(emptyStateOf(html)).toContain(NO_READINGS_NEXT_STEP.everyoneElse);
    expect(html).not.toContain("Collection Health");
    expect(html).not.toContain("/bas/health");
    // Text, not a link: there is nowhere on the platform to send them.
    expect(emptyStateOf(html)).not.toContain("<a ");
  });

  it("errs toward the non-admin's sentence when the flag is not passed at all", async () => {
    const data = await emptyPreset();
    const html = renderToStaticMarkup(createElement(TrendPanel, { data, unit: null }));
    expect(emptyStateOf(html)).toContain(NO_READINGS_NEXT_STEP.everyoneElse);
    expect(html).not.toContain("Collection Health");
  });

  it("the explorer page passes the flag it read from the grant row down to the explorer", async () => {
    type Shelled = ReactElement<{ children: ReactElement<{ canAdminister?: boolean }> }>;
    const Page = (await import("@/app/(modules)/bas/points/page")).default;

    signedInAs(PLAIN);
    const forPlain = (await Page()) as Shelled;
    expect(forPlain.props.children.type).toBe(PointExplorer);
    expect(forPlain.props.children.props.canAdminister).toBe(false);

    signedInAs(ADMIN);
    expect(((await Page()) as Shelled).props.children.props.canAdminister).toBe(true);
  });

  /**
   * The sweep. Every file of the BAS interface whose CODE names the screen or
   * its address, with who can read it there. A new mention fails this until
   * somebody decides which reader it is for - which is the decision this
   * change had to make for the one sentence above.
   */
  it("nothing else in the BAS interface names the screen or its address to a non-admin", async () => {
    const files = await filesUnder(repo("app/(modules)/bas"), /\.(ts|tsx)$/);
    const naming: string[] = [];
    for (const file of files) {
      const source = withoutComments(await readFile(file, "utf8"));
      if (/Collection Health|\/bas\/health/.test(source)) naming.push(relative(file));
    }

    expect(naming).toEqual([
      // The admins' own page, asking the tab list for its heading.
      "app/(modules)/bas/health/page.tsx",
      // The admin's half of the sentence above. Held to that below.
      "app/(modules)/bas/point-explorer.tsx",
      // Settings: module admins only, by the same guard.
      "app/(modules)/bas/settings-points.tsx",
      // The tab itself, `adminOnly`.
      "app/(modules)/bas/tabs.ts",
    ]);

    // In the explorer it is said once, and only in the admin's sentence.
    const explorer = withoutComments(await readFile(repo("app/(modules)/bas/point-explorer.tsx"), "utf8"));
    const lines = explorer.split(/\r?\n/).filter((line) => /Collection Health|\/bas\/health/.test(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.trim().startsWith("admin:")).toBe(true);
  });
});
