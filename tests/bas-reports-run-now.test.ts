import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { auth } from "@/auth";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
import { createFixedNarrator } from "@/lib/modules/bas/reports/engine/narrative";
import { enqueueRun } from "@/lib/modules/bas/reports/engine/queue";
import type { ScheduleSpec } from "@/lib/modules/bas/reports/schedule";
import { DEFAULT_SAFETY_CEILING } from "@/lib/modules/bas/reports/ceiling";
import {
  changeReportState,
  createReport,
  deleteReport,
  listReports,
  listRunnableReports,
  requestRuns,
  setSafetyCeiling,
} from "@/lib/modules/bas/reports/service";
import type { RunRequestsResult, RunnableReportsList } from "@/lib/modules/bas/reports/types";
import { claimNextRun, workOnce } from "@/lib/modules/bas/reports/worker";
import { seedBasReportLibrary } from "@/prisma/bas-report-library";
import { GET as runNowListRoute, POST as runNowRoute } from "@/app/api/modules/bas/reports/run-now/route";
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
 * One Run now for every report (2026-12-07), against the real test database.
 *
 * What the change promises, each as a test:
 *
 *   - the menu lists only the reports this person may run - their own, or
 *     every report for a module admin - with a paused report and a draft on
 *     it and a deleted schedule never; a report that cannot start this
 *     moment says why;
 *   - running several starts each ONCE, through the single Run now's own
 *     function, and a refusal is reported without undoing the others;
 *   - nothing is bypassed: the report that already has a run queued or
 *     running is refused, a report that is not the caller's does not exist,
 *     and a run queued this way is executed under the module's safety
 *     ceiling like any other;
 *   - the two buttons after a save are the same two requests: activation,
 *     and then one run through this path.
 *
 * No readings are seeded: every question lands Not Monitored, which is
 * enough for every claim here. The fixtures are the jobs test's.
 */

const authMock = vi.mocked(auth);
const NY = "America/New_York";
const WEEKLY_MONDAY: ScheduleSpec = { kind: "weekly", weekdays: [1] };
const URL = "http://localhost/api/modules/bas/reports/run-now";

function signedInAs(entraOid: string) {
  authMock.mockResolvedValue({
    entraOid,
    issuedAt: Math.floor(Date.now() / 1000),
    user: {},
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  } as unknown as Session as never);
}

