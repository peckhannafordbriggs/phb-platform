import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { analyzeScheduleSchema } from "@/lib/modules/freeze-protection/schemas";
import {
  BAS_REPORTS_FEATURE,
  BAS_TREND_FEATURE,
  NO_PERSON,
  NO_PROJECT,
  getModuleUsage,
  parseUsageTab,
} from "@/lib/admin/usage";
import { USAGE_PRICES, priceOf } from "@/lib/usage/pricing";
import { fromAnthropicUsage, recordAiUsage, setUsageProject, withUsageContext } from "@/lib/usage/record";
import { createEmployee, disconnectDb, resetDb, testDb } from "./db";

/**
 * The platform's own AI usage record (lib/usage/record.ts) and Admin -> Usage's
 * figures over it (lib/admin/usage.ts), against the real
 * test database. The module calls themselves are covered where they are made:
 * each records right after its API response.
 */

beforeEach(async () => {
  await resetDb();
});
afterAll(async () => {
  await disconnectDb();
});

const tokens = (input: number, output = 0) => ({ inputTokens: input, outputTokens: output, cacheReadTokens: 0, cacheWriteTokens: 0 });

describe("prices", () => {
  it("prices Haiku and Sonnet per million tokens, Haiku's long prompts at five times, an unknown model at nothing", () => {
    expect(priceOf("claude-haiku-5-5", tokens(18_000, 60))).toBeCloseTo(0.00183, 6);
    expect(priceOf("claude-sonnet-5-5", tokens(10_000, 500))).toBeCloseTo(0.025, 6);
    expect(priceOf("claude-haiku-5-5", tokens(200_000, 0))).toBeCloseTo(0.1, 6); // 0.02 x 5
    expect(priceOf("claude-sonnet-5-5", { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 })).toBe(0.1);
    expect(priceOf("some-future-model", tokens(1000))).toBeNull();
    expect(Object.keys(USAGE_PRICES)).toContain("text-embedding-3-small");
  });

  it("reads the counts an Anthropic response carries", () => {
    expect(
      fromAnthropicUsage({ input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 5, cache_creation_input_tokens: null }),
    ).toEqual({ inputTokens: 10, outputTokens: 2, cacheReadTokens: 5, cacheWriteTokens: 0 });
    expect(fromAnthropicUsage(undefined)).toEqual(tokens(0));
  });
});

describe("recording", () => {
  it("writes a call at once outside a request, with its cost", async () => {
    const me = await createEmployee();
    await recordAiUsage(
      { moduleKey: "knowledge-base", feature: "kb.embed_index", model: "text-embedding-3-small", tokens: tokens(1_000_000), ref: "sync-1" },
      { employeeId: me.id },
    );
    expect(await testDb.aiUsageEvent.findFirstOrThrow()).toMatchObject({
      moduleKey: "knowledge-base",
      feature: "kb.embed_index",
      employeeId: me.id,
      inputTokens: 1_000_000,
      ref: "sync-1",
    });
    expect(Number((await testDb.aiUsageEvent.findFirstOrThrow()).costUsd)).toBeCloseTo(0.02, 6);
  });

  it("holds a request's calls and writes them at the end with its person and the project decided along the way", async () => {
    const me = await createEmployee();
    await withUsageContext({ employeeId: me.id }, async () => {
      await recordAiUsage({ moduleKey: "knowledge-base", feature: "kb.followup", model: "claude-haiku-5-5", tokens: tokens(1500, 30) });
      expect(await testDb.aiUsageEvent.count()).toBe(0); // held until the end
      setUsageProject(async () => "224070 UC Old Chem");
      await recordAiUsage({ moduleKey: "knowledge-base", feature: "kb.answer", model: "claude-sonnet-5-5", tokens: tokens(9000, 400) });
    });
    const rows = await testDb.aiUsageEvent.findMany({ orderBy: { feature: "asc" } });
    expect(rows.map((r) => [r.feature, r.employeeId, r.project])).toEqual([
      ["kb.answer", me.id, "224070 UC Old Chem"],
      ["kb.followup", me.id, "224070 UC Old Chem"],
    ]);
  });

  it("still writes what was spent when the work fails, and never fails the work itself", async () => {
    await expect(
      withUsageContext({ employeeId: null }, async () => {
        await recordAiUsage({ moduleKey: "freeze-protection", feature: "fp.schedule_import", model: "claude-sonnet-5-5", tokens: tokens(5000, 800) });
        throw new Error("the model's answer could not be read");
      }),
    ).rejects.toThrow(/could not be read/);
    expect(await testDb.aiUsageEvent.count()).toBe(1);

    // An unknown employee id breaks the foreign key: logged and dropped, the caller is untouched.
    await expect(
      recordAiUsage(
        { moduleKey: "freeze-protection", feature: "fp.schedule_import", model: "claude-sonnet-5-5", tokens: tokens(1) },
        { employeeId: "00000000-0000-0000-0000-000000000000" },
      ),
    ).resolves.toBeUndefined();
  });

  it("records a model with no price with its tokens and no dollars", async () => {
    await recordAiUsage({ moduleKey: "knowledge-base", feature: "kb.answer", model: "claude-next", tokens: tokens(100, 10) });
    expect((await testDb.aiUsageEvent.findFirstOrThrow()).costUsd).toBeNull();
  });
});

