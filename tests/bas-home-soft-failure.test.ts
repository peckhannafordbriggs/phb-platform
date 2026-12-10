import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));

/**
 * THE CARD'S LIMIT, MADE SMALL FOR THIS FILE ONLY: 600 ms, with PostgreSQL
 * stopping at 300. Everything else in timed-read.ts is the real module. That
 * the real card limit is 5 seconds, and that Home's reads are opened with it,
 * is tests/bas-read-limits.test.ts - where nothing is mocked. What this file
 * proves is what happens WHEN a Home read reaches its limit, and it could not
 * do that at five seconds without waiting five seconds.
 */
const TEST_CARD_LIMIT = { timeoutMs: 600, dbStopMarginMs: 300 };
vi.mock("@/lib/modules/bas/timed-read", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/bas/timed-read")>()),
  BAS_CARD_READ_LIMIT: { timeoutMs: 600, dbStopMarginMs: 300 },
}));

import type { Viewer } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { getHomeData } from "@/lib/home/service";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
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
 * A card on a landing page gives up early and fails soft (the owner's rule,
 * 2026-12-10).
 *
 * Home's two Building Automation reads are held up here the way a slow
 * database holds them up: another session holds a lock their statements need.
 * Nothing sleeps. The statements wait on the lock, PostgreSQL cancels them
 * when the read's budget ends, and the test releases the lock afterwards.
 *
 * What the person gets must be what they got before the limit was a chosen
 * one: the card says its figure is unavailable, the gaps line is left out,
 * and the rest of Home is there. Home never throws for it, and never waits
 * past the limit.
 */

const HOUR = 3_600_000;

let fixture: HealthFixture;
let admin: Viewer;
let logged: string[] = [];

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

  const employee = await createEmployee({ entraOid: "oid-home-soft" });
  await grantModule(employee.id, BAS_MODULE_KEY);
  await grantModuleAdmin(employee.id, BAS_MODULE_KEY);
  await testDb.employee.update({
    where: { id: employee.id },
    data: { previousActiveAt: new Date(Date.now() - 48 * HOUR), lastActiveAt: new Date(Date.now() - HOUR) },
  });
  // A gap detected an hour ago, so the gaps line WOULD be there.
  await testDb.basDataGap.create({
    data: {
      pointId: fixture.sat,
      gapStart: new Date(Date.now() - 30 * HOUR),
      gapEnd: new Date(Date.now() - 26 * HOUR),
      detectedAt: new Date(Date.now() - HOUR),
      cause: "collector_down",
    },
  });
  admin = {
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
  await prisma.$disconnect();
  await disconnectDb();
});

const basCard = (data: Awaited<ReturnType<typeof getHomeData>>) => {
  const card = data.modules.find((m) => m.key === BAS_MODULE_KEY);
  if (card === undefined) throw new Error("Home has no Building Automation card");
  return card;
};

/**
 * Runs `work` while another session holds bas_points locked against reads, so
 * any statement that touches the table waits. Released when `work` settles.
 */
async function whileBasPointsIsLocked<T>(work: () => Promise<T>): Promise<T> {
  let locked!: () => void;
  let release!: () => void;
  const isLocked = new Promise<void>((resolve) => (locked = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));

  const holder = testDb.$transaction(
    async (tx) => {
      await tx.$executeRaw`LOCK TABLE bas_points IN ACCESS EXCLUSIVE MODE`;
      locked();
      await released;
    },
    { timeout: 30_000 },
  );

  await isLocked;
  try {
    return await work();
  } finally {
    release();
    await holder;
  }
}

describe("Home, when its Building Automation reads reach their limit", () => {
  it("is the mocked limit this file thinks it is", async () => {
    const { BAS_CARD_READ_LIMIT, BAS_PAGE_READ_LIMIT } = await import("@/lib/modules/bas/timed-read");
    expect(BAS_CARD_READ_LIMIT).toEqual(TEST_CARD_LIMIT);
    // The page's limit is the real one: only the card's was made small.
    expect(BAS_PAGE_READ_LIMIT.timeoutMs).toBe(20_000);
  });

  it("shows the gaps line and the age when nothing is slow", async () => {
    const data = await getHomeData(admin);

    expect(basCard(data).figure).toMatchObject({ status: "since the newest reading" });
    expect(data.since?.map((item) => item.key)).toContain("gaps");
  });

  it("says the figure is unavailable, leaves the gaps line out, and draws the rest", async () => {
    const startedAt = Date.now();
    const data = await whileBasPointsIsLocked(() => getHomeData(admin));
    const waited = Date.now() - startedAt;

    // FAILS SOFT. Home did not throw; the card is there, with its name and
    // its way in, and says its figure is unavailable - the words it always
    // used for a read that failed.
    const card = basCard(data);
    expect(card.figure).toEqual({ state: "unavailable", status: "Status unavailable" });
    expect(card.href).toBe(`/${BAS_MODULE_KEY}/points`);
    expect(card.displayName.length).toBeGreaterThan(0);

    // The gaps line is left out, as any failure there always left it out.
    expect(data.since).not.toBeNull();
    expect(data.since!.map((item) => item.key)).not.toContain("gaps");

    // The rest of Home is drawn.
    expect(data.greeting).toBeDefined();
    expect(data.modules.length).toBeGreaterThan(0);

    // GIVES UP EARLY. PostgreSQL stopped both statements at the 300 ms budget;
    // Home did not wait for the lock, which this test held until it returned.
    expect(waited).toBeLessThan(TEST_CARD_LIMIT.timeoutMs + 900);

    // Both reads wrote their timing line, as failures, naming the statement.
    const lines = logged
      .filter((raw) => raw.includes('"event":"bas.route_timing"'))
      .map((raw) => JSON.parse(raw) as { route: string; outcome: string; limitMs: number; failedSection?: string })
      .sort((a, b) => a.route.localeCompare(b.route));
    expect(lines).toEqual([
      expect.objectContaining({ route: "home:bas-card", outcome: "failed", limitMs: 600, failedSection: "newest_reading" }),
      expect.objectContaining({ route: "home:new-gaps", outcome: "failed", limitMs: 600, failedSection: "new_gaps" }),
    ]);

    // And the card's failure is logged the way it always was.
    const failed = logged.filter((raw) => raw.includes('"event":"home.bas_figure_failed"'));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatch(/57014|statement timeout/);
  });
});
