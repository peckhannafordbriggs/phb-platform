import { prisma } from "@/lib/db";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { COST_INTELLIGENCE_MODULE_KEY } from "@/lib/modules/cost-intelligence/constants";
import { FREEZE_PROTECTION_MODULE_KEY } from "@/lib/modules/freeze-protection/constants";
import { KNOWLEDGE_BASE_MODULE_KEY } from "@/lib/modules/knowledge-base/constants";
import {
  DAY_MS,
  USAGE_RANGES,
  addToTally,
  dayKey,
  monthLabel,
  rangeDays,
  tallyRows,
  type Tally,
  type UsageDay,
  type UsageMonth,
  type UsageRange,
  type UsageRow,
} from "@/lib/usage/range";

/**
 * Admin -> Usage's figures (2026-12-01): what one module spent on AI over a
 * range of New York days, one tab per module.
 *
 * Each module's spend is read from where it is already recorded, so a tab has
 * its whole history and nothing is counted twice:
 *
 * - Knowledge Base, Freeze Protection: `ai_usage_events`, one row per model
 *   call (lib/usage/record.ts). A use is one call.
 * - Cost Intelligence: the worker's `step_cost` events on `cip_run_events`,
 *   the source of the module's own Usage page. A use is one run, its steps
 *   summed; it counts on the day each step last spent.
 * - Building Automation: finished report runs (`bas_report_runs`, the day
 *   they finished, the narrative and any planner questions together), trend
 *   summaries (`bas_trend_summaries`, one row per call), and Analyze tab
 *   questions (`ai_usage_events` from 2026-12-01, a question's plan and
 *   summary calls one use). A report's planner calls are inside its run's
 *   cost and are not recorded again.
 */

export const NO_PERSON = "The platform (no person)";
export const NO_PROJECT = "No single project";

export type UsageUnit = {
  /** "Calls": the count tile and the breakdown column. */
  plural: string;
  /** "Per call": the breakdown column. */
  per: string;
  /** "call": the unpriced sentence and the empty table. */
  one: string;
};

const CALLS: UsageUnit = { plural: "Calls", per: "Per call", one: "call" };
const RUNS: UsageUnit = { plural: "Runs", per: "Per run", one: "run" };
const REQUESTS: UsageUnit = { plural: "Requests", per: "Per request", one: "request" };

export const USAGE_TABS = [
  { moduleKey: KNOWLEDGE_BASE_MODULE_KEY, label: "Knowledge Base", unit: CALLS },
  { moduleKey: FREEZE_PROTECTION_MODULE_KEY, label: "Freeze Protection", unit: CALLS },
  { moduleKey: COST_INTELLIGENCE_MODULE_KEY, label: "Cost Intelligence", unit: RUNS },
  { moduleKey: BAS_MODULE_KEY, label: "Building Automation", unit: REQUESTS },
] as const;

export type UsageTabKey = (typeof USAGE_TABS)[number]["moduleKey"];

export const parseUsageTab = (raw: unknown): UsageTabKey =>
  USAGE_TABS.find((t) => t.moduleKey === raw)?.moduleKey ?? USAGE_TABS[0].moduleKey;

/** What each recorded feature is called on screen. A feature not here shows as recorded. */
export const FEATURE_LABELS: Readonly<Record<string, string>> = {
  "kb.answer": "Answers (Sonnet)",
  "kb.rerank": "Re-sort (Haiku)",
  "kb.followup": "Follow-up rewrite (Haiku)",
  "kb.embed_index": "Indexing embeddings",
  "fp.schedule_import": "Schedule import",
  "bas.analyze": "Analyze questions",
};

export const featureLabel = (feature: string) => FEATURE_LABELS[feature] ?? feature;

/** The BAS features read from their own tables. */
export const BAS_REPORTS_FEATURE = "Reports";
export const BAS_TREND_FEATURE = "Explain this trend";

export type UsageCall = {
  id: string;
  at: Date;
  feature: string;
  person: string;
  project: string;
  tokens: number;
  spend: number;
};

