import "./load-env";
import { createDbClient } from "./db";
import { readAnalyzeEnv } from "../lib/modules/bas/analyze/env";
import {
  answerTextOf,
  querySqlOf,
  selectHistory,
  type History,
  type StoredTurn,
} from "../lib/modules/bas/analyze/history";
import { createAnthropicPlanner, type PlannerCallUsage } from "../lib/modules/bas/analyze/planner";
import { getAnalyzePool } from "../lib/modules/bas/analyze/pool";
import { analyzeQuestion } from "../lib/modules/bas/analyze/service";
import { QuestionRateLimiter } from "../lib/modules/bas/analyze/rate-limit";
import { HISTORY_MAX_BYTES, HISTORY_MAX_TURNS, type AnalyzeResult } from "../lib/modules/bas/analyze/types";
import { priceOf } from "../lib/usage/pricing";

/**
 * Measures what a follow-up costs - in seconds, tokens and dollars - against
 * the REAL model and the REAL local database, the way
 * scripts/bas-analyze-verify.ts asks its questions.
 *
 *   npm run bas:analyze:followup-latency
 *   npm run bas:analyze:followup-latency -- --as=<email>
 *
 * Since 2026-12-07 a follow-up is given the newest earlier turns of its own
 * chat - question, answer text and query, never rows - cut to a fixed window
 * (lib/modules/bas/analyze/history.ts). This script asks real questions
 * through the same `analyzeQuestion` the route uses, builds each follow-up's
 * window with the same `selectHistory` the chat service uses, and prints for
 * each question: the kind of result, the model calls it made, the tokens and
 * dollars of each, and what the window weighed. Then the three numbers the
 * limits were chosen from:
 *
 *   a FIRST question      no earlier turns
 *   a SECOND question     one earlier turn
 *   one AT THE LIMIT      a follow-up after enough real questions that the
 *                         window is full and older turns are being dropped
 *
 * and a question that leans on a dropped turn, with what the model said.
 *
 * It keeps the turns in memory rather than in the chat tables, so it runs
 * against a development database that has not had the chats migration, and
 * writes nothing but the audit row each question always writes, attributed
 * to the first platform admin (or --as=email). The questions name a period
 * (--period, default "September 2026") because a local database stops when
 * the collector moved to Azure, and "last week" has no data there.
 */

function separateLogLines(): void {
  const original = console.log.bind(console);
  console.log = (...args: unknown[]) => {
    const first = args[0];
    if (typeof first === "string" && first.startsWith('{"level"')) {
      process.stderr.write(`${first}\n`);
      return;
    }
    original(...args);
  };
}

const usd = (n: number): string => `$${n.toFixed(4)}`;

interface Measured {
  label: string;
  result: AnalyzeResult;
  ms: number;
  calls: PlannerCallUsage[];
  dollars: number;
  history: History;
}