describe("Admin -> Usage's figures", () => {
  it("totals one module's calls in the range by feature, person and project, apart from other modules", async () => {
    const ann = await createEmployee({ firstName: "Ann", lastName: "Lee" });
    const now = new Date("2026-12-01T17:00:00Z");
    const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);
    const row = (over: Record<string, unknown>) => ({
      moduleKey: "knowledge-base",
      feature: "kb.answer",
      model: "claude-sonnet-5-5",
      inputTokens: 1000,
      outputTokens: 100,
      costUsd: "0.050000",
      ...over,
    });
    await testDb.aiUsageEvent.createMany({
      data: [
        row({ employeeId: ann.id, project: "224070 UC Old Chem", createdAt: at(1) }),
        row({ feature: "kb.rerank", model: "claude-haiku-5-5", costUsd: "0.002000", employeeId: ann.id, createdAt: at(1) }),
        row({ feature: "kb.embed_index", model: "text-embedding-3-small", costUsd: "0.600000", createdAt: at(3) }),
        row({ feature: "kb.answer", model: "claude-next", costUsd: null, employeeId: ann.id, createdAt: at(2) }),
        row({ createdAt: at(45) }), // outside 30 days
        row({ moduleKey: "freeze-protection", feature: "fp.schedule_import", createdAt: at(1) }), // another module
      ],
    });

    const usage = await getModuleUsage("knowledge-base", "30d", now);
    expect(usage.totals).toMatchObject({ calls: 4, people: 1 });
    expect(usage.totals.spend).toBeCloseTo(0.652, 6);
    expect(usage.unpriced).toBe(1);
    expect(usage.byFeature.map((r) => [r.label, r.runs])).toEqual([
      ["Indexing embeddings", 1],
      ["Answers (Sonnet)", 2],
      ["Re-sort (Haiku)", 1],
    ]);
    expect(usage.byPerson.map((r) => r.label)).toEqual([NO_PERSON, "Ann Lee"]);
    expect(usage.byProject.map((r) => r.label)).toEqual([NO_PROJECT, "224070 UC Old Chem"]);
    expect(usage.days).toHaveLength(30);
    expect(usage.topCalls[0]).toMatchObject({ feature: "Indexing embeddings", person: NO_PERSON });

    const fp = await getModuleUsage("freeze-protection", "7d", now);
    expect(fp.totals.calls).toBe(1);
  });

  it("opens on the first tab for anything it does not know", () => {
    expect(parseUsageTab("freeze-protection")).toBe("freeze-protection");
    expect(parseUsageTab("cost-intelligence")).toBe("cost-intelligence");
    expect(parseUsageTab("bas")).toBe("bas");
    expect(parseUsageTab("change-orders")).toBe("knowledge-base");
    expect(parseUsageTab(undefined)).toBe("knowledge-base");
  });
});

