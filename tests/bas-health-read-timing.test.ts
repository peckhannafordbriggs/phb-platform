import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

// Only the session is mocked, as in bas-collection-health.test.ts. The guard,
// the wrapper, the service, the helper and PostgreSQL are the real ones.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { BasError } from "@/lib/modules/bas/errors";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
import {
  BAS_CARD_READ_LIMIT,
  BAS_PAGE_READ_LIMIT,
  BAS_READ_MAX_WAIT_MS,
  BAS_ROUTE_TIMING_EVENT,
  BasReadDeadlineError,
  timedRead,
} from "@/lib/modules/bas/timed-read";
import { GET as collectionHealthRoute } from "@/app/api/modules/bas/collection-health/route";
import {
  EQUIPMENT_NAME,
  PROJECT_NAME,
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
  testDb,
} from "./db";

/**
 * The Collection Health read has a limit somebody chose, the database stops a
 * little before it, and every read says where its time went (2026-12-10).
 *
 * On 9 December production logged two first loads of Collection Health cut off
 * by Prisma's DEFAULT transaction limit, 5,000 ms, at 5,525 and 8,529 ms - at
 * two different statements, so the total ran over and no one query did. The
 * screen said "That did not load" and worked on reload. Nothing had chosen 5
 * seconds and nothing said which part was slow.
 *
 * NOTHING HERE WAITS FOR SECONDS. The limit is proven by reading what the
 * transaction was opened with; the database's stop is proven with a budget of
 * 300 ms against a statement that would run for ten seconds.
 */

const ROUTE = "/api/modules/bas/collection-health";

const authMock = vi.mocked(auth);

function signedInAs(entraOid: string) {
  authMock.mockResolvedValue({
    entraOid,
    issuedAt: Math.floor(Date.now() / 1000),
    user: {},
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  } as unknown as Session as never);
}

const request = (query = "") => new Request(`http://localhost${ROUTE}${query}`);

interface TimingLine {
  level: string;
  event: string;
  time: string;
  route: string;
  outcome: string;
  durationMs: number;
  limitMs: number;
  sectionsMs: Record<string, number>;
  failedSection?: string;
}

/** What each spy was given, as text. Filled by the spies in beforeEach. */
let stdout: string[] = [];
let stderr: string[] = [];

/** Every `bas.route_timing` line written so far, with the raw text beside it. */
function timingLines(): Array<{ line: TimingLine; raw: string }> {
  return [...stdout, ...stderr]
    .filter((raw) => raw.includes(`"event":"${BAS_ROUTE_TIMING_EVENT}"`))
    .map((raw) => ({ line: JSON.parse(raw) as TimingLine, raw }));
}

/** The sections of an unfiltered read, in the order the statements run. */
const SECTIONS = [
  "begin",
  "now",
  "selection",
  "totals",
  "reading_totals",
  "points",
  "vanished",
  "stopped",
  "plausibility",
  "runs",
  "newest_run",
  "collector_pass",
  "run_records",
  "run_gap",
  "data_gaps",
  "commit",
];

let fixture: HealthFixture;

beforeEach(async () => {
  vi.clearAllMocks();
  stdout = [];
  stderr = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => {
    stdout.push(String(line));
  });
  vi.spyOn(console, "error").mockImplementation((line: unknown) => {
    stderr.push(String(line));
  });
  resetBasAvailabilityCache();

  await resetDb();
  await seedChangeOrdersModule();
  await seedBasModule();
  await expectBasTablesEmpty();
  fixture = await createHealthFixture();

  const employee = await createEmployee({ entraOid: "oid-timing" });
  await grantModule(employee.id, BAS_MODULE_KEY);
  await grantModuleAdmin(employee.id, BAS_MODULE_KEY);
  signedInAs("oid-timing");
});

afterEach(async () => {
  await fixture.cleanup();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prisma.$disconnect();
  await disconnectDb();
});