async function main(): Promise<void> {
  separateLogLines();
  const env = readAnalyzeEnv();
  if (!env.present) throw new Error(`Analyze is not configured: ${env.missing.join(", ")}`);

  const arg = (name: string, fallback: string): string =>
    process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
  const asEmail = process.argv.find((a) => a.startsWith("--as="))?.slice(5) ?? null;
  const period = arg("period", "September 2026");

  const db = createDbClient();
  const employee = await db.employee.findFirst({
    where: asEmail === null ? { isPlatformAdmin: true } : { email: asEmail.toLowerCase() },
    orderBy: { createdAt: "asc" },
    select: { id: true, email: true, firstName: true, lastName: true, isPlatformAdmin: true },
  });
  await db.$disconnect();
  if (employee === null) throw new Error("No employee to attribute the audit rows to. Pass --as=<email>.");
  const viewer = {
    id: employee.id,
    email: employee.email,
    firstName: employee.firstName ?? "",
    lastName: employee.lastName ?? "",
    profileCompleted: true,
    isPlatformAdmin: employee.isPlatformAdmin,
  };

  let calls: PlannerCallUsage[] = [];
  const planner = createAnthropicPlanner(env.values.apiKey, { onUsage: (usage) => calls.push(usage) });
  const pool = getAnalyzePool(env.values.askDatabaseUrl);
  const deps = { planner, pool, rateLimiter: new QuestionRateLimiter({ limit: 1_000, windowMs: 1 }) };

  /** The chat so far, as the chat tables would hold it: one stored turn per question. */
  const stored: StoredTurn[] = [];

  const ask = async (label: string, question: string, history: History, remember = true): Promise<Measured> => {
    calls = [];
    const started = Date.now();
    const result = await analyzeQuestion(viewer, question, deps, {
      priorTurns: history.turns,
      priorTurnsOmitted: history.omitted,
      chatId: null,
    });
    const ms = Date.now() - started;
    const mine = calls;
    const dollars = mine.reduce((sum, call) => sum + (priceOf(call.model, call) ?? 0), 0);
    const detail =
      result.kind === "from_prior"
        ? ` read from: "${result.source.question}"`
        : result.kind === "answered" || result.kind === "no_data"
          ? ` rows=${result.table.rowCount}`
          : "";
    console.log(
      `${label}: kind=${result.kind}${"retried" in result && result.retried ? " (retried)" : ""}${detail}  ` +
        `${(ms / 1000).toFixed(1)} s  calls=${mine.length}  ` +
        `window=${history.turns.length} turn(s), ${history.bytes} bytes, ${history.omitted} omitted  TOTAL ${usd(dollars)}`,
    );
    if (result.kind !== "not_configured" && result.kind !== "answered" && result.kind !== "no_data") {
      console.log(`   says: ${answerTextOf(result).replace(/\s+/g, " ").slice(0, 320)}`);
    }
    mine.forEach((call, index) => {
      console.log(
        `   call ${index + 1}: in=${call.inputTokens} cacheRead=${call.cacheReadTokens} cacheWrite=${call.cacheWriteTokens} ` +
          `out=${call.outputTokens}  ${usd(priceOf(call.model, call) ?? 0)}`,
      );
    });
    if (remember && result.kind !== "not_configured") {
      stored.push({
        id: `turn-${stored.length + 1}`,
        question,
        kind: result.kind,
        answer: answerTextOf(result),
        sql: querySqlOf(result),
      });
    }
    return { label, result, ms, calls: mine, dollars, history };
  };

  const window = (): History => selectHistory(stored.slice(-HISTORY_MAX_TURNS), stored.length);

  console.log(`# What an Analyze follow-up costs: live model, local database, period "${period}"`);
  console.log(`# The window: at most ${HISTORY_MAX_TURNS} turns and ${HISTORY_MAX_BYTES} bytes.`);
  console.log("");

  // The schema block is cached for five minutes. The first call of a run may
  // write that cache, which is not what a question costs; it is asked once,
  // unmeasured in the summary, so every number below is with the cache warm.
  await ask("0. warm-up (may write the schema cache)", `How many points are collected at each building?`, selectHistory([]), false);
  console.log("");

  const first = await ask("1. FIRST question", `How many hours of data gaps were recorded in ${period}, by point?`, window());
  const second = await ask("2. SECOND question (one earlier turn)", "And in the month before that?", window());

  const more = [
    `What was the average zone temperature in ${period}, by day?`,
    `Which point had the most readings in ${period}?`,
    `What was the average supply air temperature in ${period}, by week?`,
    `How many collector runs succeeded and how many failed in ${period}?`,
    `Which points had no readings at all in ${period}?`,
    `What was the highest outdoor air temperature recorded in ${period}, and when?`,
    `How many readings were collected per day in the first week of ${period}?`,
  ];
  for (const [index, question] of more.entries()) {
    await ask(`${index + 3}. question ${index + 3} of the chat`, question, window());
  }

  console.log("");
  const full = window();
  const followUp = "And in the second week?";
  const atLimit = await ask(`AT THE LIMIT, real turns (${stored.length} in the chat)`, followUp, full, false);

  // A question that leans on a turn the window has dropped. The planner is
  // told older turns exist and are not shown; what it must do is say so and
  // ask, not guess. Printed so a person can read what it said.
  console.log("");
  await ask(
    `LEANS ON A DROPPED TURN (${full.omitted} omitted)`,
    "Go back to the very first thing I asked in this chat. What was the answer?",
    full,
    false,
  );

  const planInput = (m: Measured): number => m.calls[0]?.inputTokens ?? 0;
  const filled = ((atLimit.history.bytes / HISTORY_MAX_BYTES) * 100).toFixed(0);
  console.log("");
  console.log("# Summary");
  console.log(`first question:   ${usd(first.dollars)}  (${first.result.kind}, ${first.calls.length} call(s), plan input ${planInput(first)} tokens)`);
  console.log(`second question:  ${usd(second.dollars)}  (${second.result.kind}, ${second.calls.length} call(s), plan input ${planInput(second)} tokens, window ${second.history.turns.length} turn / ${second.history.bytes} bytes)`);
  console.log(`at the limit:     ${usd(atLimit.dollars)}  (${atLimit.result.kind}, ${atLimit.calls.length} call(s), plan input ${planInput(atLimit)} tokens, window ${atLimit.history.turns.length} turns / ${atLimit.history.bytes} bytes = ${filled}% of the limit, ${atLimit.history.omitted} omitted)`);
  if (first.dollars > 0) {
    console.log(
      `ratios to the first question: second ${(second.dollars / first.dollars).toFixed(2)}x, at the limit ${(atLimit.dollars / first.dollars).toFixed(2)}x`,
    );
  }
  // What the window itself costs: the plan call's input tokens with it, less
  // the plan call's input tokens without it. The schema block is the same
  // cached read in both, so the difference is the earlier turns and nothing else.
  const windowTokens = planInput(atLimit) - planInput(first);
  const model = atLimit.calls[0]?.model;
  if (windowTokens > 0 && atLimit.history.bytes > 0 && model !== undefined) {
    const bytesPerToken = atLimit.history.bytes / windowTokens;
    const price = (tokens: number): string =>
      usd(priceOf(model, { inputTokens: tokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }) ?? 0);
    const atCap = Math.round(HISTORY_MAX_BYTES / bytesPerToken);
    console.log(
      `the window added ${windowTokens} input tokens to the plan call (${bytesPerToken.toFixed(2)} bytes a token): ${price(windowTokens)} each time the plan call is made`,
    );
    console.log(
      `a window of exactly ${HISTORY_MAX_BYTES} bytes would add about ${atCap} tokens: ${price(atCap)} a plan call, ${price(atCap * 2)} when the first plan is unusable and the call is made twice`,
    );
  }

  await pool.end();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});