describe("Cost Intelligence: runs from the worker's step costs", () => {
  it("counts a run once, its steps summed, by workflow, person and project", async () => {
    const ann = await createEmployee({ firstName: "Ann", lastName: "Lee" });
    const now = new Date("2026-12-01T17:00:00Z");
    const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);
    const project = await testDb.cipProject.create({
      data: { folderName: "Anderson", locationPath: "x", fileCount: 1, totalBytes: 1n, lastSynced: now },
    });
    const run = await testDb.cipRun.create({
      data: {
        workflowName: "Kickoff",
        projectId: project.id,
        steps: [{ folderName: "phb-bid-kickoff", name: "k", version: 1 }, { folderName: "phb-bid-tab", name: "t", version: 1 }],
        model: "m",
        budgetUsd: 5,
        startedById: ann.id,
        status: "succeeded",
      },
    });
    for (const [step, cost, daysAgo] of [[0, 1.2, 1], [1, 0.5, 1], [0, 9, 45]] as const) {
      await testDb.cipRunEvent.create({
        data: { runId: run.id, step, type: "step_cost", message: "", data: { cost, input: 1000, output: 100 }, at: at(daysAgo) },
      });
    }

    const usage = await getModuleUsage("cost-intelligence", "30d", now);
    expect(usage.unit.plural).toBe("Runs");
    expect(usage.totals).toMatchObject({ calls: 1, tokens: 2200, people: 1 });
    expect(usage.totals.spend).toBeCloseTo(1.7, 6);
    expect(usage.byFeature).toEqual([{ label: "Kickoff", runs: 1, tokens: 2200, spend: expect.closeTo(1.7) }]);
    expect(usage.byPerson.map((r) => r.label)).toEqual(["Ann Lee"]);
    expect(usage.byProject.map((r) => r.label)).toEqual(["Anderson"]);
    expect(usage.topCalls[0]).toMatchObject({ feature: "Kickoff", spend: expect.closeTo(1.7) });
  });
});

