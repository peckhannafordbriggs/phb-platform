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
} from "@/lib/modules/bas/service";
import type { BasDashboard, DashboardProject } from "@/lib/modules/bas/types";
import {
  NEWEST_READING_STALE_AFTER_MINUTES,
  basFreshnessFigure,
  newestReadingStatus,
  staleReadingWarning,
} from "@/lib/home/bas-figure";
import { atRiskTone, describeAtRisk } from "@/app/(modules)/bas/health-client";
import { getHomeData, type HomeData } from "@/lib/home/service";
import {
  MODULE_ADMIN_OPENS,
  MODULE_SETTINGS_SURFACES,
  hasSettingsSurface,
  moduleAdminLabel,
  moduleAdminLabelNaming,
} from "@/lib/module-settings";
import { FigureBlock } from "@/app/(platform)/figure-block";
import {
  AccessPanel,
  type AdminEmployeeRow,
  type AdminModule,
} from "@/app/(platform)/admin/employee-table";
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
 *   4. PROJECTS is the same card for everyone (since 2026-12-10, below):
 *      the response carries no at-risk figure of any kind for an admin or
 *      for anyone else, and a newest reading more than an hour old is marked.
 *   5. COLLECTION HEALTH still shows a module admin its at-risk summary.
 *   6. THE ONE SENTENCE that sent a reader to Collection Health sends a
 *      non-admin to a module admin instead, and the admin's is unchanged.
 *   7. HOME: every BAS user's card is the newest reading's age and nothing
 *      about risk (an admin's too, since 2026-12-10), marked once the reading
 *      is more than an hour old; the "new data gaps" line is still an
 *      admin's alone, neither shown nor sent to anyone else.
 *   8. THE SWITCH that grants the flag says what it opens for Building
 *      Automation - Settings and Collection Health - and keeps its old words
 *      for every other module.
 *
 * The at-risk rule itself - one predicate on every surface, hidden points
 * counted - is tests/bas-at-risk-predicate.test.ts.
 *
 * 2026-12-10: "POINTS AT RISK" LEFT PROJECTS AND HOME FOR ADMINS TOO. From
 * 2026-12-07 a module admin's Projects card and Home card carried the
 * at-risk figure and everyone else's carried the newest reading's age. By
 * the owner's decision the figure is now on Collection Health alone, and
 * every BAS user gets the card a non-admin had. So sections 4, 5 and 7
 * changed what they hold: not "narrowed for a non-admin, unchanged for an
 * admin" but "the same for both, and no risk figure for either" - with the
 * one new loud state, a newest reading more than sixty minutes old, held at
 * the line from both sides. Who can open Collection Health did not change,
 * and sections 1, 2, 3, 6 and 8 are as they were.
 *
 * MUTATION RECORD (2026-12-10), for what changed that day. Eight changes,
 * each made to the source, five files run (this one, bas-dashboard,
 * bas-dashboard-colours, bas-quiet-ui, bas-at-risk-predicate) and the file
 * restored byte for byte. All eight were caught; the number is how many
 * tests failed across the five, with the files that failed:
 *
 *   A. stale from exactly 60 minutes (`>=`)                          4  (this, bas-dashboard, bas-quiet-ui)
 *   B. the stale line at 120 minutes                                 4  (this, bas-quiet-ui)
 *   C. the Projects card never marked                                5  (this, bas-dashboard, bas-dashboard-colours)
 *   D. Home's figure never marked                                    5  (this, bas-quiet-ui)
 *   E. the card's fill taken from the reading's age                  3  (this, bas-dashboard-colours)
 *   F. a fresh card saying "No points at risk"                       7  (this, bas-dashboard)
 *   G. a reading given to a project with no collected point          3  (this, bas-dashboard)
 *   H. Home's gaps line asked for without the module-admin flag      3  (this)
 *
 * The mutation records below are of the 2026-12-07 code. Numbers 4 to 10,
 * 15, 16, 18 to 21 were about the two-shape response and the two-figure
 * Home card, which no longer exist, and cannot be re-applied.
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
 *
 * And twelve more for Home and the label, the same way, the same day:
 *
 *  15. Home's full figure for everyone                               8
 *  16. Home's check inverted                                         9
 *  17. the gaps line asked for without the flag                      4
 *  18. Home decided by the platform-admin flag                       6
 *  19. everyone a module admin on Home                               8
 *  20. nobody a module admin on Home                                 5
 *  21. the non-admin's figure saying "No points at risk"             7
 *  22. no readings worded as "0 min"                                 1
 *  23. Building Automation's entry removed from the label table      3  (+ admin-employees-ui 2)
 *  24. the wider words on every module's switch                      2
 *  25. the access panel back on a literal                            2  (+ admin-employees-ui 2)
 *  26. the employee page back on a literal                           1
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
  const point = async (
    stationId: bigint,
    name: string,
    agoMs: number,
    visible = true,
    lostStationStartAgoMs?: number,
  ) => {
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
            // Evidence of an overwrite, where the fixture means "lost": the
            // station's oldest record is newer than our newest. Since
            // 2026-12-09 the age of the newest record alone is only at_risk.
            stationStart: lostStationStartAgoMs === undefined ? null : new Date(now - lostStationStartAgoMs),
          },
        },
      },
    });
    return row.pointId;
  };

  const healthy = await point(northStation.stationId, "Healthy", 5 * 60_000);
  const overdue = await point(northStation.stationId, "Overdue", 100 * HOUR);
  await point(southStation.stationId, "LostHidden", 200 * HOUR, false, 120 * HOUR);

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
// 4. Projects: the same card for everyone, and no at-risk figure for anyone
// =============================================================================

