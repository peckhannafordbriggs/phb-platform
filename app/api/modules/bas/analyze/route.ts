import { randomUUID } from "node:crypto";
import { z } from "zod";
import { fail } from "@/lib/api/response";
import { askInChat } from "@/lib/modules/bas/analyze/ask";
import { ChatFull, ChatNotFound } from "@/lib/modules/bas/analyze/chats";
import { readAnalyzeEnv } from "@/lib/modules/bas/analyze/env";
import { createAnthropicPlanner } from "@/lib/modules/bas/analyze/planner";
import { MAX_QUESTION_LENGTH, RateLimited } from "@/lib/modules/bas/analyze/service";
import { ok, withBas } from "@/lib/modules/bas/route-helpers";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { recordAiUsage, withUsageContext } from "@/lib/usage/record";

// The analyze pool is `pg`, the audit row and the chat are Prisma, the planner
// is the SDK. All three need Node.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Two model calls and a fifteen-second database ceiling. Vercel-style limits
// do not apply on Container Apps, but stating the intent keeps a future host
// from cutting a slow answer off silently.
export const maxDuration = 150;

const ROUTE = "/api/modules/bas/analyze";

/**
 * A question, and the chat it is asked in when it is a follow-up.
 *
 * `chatId` is the whole of what the browser says about earlier turns
 * (2026-12-07). The turns themselves are read from the database, for that
 * chat and that person, by the server; the browser cannot send any, so it
 * cannot send somebody else's or invent one. `.strict()` so an extra key is
 * 422, not ignored - including `priorTurns`, which a tab left open from
 * before chats were saved still sends, and which gets its own sentence.
 */
const BodySchema = z
  .object({
    question: z.string().trim().min(3).max(MAX_QUESTION_LENGTH),
    chatId: z
      .string()
      .regex(/^[0-9]{1,18}$/)
      .optional(),
  })
  .strict();

/**
 * GET: is the feature configured on this server.
 *
 * The tab calls this on load so it can show a clear not-configured state
 * instead of a question box that fails on submit. It reveals which two
 * variables are missing to anyone with the BAS grant, which is the point -
 * the person who has to set them should learn it from the screen rather
 * than after. Variable NAMES are returned; values never are.
 */
export async function GET() {
  return withBas(ROUTE, async () => {
    const env = readAnalyzeEnv();
    return ok(
      env.present
        ? { configured: true, missing: [] }
        : { configured: false, missing: env.missing },
    );
  });
}

/**
 * POST: one question, one AnalyzeResult, saved as a turn of a chat.
 *
 * `data.result` is the result union as-is, including the honest outcomes -
 * `not_configured`, `clarify`, `cannot_answer`, `no_data` are all 200s,
 * because each is a complete, correct answer to what was asked. Beside it:
 * the chat the turn was saved in, the saved turn, and `saved`, which is
 * false when the answer could not be kept. The non-200s are the platform's
 * own: 401/404 from the guard, 404 for a chat that is not the caller's, 409
 * for a chat that is full, 422 for a malformed body, 429 for the rate limit,
 * 500 for a defect.
 */
export async function POST(request: Request) {
  return withBas(
    ROUTE,
    async (viewer, input: { question: string; chatId: string | null }) => {
      const env = readAnalyzeEnv();
      if (!env.present) {
        return ok({
          result: { kind: "not_configured", missing: env.missing },
          chat: null,
          turn: null,
          saved: false,
          context: { sent: 0, omitted: 0 },
        });
      }

      try {
        // Every call this question makes - the plan and the summary, a retry
        // included - is one Admin -> Usage request, by its shared ref.
        const ref = randomUUID();
        const planner = createAnthropicPlanner(env.values.apiKey, {
          onUsage: ({ model, ...tokens }) =>
            void recordAiUsage({ moduleKey: BAS_MODULE_KEY, feature: "bas.analyze", model, tokens, ref }),
        });
        const outcome = await withUsageContext({ employeeId: viewer.id }, () =>
          askInChat(viewer, input, { planner }),
        );
        return ok(outcome);
      } catch (error) {
        if (error instanceof RateLimited) return fail(429, "rate_limited", error.message);
        // Somebody else's chat, a deleted one and a made-up id are one answer.
        if (error instanceof ChatNotFound) return fail(404, "chat_not_found", error.message);
        if (error instanceof ChatFull) return fail(409, "chat_full", error.message);
        throw error;
      }
    },
    async () => {
      const body = (await request.json().catch(() => null)) as unknown;
      if (typeof body === "object" && body !== null && "priorTurns" in body) {
        return {
          ok: false,
          message: "This tab is from before chats were saved. Reload the page and ask again.",
        };
      }
      const parsed = BodySchema.safeParse(body);
      if (!parsed.success) {
        return {
          ok: false,
          message: `Send { question } - between 3 and ${MAX_QUESTION_LENGTH} characters - and, for a follow-up, the chatId it belongs to.`,
        };
      }
      return { ok: true, data: { question: parsed.data.question, chatId: parsed.data.chatId ?? null } };
    },
  );
}