type Employee = Awaited<ReturnType<typeof createEmployee>>;
const viewerOf = (e: Employee) => ({ ...e, profileCompleted: true });
const post = (body: unknown) => new Request(URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
async function auditRows(action: string) {
  return testDb.auditEvent.findMany({ where: { action }, orderBy: { occurredAt: "asc" } });
}

let owner: Employee;
let other: Employee;
let admin: Employee;
let outsider: Employee;
let siteId: bigint;

async function seedBuilding() {
  const org = await testDb.basOrg.create({ data: { name: "ZZTEST_RUNNOW_ORG" } });
  const project = await testDb.basProject.create({ data: { orgId: org.orgId, name: "ZZTEST_RUNNOW_PROJECT" } });
  const site = await testDb.basSite.create({ data: { orgId: org.orgId, projectId: project.projectId, name: "ZZTEST_RUNNOW_SITE", timezone: NY } });
  await testDb.basStation.create({ data: { siteId: site.siteId, niagaraStationName: "ZZTestRunNowStation", connectionMode: "direct", baseUrl: "https://198.51.100.41" } });
  siteId = site.siteId;
}

async function dropBuilding() {
  await testDb.basStation.deleteMany({ where: { niagaraStationName: "ZZTestRunNowStation" } });
  await testDb.basSite.deleteMany({ where: { name: "ZZTEST_RUNNOW_SITE" } });
  await testDb.basProject.deleteMany({ where: { name: "ZZTEST_RUNNOW_PROJECT" } });
  await testDb.basOrg.deleteMany({ where: { name: "ZZTEST_RUNNOW_ORG" } });
}

/** A weekly Monday 06:00 report of `who`'s: a draft with the library's twenty questions, or with none. */
async function draftReport(who: Employee, name: string, withQuestions = true): Promise<string> {
  const library = withQuestions
    ? await testDb.basLibraryQuestion.findMany({ select: { libraryQuestionId: true }, orderBy: { position: "asc" } })
    : [];
  const created = await createReport(viewerOf(who), {
    name,
    siteId: siteId.toString(),
    presetKey: withQuestions ? "health_weekly" : null,
    analysisWindow: "7d",
    schedule: WEEKLY_MONDAY,
    timeOfDay: "06:00",
    questions: library.map((q) => ({ kind: "library" as const, libraryQuestionId: q.libraryQuestionId.toString() })),
  });
  return created.reportId;
}

async function activeReport(who: Employee, name: string): Promise<string> {
  const id = await draftReport(who, name);
  await changeReportState(viewerOf(who), id, "activate");
  return id;
}

async function pausedReport(who: Employee, name: string): Promise<string> {
  const id = await activeReport(who, name);
  await changeReportState(viewerOf(who), id, "pause");
  return id;
}

const definition = (id: string) => testDb.basReportDefinition.findUniqueOrThrow({ where: { reportId: BigInt(id) } });
const runsOf = (id: string) => testDb.basReportRun.findMany({ where: { reportId: BigInt(id) }, orderBy: { runId: "asc" } });
const names = (list: RunnableReportsList) => list.reports.map((r) => r.name);

/** A clock that reads the run's start three times, then is `minutes` later: past any ceiling shorter than that. */
function clockThatJumps(minutes: number): () => number {
  const t0 = Date.now();
  let reads = 0;
  return () => (++reads <= 3 ? t0 : t0 + minutes * 60_000);
}

beforeAll(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

beforeEach(async () => {
  vi.clearAllMocks();
  resetBasAvailabilityCache();
  await resetDb();
  await dropBuilding();
  await seedChangeOrdersModule();
  await seedBasModule();
  await seedBasReportLibrary(testDb);
  owner = await createEmployee({ email: "zztest.runnow.owner@phb1899.com", firstName: "Olive", lastName: "Owner" });
  other = await createEmployee({ email: "zztest.runnow.other@phb1899.com", firstName: "Otto", lastName: "Other" });
  admin = await createEmployee({ email: "zztest.runnow.admin@phb1899.com", firstName: "Ada", lastName: "Admin" });
  outsider = await createEmployee({ email: "zztest.runnow.outsider@phb1899.com" });
  for (const e of [owner, other, admin]) await grantModule(e.id, BAS_MODULE_KEY);
  await grantModuleAdmin(admin.id, BAS_MODULE_KEY);
  await seedBuilding();
});

afterAll(async () => {
  await resetDb();
  await dropBuilding();
  await disconnectDb();
});

// ---------------------------------------------------------------------------
// What the menu lists
// ---------------------------------------------------------------------------

describe("what the Run now menu lists", () => {
  it("lists a person's own reports and nobody else's - active, paused and draft - by name, and never a deleted schedule", async () => {
    await activeReport(owner, "ZZTEST B active");
    await pausedReport(owner, "ZZTEST A paused");
    await draftReport(owner, "ZZTEST C draft");
    await activeReport(other, "ZZTEST D theirs");

    // Two deleted schedules: one with no run, removed outright, and one
    // with a finished run, which is MARKED deleted and whose row is still
    // in the table. Neither is offered.
    const gone = await draftReport(owner, "ZZTEST E deleted, no runs");
    expect(await deleteReport(viewerOf(owner), gone)).toMatchObject({ deleted: true, runsKept: 0 });
    const marked = await activeReport(owner, "ZZTEST F deleted, runs kept");
    const kept = await enqueueRun(testDb, { reportId: BigInt(marked), trigger: "scheduled", periodEnd: new Date(), startedById: null });
    await testDb.basReportRun.update({ where: { runId: kept.runId }, data: { status: "failed", error: "test", finishedAt: new Date() } });
    expect(await deleteReport(viewerOf(owner), marked)).toMatchObject({ deleted: true, runsKept: 1 });
    expect((await definition(marked)).deletedAt).not.toBeNull();

    const mine = await listRunnableReports(viewerOf(owner));
    expect(names(mine)).toEqual(["ZZTEST A paused", "ZZTEST B active", "ZZTEST C draft"]);
    expect(mine.reportsInDatabase).toBe(3);
    expect(mine.reports.map((r) => r.state)).toEqual(["paused", "active", "draft"]);
    for (const r of mine.reports) {
      // Name, building and state, which is what a row shows; and all three can start.
      expect(r).toMatchObject({ siteName: "ZZTEST_RUNNOW_SITE", isOwner: true, blocked: null, ownerName: "Olive Owner" });
    }

    // Another BAS user sees their own one and none of these.
    const theirs = await listRunnableReports(viewerOf(other));
    expect(names(theirs)).toEqual(["ZZTEST D theirs"]);
    expect(theirs.reportsInDatabase).toBe(1);

    // A module admin may run every report, so every live one is listed,
    // each saying whose it is. Still not the deleted ones.
    const everyones = await listRunnableReports(viewerOf(admin));
    expect(names(everyones)).toEqual(["ZZTEST A paused", "ZZTEST B active", "ZZTEST C draft", "ZZTEST D theirs"]);
    expect(everyones.reports.every((r) => r.isOwner === false)).toBe(true);
    expect(everyones.reports.map((r) => r.ownerName)).toEqual(["Olive Owner", "Olive Owner", "Olive Owner", "Otto Other"]);

    // The menu and the Scheduled list are one rule about whose reports these are.
    const scheduled = await listReports(viewerOf(owner));
    expect(scheduled.reports.map((r) => r.name).sort()).toEqual(names(mine));
  });

  it("says why a report cannot start this moment: no question yet, a run queued, a run running", async () => {
    const ready = await activeReport(owner, "ZZTEST A ready");
    await draftReport(owner, "ZZTEST B empty", false);
    const busy = await activeReport(owner, "ZZTEST C busy");
    await enqueueRun(testDb, { reportId: BigInt(busy), trigger: "scheduled", periodEnd: new Date(), startedById: null });

    const queued = await listRunnableReports(viewerOf(owner));
    expect(queued.reports.map((r) => [r.name, r.blocked])).toEqual([
      ["ZZTEST A ready", null],
      ["ZZTEST B empty", "no_questions"],
      ["ZZTEST C busy", "run_queued"],
    ]);

    // Claimed by a worker: running, and still in the way.
    await claimNextRun();
    const running = await listRunnableReports(viewerOf(owner));
    expect(running.reports.find((r) => r.name === "ZZTEST C busy")?.blocked).toBe("run_running");

    // Finished: free again. A finished run is never in the way.
    await testDb.basReportRun.updateMany({ where: { reportId: BigInt(busy) }, data: { status: "failed", error: "test", finishedAt: new Date() } });
    const after = await listRunnableReports(viewerOf(owner));
    expect(after.reports.find((r) => r.name === "ZZTEST C busy")?.blocked).toBeNull();
    expect(after.reports.find((r) => r.reportId === ready)?.blocked).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Running several
// ---------------------------------------------------------------------------

describe("Run now on a selection", () => {
  it("starts each report once, reports each refusal with its reason, and never undoes a start because another was refused", async () => {
    const a = await activeReport(owner, "ZZTEST A active");
    const b = await activeReport(owner, "ZZTEST B busy");
    const c = await pausedReport(owner, "ZZTEST C paused");
    const d = await draftReport(owner, "ZZTEST D empty", false);
    const e = await draftReport(owner, "ZZTEST E draft");
    const theirs = await activeReport(other, "ZZTEST F theirs");
    // B already has a run queued - by the scheduler, so the audit count below is this request's alone.
    const inTheWay = await enqueueRun(testDb, { reportId: BigInt(b), trigger: "scheduled", periodEnd: new Date(), startedById: null });

    // In the order asked; A is asked for twice.
    const { outcomes } = await requestRuns(viewerOf(owner), [a, b, c, d, theirs, "999999999", a, e]);

    // One outcome per report, in the order asked: the repeated id was asked once.
    expect(outcomes.map((o) => o.reportId)).toEqual([a, b, c, d, theirs, "999999999", e]);
    expect(outcomes.map((o) => [o.started, o.code])).toEqual([
      [true, null],
      [false, "run_in_flight"],
      [true, null], // paused: listed, and can be run
      [false, "report_not_ready"],
      [false, "report_not_found"], // somebody else's: it does not exist
      [false, "report_not_found"],
      [true, null], // a draft with questions, as it always could
    ]);
    // Every refusal carries the sentence the single Run now would have shown.
    expect(outcomes[1]!.reason).toBe("A run of this report is already queued. Wait for it to finish; it is on the Reports list.");
    expect(outcomes[3]!.reason).toBe("Add at least one question before running the report.");
    expect(outcomes[4]!.reason).toBe("That report does not exist, or you do not have access to it.");
    for (const o of outcomes) expect(o.started ? o.runId : o.reason).toEqual(expect.any(String));

    // What is in the queue: ONE manual run each for A, C and E, the caller's.
    for (const id of [a, c, e]) {
      const rows = await runsOf(id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: "queued", trigger: "manual", startedById: owner.id });
      expect(rows[0]!.runId.toString()).toBe(outcomes.find((o) => o.reportId === id)!.runId);
    }
    // B keeps exactly the run it had; nothing was queued for the empty one or for somebody else's.
    expect((await runsOf(b)).map((r) => r.runId)).toEqual([inTheWay.runId]);
    expect(await runsOf(d)).toHaveLength(0);
    expect(await runsOf(theirs)).toHaveLength(0);

    // Audited as three single Run nows - the same row a single one writes.
    const audited = await auditRows("bas.report_run_requested");
    expect(audited).toHaveLength(3);
    expect(audited.map((row) => (row.metadata as { reportId: string }).reportId).sort()).toEqual([a, c, e].sort());
    for (const row of audited) expect(row).toMatchObject({ actorEmployeeId: owner.id, metadata: { trigger: "manual" } });

    // Running a paused report or a draft does not activate it, and emails
    // nobody here: no delivery row is written by a request.
    expect((await definition(c)).state).toBe("paused");
    expect((await definition(e)).state).toBe("draft");
    expect(await testDb.basReportDelivery.count()).toBe(0);

    // Asked again at once: every one is now in flight, every one is
    // refused, and the three runs that started are still there.
    const again = await requestRuns(viewerOf(owner), [a, c, e]);
    expect(again.outcomes.map((o) => o.code)).toEqual(["run_in_flight", "run_in_flight", "run_in_flight"]);
    expect(await testDb.basReportRun.count({ where: { status: "queued", trigger: "manual" } })).toBe(3);
  });

  it("lets a module admin run anybody's report, as the admin, and refuses a BAS user who is neither owner nor admin", async () => {
    const mine = await activeReport(owner, "ZZTEST A owner's");
    const refused = await requestRuns(viewerOf(other), [mine]);
    expect(refused.outcomes).toEqual([
      { reportId: mine, started: false, runId: null, code: "report_not_found", reason: "That report does not exist, or you do not have access to it." },
    ]);
    expect(await runsOf(mine)).toHaveLength(0);

    const started = await requestRuns(viewerOf(admin), [mine]);
    expect(started.outcomes[0]).toMatchObject({ started: true });
    expect((await runsOf(mine))[0]).toMatchObject({ trigger: "manual", startedById: admin.id });
  });

  it("does not bypass the safety ceiling: a run queued from the menu is executed under the module's ceiling and stops at it", async () => {
    const a = await activeReport(owner, "ZZTEST A capped");
    const b = await activeReport(owner, "ZZTEST B capped");
    // The module's ceiling, lowered by an admin: $3.00 and five minutes a run.
    await setSafetyCeiling(viewerOf(admin), { ceilingUsd: 3, ceilingMinutes: 5 });
    expect(DEFAULT_SAFETY_CEILING.minutes).not.toBe(5);

    const { outcomes } = await requestRuns(viewerOf(owner), [a, b]);
    expect(outcomes.every((o) => o.started)).toBe(true);

    // The worker takes each as it takes any queued run. Six minutes pass
    // on its clock: past the ceiling, so each finishes partial and says so.
    for (const outcome of outcomes) {
      const claim = await workOnce({ narrator: createFixedNarrator(), pdf: null, clock: clockThatJumps(6) });
      expect(claim?.runId.toString()).toBe(outcome.runId);
      const row = await testDb.basReportRun.findUniqueOrThrow({ where: { runId: BigInt(outcome.runId!) } });
      expect(row.status).toBe("partial");
      expect(row.partialReason).toMatch(/^Safety ceiling of 5 min reached after \d+ min: Q\d+/);
      // And the dollar half that applied is stamped on the run: the module's, not a default.
      expect(Number(row.budgetUsd)).toBe(3);
    }
    expect(await workOnce({ narrator: createFixedNarrator(), pdf: null })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The route
// ---------------------------------------------------------------------------

describe("GET and POST /api/modules/bas/reports/run-now", () => {
  it("answers the menu's list to a BAS user and 404 to someone without the grant", async () => {
    await activeReport(owner, "ZZTEST A active");
    signedInAs(owner.entraOid!);
    const response = await runNowListRoute();
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as { data: RunnableReportsList };
    expect(data.reports).toEqual([
      expect.objectContaining({ name: "ZZTEST A active", siteName: "ZZTEST_RUNNOW_SITE", state: "active", blocked: null }),
    ]);

    signedInAs(outsider.entraOid!);
    expect((await runNowListRoute()).status).toBe(404);
    expect((await runNowRoute(post({ reportIds: ["1"] }))).status).toBe(404);
  });

  it("answers 200 with what happened to each report, whatever the mix, and 422 to a body that is not a list of ids", async () => {
    const a = await activeReport(owner, "ZZTEST A active");
    const b = await draftReport(owner, "ZZTEST B empty", false);
    signedInAs(owner.entraOid!);

    const response = await runNowRoute(post({ reportIds: [a, b] }));
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as { data: RunRequestsResult };
    expect(data.outcomes.map((o) => [o.reportId, o.started, o.code])).toEqual([
      [a, true, null],
      [b, false, "report_not_ready"],
    ]);
    expect(await runsOf(a)).toHaveLength(1);

    // Every one refused is still a 200: the answer is per report.
    const none = await runNowRoute(post({ reportIds: [a, b] }));
    expect(none.status).toBe(200);
    expect(((await none.json()) as { data: RunRequestsResult }).data.outcomes.map((o) => o.code)).toEqual(["run_in_flight", "report_not_ready"]);
    expect(await runsOf(a)).toHaveLength(1);

    // Not a list of ids: refused whole, before anything is queued.
    for (const body of [{}, { reportIds: [] }, { reportIds: ["abc"] }, { reportIds: [a], force: true }, { reportIds: a }, null]) {
      expect((await runNowRoute(post(body))).status, JSON.stringify(body)).toBe(422);
    }
    expect(await runsOf(a)).toHaveLength(1);

    // Another BAS user naming this report by id: 200, and told it does not exist.
    signedInAs(other.entraOid!);
    const guessed = await runNowRoute(post({ reportIds: [a] }));
    expect(guessed.status).toBe(200);
    expect(((await guessed.json()) as { data: RunRequestsResult }).data.outcomes[0]).toMatchObject({ started: false, code: "report_not_found" });
    expect(await runsOf(a)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// The two buttons after a save, as the two requests they make
// ---------------------------------------------------------------------------

describe("Activate, and Activate and run now", () => {
  it("activates a draft and a paused report with the next run time, and starts exactly one run through the Run now path", async () => {
    const draft = await draftReport(owner, "ZZTEST A draft");
    const paused = await pausedReport(owner, "ZZTEST B paused");
    expect((await definition(paused)).nextRunAt).toBeNull();

    // Activate: active, with a next run after now, and no run started.
    for (const id of [draft, paused]) {
      const change = await changeReportState(viewerOf(owner), id, "activate");
      expect(change.state).toBe("active");
      expect(new Date(change.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
      expect((await definition(id)).nextRunAt?.toISOString()).toBe(change.nextRunAt);
      expect(await runsOf(id)).toHaveLength(0);
    }

    // ...and run now: the menu's own request, for the one report. One manual run.
    const { outcomes } = await requestRuns(viewerOf(owner), [draft]);
    expect(outcomes).toEqual([{ reportId: draft, started: true, runId: expect.any(String), code: null, reason: null }]);
    expect(await runsOf(draft)).toHaveLength(1);
    expect((await runsOf(draft))[0]).toMatchObject({ status: "queued", trigger: "manual", startedById: owner.id });
    // The schedule is untouched by the manual run.
    expect((await definition(draft)).state).toBe("active");
  });

  it("refuses to activate an active report, an empty one, and one paused because its owner is disabled", async () => {
    const active = await activeReport(owner, "ZZTEST A active");
    await expect(changeReportState(viewerOf(owner), active, "activate")).rejects.toMatchObject({ code: "invalid_state" });

    const empty = await draftReport(owner, "ZZTEST B empty", false);
    await expect(changeReportState(viewerOf(owner), empty, "activate")).rejects.toMatchObject({ code: "report_not_ready" });

    const orphaned = await activeReport(owner, "ZZTEST C orphaned");
    await testDb.basReportDefinition.update({
      where: { reportId: BigInt(orphaned) },
      data: { state: "paused_owner_disabled", pausedReason: "The owner's account is disabled.", nextRunAt: null },
    });
    await expect(changeReportState(viewerOf(admin), orphaned, "activate")).rejects.toMatchObject({ code: "invalid_state" });
  });
});