/** Every word a risk figure could travel under. None may be in anybody's Projects response. */
const AT_RISK_WORDS =
  /health|atRisk|at_risk|risk|pointsHistoryUnknown|historyUnknown|activePoints|data_lost|short_horizon|buffer_not_full|roll_horizon|never_collected|hidden/i;

const CARD_KEYS = ["buildings", "name", "newestReading", "orgName", "projectId", "stations"];

/** The Projects response as one reader gets it, raw and parsed. */
async function projectsAs(entraOid: string): Promise<{ raw: string; data: BasDashboard }> {
  signedInAs(entraOid);
  const response = await dashboardRoute();
  expect(response.status).toBe(200);
  const raw = await response.text();
  return { raw, data: (JSON.parse(raw) as { data: BasDashboard }).data };
}

/** A card with the clock taken out: two requests are two now()s apart on the age. */
const withoutClock = (data: BasDashboard) =>
  data.projects.map((p) => ({ ...p, newestReading: p.newestReading === null ? null : "an age" }));

describe("4. Projects is the same card for a module admin and for everyone else", () => {
  it("the page loads for a non-admin: the Projects tab inside the shell, with no admin flag", async () => {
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
    const { data } = await projectsAs(PLAIN);

    expect(data.projects).toHaveLength(4);
    expect(data.projectsInDatabase).toBe(4);
    expect(byName(data.projects, "Liberty Center")).toMatchObject({ buildings: 2, stations: 2 });
    expect(byName(data.projects, "Pointless")).toMatchObject({ buildings: 1, stations: 1 });
    expect(byName(data.projects, "Stationless")).toMatchObject({ buildings: 1, stations: 0 });
    expect(byName(data.projects, "Empty")).toMatchObject({ buildings: 0, stations: 0 });
  });

  it("AN ADMIN AND A NON-ADMIN ARE SENT THE SAME CARDS", async () => {
    const forPlain = await projectsAs(PLAIN);
    const forAdmin = await projectsAs(ADMIN);

    expect(Object.keys(forAdmin.data).sort()).toEqual(Object.keys(forPlain.data).sort());
    expect(forAdmin.data.projectsInDatabase).toBe(forPlain.data.projectsInDatabase);
    expect(withoutClock(forAdmin.data)).toEqual(withoutClock(forPlain.data));

    // The age is the same number, a few milliseconds of clock apart.
    const a = byName(forAdmin.data.projects, "Liberty Center").newestReading!.minutesAgo!;
    const p = byName(forPlain.data.projects, "Liberty Center").newestReading!.minutesAgo!;
    expect(a).toBeGreaterThanOrEqual(5);
    expect(a).toBeLessThan(6);
    expect(Math.abs(a - p)).toBeLessThan(0.5);

    // And it is the service's own answer for either of them.
    expect(withoutClock(await getDashboard(admin))).toEqual(withoutClock(forAdmin.data));
    expect(withoutClock(await getDashboard(plain))).toEqual(withoutClock(forPlain.data));
  });

  it("NEITHER RESPONSE CARRIES AN AT-RISK FIGURE: not under any key, not as any word", async () => {
    // The fixture is a project LOSING data: two points at risk, one of them
    // hidden - Collection Health says so, below. None of it is on Projects.
    const health = await getCollectionHealth(admin, { projectId: fx.liberty });
    expect(health.totals.pointsAtRisk).toBe(2);
    expect(health.totals.riskCounts.data_lost).toBe(1);

    for (const reader of [PLAIN, ADMIN]) {
      const { raw, data } = await projectsAs(reader);
      expect(raw, reader).not.toMatch(AT_RISK_WORDS);
      expect(Object.keys(data).sort()).toEqual(["observedAt", "projects", "projectsInDatabase"]);
      for (const project of data.projects) {
        expect(Object.keys(project).sort(), reader).toEqual(CARD_KEYS);
        if (project.newestReading !== null) {
          expect(Object.keys(project.newestReading)).toEqual(["minutesAgo"]);
        }
      }
    }
  });

  it("says how old the newest reading is only where something is collected", async () => {
    const { data } = await projectsAs(ADMIN);
    expect(byName(data.projects, "Liberty Center").newestReading).not.toBeNull();
    // No active point: nothing whose reading could be new or old.
    for (const name of ["Pointless", "Stationless", "Empty"]) {
      expect(byName(data.projects, name).newestReading, name).toBeNull();
    }
  });

  it("a platform admin without the BAS flag gets the same cards, and still no Collection Health", async () => {
    const employee = await createEmployee({ entraOid: "oid-cha-platform-admin", isPlatformAdmin: true });
    await grantModule(employee.id, BAS_MODULE_KEY);

    const { raw, data } = await projectsAs("oid-cha-platform-admin");
    expect(raw).not.toMatch(AT_RISK_WORDS);
    expect(withoutClock(data)).toEqual(withoutClock((await projectsAs(ADMIN)).data));

    signedInAs("oid-cha-platform-admin");
    expect((await collectionHealthRoute(healthRequest())).status).toBe(404);
  });

  it("is still refused without the grant, and without a session", async () => {
    signedInAs(NO_GRANT);
    expect((await dashboardRoute()).status).toBe(404);
    signedOut();
    expect((await dashboardRoute()).status).toBe(401);
  });

  it("the route asks nobody's rank, and the card's query reads no risk state", async () => {
    const route = withoutComments(await readFile(repo("app/api/modules/bas/dashboard/route.ts"), "utf8"));
    // One answer: no admin check to choose between two, and no second shape.
    expect(route).not.toMatch(/hasModuleAdmin|requireModuleAdmin|narrowDashboard/);
    // The second argument is the route's own path, a constant: the label on
    // the read's timing line (2026-12-10). It is nothing about the viewer.
    expect(route).toContain("getDashboard(viewer, { route: ROUTE })");
    // Nothing the browser sent takes part: the handler takes no request.
    expect(route).toContain("export async function GET()");

    const service = withoutComments(await readFile(repo("lib/modules/bas/service.ts"), "utf8"));
    expect(service).not.toContain("narrowDashboard");
    const start = service.indexOf("export async function getDashboard(");
    const end = service.indexOf("export function clampWindowDays(");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const dashboard = service.slice(start, end);
    // The card's read: no health view, no per-state count, no predicate.
    expect(dashboard).not.toMatch(/HEALTH_AS_SHOWN|bas_v_collection_health|shown_risk|roll_risk|atRiskCount|riskCounts|pointsAtRisk/);

    const types = withoutComments(await readFile(repo("lib/modules/bas/types.ts"), "utf8"));
    expect(types).not.toMatch(/NarrowDashboardProject|NarrowBasDashboard|DashboardProjectHealth/);

    // And the figure's builder is gone from Home's helper, not merely unused.
    const figure = withoutComments(await readFile(repo("lib/home/bas-figure.ts"), "utf8"));
    expect(figure).not.toMatch(/basFigure\b|pointsAtRisk|at risk/);
  });

  describe("the card as drawn", () => {
    const cardProject = (over: Partial<DashboardProject> = {}): DashboardProject => ({
      projectId: "7",
      name: "Liberty Center",
      orgName: "PH+B",
      buildings: 2,
      stations: 2,
      newestReading: { minutesAgo: 4 },
      ...over,
    });
    const cards = (projects: DashboardProject[]): BasDashboard => ({
      observedAt: "2026-12-10T12:00:00.000Z",
      projects,
      projectsInDatabase: projects.length,
    });
    const draw = (data: BasDashboard, canAdminister = false) =>
      renderToStaticMarkup(createElement(DashboardCards, { data, canAdminister }));
    const textOf = (html: string, testId: string): string | null => {
      const found = new RegExp(`<p[^>]*data-testid="${testId}"[^>]*>([^<]*)</p>`).exec(html);
      return found === null ? null : found[1]!;
    };
    const markOf = (html: string): string | null => {
      const found = /<span[^>]*data-testid="bas-dashboard-stale"[^>]*>([^<]*)<\/span>/.exec(html);
      return found === null ? null : found[1]!;
    };
    const aged = (minutesAgo: number | null) => draw(cards([cardProject({ newestReading: { minutesAgo } })]));

    it("is the name, the newest reading's age and the two counts - and a way in", () => {
      const html = draw(cards([cardProject()]));

      expect(html).toContain("Liberty Center");
      expect(textOf(html, "bas-dashboard-newest-reading")).toBe("newest reading 4 min ago");
      expect(textOf(html, "bas-dashboard-counts")).toBe("2 buildings · 2 JACEs");
      expect(html).toContain('href="/bas/points?project=7&amp;point=none"');
    });

    it("is drawn the same for a module admin and for anyone else, byte for byte", () => {
      for (const minutes of [4, 61, 60 * 24 * 13, null]) {
        const data = cards([cardProject({ newestReading: { minutesAgo: minutes } }), cardProject({ projectId: "9", name: "Empty", buildings: 0, stations: 0, newestReading: null })]);
        expect(draw(data, true)).toBe(draw(data, false));
      }
    });

    it("has no at-risk pill, calm or alarmed, and no history-size line - for either reader", () => {
      for (const canAdminister of [true, false]) {
        for (const minutes of [4, 61, 60 * 24 * 13, null]) {
          const html = draw(cards([cardProject({ newestReading: { minutesAgo: minutes } })]), canAdminister);

          expect(html).not.toContain("bas-dashboard-health");
          expect(html).not.toContain("bas-dashboard-alarm");
          expect(html).not.toContain("bas-dashboard-history-unknown");
          expect(html).not.toMatch(/at risk/i);
          expect(html).not.toMatch(/data loss/i);
          expect(html).not.toMatch(/history size/i);
          expect(html).not.toContain("/bas/settings");
          expect(html).not.toContain("/bas/health");
        }
      }
    });

    it("THE STALE WARNING APPEARS PAST 60 MINUTES AND NOT BEFORE", () => {
      expect(NEWEST_READING_STALE_AFTER_MINUTES).toBe(60);

      // Up to and including the hour: the calm line, no mark anywhere on the card.
      for (const minutes of [0.4, 4, 45, 59, 59.9, 60]) {
        const html = aged(minutes);
        expect(textOf(html, "bas-dashboard-newest-reading"), `${minutes} min`).toBe(newestReadingStatus(minutes));
        expect(markOf(html), `${minutes} min`).toBeNull();
        expect(html, `${minutes} min`).not.toContain("card-mark");
      }
      expect(textOf(aged(59), "bas-dashboard-newest-reading")).toBe("newest reading 59 min ago");
      expect(textOf(aged(60), "bas-dashboard-newest-reading")).toBe("newest reading 1 h ago");

      // Past it: the mark, with the age in words.
      for (const minutes of [60.1, 61, 125, 60 * 24 * 13]) {
        const html = aged(minutes);
        expect(markOf(html), `${minutes} min`).toBe(staleReadingWarning(minutes));
        expect(html, `${minutes} min`).toContain('class="card-mark"');
        // The calm wording is not printed beside it.
        expect(html, `${minutes} min`).not.toContain("newest reading");
      }
      expect(markOf(aged(61))).toBe("No new readings for 1 h 1 min");
      expect(markOf(aged(125))).toBe("No new readings for 2 h 5 min");
      expect(markOf(aged(60 * 24 * 13))).toBe("No new readings for 13.0 days");
    });

    it("the mark is the app's one warning style for a filled card, and announced as a status", () => {
      const span = /<span[^>]*data-testid="bas-dashboard-stale"[^>]*>/.exec(aged(125));
      expect(span).not.toBeNull();
      expect(span![0]).toContain('class="card-mark"');
      expect(span![0]).toContain('role="status"');
      // The fill is not changed by it: the same card, the same colour.
      const fillOf = (html: string) => /data-fill="([^"]+)"/.exec(html)?.[1];
      expect(fillOf(aged(125))).toBe(fillOf(aged(4)));
    });

    it("'No readings yet' is said as itself, and never marked as an old reading", () => {
      const html = aged(null);
      expect(textOf(html, "bas-dashboard-newest-reading")).toBe("No readings yet");
      expect(markOf(html)).toBeNull();
      expect(html).not.toContain("card-mark");
    });

    it("says nothing about readings for a project with no active point", () => {
      const html = draw(cards([cardProject({ buildings: 1, stations: 0, newestReading: null })]));
      expect(html).not.toContain("bas-dashboard-newest-reading");
      expect(html).not.toContain("newest reading");
      expect(html).not.toContain("No readings yet");
      expect(html).not.toContain("card-mark");
      expect(textOf(html, "bas-dashboard-counts")).toBe("1 building · 0 JACEs");
    });

    it("drawn from what the route really sent each reader, the losing project shows no alarm", async () => {
      for (const reader of [PLAIN, ADMIN]) {
        const { data } = await projectsAs(reader);
        const html = draw(data, reader === ADMIN);

        expect([...html.matchAll(/data-testid="bas-dashboard-card"/g)]).toHaveLength(4);
        expect(html).toContain(`${PREFIX}Liberty Center`);
        expect(html).toContain("newest reading 5 min ago");
        expect(html).not.toMatch(/at risk/i);
        expect(html).not.toContain("card-mark");
      }
    });

    it("from the database: a project whose newest reading is two hours old is marked for both readers", async () => {
      await testDb.basReading.deleteMany({ where: { point: { niagaraHistoryName: { startsWith: PREFIX } } } });
      const healthy = await testDb.basPoint.findFirstOrThrow({
        where: { niagaraHistoryName: `${PREFIX}Healthy` },
        select: { pointId: true },
      });
      await testDb.basReading.create({
        data: { pointId: healthy.pointId, ts: new Date(Date.now() - 2 * HOUR), valueNum: 70 },
      });

      for (const reader of [PLAIN, ADMIN]) {
        const { data } = await projectsAs(reader);
        const age = byName(data.projects, "Liberty Center").newestReading!.minutesAgo!;
        expect(age).toBeGreaterThanOrEqual(120);
        expect(age).toBeLessThan(121);
        expect(markOf(draw(data, reader === ADMIN))).toBe("No new readings for 2 h");
      }
    });

    it("the component reads no risk state and asks nobody's rank about the card", async () => {
      const source = withoutComments(await readFile(repo("app/(modules)/bas/dashboard.tsx"), "utf8"));
      expect(source).not.toMatch(/isAtRisk|AT_RISK_ROLL_RISKS|atRiskCount|riskCounts|pointsAtRisk|roll_risk|data_lost|never_collected|describeHistoryUnknown|project.health/);
      // `canAdminister` reaches the empty state and nothing else.
      const card = source.slice(source.indexOf("function ProjectCard("), source.indexOf("export function describeCounts("));
      expect(card.length).toBeGreaterThan(200);
      expect(card).not.toContain("canAdminister");
    });
  });
});