export type ModuleUsage = {
  moduleKey: UsageTabKey;
  unit: UsageUnit;
  range: UsageRange;
  totals: { calls: number; tokens: number; spend: number; people: number };
  /** Uses with a call whose model has no price: counted, tokens shown, no dollars. */
  unpriced: number;
  thisMonth: UsageMonth;
  days: UsageDay[];
  byFeature: UsageRow[];
  byPerson: UsageRow[];
  byProject: UsageRow[];
  topCalls: UsageCall[];
};

export const TOP_CALLS = 10;

/**
 * One piece of spend, whatever table it came from. `use` is what the tab
 * counts (a call, a run, a request); several entries can share one.
 */
type Entry = {
  use: string;
  at: Date;
  feature: string;
  person: string | null;
  project: string | null;
  tokens: number;
  /** null: a model with no price. */
  spend: number | null;
};

const personName = (e: { firstName: string; lastName: string } | null | undefined) =>
  e ? `${e.firstName} ${e.lastName}`.trim() : null;

async function recordedEntries(moduleKey: string, since: Date): Promise<Entry[]> {
  const events = await prisma.aiUsageEvent.findMany({
    where: { moduleKey, createdAt: { gte: since } },
    select: {
      id: true,
      feature: true,
      inputTokens: true,
      outputTokens: true,
      cacheReadTokens: true,
      cacheWriteTokens: true,
      costUsd: true,
      project: true,
      ref: true,
      createdAt: true,
      employee: { select: { firstName: true, lastName: true } },
    },
  });
  return events.map((e) => ({
    // An Analyze question's plan and summary share a ref: one request. Every other call is its own use.
    use: e.feature === "bas.analyze" && e.ref ? `analyze:${e.ref}` : `event:${e.id}`,
    at: e.createdAt,
    feature: featureLabel(e.feature),
    person: personName(e.employee),
    project: e.project,
    tokens: e.inputTokens + e.outputTokens + e.cacheReadTokens + e.cacheWriteTokens,
    spend: e.costUsd === null ? null : Number(e.costUsd),
  }));
}