describe("the limit", () => {
  it("is 20 seconds for a page and 5 for a card, with the database stopping before each", () => {
    // Literals, on purpose: changing a limit should have to change this line
    // too, and the comment in timed-read.ts that argues for it. Which read
    // gets which is tests/bas-read-limits.test.ts.
    expect(BAS_PAGE_READ_LIMIT).toEqual({ timeoutMs: 20_000, dbStopMarginMs: 1_500 });
    expect(BAS_CARD_READ_LIMIT).toEqual({ timeoutMs: 5_000, dbStopMarginMs: 500 });
    expect(BAS_READ_MAX_WAIT_MS).toBe(2_000);
    // Shared objects: nothing may lower a limit for everyone by assignment.
    expect(Object.isFrozen(BAS_PAGE_READ_LIMIT)).toBe(true);
    expect(Object.isFrozen(BAS_CARD_READ_LIMIT)).toBe(true);
  });

  it("opens the route's transaction with it, not with Prisma's default", async () => {
    const opened = vi.spyOn(prisma, "$transaction");

    const response = await collectionHealthRoute(request());
    expect(response.status).toBe(200);

    // The route's read is ONE interactive transaction, and it is opened with
    // both numbers. `undefined` here is the defect: 5,000 ms by default.
    const interactive = opened.mock.calls.filter(([first]) => typeof first === "function");
    expect(interactive).toHaveLength(1);
    expect(interactive[0]?.[1]).toEqual({ timeout: 20_000, maxWait: 2_000 });
  });

  it("gives every section what is left of the database's budget, inside the transaction only", async () => {
    const seen: number[] = [];

    await timedRead({ route: "test:budget", limit: BAS_PAGE_READ_LIMIT }, async (tx, section) => {
      for (const name of ["first", "second"]) {
        const rows = await section(name, () =>
          tx.$queryRaw<Array<{ ms: string }>>`
            SELECT (EXTRACT(EPOCH FROM current_setting('statement_timeout')::interval) * 1000)::int::text AS ms
          `,
        );
        seen.push(Number(rows[0]?.ms));
      }
    });

    const budget = BAS_PAGE_READ_LIMIT.timeoutMs - BAS_PAGE_READ_LIMIT.dbStopMarginMs;
    // Under the budget, and close to it: the read has only just begun.
    expect(seen[0]).toBeGreaterThan(budget - 5_000);
    expect(seen[0]).toBeLessThanOrEqual(budget);
    // What is LEFT, not the whole budget again: it can only go down.
    expect(seen[1]).toBeLessThanOrEqual(seen[0] ?? 0);
    expect(seen[1]).toBeGreaterThan(0);

    // SET LOCAL: the setting ended with the transaction. A pooled connection
    // that carried it to the next request would be cancelling somebody else's
    // statements. Asked several times, so more than one connection answers.
    for (let i = 0; i < 5; i += 1) {
      const after = await prisma.$queryRaw<Array<{ value: string }>>`
        SELECT current_setting('statement_timeout') AS value
      `;
      expect(after[0]?.value).toBe("0");
    }
  });

  it("has PostgreSQL cancel a statement that is still running when the budget ends", async () => {
    const startedAt = Date.now();

    // A limit of 2 s with a margin of 1.7 s is a database budget of 300 ms.
    // The statement asks to sleep for ten seconds.
    const read = timedRead(
      { route: "test:stop", limit: { timeoutMs: 2_000, dbStopMarginMs: 1_700 } },
      async (tx, section) => {
        await section("quick", () => tx.$queryRaw`SELECT 1`);
        await section("slow", () => tx.$queryRaw`SELECT pg_sleep(10)`);
      },
    );

    // 57014 is PostgreSQL's own cancel: "canceling statement due to statement
    // timeout". The database stopped it; nobody waited for it and gave up.
    await expect(read).rejects.toThrow(/57014|statement timeout/);
    // Well before Prisma's 2 s, and nowhere near ten.
    expect(Date.now() - startedAt).toBeLessThan(1_900);

    const { line } = timingLines().at(-1)!;
    expect(line.route).toBe("test:stop");
    expect(line.outcome).toBe("failed");
    expect(line.failedSection).toBe("slow");
    expect(line.limitMs).toBe(2_000);
    expect(Object.keys(line.sectionsMs)).toEqual(["begin", "quick", "slow"]);
    expect(line.sectionsMs.slow).toBeGreaterThanOrEqual(200);

    // Nothing is left running on the server for this read.
    const left = await testDb.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE state = 'active' AND query LIKE '%pg_sleep(10)%' AND pid <> pg_backend_pid()
    `;
    expect(left[0]?.n).toBe(0);
  });

  it("does not send a statement once the budget is spent", async () => {
    let sent = false;

    // Limit and margin equal: a budget of nothing.
    const read = timedRead(
      { route: "test:spent", limit: { timeoutMs: 1_000, dbStopMarginMs: 1_000 } },
      async (tx, section) =>
        section("never", async () => {
          sent = true;
          return tx.$queryRaw`SELECT 1`;
        }),
    );

    await expect(read).rejects.toBeInstanceOf(BasReadDeadlineError);
    // The runbook's log query looks for this word.
    await expect(read).rejects.toThrow(/timeout/);
    expect(sent).toBe(false);

    const { line } = timingLines().at(-1)!;
    expect(line.outcome).toBe("failed");
    expect(line.failedSection).toBe("never");
  });
});

describe("the timing line", () => {
  it("is written once per request, with the total and every section", async () => {
    const response = await collectionHealthRoute(request());
    expect(response.status).toBe(200);

    const lines = timingLines();
    expect(lines).toHaveLength(1);
    const { line, raw } = lines[0]!;

    // Exactly these keys. A field added to the line is a decision, because
    // the line's promise is numbers and section names and nothing else.
    expect(Object.keys(line).sort()).toEqual(
      ["durationMs", "event", "level", "limitMs", "outcome", "route", "sectionsMs", "time"].sort(),
    );
    expect(line.level).toBe("info");
    expect(line.event).toBe("bas.route_timing");
    expect(line.route).toBe(ROUTE);
    expect(line.outcome).toBe("ok");
    expect(line.limitMs).toBe(20_000);

    // Every statement's section, in the order the statements run.
    expect(Object.keys(line.sectionsMs)).toEqual(SECTIONS);
    for (const ms of Object.values(line.sectionsMs)) {
      expect(Number.isInteger(ms)).toBe(true);
      expect(ms).toBeGreaterThanOrEqual(0);
    }

    // The total is the whole read, so it is never less than its parts (one
    // millisecond of rounding allowed per part).
    const parts = Object.values(line.sectionsMs).reduce((sum, ms) => sum + ms, 0);
    expect(Number.isInteger(line.durationMs)).toBe(true);
    expect(line.durationMs).toBeGreaterThanOrEqual(parts - SECTIONS.length);
    expect(line.durationMs).toBeLessThan(20_000);

    // On stdout, where a healthy line belongs.
    expect(stdout).toContain(raw);
  });

  it("carries numbers and section names only", async () => {
    await collectionHealthRoute(request(`?site=${fixture.siteId}`));
    const { line, raw } = timingLines()[0]!;

    // Nothing from a row: no building, project, equipment or point.
    for (const name of [SITE_NAME, SITE_B_NAME, PROJECT_NAME, EQUIPMENT_NAME, "ZZTEST", "zztest"]) {
      expect(raw).not.toContain(name);
    }
    // Nothing from the person or the request: no employee, no query string.
    expect(raw).not.toContain("oid-timing");
    expect(raw).not.toContain("employeeId");
    expect(raw).not.toContain("site=");

    // And by shape: every value under sectionsMs is a number, every name is
    // lower-case words. A name built from data could not pass both.
    for (const [name, ms] of Object.entries(line.sectionsMs)) {
      expect(name).toMatch(/^[a-z]+(_[a-z]+)*$/);
      expect(typeof ms).toBe("number");
    }
  });

  it("names the two extra statements a filtered read runs", async () => {
    const response = await collectionHealthRoute(request(`?site=${fixture.siteId}`));
    expect(response.status).toBe(200);

    const { line } = timingLines()[0]!;
    expect(Object.keys(line.sectionsMs)).toEqual([
      ...SECTIONS.slice(0, -1),
      "unfiltered_totals",
      "unfiltered_plausibility",
      "commit",
    ]);
  });

  it("is written when the read refuses the request, and says where", async () => {
    const response = await collectionHealthRoute(request("?site=9999999"));
    expect(response.status).toBe(404);

    const lines = timingLines();
    expect(lines).toHaveLength(1);
    const { line } = lines[0]!;
    // A building that is not available is an answer, not a fault.
    expect(line.level).toBe("info");
    expect(line.outcome).toBe("refused");
    expect(line.failedSection).toBe("selection");
    expect(Object.keys(line.sectionsMs)).toEqual(["begin", "now", "selection"]);
  });

  it("is written when the read fails, at warn, with the section that failed", async () => {
    const boom = new Error("boom");

    await expect(
      timedRead({ route: "test:fails", limit: BAS_PAGE_READ_LIMIT }, async (tx, section) => {
        await section("first", () => tx.$queryRaw`SELECT 1`);
        await section("second", async () => {
          throw boom;
        });
      }),
    ).rejects.toBe(boom);

    const lines = timingLines();
    expect(lines).toHaveLength(1);
    const { line, raw } = lines[0]!;
    expect(line.level).toBe("warn");
    expect(line.outcome).toBe("failed");
    expect(line.failedSection).toBe("second");
    expect(Object.keys(line.sectionsMs)).toEqual(["begin", "first", "second"]);
    expect(line.durationMs).toBeGreaterThanOrEqual(0);
    // The error itself is `bas.route_failed`'s to log. Not on this line.
    expect(raw).not.toContain("boom");
    expect(stderr).toContain(raw);
  });

  it("adds up a section that runs twice, and calls a refusal a refusal", async () => {
    await expect(
      timedRead({ route: "test:twice", limit: BAS_PAGE_READ_LIMIT }, async (tx, section) => {
        await section("same", () => tx.$queryRaw`SELECT 1`);
        await section("same", () => tx.$queryRaw`SELECT 1`);
        throw new BasError("site_not_found", "That building is not available.");
      }),
    ).rejects.toBeInstanceOf(BasError);

    const { line } = timingLines()[0]!;
    expect(Object.keys(line.sectionsMs)).toEqual(["begin", "same"]);
    expect(line.outcome).toBe("refused");
    // Thrown between sections: no section was running, and none is named.
    expect(line.failedSection).toBeUndefined();
  });
});

describe("the source", () => {
  it("runs every statement of the health read inside a section", async () => {
    const source = (
      await readFile(path.join(process.cwd(), "lib/modules/bas/service.ts"), "utf8")
    ).replace(/\r\n/g, "\n");

    const from = source.indexOf("export async function getCollectionHealth(");
    const to = source.indexOf("const riskCounts: Record<RollRisk, number>", from);
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    const read = source.slice(from, to);

    // Opened by the helper, and by nothing else.
    expect(read).toContain("await timedRead(");
    expect(read).not.toContain("prisma.$transaction");

    // Everything that touches the database takes `tx`: a raw query, or one of
    // the two helpers that run their own. Each such use sits directly behind
    // `section("name", () =>` - so a statement added outside one fails here.
    const uses = read.match(/\btx\.\$queryRaw|\bresolveSelection\(tx|\bloadPlausibilityRows\(tx/g) ?? [];
    const timed =
      read.match(
        /section\("[a-z_]+", \(\) =>\s*(?:tx\.\$queryRaw|resolveSelection\(tx|loadPlausibilityRows\(tx)/g,
      ) ?? [];
    expect(uses.length).toBe(16);
    expect(timed.length).toBe(uses.length);
    expect(read.match(/\btx\b/g)?.length).toBe(uses.length + 1); // + the callback's parameter
  });
});