// =============================================================================
// 5. Collection Health still shows a module admin its at-risk summary
// =============================================================================

describe("5. the at-risk figure is still on Collection Health, for a module admin", () => {
  it("the route sends an admin the summary Projects no longer carries, hidden points counted", async () => {
    signedInAs(ADMIN);
    const response = await collectionHealthRoute(healthRequest(`?project=${fx.liberty}`));
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as {
      data: Awaited<ReturnType<typeof getCollectionHealth>>;
    };

    // The fixture: Overdue and LostHidden are at risk, the hidden one counted.
    expect(data.totals.pointsAtRisk).toBe(2);
    expect(data.totals.hiddenPointsAtRisk).toBe(1);
    expect(data.totals.riskCounts).toMatchObject({ at_risk: 1, data_lost: 1 });

    // The hero tile's own words and tone for those counts: the screen's summary.
    expect(describeAtRisk(data.totals.riskCounts)).toBe("1 of 2 points losing data");
    expect(atRiskTone(data.totals.riskCounts)).toBe("bad");

    // It is the service's answer, by the one predicate.
    const service = await getCollectionHealth(admin, { projectId: fx.liberty });
    expect(data.totals.pointsAtRisk).toBe(service.totals.pointsAtRisk);
    expect(data.totals.riskCounts).toEqual(service.totals.riskCounts);
  });

  it("the screen still draws the figure from those totals", async () => {
    const source = withoutComments(await readFile(repo("app/(modules)/bas/collection-health.tsx"), "utf8"));
    expect(source).toContain("Points at risk of data loss");
    expect(source).toContain("formatCount(totals.pointsAtRisk)");
    expect(source).toContain("describeAtRisk(totals.riskCounts)");
  });

  it("and it is still nobody else's: the same request from a non-admin is 404", async () => {
    signedInAs(PLAIN);
    expect((await collectionHealthRoute(healthRequest(`?project=${fx.liberty}`))).status).toBe(404);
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

// =============================================================================
// 7. Home
// =============================================================================

/**
 * Home builds "since you were last here" from the frozen anchor and builds no
 * list at all without one, so both readers are given an anchor two days old:
 * an empty list then means "nothing to tell you", not "nothing was asked".
 */
async function giveAnchor(viewer: Viewer): Promise<void> {
  const now = Date.now();
  await testDb.employee.update({
    where: { id: viewer.id },
    data: { previousActiveAt: new Date(now - 48 * HOUR), lastActiveAt: new Date(now - HOUR) },
  });
}

/** One gap DETECTED an hour ago: new to anyone last here two days ago. */
async function recordFreshGap(): Promise<void> {
  const now = Date.now();
  await testDb.basDataGap.create({
    data: {
      pointId: fx.overduePoint,
      gapStart: new Date(now - 30 * HOUR),
      gapEnd: new Date(now - 26 * HOUR),
      detectedAt: new Date(now - HOUR),
      cause: "collector_down",
      notes: `${PREFIX}gap`,
    },
  });
}

/** Every word Home could carry a Collection Health finding under. None may reach a non-admin. */
const HOME_FINDING_WORDS = /risk|data loss|data gap|gaps recorded|\/bas\/health|alarm/i;
/** The at-risk figure's words alone: on nobody's Home, an admin's included. */
const HOME_RISK_WORDS = /risk|data loss/i;

/** Make the fixture's newest reading this old, and the only one. */
async function ageNewestReading(ms: number): Promise<void> {
  await testDb.basReading.deleteMany({ where: { point: { niagaraHistoryName: { startsWith: PREFIX } } } });
  const healthy = await testDb.basPoint.findFirstOrThrow({
    where: { niagaraHistoryName: `${PREFIX}Healthy` },
    select: { pointId: true },
  });
  await testDb.basReading.create({
    data: { pointId: healthy.pointId, ts: new Date(Date.now() - ms), valueNum: 70 },
  });
}

const basCardOf = (data: HomeData) => {
  const card = data.modules.find((m) => m.key === BAS_MODULE_KEY);
  if (card === undefined) throw new Error("Home has no Building Automation card");
  return card;
};

async function renderHome(): Promise<string> {
  const Page = (await import("@/app/(platform)/page")).default;
  return renderToStaticMarkup((await Page()) as ReactElement);
}

describe("7. Home tells every BAS user how old the newest reading is, and nothing about risk", () => {
  beforeEach(async () => {
    await giveAnchor(plain);
    await giveAnchor(admin);
    await recordFreshGap();
  });

  const FRESH = { state: "ok", value: "5 min", status: "since the newest reading" };

  describe("the card, for a module admin and for everyone else", () => {
    it("is the newest reading's age for both, and the same way in", async () => {
      for (const viewer of [plain, admin]) {
        const card = basCardOf(await getHomeData(viewer));
        expect(card.figure).toEqual(FRESH);
        // The door is the same one: Point Explorer, which both can open.
        expect(card.href).toBe("/bas/points");
        expect(card.action).toBe("Open point explorer");
      }
      expect(basCardOf(await getHomeData(admin))).toEqual(basCardOf(await getHomeData(plain)));
    });

    it("carries no at-risk figure for either, on a system where two points are at risk", async () => {
      // Collection Health, on the same database, says two.
      expect((await getCollectionHealth(admin, {})).totals.pointsAtRisk).toBe(2);

      for (const viewer of [plain, admin]) {
        const data = await getHomeData(viewer);
        expect(JSON.stringify(basCardOf(data))).not.toMatch(HOME_RISK_WORDS);
        expect(JSON.stringify(data)).not.toMatch(HOME_RISK_WORDS);
        // Fresh data: no alarm flag for a page to act on.
        expect(basCardOf(data).figure).not.toHaveProperty("alarm");
      }
    });

    it("says 'No points at risk' to neither, on a system where nothing is", async () => {
      await testDb.basPoint.deleteMany({
        where: { niagaraHistoryName: { in: [`${PREFIX}Overdue`, `${PREFIX}LostHidden`] } },
      });
      expect((await getCollectionHealth(admin, {})).totals.pointsAtRisk).toBe(0);

      // A health claim is made in neither direction: only how old the data is.
      for (const viewer of [plain, admin]) {
        const figure = basCardOf(await getHomeData(viewer)).figure;
        expect(figure).toEqual(FRESH);
        expect(JSON.stringify(figure)).not.toMatch(/risk/i);
      }
    });

    it("THE STALE WARNING: past 60 minutes the age is marked, for both; at 59 it is not", async () => {
      await ageNewestReading(59 * 60_000);
      for (const viewer of [plain, admin]) {
        const figure = basCardOf(await getHomeData(viewer)).figure;
        expect(figure).toEqual({ state: "ok", value: "59 min", status: "since the newest reading" });
        expect(renderToStaticMarkup(createElement(FigureBlock, { figure }))).not.toContain("home-figure-alarm");
      }

      await ageNewestReading(61 * 60_000);
      for (const viewer of [plain, admin]) {
        const figure = basCardOf(await getHomeData(viewer)).figure;
        expect(figure).toEqual({
          state: "ok",
          value: "1 h 1 min",
          status: "since the newest reading",
          alarm: true,
        });
        const html = renderToStaticMarkup(createElement(FigureBlock, { figure }));
        expect(html).toContain('data-testid="home-figure-alarm"');
        expect(html).toContain(">1 h 1 min<");
        expect(html).toContain("background:var(--phb-maroon)");
      }
    });

    it("a building thirteen days stale reads as thirteen days, in the mark", async () => {
      await ageNewestReading(13 * 24 * HOUR);

      const figure = basCardOf(await getHomeData(plain)).figure;
      expect(figure).toEqual({
        state: "ok",
        value: "13.0 days",
        status: "since the newest reading",
        alarm: true,
      });
      const html = renderToStaticMarkup(createElement(FigureBlock, { figure }));
      expect(html).toContain(">13.0 days<");
      expect(html).toContain("home-figure-alarm");
    });

    it("is told there are no readings when there are none, never a healthy zero and never the mark", async () => {
      await testDb.basReading.deleteMany({ where: { point: { niagaraHistoryName: { startsWith: PREFIX } } } });

      for (const viewer of [plain, admin]) {
        const figure = basCardOf(await getHomeData(viewer)).figure;
        expect(figure).toEqual({
          state: "none",
          value: "No readings yet",
          status: "Nothing has been collected so far",
        });
      }
    });

    it("the page as drawn, for each: the age, the way in, and no at-risk words", async () => {
      for (const reader of [PLAIN, ADMIN]) {
        signedInAs(reader);
        const html = await renderHome();

        expect(html).toContain("Building Automation");
        expect(html).toContain("5 min");
        expect(html).toContain("since the newest reading");
        expect(html).toContain('href="/bas/points"');
        expect(html).not.toMatch(/at risk/i);
        expect(html).not.toMatch(/data loss/i);
        expect(html).not.toContain("home-figure-alarm");
      }
    });
  });

  describe("the new-gaps line is still a module admin's alone", () => {
    it("a non-admin is SENT no gaps line and no link to Collection Health", async () => {
      const data = await getHomeData(plain);

      // A gap was recorded an hour ago - the admin's test below reads it off
      // the same database - and none of it is here.
      expect(JSON.stringify(data)).not.toMatch(HOME_FINDING_WORDS);
      expect(data.since).not.toBeNull();
      expect(data.since!.map((item) => item.key)).not.toContain("gaps");
      expect(data.since!.every((item) => item.href === null || !item.href.includes("health"))).toBe(true);

      signedInAs(PLAIN);
      const html = await renderHome();
      expect(html).not.toMatch(/data gap/i);
      // No dead link: the address of a screen this reader cannot open is not on the page.
      expect(html).not.toContain("/bas/health");
    });

    it("a platform admin without the BAS flag is not sent it either: the flag is the grant's", async () => {
      const employee = await createEmployee({ entraOid: "oid-cha-home-platform-admin", isPlatformAdmin: true });
      await grantModule(employee.id, BAS_MODULE_KEY);
      const viewer: Viewer = {
        id: employee.id,
        email: employee.email,
        firstName: employee.firstName,
        lastName: employee.lastName,
        profileCompleted: true,
        isPlatformAdmin: true,
      };
      await giveAnchor(viewer);

      const data = await getHomeData(viewer);
      expect(basCardOf(data).figure).toEqual(FRESH);
      expect(data.since!.map((item) => item.key)).not.toContain("gaps");
    });

    it("a module admin gets it, linked to Collection Health, which they can open", async () => {
      const data = await getHomeData(admin);
      expect(data.since).toContainEqual({
        key: "gaps",
        text: "1 new data gap recorded in Building Automation",
        href: "/bas/health",
      });

      signedInAs(ADMIN);
      const html = await renderHome();
      expect(html).toContain("1 new data gap recorded in Building Automation");
      expect(html).toContain('href="/bas/health"');
    });
  });

  it("someone with no BAS grant has no Building Automation card and no gaps line, as before", async () => {
    const stranger = await testDb.employee.findFirstOrThrow({ where: { entraOid: NO_GRANT } });
    const viewer: Viewer = {
      id: stranger.id,
      email: stranger.email,
      firstName: stranger.firstName,
      lastName: stranger.lastName,
      profileCompleted: true,
      isPlatformAdmin: false,
    };
    await giveAnchor(viewer);

    const data = await getHomeData(viewer);
    expect(data.modules.map((m) => m.key)).not.toContain(BAS_MODULE_KEY);
    expect(JSON.stringify(data)).not.toMatch(HOME_FINDING_WORDS);
  });

  describe("the figure cannot word a risk", () => {
    it("takes the age and nothing else, and is marked by the age alone", () => {
      // One parameter: there is no count in its arguments to turn into a claim.
      expect(basFreshnessFigure.length).toBe(1);

      for (const minutes of [null, 0.2, 5, 60, 61, 190, 60 * 24 * 13]) {
        const figure = basFreshnessFigure(minutes);
        expect(JSON.stringify(figure)).not.toMatch(/risk/i);
        expect("alarm" in figure, `${minutes}`).toBe(minutes !== null && minutes > 60);
      }
      expect(basFreshnessFigure(0.2)).toMatchObject({ value: "under a minute" });
      expect(basFreshnessFigure(190)).toMatchObject({ value: "3 h 10 min" });
    });

    it("the service builds one card for everyone, and asks for gaps only for an admin", async () => {
      const source = withoutComments(await readFile(repo("lib/home/service.ts"), "utf8"));

      // The card: the age, for whoever holds the grant. No figure behind a flag.
      expect(source).not.toMatch(/basFigure\(/);
      expect(source).not.toMatch(/isModuleAdmin/);
      expect(source.match(/basFreshnessFigure\(/g)).toHaveLength(1);
      expect(source).not.toMatch(/pointsAtRisk|riskCounts/);

      // The gaps line is asked for in one place, behind the flag the grant
      // carries - the check Settings and Collection Health use.
      expect(source).toContain("hasModuleAdmin(viewer.id, BAS_MODULE_KEY)");
      expect(source.match(/newGapsSince\(/g)).toHaveLength(2); // the call and the definition
      expect(source).toMatch(/granted\.has\(BAS_MODULE_KEY\) && basModuleAdmin\s*\?\s*newGapsSince\(/);

      // The page draws what it was given and decides nothing about the reader.
      const page = withoutComments(await readFile(repo("app/(platform)/page.tsx"), "utf8"));
      expect(page).not.toMatch(/hasModuleAdmin|isModuleAdmin|canAdminister/);
    });
  });
});

// =============================================================================
// 8. The switch that grants it says what it opens
// =============================================================================

describe("8. the module-admin control names both screens for Building Automation, and only there", () => {
  it("Building Automation: Settings and Collection Health", () => {
    expect(moduleAdminLabel(BAS_MODULE_KEY)).toBe("Module admin: Settings and Collection Health");
    expect(moduleAdminLabelNaming(BAS_MODULE_KEY, "Building Automation")).toBe(
      "Module admin for Building Automation: Settings and Collection Health",
    );
  });

  it("every other module keeps the words it had", () => {
    const others = [...MODULE_SETTINGS_SURFACES.keys()].filter((key) => key !== BAS_MODULE_KEY);
    expect(others.length).toBeGreaterThan(0);

    for (const key of [...others, "change-orders", "a-module-added-next-year", "constructor", "toString"]) {
      expect(moduleAdminLabel(key), key).toBe("Can change settings");
      expect(moduleAdminLabelNaming(key, "That Module"), key).toBe("Can change settings for That Module");
    }
  });

  it("a module is given wider words only if it has the control at all", () => {
    for (const key of MODULE_ADMIN_OPENS.keys()) {
      expect(hasSettingsSurface(key), key).toBe(true);
    }
    expect([...MODULE_ADMIN_OPENS.keys()]).toEqual([BAS_MODULE_KEY]);
  });

  it("the access panel on Admin -> Employees draws each module's own words", () => {
    const html = renderToStaticMarkup(
      createElement(AccessPanel, {
        employee: {
          id: "00000000-0000-0000-0000-000000000001",
          email: "pat.example@phb1899.com",
          firstName: "Pat",
          lastName: "Example",
          grantedModuleKeys: ["bas", "cost-intelligence"],
          moduleAdminKeys: ["bas"],
        } as unknown as AdminEmployeeRow,
        modules: [
          { key: "bas", displayName: "Building Automation" },
          { key: "cost-intelligence", displayName: "Cost Intelligence" },
        ] as unknown as AdminModule[],
        busy: false,
        error: null,
        onGrant: () => {},
        onModuleAdmin: () => {},
      }),
    );

    const cards = html.split('data-testid="admin-access-module"').slice(1);
    expect(cards).toHaveLength(2);
    const [bas, costIntelligence] = cards as [string, string];

    expect(bas).toContain("Building Automation");
    expect(bas).toContain("Module admin: Settings and Collection Health");
    expect(bas).not.toContain("Can change settings");

    expect(costIntelligence).toContain("Cost Intelligence");
    expect(costIntelligence).toContain("Can change settings");
    expect(costIntelligence).not.toContain("Collection Health");
  });

  it("both admin screens word the control from the one table", async () => {
    const table = withoutComments(await readFile(repo("app/(platform)/admin/employee-table.tsx"), "utf8"));
    const controls = withoutComments(
      await readFile(repo("app/(platform)/admin/[id]/employee-controls.tsx"), "utf8"),
    );

    expect(table).toContain("moduleAdminLabel(m.key)");
    expect(controls).toContain("moduleAdminLabelNaming(module.key, module.displayName)");
    // Neither keeps a literal of its own that the table could drift from.
    expect(table).not.toContain("Can change settings");
    expect(controls).not.toContain("Can change settings");
  });
});