describe("Building Automation: reports, trend summaries and Analyze questions", () => {
  const NAME = "ZZTEST_ADMIN_USAGE";
  async function dropBuilding() {
    await testDb.basPoint.deleteMany({ where: { station: { site: { name: NAME } } } });
    await testDb.basStation.deleteMany({ where: { site: { name: NAME } } });
    await testDb.basSite.deleteMany({ where: { name: NAME } });
    await testDb.basProject.deleteMany({ where: { name: NAME } });
    await testDb.basOrg.deleteMany({ where: { name: NAME } });
  }

  it("reads each from its own table, a scheduled report under its owner, an Analyze question's calls as one request", async () => {
    await dropBuilding();
    const owner = await createEmployee({ firstName: "Ann", lastName: "Lee" });
    const asker = await createEmployee({ firstName: "Bo", lastName: "Ray" });
    // Analyze rows are written now, so the window ends a minute from now.
    const now = new Date(Date.now() + 60_000);
    const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);
    const org = await testDb.basOrg.create({ data: { name: NAME } });
    const project = await testDb.basProject.create({ data: { orgId: org.orgId, name: NAME } });
    const site = await testDb.basSite.create({ data: { orgId: org.orgId, projectId: project.projectId, name: NAME, timezone: "America/New_York" } });
    const station = await testDb.basStation.create({ data: { siteId: site.siteId, niagaraStationName: "ZZTestUsage" } });
    const point = await testDb.basPoint.create({
      data: { stationId: station.stationId, niagaraHistoryName: "ZZ_SpaceTemp", dataType: "real", fullPolicy: "roll" },
    });
    try {
      const report = await testDb.basReportDefinition.create({
        data: { ownerEmployeeId: owner.id, name: "Weekly", siteId: site.siteId, scheduleKind: "weekly", timeOfDay: "06:00" },
      });
      await testDb.basReportRun.create({
        data: {
          reportId: report.reportId,
          status: "succeeded",
          trigger: "scheduled",
          periodStart: at(8),
          periodEnd: at(1),
          timezone: "America/New_York",
          budgetUsd: "10.00",
          costUsd: "0.300000",
          inputTokens: 4000,
          outputTokens: 500,
          startedAt: at(1),
          finishedAt: at(1),
          heartbeatAt: at(1),
          attempts: 1,
          reportJson: { version: 1 },
          reportHtml: "<!doctype html>",
        },
      });
      // Queued: nothing spent, never counted.
      await testDb.basReportRun.create({
        data: { reportId: report.reportId, status: "queued", trigger: "manual", periodStart: at(8), periodEnd: at(1), timezone: "America/New_York", budgetUsd: "10.00" },
      });
      await testDb.basTrendSummary.create({
        data: {
          pointId: point.pointId,
          rangeKey: "days:7",
          rangeFrom: at(8),
          rangeTo: at(1),
          stats: {},
          summary: "The space held 71 °F.",
          model: "claude-opus-5-5",
          inputTokens: 1000,
          outputTokens: 200,
          costUsd: "0.0100",
          requestedById: asker.id,
          createdAt: at(2),
        },
      });
      await withUsageContext({ employeeId: asker.id }, async () => {
        await recordAiUsage({ moduleKey: "bas", feature: "bas.analyze", model: "claude-opus-5", tokens: tokens(2000, 100), ref: "q1" });
        await recordAiUsage({ moduleKey: "bas", feature: "bas.analyze", model: "claude-opus-5", tokens: tokens(1000, 300), ref: "q1" });
      });

      const usage = await getModuleUsage("bas", "30d", now);
      expect(usage.unit.plural).toBe("Requests");
      expect(usage.totals).toMatchObject({ calls: 3, people: 2 });
      expect(usage.byFeature.map((r) => [r.label, r.runs])).toEqual([
        [BAS_REPORTS_FEATURE, 1],
        ["Analyze questions", 1],
        [BAS_TREND_FEATURE, 1],
      ]);
      expect(usage.byPerson.map((r) => r.label).sort()).toEqual(["Ann Lee", "Bo Ray"]);
      expect(usage.byProject.map((r) => r.label).sort()).toEqual([NAME, NO_PROJECT].sort());
      expect(usage.topCalls[0]).toMatchObject({ feature: BAS_REPORTS_FEATURE, person: "Ann Lee", project: NAME, tokens: 4500 });
      const analyze = usage.topCalls.find((c) => c.feature === "Analyze questions");
      expect(analyze).toMatchObject({ tokens: 3400 });
    } finally {
      await testDb.basReportRun.deleteMany({});
      await testDb.basReportDefinition.deleteMany({});
      await testDb.basTrendSummary.deleteMany({});
      await dropBuilding();
    }
  });
});

describe("Freeze Protection sends its project with each schedule", () => {
  const block = { key: "k", page: 1, sheet: null, title: "AHU Schedule", part: null, text: "AHU-1 ...", marks: 0 };
  it("accepts a project id, or none from an older page, and refuses anything else", () => {
    expect(analyzeScheduleSchema.safeParse({ ...block, projectId: "42" }).success).toBe(true);
    expect(analyzeScheduleSchema.safeParse(block).success).toBe(true);
    expect(analyzeScheduleSchema.safeParse({ ...block, projectId: "42; drop" }).success).toBe(false);
  });
});

describe("Usage is an Admin page, not a module", () => {
  it("is guarded like the audit log and registers no module row anywhere", () => {
    const page = readFileSync("app/(platform)/admin/usage/page.tsx", "utf8");
    expect(page).toMatch(/requireAdmin\(\)/);
    expect(page).not.toMatch(/requireModuleAccess/);
    for (const dir of readdirSync("prisma/migrations", { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const sql = readFileSync(`prisma/migrations/${dir.name}/migration.sql`, "utf8");
      expect(sql, dir.name).not.toMatch(/'usage'/);
    }
    expect(readFileSync("prisma/seed.ts", "utf8")).not.toMatch(/key: "usage"/);
    // Reached from the sidebar only: the Employees screen does not link to it.
    expect(readFileSync("app/(platform)/admin/admin-shell.tsx", "utf8")).not.toMatch(/\/admin\/usage/);
    expect(readFileSync("components/sidebar.tsx", "utf8")).toMatch(/href="\/admin\/usage"/);
  });
});