async function costIntelligenceEntries(since: Date): Promise<Entry[]> {
  const events = await prisma.cipRunEvent.findMany({
    where: { type: "step_cost", at: { gte: since } },
    select: {
      runId: true,
      data: true,
      at: true,
      run: {
        select: {
          workflowName: true,
          project: { select: { folderName: true } },
          startedBy: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });
  return events.map((e) => {
    const data = (e.data ?? {}) as { cost?: number; input?: number; output?: number };
    return {
      use: `cip:${e.runId.toString()}`,
      at: e.at,
      feature: e.run.workflowName,
      person: personName(e.run.startedBy),
      project: e.run.project.folderName,
      tokens: (data.input ?? 0) + (data.output ?? 0),
      spend: data.cost ?? 0,
    };
  });
}

const REPORT_FINISHED = ["succeeded", "partial", "failed"];

async function basEntries(since: Date): Promise<Entry[]> {
  const [runs, summaries, analyze] = await Promise.all([
    prisma.basReportRun.findMany({
      where: { status: { in: REPORT_FINISHED }, finishedAt: { gte: since } },
      select: {
        runId: true,
        finishedAt: true,
        costUsd: true,
        inputTokens: true,
        outputTokens: true,
        startedBy: { select: { firstName: true, lastName: true } },
        report: {
          select: {
            site: { select: { name: true } },
            owner: { select: { firstName: true, lastName: true } },
          },
        },
      },
    }),
    prisma.basTrendSummary.findMany({
      where: { createdAt: { gte: since } },
      select: {
        summaryId: true,
        createdAt: true,
        costUsd: true,
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
        requestedBy: { select: { firstName: true, lastName: true } },
        point: { select: { station: { select: { site: { select: { name: true } } } } } },
      },
    }),
    recordedEntries(BAS_MODULE_KEY, since),
  ]);

  return [
    ...runs.map((r) => ({
      use: `report:${r.runId.toString()}`,
      at: r.finishedAt!,
      feature: BAS_REPORTS_FEATURE,
      // A scheduled run has no one who pressed a button; it runs for the report's owner.
      person: personName(r.startedBy) ?? personName(r.report.owner),
      project: r.report.site.name,
      tokens: r.inputTokens + r.outputTokens,
      spend: Number(r.costUsd),
    })),
    ...summaries.map((s) => ({
      use: `trend:${s.summaryId.toString()}`,
      at: s.createdAt,
      feature: BAS_TREND_FEATURE,
      person: personName(s.requestedBy),
      project: s.point.station.site.name,
      tokens: s.inputTokens + s.outputTokens + s.cacheReadTokens + s.cacheWriteTokens,
      spend: Number(s.costUsd),
    })),
    ...analyze,
  ];
}

function entriesFor(moduleKey: UsageTabKey, since: Date): Promise<Entry[]> {
  if (moduleKey === COST_INTELLIGENCE_MODULE_KEY) return costIntelligenceEntries(since);
  if (moduleKey === BAS_MODULE_KEY) return basEntries(since);
  return recordedEntries(moduleKey, since);
}

export async function getModuleUsage(moduleKey: UsageTabKey, range: UsageRange, now = new Date()): Promise<ModuleUsage> {
  const tab = USAGE_TABS.find((t) => t.moduleKey === moduleKey)!;
  const count = USAGE_RANGES[range];
  const today = dayKey(now);
  const days = rangeDays(today, count);
  const first = days[0]!.date;
  const month = today.slice(0, 7);

  // Wide enough for the range and the whole current month; the day keys do the exact cut.
  const since = new Date(now.getTime() - (Math.max(count, 31) + 1) * DAY_MS);
  const entries = (await entriesFor(moduleKey, since)).filter((e) => e.at.getTime() <= now.getTime());

  const perDay = new Map<string, number>();
  const byFeature: Tally = new Map();
  const byPerson: Tally = new Map();
  const byProject: Tally = new Map();
  const people = new Set<string>();
  const uses = new Map<string, UsageCall>();
  const unpriced = new Set<string>();
  let thisMonth = 0;

  for (const e of entries) {
    const spend = e.spend ?? 0;
    const key = dayKey(e.at);
    if (key.startsWith(month)) thisMonth += spend;
    if (key < first) continue;

    const person = e.person ?? NO_PERSON;
    const project = e.project ?? NO_PROJECT;
    if (e.spend === null) unpriced.add(e.use);
    if (e.person) people.add(e.person);
    perDay.set(key, (perDay.get(key) ?? 0) + spend);
    addToTally(byFeature, e.feature, e.use, e.tokens, spend);
    addToTally(byPerson, person, e.use, e.tokens, spend);
    addToTally(byProject, project, e.use, e.tokens, spend);

    const use = uses.get(e.use) ?? { id: e.use, at: e.at, feature: e.feature, person, project, tokens: 0, spend: 0 };
    use.tokens += e.tokens;
    use.spend += spend;
    if (e.at < use.at) use.at = e.at;
    uses.set(e.use, use);
  }

  const all = [...uses.values()];
  return {
    moduleKey,
    unit: tab.unit,
    range,
    totals: {
      calls: all.length,
      tokens: all.reduce((a, u) => a + u.tokens, 0),
      spend: all.reduce((a, u) => a + u.spend, 0),
      people: people.size,
    },
    unpriced: unpriced.size,
    thisMonth: { label: monthLabel(month), spend: thisMonth },
    days: days.map((d) => ({ ...d, spend: perDay.get(d.date) ?? 0 })),
    byFeature: tallyRows(byFeature),
    byPerson: tallyRows(byPerson),
    byProject: tallyRows(byProject),
    topCalls: all.sort((a, b) => b.spend - a.spend || b.at.getTime() - a.at.getTime()).slice(0, TOP_CALLS),
  };
}
