import { prisma } from "@/lib/db";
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
 * Admin -> Usage's figures (2026-12-01): what one module spent on AI, from
 * ai_usage_events (lib/usage/record.ts), over a range of New York days. One
 * tab per module that records its calls - Knowledge Base and Freeze
 * Protection so far. A "call" is one model request; a KB question is two or
 * three (re-sort, answer, and the rewrite for a follow-up).
 */

export const USAGE_TABS = [
  { moduleKey: KNOWLEDGE_BASE_MODULE_KEY, label: "Knowledge Base" },
  { moduleKey: FREEZE_PROTECTION_MODULE_KEY, label: "Freeze Protection" },
] as const;

export type UsageTabKey = (typeof USAGE_TABS)[number]["moduleKey"];

export const parseUsageTab = (raw: unknown): UsageTabKey =>
  USAGE_TABS.find((t) => t.moduleKey === raw)?.moduleKey ?? USAGE_TABS[0].moduleKey;

/** What each feature is called on screen. A feature not here shows as recorded. */
export const FEATURE_LABELS: Readonly<Record<string, string>> = {
  "kb.answer": "Answers (Sonnet)",
  "kb.rerank": "Re-sort (Haiku)",
  "kb.followup": "Follow-up rewrite (Haiku)",
  "kb.embed_index": "Indexing embeddings",
  "fp.schedule_import": "Schedule import",
};

export const featureLabel = (feature: string) => FEATURE_LABELS[feature] ?? feature;

/** How a call with no person or no project is listed. */
export const NO_PERSON = "The platform (no person)";
export const NO_PROJECT = "No single project";

export type UsageCall = {
  id: string;
  at: Date;
  feature: string;
  person: string;
  project: string;
  model: string;
  tokens: number;
  spend: number;
};

export type ModuleUsage = {
  moduleKey: UsageTabKey;
  range: UsageRange;
  totals: { calls: number; tokens: number; spend: number; people: number };
  /** Calls whose model has no price: counted, tokens shown, no dollars. */
  unpriced: number;
  thisMonth: UsageMonth;
  days: UsageDay[];
  byFeature: UsageRow[];
  byPerson: UsageRow[];
  byProject: UsageRow[];
  topCalls: UsageCall[];
};

export const TOP_CALLS = 10;

export async function getModuleUsage(moduleKey: UsageTabKey, range: UsageRange, now = new Date()): Promise<ModuleUsage> {
  const count = USAGE_RANGES[range];
  const today = dayKey(now);
  const days = rangeDays(today, count);
  const first = days[0]!.date;
  const month = today.slice(0, 7);

  // Wide enough for the range and the whole current month; the day keys do the exact cut.
  const since = new Date(now.getTime() - (Math.max(count, 31) + 1) * DAY_MS);
  const events = await prisma.aiUsageEvent.findMany({
    where: { moduleKey, createdAt: { gte: since } },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      feature: true,
      model: true,
      inputTokens: true,
      outputTokens: true,
      cacheReadTokens: true,
      cacheWriteTokens: true,
      costUsd: true,
      project: true,
      createdAt: true,
      employee: { select: { firstName: true, lastName: true } },
    },
  });

  const perDay = new Map<string, number>();
  const byFeature: Tally = new Map();
  const byPerson: Tally = new Map();
  const byProject: Tally = new Map();
  const people = new Set<string>();
  const calls: UsageCall[] = [];
  let thisMonth = 0;
  let unpriced = 0;
  let tokensTotal = 0;
  let spendTotal = 0;

  for (const e of events) {
    const spend = e.costUsd === null ? 0 : Number(e.costUsd);
    const key = dayKey(e.createdAt);
    if (key.startsWith(month)) thisMonth += spend;
    if (key < first) continue;

    const tokens = e.inputTokens + e.outputTokens + e.cacheReadTokens + e.cacheWriteTokens;
    const person = e.employee ? `${e.employee.firstName} ${e.employee.lastName}`.trim() : NO_PERSON;
    const project = e.project ?? NO_PROJECT;
    if (e.costUsd === null) unpriced += 1;
    if (e.employee) people.add(person);
    tokensTotal += tokens;
    spendTotal += spend;
    perDay.set(key, (perDay.get(key) ?? 0) + spend);
    addToTally(byFeature, featureLabel(e.feature), e.id, tokens, spend);
    addToTally(byPerson, person, e.id, tokens, spend);
    addToTally(byProject, project, e.id, tokens, spend);
    calls.push({ id: e.id, at: e.createdAt, feature: featureLabel(e.feature), person, project, model: e.model, tokens, spend });
  }

  return {
    moduleKey,
    range,
    totals: { calls: calls.length, tokens: tokensTotal, spend: spendTotal, people: people.size },
    unpriced,
    thisMonth: { label: monthLabel(month), spend: thisMonth },
    days: days.map((d) => ({ ...d, spend: perDay.get(d.date) ?? 0 })),
    byFeature: tallyRows(byFeature),
    byPerson: tallyRows(byPerson),
    byProject: tallyRows(byProject),
    topCalls: calls.sort((a, b) => b.spend - a.spend || b.at.getTime() - a.at.getTime()).slice(0, TOP_CALLS),
  };
}
