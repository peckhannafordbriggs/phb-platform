import { AsyncLocalStorage } from "node:async_hooks";
import { prisma } from "@/lib/db";
import { logUnexpected } from "@/lib/logger";
import { priceOf, type TokenCounts } from "./pricing";

/**
 * The platform's own record of AI spend (2026-12-01): one ai_usage_events row
 * per model call, because modules share an Anthropic key and the Console
 * cannot tell them apart.
 *
 * A module calls `recordAiUsage` right after a call returns, with the counts
 * the response carries (`fromAnthropicUsage` reads them). Who asked and for
 * which project usually belong to the request, not to the code that makes the
 * call - a re-sort deep inside search does not know whose question it is - so
 * a route wraps its work in `withUsageContext({ employeeId, ... })`, and the
 * rows written inside it carry that context. Inside a context the rows are
 * held and written when the work ends, so a project decided half way (the KB
 * scope found from the question) still reaches the rows written before it.
 *
 * Recording never fails the work: an error is logged and dropped.
 */

export type UsageEvent = {
  moduleKey: string;
  feature: string;
  model: string;
  tokens: TokenCounts;
  ref?: string | null;
};

type Context = {
  employeeId: string | null;
  project: string | null;
  /** Resolved when the work ends, if `project` is still null. */
  projectLater?: () => Promise<string | null>;
  pending: UsageEvent[];
};

const store = new AsyncLocalStorage<Context>();

export function fromAnthropicUsage(usage: {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
} | null | undefined): TokenCounts {
  return {
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
  };
}

/** Records one call. Inside `withUsageContext` it is held until the work ends; outside, written now. */
export async function recordAiUsage(event: UsageEvent, extra: { employeeId?: string | null; project?: string | null } = {}): Promise<void> {
  const ctx = store.getStore();
  if (ctx) {
    ctx.pending.push(event);
    return;
  }
  await write([event], extra.employeeId ?? null, extra.project ?? null);
}

/** Sets the project for the rows of the work in hand (a no-op outside a context). */
export function setUsageProject(project: string | null | (() => Promise<string | null>)): void {
  const ctx = store.getStore();
  if (!ctx) return;
  if (typeof project === "function") ctx.projectLater = project;
  else ctx.project = project;
}

/** Runs `work` with a usage context, then writes every call it recorded, whether it succeeded or not. */
export async function withUsageContext<T>(
  context: { employeeId: string | null; project?: string | null },
  work: () => Promise<T>,
): Promise<T> {
  const ctx: Context = { employeeId: context.employeeId, project: context.project ?? null, pending: [] };
  try {
    return await store.run(ctx, work);
  } finally {
    if (ctx.pending.length > 0) {
      let project = ctx.project;
      if (project === null && ctx.projectLater) project = await ctx.projectLater().catch(() => null);
      await write(ctx.pending, ctx.employeeId, project);
    }
  }
}

async function write(events: UsageEvent[], employeeId: string | null, project: string | null): Promise<void> {
  try {
    await prisma.aiUsageEvent.createMany({
      data: events.map((e) => {
        const cost = priceOf(e.model, e.tokens);
        return {
          moduleKey: e.moduleKey,
          feature: e.feature,
          model: e.model,
          ...e.tokens,
          costUsd: cost === null ? null : cost.toFixed(6),
          employeeId,
          project,
          ref: e.ref ?? null,
        };
      }),
    });
  } catch (error) {
    logUnexpected("usage.record_failed", error, { moduleKey: events[0]?.moduleKey });
  }
}
