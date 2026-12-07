import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

// Only the session is mocked. The guard, the wrapper, the Zod body schema, the
// env reader and the rate limiter are the real ones.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { auth } from "@/auth";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
import { questionRateLimiter, QUESTIONS_PER_MINUTE } from "@/lib/modules/bas/analyze/rate-limit";
import { GET, POST } from "@/app/api/modules/bas/analyze/route";
import { CHAT_MAX_TURNS } from "@/lib/modules/bas/analyze/types";
import {
  createEmployee,
  disconnectDb,
  grantModule,
  resetDb,
  seedBasModule,
  seedChangeOrdersModule,
  testDb,
} from "./db";

/**
 * The HTTP surface of the Analyze tab.
 *
 * What is proved here and nowhere else: the status codes. 401 with no
 * session, 404 - not 403 - without the grant, 422 for a malformed body, 200
 * with `not_configured` when a variable is missing, 429 from the limiter,
 * and - since chats were saved, 2026-12-07 - 404 for a chat that is not the
 * caller's and 409 for one that is full. The 429, the 404 and the 409 are
 * reachable without a model because each is decided BEFORE a pool is built
 * or the planner called; a fake key and a fake URL are enough to get past
 * the configuration check to them.
 *
 * Everything past the limiter is tests/bas-analyze-service.test.ts, and what
 * a chat stores and sends is tests/bas-analyze-chats.test.ts.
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

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/modules/bas/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

async function granted(): Promise<string> {
  const employee = await createEmployee();
  await grantModule(employee.id, BAS_MODULE_KEY);
  signedInAs(employee.entraOid!);
  return employee.id;
}

const saved = {
  key: process.env.ANTHROPIC_API_KEY,
  url: process.env.BAS_ASK_DATABASE_URL,
};

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetBasAvailabilityCache();
  questionRateLimiter.reset();
  // The default the suite runs in: Analyze is NOT configured.
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.BAS_ASK_DATABASE_URL;
  await resetDb();
  await seedChangeOrdersModule();
  await seedBasModule();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  if (saved.key !== undefined) process.env.ANTHROPIC_API_KEY = saved.key;
  if (saved.url !== undefined) process.env.BAS_ASK_DATABASE_URL = saved.url;
  await disconnectDb();
});

describe("authorization", () => {
  it("GET and POST return 401 when unauthenticated", async () => {
    authMock.mockResolvedValue(null as never);
    expect((await GET()).status).toBe(401);
    expect((await post({ question: "anything at all" })).status).toBe(401);
  });

  it("GET and POST return 404 - not 403 - without the BAS grant", async () => {
    await createEmployee({ entraOid: "oid-b5-nogrant" });
    signedInAs("oid-b5-nogrant");

    const status = await GET();
    expect(status.status).toBe(404);
    const ask = await post({ question: "anything at all" });
    expect(ask.status).toBe(404);
    await expect(ask.json()).resolves.toEqual({
      error: { code: "not_found", message: "Not found." },
    });
  });
});

describe("configuration", () => {
  it("GET names the missing variables and never their values", async () => {
    await granted();
    const response = await GET();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: { configured: false, missing: ["ANTHROPIC_API_KEY", "BAS_ASK_DATABASE_URL"] },
    });
  });

  it("GET reports configured when both are set", async () => {
    await granted();
    process.env.ANTHROPIC_API_KEY = "fake";
    process.env.BAS_ASK_DATABASE_URL = "postgresql://x:y@localhost:5432/nope";
    await expect((await GET()).json()).resolves.toEqual({
      data: { configured: true, missing: [] },
    });
  });

  it("POST answers not_configured as a 200 result, not a crash", async () => {
    await granted();
    const response = await post({ question: "What was the average room temperature last week?" });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: {
        result: { kind: "not_configured", missing: ["ANTHROPIC_API_KEY", "BAS_ASK_DATABASE_URL"] },
        chat: null,
        turn: null,
        saved: false,
        context: { sent: 0, omitted: 0 },
      },
    });
    // Nothing was saved for it: there is no answer to keep.
    expect(await testDb.basAnalyzeChat.count()).toBe(0);
  });
});

describe("validation", () => {
  it("returns 422 for a missing, short, long or non-JSON body", async () => {
    await granted();
    expect((await post({})).status).toBe(422);
    expect((await post({ question: "hi" })).status).toBe(422);
    expect((await post({ question: "x".repeat(1_001) })).status).toBe(422);
    expect((await post("not json")).status).toBe(422);
    expect((await post({ question: 42 })).status).toBe(422);
  });
});

describe("the body is a question and, for a follow-up, the id of its chat - nothing else", () => {
  it("accepts a question alone, and a question with a well-formed chat id", async () => {
    await granted();
    // Not configured in this test's env, so a valid body answers 200
    // not_configured AFTER validation - which is the point: it got past the schema.
    expect((await post({ question: "What is stale?" })).status).toBe(200);
    expect((await post({ question: "Which of those?", chatId: "12" })).status).toBe(200);
  });

  it("refuses a chat id that is not a plain number, and any other key", async () => {
    await granted();
    for (const chatId of ["", "abc", "12; DROP TABLE bas_points", "-1", "1.5", " 12", "9".repeat(19), 12, null, ["12"]]) {
      expect((await post({ question: "Which of those?", chatId })).status, JSON.stringify(chatId)).toBe(422);
    }
    expect((await post({ question: "Which of those?", other: true })).status).toBe(422);
    // The owner of a chat is the session's employee. No key can name another.
    expect((await post({ question: "Which of those?", employeeId: "someone" })).status).toBe(422);
    expect((await post({ question: "Which of those?", history: [] })).status).toBe(422);
  });

  it("refuses earlier turns sent by the browser, and says why in words a person can act on", async () => {
    await granted();
    // What a tab left open from before chats were saved still sends. The
    // server reads the turns from its own tables now; a browser cannot
    // supply any - its own, somebody else's, or invented ones.
    const turn = {
      id: "t1",
      question: "What is stale?",
      kind: "answered",
      interpretation: "Stale points.",
      sql: "SELECT 1",
      answer: "Three.",
      columns: ["name"],
      rows: [["A"]],
      rowCount: 1,
      rowsArePartial: false,
    };
    for (const priorTurns of [[turn], [], "anything"]) {
      const response = await post({ question: "Which of those?", priorTurns });
      expect(response.status).toBe(422);
      const body = (await response.json()) as { error: { code: string; message: string } };
      expect(body.error.message).toBe("This tab is from before chats were saved. Reload the page and ask again.");
    }
  });
});

describe("a chat that is not the caller's, and a chat that is full", () => {
  function configured() {
    process.env.ANTHROPIC_API_KEY = "fake-key-never-sent";
    // A URL that would fail to connect if anything reached it. Nothing does:
    // both answers below are decided from the platform's own tables first.
    process.env.BAS_ASK_DATABASE_URL = "postgresql://nobody:nothing@localhost:1/none";
  }

  async function chatOf(employeeId: string, turns: number): Promise<string> {
    const chat = await testDb.basAnalyzeChat.create({
      data: { employeeId, title: "ZZTEST chat" },
      select: { chatId: true },
    });
    if (turns > 0) {
      await testDb.basAnalyzeMessage.createMany({
        data: Array.from({ length: turns }, (_, index) => ({
          chatId: chat.chatId,
          position: index + 1,
          question: `ZZTEST question ${index + 1}`,
          kind: "clarify",
          answer: "Which building?",
          shown: { kind: "clarify", question: "Which building?", interpretation: "" },
        })),
      });
    }
    return chat.chatId.toString();
  }

  it("answers 404 chat_not_found for somebody else's chat, a missing one and a made-up id alike", async () => {
    const other = await createEmployee();
    const theirs = await chatOf(other.id, 1);
    await granted();
    configured();

    for (const chatId of [theirs, "999999", "0"]) {
      const response = await post({ question: "What was asked before this?", chatId });
      expect(response.status, chatId).toBe(404);
      await expect(response.json()).resolves.toEqual({
        error: { code: "chat_not_found", message: "That chat was not found." },
      });
    }
    // Nothing was added to the other person's chat, and nothing was created.
    expect(await testDb.basAnalyzeMessage.count()).toBe(1);
    expect(await testDb.basAnalyzeChat.count()).toBe(1);
    // And no question was recorded: the refusal came before the question was asked.
    expect(await testDb.auditEvent.count({ where: { action: "bas.question_asked" } })).toBe(0);
  });

  it("answers 409 chat_full at the limit, before any model call", async () => {
    const employeeId = await granted();
    configured();
    const full = await chatOf(employeeId, CHAT_MAX_TURNS);

    const response = await post({ question: "One more question for this chat?", chatId: full });
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("chat_full");
    expect(body.error.message).toBe(
      `This chat has reached ${CHAT_MAX_TURNS} questions. Start a new chat to keep going.`,
    );
    expect(await testDb.basAnalyzeMessage.count()).toBe(CHAT_MAX_TURNS);
  });
});

describe("rate limiting", () => {
  it("returns 429 once the per-employee window is full, before any model call", async () => {
    const employeeId = await granted();
    process.env.ANTHROPIC_API_KEY = "fake-key-never-sent";
    // A URL that would fail to connect if anything reached it. Nothing does:
    // the limit is checked first.
    process.env.BAS_ASK_DATABASE_URL = "postgresql://nobody:nothing@localhost:1/none";

    for (let i = 0; i < QUESTIONS_PER_MINUTE; i += 1) {
      questionRateLimiter.check(employeeId);
    }

    const response = await post({ question: "What was the average room temperature last week?" });
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "rate_limited",
        message: "Too many questions in a short time. Wait a moment and ask again.",
      },
    });
  });
});
