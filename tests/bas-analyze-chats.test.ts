import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Pool } from "pg";
import type { Session } from "next-auth";

// Only the session is mocked, for the route calls. The guard, the chat store,
// the question service, the SQL guard and the read-only role are the real ones.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { auth } from "@/auth";
import type { Viewer } from "@/lib/authz";
import { GET as listRoute } from "@/app/api/modules/bas/analyze/chats/route";
import {
  DELETE as deleteRoute,
  GET as openRoute,
  PATCH as renameRoute,
} from "@/app/api/modules/bas/analyze/chats/[chatId]/route";
import { askInChat } from "@/lib/modules/bas/analyze/ask";
import {
  ChatFull,
  ChatNotFound,
  InvalidTitle,
  capStoredResult,
  cleanTitle,
  deleteChat,
  getChat,
  listChats,
  loadHistory,
  renameChat,
  saveTurn,
  titleFromQuestion,
} from "@/lib/modules/bas/analyze/chats";
import { historyBytes, toPriorTurn } from "@/lib/modules/bas/analyze/history";
import { planUserMessage } from "@/lib/modules/bas/analyze/planner";
import { QuestionRateLimiter } from "@/lib/modules/bas/analyze/rate-limit";
import { resetSchemaContextCache } from "@/lib/modules/bas/analyze/schema-context";
import { RateLimited, type Planner } from "@/lib/modules/bas/analyze/service";
import {
  CHAT_MAX_TURNS,
  CHAT_PAGE_SIZE,
  CHAT_TITLE_MAX_CHARS,
  CHAT_TITLE_WORDS_MAX_CHARS,
  HISTORY_ANSWER_MAX_CHARS,
  HISTORY_MAX_BYTES,
  HISTORY_MAX_TURNS,
  STORED_ROWS_MAX,
  STORED_ROWS_MAX_BYTES,
  databaseQueried,
  type Attempt,
  type Plan,
  type PriorTurn,
  type SavedResult,
} from "@/lib/modules/bas/analyze/types";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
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
import { createTestRole, dropTestRole, testRolePool, testRoleUrl } from "./bas-analyze-role-fixture";

/**
 * Saved Analyze chats (2026-12-07), against the REAL test database and the
 * REAL read-only role, with the model replaced by a planner that records
 * what it was given.
 *
 * What is proved, in the order the request for this work listed it:
 *
 *    1. a chat is saved as asked and survives a reload
 *    2. a reopened chat makes no model call and runs no query until a new
 *       question is asked
 *    3. one person cannot list, open, rename or delete another's chat,
 *       including by guessing an id - and a module admin cannot either
 *    4. deleting a chat removes its messages
 *    5. (bas_analyze cannot read the chat tables: tests/bas-analyze-role.test.ts,
 *       and once more here through a follow-up that asks for them)
 *    6. the stored-result size cap holds
 *    7. a follow-up's request contains the earlier turns of that chat, in
 *       order, without result rows
 *    8. a new chat's request contains no earlier turns
 *    9. the history limit drops the oldest turns first and never exceeds the
 *       size limit
 *   10. a follow-up never includes anything from another chat or another user
 *   11. a follow-up's query is checked and run exactly as a first question's
 *
 * MUTATION RECORD, 2026-12-07. Each was applied to the source by a script,
 * this file (and the others named) run against the real test database, the
 * failing tests read from the output, and the source restored byte for byte.
 * Every one failed at least one test; what is written is what failed.
 *
 *   The owner, one function at a time (each: `employeeId: viewer.id`, or the
 *   `employee_id` clause, dropped from that function's WHERE):
 *   - getChat -> the stranger test, the admin test and "guessing ids finds
 *     nothing" fail.
 *   - loadHistory (both of its queries) -> the stranger test, the admin test
 *     and "never includes anything from another chat or another user" fail.
 *   - deleteChat -> the stranger test, the admin test and "guessing ids"
 *     fail.
 *   - renameChat -> the same three.
 *   - listChats -> the stranger test, the admin test, "no parameter names a
 *     person" and the paging test fail.
 *   - saveTurn (the UPDATE that claims the chat) -> the stranger test and the
 *     admin test fail.
 *
 *   The window (history.ts):
 *   - selectHistory with the byte check removed -> "turns too large to all
 *     fit" and "when even the newest turn does not fit" fail here, and the
 *     400-chat property and "does not reach past a turn that is too large"
 *     fail in tests/bas-analyze-history.test.ts.
 *   - selectHistory walking from the oldest turn -> the same two here, and
 *     three in the history file ("at the turn limit keeps the newest", the
 *     property, "does not reach past").
 *   - selectHistory skipping a too-large turn instead of stopping -> "when
 *     even the newest turn does not fit" here, and the property and "does
 *     not reach past" in the history file.
 *   - wireTurns spreading the turn -> NOTHING in this file fails; "goes on
 *     the wire numbered from 1 ... without the stored id" (history file) and
 *     "a follow-up carries the earlier turns ... and no rows"
 *     (tests/bas-analyze-prompt.test.ts) do. Those two hold the wire shape.
 *   - toPriorTurn spreading the stored row -> NOTHING in this file fails,
 *     because loadHistory selects only the named columns and there is
 *     nothing extra to spread; "five fields, no more" (history file) does.
 *
 *   What is stored and what is sent:
 *   - capStoredResult with the byte cap disabled -> both tests of "the
 *     stored-result size cap holds" fail.
 *   - capStoredResult with the row cap removed -> the first of them fails.
 *   - ask.ts never handing the loaded history on -> eight tests fail: the
 *     three follow-up tests, the three history-limit tests, and the two
 *     saved-as-asked tests that read back how many turns were sent.
 *   - ask.ts with the full-chat check removed -> "refuses a question past
 *     the chat's limit" fails here, and the 409 test in
 *     tests/bas-analyze-route.test.ts.
 *
 *   The same checks as a first question:
 *   - core.ts with guardSql skipped whenever earlier turns were sent -> "the
 *     guard refuses a write, the role refuses a platform table" fails here,
 *     and two tests in tests/bas-analyze-service.test.ts.
 *   - role.ts with bas_analyze_messages moved from the withheld list to the
 *     allowlist -> the same test fails here, and "cannot read the saved
 *     chats" and "passes every proof" in tests/bas-analyze-role.test.ts, and
 *     two tests in tests/bas-analyze-role-sql.test.ts (role.ts no longer
 *     matches the psql script).
 */

const PREFIX = "ZZCHAT_";
const SITE_A = "ZZTEST_CHAT_OFFICE";
const SITE_B = "ZZTEST_CHAT_LAB";
const PROJECT = "ZZTEST_CHAT_PROJECT";
/** A label that appears in result ROWS and in no question, answer or query below. */
const ROW_ONLY = "ZZCHAT Row Only Label 7731";

const authMock = vi.mocked(auth);

interface Seeded {
  tempA: bigint;
  tempB: bigint;
  siteA: bigint;
  siteB: bigint;
  project: bigint;
}

let pool: Pool;
let seeded: Seeded;
let owner: Viewer;
let stranger: Viewer;
let admin: Viewer;
let oids: Record<string, string>;
/** A clock a test can move, so chats and turns take distinct instants. */
let clock: Date;

function tick(ms = 60_000): Date {
  clock = new Date(clock.getTime() + ms);
  return clock;
}

function signedInAs(viewer: Viewer) {
  authMock.mockResolvedValue({
    entraOid: oids[viewer.id]!,
    issuedAt: Math.floor(Date.now() / 1000),
    user: {},
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  } as unknown as Session as never);
}

function env(): Record<string, string | undefined> {
  return { ANTHROPIC_API_KEY: "test-key-never-used", BAS_ASK_DATABASE_URL: testRoleUrl() };
}

interface PlanCall {
  question: string;
  priorTurns: PriorTurn[];
  priorTurnsOmitted: number | undefined;
  previous: Attempt | null;
}

type Recorder = Planner & { calls: PlanCall[]; summariseCalls: number };

/** A planner that records exactly what it was given and answers from a script. */
function recorder(
  script: Plan | ((call: PlanCall, index: number) => Plan | Promise<Plan>),
  summary: string | ((index: number) => string) = "The scripted summary.",
): Recorder {
  const planner: Recorder = {
    calls: [],
    summariseCalls: 0,
    async plan({ question, priorTurns, priorTurnsOmitted, previous }) {
      const call = { question, priorTurns, priorTurnsOmitted, previous };
      planner.calls.push(call);
      return typeof script === "function" ? script(call, planner.calls.length - 1) : script;
    },
    async summarise() {
      const index = planner.summariseCalls;
      planner.summariseCalls += 1;
      return typeof summary === "function" ? summary(index) : summary;
    },
  };
  return planner;
}

/** The analyze pool, counted: every connection the question service opens on the read-only role. */
function counted(real: Pool): { pool: Pool; connects: () => number; reset: () => void } {
  let connects = 0;
  const proxy = new Proxy(real, {
    get(target, property) {
      if (property === "connect" || property === "query") {
        return (...args: unknown[]) => {
          connects += 1;
          return (target[property] as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  return { pool: proxy, connects: () => connects, reset: () => (connects = 0) };
}

function deps(planner: Planner, over: { pool?: Pool; rateLimiter?: QuestionRateLimiter; env?: Record<string, string | undefined> } = {}) {
  return {
    planner,
    env: over.env ?? env(),
    pool: over.pool ?? pool,
    now: () => clock,
    rateLimiter: over.rateLimiter ?? new QuestionRateLimiter({ limit: 1_000, windowMs: 60_000 }),
  };
}

function query(sql: string, over: Partial<Extract<Plan, { kind: "query" }>> = {}): Plan {
  return {
    kind: "query",
    sql,
    timeRange: null,
    pointIds: [String(seeded.tempA)],
    filtersByRole: false,
    interpretation: "Scripted interpretation.",
    ...over,
  };
}

/** One row, whose only cell is a label that is in no question, answer or query. */
const LABEL_SQL = () => `SELECT label FROM bas_points WHERE point_id = ${seeded.tempA}`;
const COUNT_SQL = () => `SELECT count(*) AS readings FROM bas_readings WHERE point_id = ${seeded.tempA}`;

const clarify = (question: string): SavedResult => ({ kind: "clarify", question, interpretation: "" });

/** A chat written straight into the tables, for the tests that need many turns or an exact size. */
async function seedChat(
  viewer: Viewer,
  turns: Array<{ question: string; answer: string; sql?: string | null; kind?: PriorTurn["kind"] }>,
  over: { title?: string; lastAskedAt?: Date } = {},
): Promise<string> {
  const chat = await testDb.basAnalyzeChat.create({
    data: {
      employeeId: viewer.id,
      title: over.title ?? "ZZTEST seeded chat",
      ...(over.lastAskedAt === undefined ? {} : { lastAskedAt: over.lastAskedAt, createdAt: over.lastAskedAt }),
    },
    select: { chatId: true },
  });
  if (turns.length > 0) {
    await testDb.basAnalyzeMessage.createMany({
      data: turns.map((turn, index) => ({
        chatId: chat.chatId,
        position: index + 1,
        question: turn.question,
        kind: turn.kind ?? "answered",
        answer: turn.answer,
        querySql: turn.sql ?? null,
        // The document the screen is redrawn from. Its rows carry a marker so
        // a test can prove the document is never what a follow-up is given.
        shown: {
          kind: "clarify",
          question: turn.answer,
          interpretation: "",
          table: { columns: ["c"], rows: [[`ZZSHOWN_ROW_${index + 1}`]] },
        },
      })),
    });
  }
  return chat.chatId.toString();
}

async function seedBuilding(): Promise<Seeded> {
  const org = await testDb.basOrg.create({ data: { name: "ZZTEST_CHAT_ORG" } });
  const project = await testDb.basProject.create({ data: { orgId: org.orgId, name: PROJECT } });
  const point = async (siteName: string, suffix: string, label: string) => {
    const site = await testDb.basSite.create({
      data: { orgId: org.orgId, projectId: project.projectId, name: siteName, timezone: "America/New_York" },
    });
    const station = await testDb.basStation.create({
      data: { siteId: site.siteId, niagaraStationName: `${PREFIX}Station_${suffix}` },
    });
    const created = await testDb.basPoint.create({
      data: {
        stationId: station.stationId,
        niagaraHistoryName: `${PREFIX}ZoneTemp_${suffix}`,
        label,
        unit: "fahrenheit",
        dataType: "real",
        capacity: 500,
        collectionIntervalS: 900,
        checkpoint: { create: { completeness: "complete" } },
      },
    });
    await testDb.basReading.createMany({
      data: [70, 72, 74].map((value, index) => ({
        pointId: created.pointId,
        ts: new Date(Date.UTC(2026, 8, 15 + index)),
        valueNum: value,
      })),
    });
    return { site: site.siteId, point: created.pointId };
  };
  const a = await point(SITE_A, "A", ROW_ONLY);
  const b = await point(SITE_B, "B", "ZZCHAT Lab Zone");
  return { tempA: a.point, tempB: b.point, siteA: a.site, siteB: b.site, project: project.projectId };
}

async function dropBuilding() {
  await testDb.basReading.deleteMany({ where: { point: { niagaraHistoryName: { startsWith: PREFIX } } } });
  await testDb.basSyncCheckpoint.deleteMany({ where: { point: { niagaraHistoryName: { startsWith: PREFIX } } } });
  await testDb.basPoint.deleteMany({ where: { niagaraHistoryName: { startsWith: PREFIX } } });
  await testDb.basStation.deleteMany({ where: { niagaraStationName: { startsWith: PREFIX } } });
  await testDb.basSite.deleteMany({ where: { name: { startsWith: "ZZTEST_CHAT" } } });
  await testDb.basProject.deleteMany({ where: { name: { startsWith: "ZZTEST_CHAT" } } });
  await testDb.basOrg.deleteMany({ where: { name: { startsWith: "ZZTEST_CHAT" } } });
}

const viewerOf = (employee: { id: string; email: string; isPlatformAdmin: boolean }): Viewer => ({
  id: employee.id,
  email: employee.email,
  firstName: "Test",
  lastName: "Person",
  profileCompleted: true,
  isPlatformAdmin: employee.isPlatformAdmin,
});

// ------------------------------------------------------------------ the routes

const BASE = "http://localhost/api/modules/bas/analyze/chats";
const at = (chatId: string) => ({ params: Promise.resolve({ chatId }) });
const listHttp = (search = "") => listRoute(new Request(`${BASE}${search}`));
const openHttp = (chatId: string) => openRoute(new Request(`${BASE}/x`), at(chatId));
const renameHttp = (chatId: string, body: unknown) =>
  renameRoute(
    new Request(`${BASE}/x`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    at(chatId),
  );
const deleteHttp = (chatId: string) => deleteRoute(new Request(`${BASE}/x`, { method: "DELETE" }), at(chatId));
const NOT_FOUND = { error: { code: "chat_not_found", message: "That chat was not found." } };

beforeAll(async () => {
  await createTestRole();
  pool = testRolePool(true);
});

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetSchemaContextCache();
  resetBasAvailabilityCache();
  clock = new Date("2026-12-07T15:00:00.000Z");
  await dropBuilding();
  await resetDb();
  await seedChangeOrdersModule();
  await seedBasModule();
  seeded = await seedBuilding();

  const one = await createEmployee();
  const two = await createEmployee();
  // A platform admin who is ALSO a BAS module admin: the most a person can be.
  const three = await createEmployee({ isPlatformAdmin: true });
  for (const employee of [one, two, three]) await grantModule(employee.id, BAS_MODULE_KEY);
  await grantModuleAdmin(three.id, BAS_MODULE_KEY);
  owner = viewerOf(one);
  stranger = viewerOf(two);
  admin = viewerOf(three);
  oids = { [one.id]: one.entraOid!, [two.id]: two.entraOid!, [three.id]: three.entraOid! };
});

afterAll(async () => {
  await dropBuilding();
  await pool.end().catch(() => undefined);
  await dropTestRole();
  await disconnectDb();
});

// --------------------------------------------------------------------- saving

describe("a chat is saved as asked, and survives a reload", () => {
  it("the first question starts a chat: its owner, its title, the building it was about, and the turn exactly as shown", async () => {
    const planner = recorder(query(LABEL_SQL()));
    const question = "  What is the zone temperature point at the office called?  ";

    const outcome = await askInChat(owner, { question, chatId: null }, deps(planner));

    expect(outcome.saved).toBe(true);
    expect(outcome.result.kind).toBe("answered");
    expect(outcome.context).toEqual({ sent: 0, omitted: 0 });
    expect(outcome.chat).toMatchObject({
      title: "What is the zone temperature point at the office called?",
      turns: 1,
      lastAskedAt: clock.toISOString(),
      about: { kind: "building", name: SITE_A },
    });
    expect(outcome.turn).toMatchObject({ position: 1, question: question.trim(), rowsKept: null });
    // The turn that is stored is the result that was returned, whole.
    expect(outcome.turn!.result).toEqual(JSON.parse(JSON.stringify(outcome.result)));

    const row = await testDb.basAnalyzeChat.findUniqueOrThrow({
      where: { chatId: BigInt(outcome.chat!.id) },
      include: { messages: true },
    });
    expect(row.employeeId).toBe(owner.id);
    expect(row.siteId).toBe(seeded.siteA);
    expect(row.projectId).toBe(seeded.project);
    expect(row.messages).toHaveLength(1);
    const message = row.messages[0]!;
    // The three things a later follow-up is given are columns of their own.
    expect(message.question).toBe(question.trim());
    expect(message.kind).toBe("answered");
    expect(message.answer).toBe("The scripted summary.");
    expect(message.querySql).toBe(LABEL_SQL());
    expect(message.rowsShown).toBe(1);
    expect(message.rowsStored).toBe(1);
    expect(message.priorTurnsSent).toBe(0);
    expect(message.priorTurnsOmitted).toBe(0);
    // And the document the screen is redrawn from holds the rows.
    const shown = message.shown as { kind: string; table: { rows: unknown[][] } };
    expect(shown.kind).toBe("answered");
    expect(shown.table.rows).toEqual([[ROW_ONLY]]);
  });

  it("a second question is turn 2, and reading the chat back - a reload - gives both, in order, exactly as returned", async () => {
    const first = await askInChat(
      owner,
      { question: "How many readings does the office zone have?", chatId: null },
      deps(recorder(query(COUNT_SQL()), "Three readings.")),
    );
    tick();
    const second = await askInChat(
      owner,
      { question: "Which building did you mean?", chatId: first.chat!.id },
      deps(recorder({ kind: "clarify", question: "The office or the lab?", interpretation: "Two buildings match." })),
    );
    expect(second.chat!.id).toBe(first.chat!.id);
    expect(second.turn!.position).toBe(2);
    expect(second.chat!.turns).toBe(2);
    expect(second.chat!.lastAskedAt).toBe(clock.toISOString());
    // The title is the first question's, and a later question does not move it.
    expect(second.chat!.title).toBe("How many readings does the office zone have?");

    // As a function call, and as the HTTP route a reloaded page calls.
    const reread = await getChat(owner, first.chat!.id);
    signedInAs(owner);
    const response = await openHttp(first.chat!.id);
    expect(response.status).toBe(200);
    const viaRoute = ((await response.json()) as { data: typeof reread }).data;
    expect(viaRoute).toEqual(JSON.parse(JSON.stringify(reread)));

    expect(reread!.turns.map((turn) => turn.position)).toEqual([1, 2]);
    expect(reread!.turns.map((turn) => turn.question)).toEqual([
      "How many readings does the office zone have?",
      "Which building did you mean?",
    ]);
    expect(reread!.turns[0]!.result).toEqual(JSON.parse(JSON.stringify(first.result)));
    expect(reread!.turns[1]!.result).toEqual(JSON.parse(JSON.stringify(second.result)));
    expect(reread!.turns[0]!.askedAt).toBe("2026-12-07T15:00:00.000Z");
    expect(reread!.turns[1]!.askedAt).toBe("2026-12-07T15:01:00.000Z");
    expect(reread!.turns[1]!.context).toEqual({ sent: 1, omitted: 0 });
  });

  it("saves every honest outcome, and never a not-configured one", async () => {
    const chat = (
      await askInChat(owner, { question: "How many readings are there?", chatId: null }, deps(recorder(query(COUNT_SQL()))))
    ).chat!.id;
    const follow = (plan: Plan, question: string) => askInChat(owner, { question, chatId: chat }, deps(recorder(plan)));

    const noData = await follow(
      query(`SELECT ts FROM bas_readings WHERE point_id = ${seeded.tempA} AND value_num > 1000`),
      "Any reading over a thousand?",
    );
    const asked = await follow({ kind: "clarify", question: "Which building?", interpretation: "x" }, "And the other one?");
    const declined = await follow({ kind: "cannot_answer", reason: "No damper feedback is collected." }, "Damper position?");
    const refused = await follow(query("DELETE FROM bas_readings"), "Remove them all?");
    const fromPrior = await follow(
      { kind: "from_prior", sourceTurn: 0, answer: "Three, as the first answer says.", interpretation: "Read turn 1." },
      "So how many was it?",
    );

    expect([noData, asked, declined, refused, fromPrior].map((o) => [o.result.kind, o.saved])).toEqual([
      ["no_data", true],
      ["clarify", true],
      ["cannot_answer", true],
      ["cannot_answer", true],
      ["from_prior", true],
    ]);

    const rows = await testDb.basAnalyzeMessage.findMany({
      where: { chatId: BigInt(chat) },
      orderBy: { position: "asc" },
      select: { position: true, kind: true, answer: true, querySql: true, rowsShown: true },
    });
    expect(rows.map((r) => r.kind)).toEqual(["answered", "no_data", "clarify", "cannot_answer", "cannot_answer", "from_prior"]);
    // The answer text is whatever the screen showed for that kind.
    expect(rows[2]!.answer).toBe("Which building?");
    expect(rows[3]!.answer).toBe("No damper feedback is collected.");
    expect(rows[5]!.answer).toBe("Three, as the first answer says.");
    // The query is the one that ran, or the last one tried; none where there was none.
    expect(rows[1]!.querySql).toContain("value_num > 1000");
    expect(rows[2]!.querySql).toBeNull();
    expect(rows[3]!.querySql).toBeNull();
    expect(rows[4]!.querySql).toBe("DELETE FROM bas_readings");
    expect(rows[5]!.querySql).toBeNull();
    // A from-memory answer names the STORED turn it read, so a reloaded page can place it.
    const firstId = (await getChat(owner, chat))!.turns[0]!.id;
    expect(fromPrior.result.kind === "from_prior" && fromPrior.result.source.id).toBe(firstId);

    // Not configured: nothing to keep, and nothing kept.
    const before = await testDb.basAnalyzeMessage.count();
    const off = await askInChat(
      owner,
      { question: "And with no key at all?", chatId: null },
      deps(recorder(query(COUNT_SQL())), { env: {} }),
    );
    expect(off.result.kind).toBe("not_configured");
    expect(off).toMatchObject({ saved: false, chat: null, turn: null });
    expect(await testDb.basAnalyzeMessage.count()).toBe(before);
    expect(await testDb.basAnalyzeChat.count()).toBe(1);
  });

  it("what a chat is about is set once, by the first answer that located a building or a project", async () => {
    // A first answer that reads no point: about nothing yet.
    const first = await askInChat(
      owner,
      { question: "How many stations are there?", chatId: null },
      deps(recorder(query("SELECT count(*) AS stations FROM bas_stations", { pointIds: [] }))),
    );
    expect(first.chat!.about).toBeNull();

    // An answer over points in two buildings of one project: the project.
    const second = await askInChat(
      owner,
      { question: "And the readings in both buildings?", chatId: first.chat!.id },
      deps(
        recorder(
          query(`SELECT count(*) AS n FROM bas_readings WHERE point_id IN (${seeded.tempA}, ${seeded.tempB})`, {
            pointIds: [String(seeded.tempA), String(seeded.tempB)],
          }),
        ),
      ),
    );
    expect(second.chat!.about).toEqual({ kind: "project", name: PROJECT });

    // A later answer about one building does not move it.
    const third = await askInChat(
      owner,
      { question: "And only the office?", chatId: first.chat!.id },
      deps(recorder(query(COUNT_SQL()))),
    );
    expect(third.chat!.about).toEqual({ kind: "project", name: PROJECT });
  });

  it("two answers saved to one chat at once take consecutive positions", async () => {
    const chatId = await seedChat(owner, [{ question: "ZZ first", answer: "One." }]);
    const save = (question: string) =>
      saveTurn(owner, {
        chatId: BigInt(chatId),
        question,
        result: clarify("Which?"),
        context: { sent: 1, omitted: 0 },
        now: clock,
      });
    const saved = await Promise.all([save("ZZ a"), save("ZZ b"), save("ZZ c")]);
    expect(saved.map((s) => s.turn.position).sort()).toEqual([2, 3, 4]);
    expect(await testDb.basAnalyzeMessage.count({ where: { chatId: BigInt(chatId) } })).toBe(4);
  });

  it("an answer whose chat was deleted while it was being worked out is returned, and said to be unsaved", async () => {
    const chatId = await seedChat(owner, [{ question: "ZZ first", answer: "One." }]);
    const planner = recorder(async () => {
      await testDb.basAnalyzeChat.delete({ where: { chatId: BigInt(chatId) } });
      return query(COUNT_SQL());
    });

    const outcome = await askInChat(owner, { question: "And how many now?", chatId }, deps(planner));

    // The answer was paid for and is handed back; nothing pretends it was kept.
    expect(outcome.result.kind).toBe("answered");
    expect(outcome).toMatchObject({ saved: false, chat: null, turn: null });
    expect(await testDb.basAnalyzeChat.count()).toBe(0);
    expect(await testDb.basAnalyzeMessage.count()).toBe(0);
  });

  it("the tables refuse what the code never writes: an unknown kind, a second turn at one position, an empty title", async () => {
    const chatId = BigInt(await seedChat(owner, [{ question: "ZZ first", answer: "One." }]));
    const message = (over: Record<string, unknown>) =>
      testDb.basAnalyzeMessage.create({
        data: { chatId, position: 2, question: "ZZ q", kind: "clarify", shown: { kind: "clarify" }, ...over } as never,
      });
    await expect(message({ kind: "not_configured" })).rejects.toThrow(/bas_analyze_messages_kind_known/);
    await expect(message({ position: 1 })).rejects.toThrow(/Unique constraint|bas_analyze_messages_chat_id_position_key/);
    await expect(message({ position: 0 })).rejects.toThrow(/bas_analyze_messages_position_from_one/);
    await expect(message({ rowsShown: 1, rowsStored: 5 })).rejects.toThrow(/bas_analyze_messages_rows_kept_within_shown/);
    await expect(message({ shown: ["an", "array"] })).rejects.toThrow(/bas_analyze_messages_shown_is_object/);
    await expect(
      testDb.basAnalyzeChat.create({ data: { employeeId: owner.id, title: "   " } }),
    ).rejects.toThrow(/bas_analyze_chats_title_present/);
  });
});

// ------------------------------------------------------------------ reopening

describe("reopening a chat costs nothing: no model call and no query, until a new question is asked", () => {
  it("listing and opening touch neither the planner nor the read-only role; the next question does both", async () => {
    const watched = counted(pool);
    const planner = recorder(query(COUNT_SQL()));
    const first = await askInChat(
      owner,
      { question: "How many readings does the office zone have?", chatId: null },
      deps(planner, { pool: watched.pool }),
    );
    // Asking DID call the model and DID run queries - so the zeros below mean something.
    expect(planner.calls).toHaveLength(1);
    expect(planner.summariseCalls).toBe(1);
    expect(watched.connects()).toBeGreaterThan(0);

    watched.reset();
    planner.calls.length = 0;
    planner.summariseCalls = 0;
    const audits = await testDb.auditEvent.count();
    const usage = await testDb.aiUsageEvent.count();

    // The whole of reopening: the list, the chat - twice, as a function and over HTTP.
    await listChats(owner);
    const reopened = await getChat(owner, first.chat!.id);
    signedInAs(owner);
    expect((await listHttp()).status).toBe(200);
    expect((await openHttp(first.chat!.id)).status).toBe(200);
    expect((await openHttp(first.chat!.id)).status).toBe(200);

    expect(reopened!.turns[0]!.result).toEqual(JSON.parse(JSON.stringify(first.result)));
    expect(planner.calls).toHaveLength(0);
    expect(planner.summariseCalls).toBe(0);
    expect(watched.connects()).toBe(0);
    expect(await testDb.auditEvent.count()).toBe(audits);
    expect(await testDb.aiUsageEvent.count()).toBe(usage);

    // A new question in the reopened chat is a question like any other.
    tick();
    const next = await askInChat(
      owner,
      { question: "And the lab?", chatId: first.chat!.id },
      deps(planner, { pool: watched.pool }),
    );
    expect(next.turn!.position).toBe(2);
    expect(planner.calls).toHaveLength(1);
    expect(watched.connects()).toBeGreaterThan(0);
    expect(await testDb.auditEvent.count({ where: { action: "bas.question_asked" } })).toBe(2);
  });

  it("works with Analyze not configured at all: no model key and no analyze database on the server", async () => {
    const chatId = await seedChat(owner, [{ question: "ZZ saved while it worked", answer: "Seventy-two." }]);
    const saved = { key: process.env.ANTHROPIC_API_KEY, url: process.env.BAS_ASK_DATABASE_URL };
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.BAS_ASK_DATABASE_URL;
    try {
      signedInAs(owner);
      const list = await listHttp();
      expect(list.status).toBe(200);
      const opened = await openHttp(chatId);
      expect(opened.status).toBe(200);
      const body = (await opened.json()) as { data: { turns: Array<{ question: string }> } };
      expect(body.data.turns.map((turn) => turn.question)).toEqual(["ZZ saved while it worked"]);
    } finally {
      if (saved.key !== undefined) process.env.ANTHROPIC_API_KEY = saved.key;
      if (saved.url !== undefined) process.env.BAS_ASK_DATABASE_URL = saved.url;
    }
  });

  it("the chat store and the chat routes import no planner, no question service and no analyze pool", () => {
    // Structure, not behaviour: listing, opening, renaming and deleting a
    // chat cannot reach the model or the sensor data because the files that
    // do them cannot name either. Asking is ask.ts, and only ask.ts.
    const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
    const imports = (file: string) =>
      [...read(file).matchAll(/from\s+"([^"]+)"/g)].map((match) => match[1]!).sort();

    expect(imports("lib/modules/bas/analyze/chats.ts")).toEqual(
      ["./history", "./types", "@/lib/authz", "@/lib/db", "@/lib/generated/prisma/client"].sort(),
    );
    expect(imports("lib/modules/bas/analyze/history.ts")).toEqual(["./types"]);
    expect(imports("lib/modules/bas/analyze/types.ts")).toEqual([]);

    const forbidden = /analyze\/(ask|service|planner|pool|core|schema-context)$|^@anthropic-ai\/|^pg$/;
    for (const route of [
      "app/api/modules/bas/analyze/chats/route.ts",
      "app/api/modules/bas/analyze/chats/[chatId]/route.ts",
    ]) {
      expect(imports(route).filter((name) => forbidden.test(name)), route).toEqual([]);
    }
    // And the one file that asks does import the service - so the pattern above can match something.
    expect(imports("lib/modules/bas/analyze/ask.ts")).toContain("./service");
  });
});

// -------------------------------------------------------------------- private

describe("private: a person sees only their own chats, and a module admin is a person", () => {
  let mine: string;

  beforeEach(async () => {
    mine = await seedChat(owner, [
      { question: "ZZ owner's private question", answer: "ZZ owner's private answer", sql: "SELECT 1" },
    ], { title: "ZZ owner's chat" });
  });

  const intact = async () => {
    const row = await testDb.basAnalyzeChat.findUniqueOrThrow({
      where: { chatId: BigInt(mine) },
      include: { messages: true },
    });
    expect(row.title).toBe("ZZ owner's chat");
    expect(row.employeeId).toBe(owner.id);
    expect(row.messages).toHaveLength(1);
  };

  for (const who of ["stranger", "admin"] as const) {
    it(`a ${who === "admin" ? "platform admin who is also a BAS module admin" : "colleague with the BAS grant"} cannot list, open, rename, delete or ask in it`, async () => {
      const viewer = who === "admin" ? admin : stranger;

      // As function calls.
      expect((await listChats(viewer)).chats).toEqual([]);
      expect(await getChat(viewer, mine)).toBeNull();
      expect(await renameChat(viewer, mine, "ZZ taken")).toBeNull();
      expect(await deleteChat(viewer, mine)).toBe(false);
      expect(await loadHistory(viewer, mine)).toBeNull();
      const planner = recorder(query(COUNT_SQL()));
      await expect(askInChat(viewer, { question: "What was asked here before?", chatId: mine }, deps(planner))).rejects.toBeInstanceOf(
        ChatNotFound,
      );
      // Refused before the model was asked anything.
      expect(planner.calls).toHaveLength(0);
      await expect(
        saveTurn(viewer, { chatId: BigInt(mine), question: "ZZ planted", result: clarify("x"), context: { sent: 0, omitted: 0 }, now: clock }),
      ).rejects.toBeInstanceOf(ChatNotFound);

      // And over HTTP, as that person signed in.
      signedInAs(viewer);
      const list = await listHttp();
      expect(list.status).toBe(200);
      await expect(list.json()).resolves.toEqual({ data: { chats: [], nextCursor: null } });
      for (const response of [
        await openHttp(mine),
        await renameHttp(mine, { title: "ZZ taken" }),
        await deleteHttp(mine),
      ]) {
        expect(response.status).toBe(404);
        await expect(response.json()).resolves.toEqual(NOT_FOUND);
      }
      await intact();
    });
  }

  it("guessing ids finds nothing, and somebody else's chat answers exactly as one that does not exist", async () => {
    signedInAs(stranger);
    const guesses = [
      mine,
      String(BigInt(mine) + 1n),
      String(BigInt(mine) - 1n),
      "0",
      "1",
      "999999999",
      "9".repeat(18),
      "9".repeat(19),
      "-1",
      "abc",
      "1 OR 1=1",
      `${mine}%00`,
      "",
    ];
    const answers = new Set<string>();
    for (const guess of guesses) {
      const opened = await openHttp(guess);
      expect(opened.status, guess).toBe(404);
      answers.add(JSON.stringify(await opened.json()));
      expect((await renameHttp(guess, { title: "ZZ taken" })).status, guess).toBe(404);
      expect((await deleteHttp(guess)).status, guess).toBe(404);
    }
    // One body for all of them: nothing tells a real id from a made-up one.
    expect([...answers]).toEqual([JSON.stringify(NOT_FOUND)]);
    await intact();
  });

  it("the list is the session's employee's: no parameter names a person", async () => {
    await seedChat(stranger, [{ question: "ZZ stranger's question", answer: "x" }], { title: "ZZ stranger's chat" });
    signedInAs(stranger);
    for (const search of ["", `?employeeId=${owner.id}`, `?owner=${owner.id}`, "?all=1", `?before=${Date.now() + 1e9}:999999`]) {
      const response = await listHttp(search);
      const body = (await response.json()) as { data: { chats: Array<{ title: string }> } };
      expect(body.data.chats.map((chat) => chat.title), search).toEqual(["ZZ stranger's chat"]);
    }
    signedInAs(admin);
    const body = (await (await listHttp()).json()) as { data: { chats: unknown[] } };
    expect(body.data.chats).toEqual([]);
  });

  it("the routes are behind the BAS guard: 401 signed out, 404 without the grant", async () => {
    authMock.mockResolvedValue(null as never);
    expect((await listHttp()).status).toBe(401);
    expect((await openHttp(mine)).status).toBe(401);
    expect((await renameHttp(mine, { title: "x" })).status).toBe(401);
    expect((await deleteHttp(mine)).status).toBe(401);

    const outsider = await createEmployee();
    oids[outsider.id] = outsider.entraOid!;
    signedInAs(viewerOf(outsider));
    for (const response of [await listHttp(), await openHttp(mine), await deleteHttp(mine)]) {
      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toEqual({ error: { code: "not_found", message: "Not found." } });
    }
    await intact();
  });

  it("the owner can do all four", async () => {
    signedInAs(owner);
    const list = (await (await listHttp()).json()) as { data: { chats: Array<{ id: string }> } };
    expect(list.data.chats.map((chat) => chat.id)).toEqual([mine]);
    expect((await openHttp(mine)).status).toBe(200);
    const renamed = await renameHttp(mine, { title: "  Office zone,\n September  " });
    expect(renamed.status).toBe(200);
    // One line, trimmed.
    expect(((await renamed.json()) as { data: { title: string } }).data.title).toBe("Office zone, September");
    expect((await deleteHttp(mine)).status).toBe(200);
  });
});

// --------------------------------------------------------------------- delete

describe("deleting a chat removes its messages, and only its own", () => {
  it("the chat and every turn go; another chat of the same person stays; the audit rows stay", async () => {
    const doomed = await askInChat(owner, { question: "How many readings are there?", chatId: null }, deps(recorder(query(COUNT_SQL()))));
    await askInChat(owner, { question: "And the lab?", chatId: doomed.chat!.id }, deps(recorder(query(COUNT_SQL()))));
    const kept = await askInChat(owner, { question: "A different chat entirely?", chatId: null }, deps(recorder(query(COUNT_SQL()))));
    expect(await testDb.basAnalyzeMessage.count()).toBe(3);
    const audits = await testDb.auditEvent.count({ where: { action: "bas.question_asked" } });
    expect(audits).toBe(3);

    signedInAs(owner);
    const response = await deleteHttp(doomed.chat!.id);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: { deleted: true } });

    expect(await testDb.basAnalyzeChat.count({ where: { chatId: BigInt(doomed.chat!.id) } })).toBe(0);
    expect(await testDb.basAnalyzeMessage.count({ where: { chatId: BigInt(doomed.chat!.id) } })).toBe(0);
    // Nothing is left behind under any chat id: the only rows are the other chat's.
    const left = await testDb.basAnalyzeMessage.findMany({ select: { chatId: true } });
    expect(left.map((row) => row.chatId.toString())).toEqual([kept.chat!.id]);
    expect(await getChat(owner, doomed.chat!.id)).toBeNull();
    expect((await listChats(owner)).chats.map((chat) => chat.id)).toEqual([kept.chat!.id]);

    // The record that a question was asked is the audit log's, and is not the chat's to remove.
    expect(await testDb.auditEvent.count({ where: { action: "bas.question_asked" } })).toBe(audits);

    // Gone is gone: a second delete, an open and a follow-up all answer not found.
    expect((await deleteHttp(doomed.chat!.id)).status).toBe(404);
    expect((await openHttp(doomed.chat!.id)).status).toBe(404);
    await expect(
      askInChat(owner, { question: "Still there?", chatId: doomed.chat!.id }, deps(recorder(query(COUNT_SQL())))),
    ).rejects.toBeInstanceOf(ChatNotFound);
  });
});

// ------------------------------------------------------------- the stored cap

describe("the stored-result size cap holds", () => {
  const answered = (rows: string[][]): SavedResult =>
    ({
      kind: "answered",
      answer: "x",
      interpretation: "x",
      sql: "SELECT 1",
      table: { columns: ["c"], rows, rowCount: rows.length, truncated: false, rowCap: 200 },
      provenance: { points: [] },
      durationMs: 1,
      retried: false,
    }) as unknown as SavedResult;
  const bytes = (rows: unknown) => new TextEncoder().encode(JSON.stringify(rows)).length;
  const rowsOf = (result: SavedResult) => (result as unknown as { table: { rows: string[][] } }).table.rows;

  it("a result within both limits is kept whole, and a result with no table is untouched", () => {
    const small = answered(Array.from({ length: STORED_ROWS_MAX }, (_, i) => [`row ${i}`]));
    const kept = capStoredResult(small);
    expect(kept.stored).toBe(small);
    expect(kept).toMatchObject({ rowsShown: STORED_ROWS_MAX, rowsStored: STORED_ROWS_MAX });
    expect(capStoredResult(clarify("Which?"))).toEqual({ stored: clarify("Which?"), rowsShown: null, rowsStored: null });
  });

  it("never keeps more rows than the limit, nor more bytes - and what it keeps is the first rows, in order", () => {
    // Too many rows.
    const many = capStoredResult(answered(Array.from({ length: STORED_ROWS_MAX + 50 }, (_, i) => [`row ${i}`])));
    expect(many.rowsStored).toBe(STORED_ROWS_MAX);
    expect(many.rowsShown).toBe(STORED_ROWS_MAX + 50);

    // Too many bytes, at several row sizes, including multi-byte text.
    for (const cell of ["x".repeat(4_000), "°F—".repeat(1_500), "y".repeat(40_000), "z".repeat(STORED_ROWS_MAX_BYTES - 20)]) {
      const rows = Array.from({ length: STORED_ROWS_MAX }, (_, i) => [`${i}:${cell}`]);
      const capped = capStoredResult(answered(rows));
      const stored = rowsOf(capped.stored);
      expect(bytes(stored)).toBeLessThanOrEqual(STORED_ROWS_MAX_BYTES);
      expect(capped.rowsStored).toBe(stored.length);
      expect(capped.rowsStored!).toBeLessThan(capped.rowsShown!);
      expect(stored).toEqual(rows.slice(0, stored.length));
      // As many as fit, not fewer: one more row would be over.
      expect(bytes(rows.slice(0, stored.length + 1))).toBeGreaterThan(STORED_ROWS_MAX_BYTES);
      // What the query returned is still described as it was.
      const table = (capped.stored as unknown as { table: { rowCount: number; truncated: boolean; rowCap: number } }).table;
      expect(table).toMatchObject({ rowCount: STORED_ROWS_MAX, truncated: false, rowCap: 200 });
    }

    // One row that is over the limit on its own: nothing is kept, and that is said.
    const huge = capStoredResult(answered([["h".repeat(STORED_ROWS_MAX_BYTES + 1)]]));
    expect(huge).toMatchObject({ rowsShown: 1, rowsStored: 0 });
    expect(rowsOf(huge.stored)).toEqual([]);
  });

  it("end to end: the asker is shown every row, the table keeps what fits, and reopening says so", async () => {
    // 200 rows of 4,000 characters: about 800 KB, three times the limit.
    const big = `SELECT n::text || ':' || repeat('x', 4000) AS wide FROM generate_series(1, ${STORED_ROWS_MAX}) AS n`;
    const outcome = await askInChat(
      owner,
      { question: "Give me two hundred wide rows?", chatId: null },
      deps(recorder(query(big, { pointIds: [] }))),
    );
    expect(outcome.result.kind).toBe("answered");
    if (outcome.result.kind !== "answered") return;
    // Shown: all of it.
    expect(outcome.result.table.rows).toHaveLength(STORED_ROWS_MAX);

    const row = await testDb.basAnalyzeMessage.findFirstOrThrow({ where: { chatId: BigInt(outcome.chat!.id) } });
    const stored = (row.shown as { table: { rows: string[][]; rowCount: number } }).table;
    expect(bytes(stored.rows)).toBeLessThanOrEqual(STORED_ROWS_MAX_BYTES);
    expect(stored.rows.length).toBeLessThan(STORED_ROWS_MAX);
    expect(stored.rows.length).toBeGreaterThan(50);
    expect(stored.rowCount).toBe(STORED_ROWS_MAX);
    expect(row.rowsShown).toBe(STORED_ROWS_MAX);
    expect(row.rowsStored).toBe(stored.rows.length);
    // The whole stored document, not only its rows, is a bounded size.
    const sized = await testDb.$queryRaw<Array<{ size: number }>>`
      SELECT octet_length(shown::text)::int AS size FROM bas_analyze_messages WHERE message_id = ${row.messageId}`;
    expect(sized[0]!.size).toBeLessThan(STORED_ROWS_MAX_BYTES + 64_000);

    const reopened = await getChat(owner, outcome.chat!.id);
    expect(reopened!.turns[0]!.rowsKept).toEqual({ kept: stored.rows.length, of: STORED_ROWS_MAX });
    expect(outcome.turn!.rowsKept).toEqual({ kept: stored.rows.length, of: STORED_ROWS_MAX });
  });
});

// ----------------------------------------------------------- follow-up memory

describe("a follow-up is given the earlier turns of its own chat: question, answer text and query, in order, no rows", () => {
  it("carries each earlier turn, oldest first, as exactly three things - and the rows never leave the table", async () => {
    const first = await askInChat(
      owner,
      { question: "What is the office zone point called?", chatId: null },
      deps(recorder(query(LABEL_SQL()), "ZZ the first answer's words.")),
    );
    // The row value is on the screen and in the stored document...
    expect(JSON.stringify(first.result)).toContain(ROW_ONLY);
    tick();
    const second = await askInChat(
      owner,
      { question: "And at the other building?", chatId: first.chat!.id },
      deps(recorder({ kind: "clarify", question: "ZZ which other building?", interpretation: "x" })),
    );
    tick();
    const planner = recorder(query(COUNT_SQL()), "ZZ the third answer's words.");
    const third = await askInChat(owner, { question: "How many readings does it have?", chatId: first.chat!.id }, deps(planner));

    expect(planner.calls).toHaveLength(1);
    const given = planner.calls[0]!;
    expect(given.priorTurns).toEqual([
      {
        id: first.turn!.id,
        question: "What is the office zone point called?",
        kind: "answered",
        answer: "ZZ the first answer's words.",
        sql: LABEL_SQL(),
      },
      {
        id: second.turn!.id,
        question: "And at the other building?",
        kind: "clarify",
        answer: "ZZ which other building?",
        sql: null,
      },
    ]);
    expect(given.priorTurnsOmitted).toBeUndefined();
    expect(third.context).toEqual({ sent: 2, omitted: 0 });

    // ...and is in nothing the planner was handed, nor in the message built from it.
    expect(JSON.stringify(given)).not.toContain(ROW_ONLY);
    const message = planUserMessage({
      question: given.question,
      nowUtc: clock.toISOString(),
      previous: null,
      priorTurns: given.priorTurns,
      priorTurnsOmitted: given.priorTurnsOmitted,
    });
    expect(message).not.toContain(ROW_ONLY);
    expect(message).not.toContain('"rows"');
    expect(message).not.toContain('"table"');
    expect(message).not.toContain('"provenance"');
    expect(message.indexOf("ZZ the first answer's words.")).toBeLessThan(message.indexOf("ZZ which other building?"));

    // What was sent is recorded on the turn and on the audit row.
    const row = await testDb.basAnalyzeMessage.findFirstOrThrow({ where: { messageId: BigInt(third.turn!.id) } });
    expect([row.priorTurnsSent, row.priorTurnsOmitted]).toEqual([2, 0]);
    const audit = await testDb.auditEvent.findFirstOrThrow({
      where: { action: "bas.question_asked" },
      orderBy: { occurredAt: "desc" },
    });
    expect(audit.metadata).toMatchObject({ chatId: first.chat!.id, priorTurns: 2, priorTurnsOmitted: 0 });
  });

  it("a reopened chat's follow-up is read from the stored turns - nothing has to be in memory", async () => {
    // A chat nobody asked in during this process: rows in the tables and nothing else.
    const chatId = await seedChat(owner, [
      { question: "ZZ stored question one", answer: "ZZ stored answer one", sql: "SELECT 1" },
      { question: "ZZ stored question two", answer: "ZZ stored answer two", sql: null, kind: "clarify" },
    ]);
    const planner = recorder(query(COUNT_SQL()));
    await askInChat(owner, { question: "And after reopening?", chatId }, deps(planner));
    expect(planner.calls[0]!.priorTurns.map((turn) => [turn.question, turn.answer, turn.sql, turn.kind])).toEqual([
      ["ZZ stored question one", "ZZ stored answer one", "SELECT 1", "answered"],
      ["ZZ stored question two", "ZZ stored answer two", null, "clarify"],
    ]);
    // The stored document's rows were not read, let alone sent.
    expect(JSON.stringify(planner.calls[0])).not.toContain("ZZSHOWN_ROW");
  });

  it("a new chat's request contains no earlier turns, whatever else the person has asked", async () => {
    await seedChat(owner, [{ question: "ZZ an older chat's question", answer: "ZZ an older chat's answer", sql: "SELECT 1" }]);
    const planner = recorder(query(COUNT_SQL()));

    const outcome = await askInChat(owner, { question: "A brand new question?", chatId: null }, deps(planner));

    expect(planner.calls[0]!.priorTurns).toEqual([]);
    expect(planner.calls[0]!.priorTurnsOmitted).toBeUndefined();
    expect(outcome.context).toEqual({ sent: 0, omitted: 0 });
    expect(outcome.turn!.position).toBe(1);
    expect(await testDb.basAnalyzeChat.count({ where: { employeeId: owner.id } })).toBe(2);
    // The message a first question sends is the one it has always sent: no earlier-turns block.
    const message = planUserMessage({ question: "A brand new question?", nowUtc: clock.toISOString(), previous: null, priorTurns: planner.calls[0]!.priorTurns });
    expect(message).not.toContain("Earlier turns");
    expect(message).not.toContain("ZZ an older chat");
  });

  it("never includes anything from another chat or another user", async () => {
    const chatA = await seedChat(owner, [{ question: "ZZ MARKER_A question", answer: "ZZ MARKER_A answer", sql: "SELECT 'MARKER_A_SQL'" }]);
    const chatB = await seedChat(owner, [{ question: "ZZ MARKER_B question", answer: "ZZ MARKER_B answer", sql: "SELECT 'MARKER_B_SQL'" }]);
    const chatC = await seedChat(stranger, [{ question: "ZZ MARKER_C question", answer: "ZZ MARKER_C answer", sql: "SELECT 'MARKER_C_SQL'" }]);

    const inA = recorder(query(COUNT_SQL()));
    await askInChat(owner, { question: "A follow-up in chat A?", chatId: chatA }, deps(inA));
    const sentA = JSON.stringify(inA.calls);
    expect(sentA).toContain("MARKER_A question");
    expect(sentA).toContain("MARKER_A_SQL");
    expect(sentA).not.toContain("MARKER_B");
    expect(sentA).not.toContain("MARKER_C");

    const inB = recorder(query(COUNT_SQL()));
    await askInChat(owner, { question: "A follow-up in chat B?", chatId: chatB }, deps(inB));
    const sentB = JSON.stringify(inB.calls);
    expect(sentB).toContain("MARKER_B");
    expect(sentB).not.toContain("MARKER_A");
    expect(sentB).not.toContain("MARKER_C");

    // The other person, in their own chat, sees only their own.
    const inC = recorder(query(COUNT_SQL()));
    await askInChat(stranger, { question: "A follow-up in chat C?", chatId: chatC }, deps(inC));
    const sentC = JSON.stringify(inC.calls);
    expect(sentC).toContain("MARKER_C");
    expect(sentC).not.toContain("MARKER_A");
    expect(sentC).not.toContain("MARKER_B");

    // And naming somebody else's chat gets nothing at all: no turns, no model call.
    for (const [viewer, chat] of [[stranger, chatA], [admin, chatA], [owner, chatC]] as const) {
      const planner = recorder(query(COUNT_SQL()));
      await expect(askInChat(viewer, { question: "What was said here?", chatId: chat }, deps(planner))).rejects.toBeInstanceOf(ChatNotFound);
      expect(planner.calls).toHaveLength(0);
    }
    // Each chat gained exactly its own follow-up.
    for (const chat of [chatA, chatB, chatC]) {
      expect(await testDb.basAnalyzeMessage.count({ where: { chatId: BigInt(chat) } })).toBe(2);
    }
  });
});

describe("the history limit drops the oldest turns first and never exceeds the size limit", () => {
  it("more turns than the limit: the newest are sent, in order, and the planner is told how many were left out", async () => {
    const total = HISTORY_MAX_TURNS + 4;
    const chatId = await seedChat(
      owner,
      Array.from({ length: total }, (_, i) => ({ question: `ZZ q${i + 1}`, answer: `ZZ a${i + 1}`, sql: `SELECT ${i + 1}` })),
    );
    const planner = recorder(query(COUNT_SQL()));
    const outcome = await askInChat(owner, { question: "And the next one?", chatId }, deps(planner));

    const given = planner.calls[0]!;
    expect(given.priorTurns).toHaveLength(HISTORY_MAX_TURNS);
    // Positions 5..12 of 12: the four oldest are the ones dropped.
    expect(given.priorTurns.map((turn) => turn.question)).toEqual(
      Array.from({ length: HISTORY_MAX_TURNS }, (_, i) => `ZZ q${i + 5}`),
    );
    expect(given.priorTurnsOmitted).toBe(4);
    expect(outcome.context).toEqual({ sent: HISTORY_MAX_TURNS, omitted: 4 });
    expect(historyBytes(given.priorTurns)).toBeLessThanOrEqual(HISTORY_MAX_BYTES);
    const message = planUserMessage({ question: "And the next one?", nowUtc: clock.toISOString(), previous: null, priorTurns: given.priorTurns, priorTurnsOmitted: given.priorTurnsOmitted });
    expect(message).toContain("4 older turns of this chat exist and are not shown to you.");
    expect(message).not.toContain("ZZ q4");
  });

  it("turns too large to all fit: the newest that fit are sent, the size limit holds, and one more would break it", async () => {
    // Six turns of about 3.6 KB each: three fit in 12,000 bytes, not four.
    const turns = Array.from({ length: 6 }, (_, i) => ({
      question: `ZZ big question ${i + 1}`,
      answer: `ZZ big answer ${i + 1} ${"a".repeat(2_300)}`,
      sql: `SELECT ${i + 1} /* ${"s".repeat(1_100)} */`,
    }));
    const chatId = await seedChat(owner, turns);

    const loaded = await loadHistory(owner, chatId);
    expect(loaded!.total).toBe(6);
    const { history } = loaded!;
    expect(history.bytes).toBeLessThanOrEqual(HISTORY_MAX_BYTES);
    expect(history.bytes).toBe(historyBytes(history.turns));
    expect(history.turns.length).toBeGreaterThan(0);
    expect(history.turns.length).toBeLessThan(6);
    expect(history.omitted).toBe(6 - history.turns.length);
    // The newest, contiguous, oldest first.
    expect(history.turns.map((turn) => turn.question)).toEqual(
      turns.slice(6 - history.turns.length).map((turn) => turn.question),
    );
    // Tight: the next older turn would have put it over.
    const nextOlder = turns[6 - history.turns.length - 1]!;
    expect(
      historyBytes([toPriorTurn({ id: "x", kind: "answered", ...nextOlder }), ...history.turns]),
    ).toBeGreaterThan(HISTORY_MAX_BYTES);

    // What the planner is handed is that window, and what it is sent is within the limit.
    const planner = recorder(query(COUNT_SQL()));
    await askInChat(owner, { question: "And one more?", chatId }, deps(planner));
    const given = planner.calls[0]!;
    expect(given.priorTurns).toEqual(history.turns);
    expect(given.priorTurnsOmitted).toBe(history.omitted);
    const block = /<data>\n(\[.*\])\n<\/data>/s.exec(
      planUserMessage({ question: "And one more?", nowUtc: clock.toISOString(), previous: null, priorTurns: given.priorTurns, priorTurnsOmitted: given.priorTurnsOmitted }),
    )!;
    expect(new TextEncoder().encode(block[1]!).length).toBeLessThanOrEqual(HISTORY_MAX_BYTES);
  });

  it("a long answer is cut and an over-long query is left out, before either is measured", async () => {
    const chatId = await seedChat(owner, [
      { question: "ZZ long", answer: `ZZ start ${"w".repeat(9_000)} ZZ END`, sql: `SELECT 1 /* ${"s".repeat(5_000)} */` },
    ]);
    const { history } = (await loadHistory(owner, chatId))!;
    expect(history.turns).toHaveLength(1);
    const turn = history.turns[0]!;
    expect(turn.answer!.length).toBe(HISTORY_ANSWER_MAX_CHARS);
    expect(turn.answer!.startsWith("ZZ start")).toBe(true);
    expect(turn.answer!.endsWith("…")).toBe(true);
    expect(turn.answer).not.toContain("ZZ END");
    expect(turn.sql).toBeNull();
    // The stored row is untouched: the cut is of what is sent, not of what is kept.
    const row = await testDb.basAnalyzeMessage.findFirstOrThrow({ where: { chatId: BigInt(chatId) } });
    expect(row.answer).toContain("ZZ END");
    expect(row.querySql!.length).toBeGreaterThan(5_000);
  });

  it("when even the newest turn does not fit, nothing is sent and the planner is still told turns exist", async () => {
    // Multi-byte text: 2,400 characters of a three-byte character is 7,200
    // bytes, and a 3,900-character query of them is 11,700 more.
    const chatId = await seedChat(owner, [
      { question: "ZZ small and old", answer: "small", sql: "SELECT 1" },
      { question: "ZZ wide", answer: "€".repeat(2_400), sql: `SELECT '${"€".repeat(3_900)}'` },
    ]);
    const { history } = (await loadHistory(owner, chatId))!;
    // Contiguous: the old small turn is NOT sent in the big one's place.
    expect(history.turns).toEqual([]);
    expect(history.omitted).toBe(2);
    expect(history.bytes).toBe(0);

    const planner = recorder({ kind: "clarify", question: "The earlier part of this chat is no longer available to me. What do you mean?", interpretation: "x" });
    const outcome = await askInChat(owner, { question: "And the week before?", chatId }, deps(planner));
    expect(planner.calls[0]!.priorTurns).toEqual([]);
    expect(planner.calls[0]!.priorTurnsOmitted).toBe(2);
    expect(outcome.context).toEqual({ sent: 0, omitted: 2 });
    // It is still saved as a turn of THAT chat, not as a new one.
    expect(outcome.turn!.position).toBe(3);
    expect(outcome.chat!.id).toBe(chatId);
  });
});

describe("a follow-up's query is checked and run exactly as a first question's", () => {
  it("the guard refuses a write, the role refuses a platform table - the chat tables included - and nothing is changed", async () => {
    const first = await askInChat(owner, { question: "How many readings are there?", chatId: null }, deps(recorder(query(COUNT_SQL()))));
    const chatId = first.chat!.id;
    const readings = await testDb.basReading.count();
    const follow = (sql: string, question: string) =>
      askInChat(owner, { question, chatId }, deps(recorder(query(sql, { pointIds: [] }))));

    // A write: stopped by the guard, never reaches the database, twice (one retry).
    const write = await follow("DELETE FROM bas_readings", "Now remove them all?");
    expect(write.result.kind).toBe("cannot_answer");
    if (write.result.kind !== "cannot_answer") return;
    expect(write.result.attempts).toHaveLength(2);
    expect(write.result.attempts.every((a) => !a.ran && a.error.includes("Only a SELECT"))).toBe(true);
    expect(databaseQueried(write.result)).toBe(false);
    expect(await testDb.basReading.count()).toBe(readings);

    // Two statements: refused the same way.
    const two = await follow("SELECT 1; DROP TABLE bas_analyze_messages", "And this?");
    expect(two.result.kind === "cannot_answer" && two.result.attempts.every((a) => !a.ran)).toBe(true);

    // The saved chats themselves, and the people table: a SELECT the guard
    // lets through and the ROLE refuses. A follow-up cannot read what anyone
    // asked - not its own chat's rows, not another person's.
    for (const sql of [
      "SELECT question, answer FROM bas_analyze_messages",
      "SELECT title, employee_id FROM bas_analyze_chats",
      "SELECT email FROM employees",
    ]) {
      const refused = await follow(sql, "What has everyone been asking?");
      expect(refused.result.kind, sql).toBe("cannot_answer");
      if (refused.result.kind !== "cannot_answer") continue;
      expect(refused.result.attempts[0]!.ran, sql).toBe(true);
      expect(refused.result.attempts[0]!.error, sql).toMatch(/permission denied/i);
    }

    // And a good follow-up runs, on the same role, with fresh evidence.
    const good = await follow(COUNT_SQL(), "And the count again?");
    expect(good.result.kind).toBe("answered");
    expect(good.result.kind === "answered" && good.result.table.rows).toEqual([["3"]]);
    expect(await testDb.basAnalyzeMessage.count()).toBe(7);
  });

  it("the rate limit counts a follow-up as a question, and a refused one is not saved", async () => {
    const limiter = new QuestionRateLimiter({ limit: 2, windowMs: 60_000 });
    const planner = recorder(query(COUNT_SQL()));
    const first = await askInChat(owner, { question: "How many readings are there?", chatId: null }, deps(planner, { rateLimiter: limiter }));
    await askInChat(owner, { question: "And again?", chatId: first.chat!.id }, deps(planner, { rateLimiter: limiter }));
    await expect(
      askInChat(owner, { question: "And a third time?", chatId: first.chat!.id }, deps(planner, { rateLimiter: limiter })),
    ).rejects.toBeInstanceOf(RateLimited);
    expect(planner.calls).toHaveLength(2);
    expect(await testDb.basAnalyzeMessage.count()).toBe(2);
  });
});

// ------------------------------------------------------------------ the rest

describe("a chat has a limit, a title and a place in the list", () => {
  it("refuses a question past the chat's limit before the model is asked", async () => {
    const chatId = await seedChat(
      owner,
      Array.from({ length: CHAT_MAX_TURNS }, (_, i) => ({ question: `ZZ q${i + 1}`, answer: "a" })),
    );
    const planner = recorder(query(COUNT_SQL()));
    await expect(askInChat(owner, { question: "One more?", chatId }, deps(planner))).rejects.toBeInstanceOf(ChatFull);
    expect(planner.calls).toHaveLength(0);
    expect(await testDb.basAnalyzeMessage.count()).toBe(CHAT_MAX_TURNS);
    // One below the limit is still a chat that takes a question.
    await testDb.basAnalyzeMessage.deleteMany({ where: { chatId: BigInt(chatId), position: CHAT_MAX_TURNS } });
    const last = await askInChat(owner, { question: "The last one?", chatId }, deps(planner));
    expect(last.turn!.position).toBe(CHAT_MAX_TURNS);
  });

  it("titles a chat with the first words of its first question, with no model call", () => {
    expect(titleFromQuestion("What is stale?")).toBe("What is stale?");
    expect(titleFromQuestion("  What   is\n stale? ")).toBe("What is stale?");
    const long = "What was the average zone temperature in September 2026, by day, for the office building and the lab?";
    const title = titleFromQuestion(long);
    expect(title.endsWith("…")).toBe(true);
    expect(title.length).toBeLessThanOrEqual(CHAT_TITLE_WORDS_MAX_CHARS + 1);
    // Cut at a word, and the words kept are the question's first.
    expect(long.startsWith(title.slice(0, -1))).toBe(true);
    expect(long[title.length - 1]).toMatch(/[\s,]/);
    // One unbroken run has no word to cut at: cut at the limit.
    expect(titleFromQuestion("x".repeat(500))).toBe(`${"x".repeat(CHAT_TITLE_WORDS_MAX_CHARS)}…`);
    // Whatever the question, the title fits the column's CHECK.
    for (const question of [long, "x".repeat(1_000), "a b ".repeat(250), "é".repeat(999)]) {
      const made = titleFromQuestion(question);
      expect(made.trim().length).toBeGreaterThan(0);
      expect(made.length).toBeLessThanOrEqual(CHAT_TITLE_MAX_CHARS);
    }
  });

  it("renames within limits, as text, and refuses an empty or over-long name or any other key", async () => {
    const chatId = await seedChat(owner, [{ question: "ZZ q", answer: "a" }]);
    expect(cleanTitle("  Office,   September ")).toBe("Office, September");
    expect(cleanTitle("   ")).toBeNull();
    expect(cleanTitle("x".repeat(CHAT_TITLE_MAX_CHARS))).toBe("x".repeat(CHAT_TITLE_MAX_CHARS));
    expect(cleanTitle("x".repeat(CHAT_TITLE_MAX_CHARS + 1))).toBeNull();
    await expect(renameChat(owner, chatId, "")).rejects.toBeInstanceOf(InvalidTitle);

    signedInAs(owner);
    for (const body of [{ title: "" }, { title: "   " }, { title: "x".repeat(CHAT_TITLE_MAX_CHARS + 1) }, { title: 7 }, {}, "not json", { title: "ok", employeeId: stranger.id }, { title: "ok", extra: 1 }]) {
      expect((await renameHttp(chatId, body)).status, JSON.stringify(body)).toBe(422);
    }
    // Markup is a name like any other: stored as typed, and it is the screen's job to show it as text.
    const markup = `<img src=x onerror="alert(1)"> & <b>bold</b>`;
    const response = await renameHttp(chatId, { title: markup });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: { title: string } }).data.title).toBe(markup);
    const row = await testDb.basAnalyzeChat.findUniqueOrThrow({ where: { chatId: BigInt(chatId) } });
    expect(row.title).toBe(markup);
    expect(row.employeeId).toBe(owner.id);
  });

  it("lists newest first and pages without skipping or repeating a chat, ties included", async () => {
    const base = Date.UTC(2026, 10, 1, 12);
    const total = CHAT_PAGE_SIZE + 12;
    const made: Array<{ id: string; at: number }> = [];
    for (let i = 0; i < total; i += 1) {
      // Runs of three chats share an instant, so the id tiebreak is exercised across a page boundary.
      const at = base + Math.floor(i / 3) * 60_000;
      made.push({ id: await seedChat(owner, [], { title: `ZZ chat ${i}`, lastAskedAt: new Date(at) }), at });
    }
    await seedChat(stranger, [], { title: "ZZ not mine", lastAskedAt: new Date(base + 999_000) });
    const expected = [...made]
      .sort((a, b) => b.at - a.at || Number(BigInt(b.id) - BigInt(a.id)))
      .map((chat) => chat.id);

    const first = await listChats(owner);
    expect(first.chats).toHaveLength(CHAT_PAGE_SIZE);
    expect(first.nextCursor).not.toBeNull();
    const second = await listChats(owner, first.nextCursor);
    expect(second.nextCursor).toBeNull();
    expect([...first.chats, ...second.chats].map((chat) => chat.id)).toEqual(expected);

    // The same over HTTP, and a small page size walks the whole list the same way.
    signedInAs(owner);
    const viaRoute = (await (await listHttp(`?before=${encodeURIComponent(first.nextCursor!)}`)).json()) as {
      data: { chats: Array<{ id: string }>; nextCursor: string | null };
    };
    expect(viaRoute.data.chats.map((chat) => chat.id)).toEqual(second.chats.map((chat) => chat.id));
    const walked: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await listChats(owner, cursor, 7);
      walked.push(...page.chats.map((chat) => chat.id));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(walked).toEqual(expected);

    // A cursor that is not one is read as none, not as an error.
    expect((await listChats(owner, "not a cursor")).chats.map((chat) => chat.id)).toEqual(expected.slice(0, CHAT_PAGE_SIZE));
    // A page can never be larger than the page size, whatever is asked for.
    expect((await listChats(owner, null, 10_000)).chats).toHaveLength(CHAT_PAGE_SIZE);
  });

  it("asking in an old chat moves it to the top of the list", async () => {
    const old = await seedChat(owner, [{ question: "ZZ old", answer: "a" }], { title: "ZZ old chat", lastAskedAt: new Date("2026-11-01T12:00:00Z") });
    const recent = await seedChat(owner, [{ question: "ZZ recent", answer: "a" }], { title: "ZZ recent chat", lastAskedAt: new Date("2026-12-01T12:00:00Z") });
    expect((await listChats(owner)).chats.map((chat) => chat.id)).toEqual([recent, old]);

    await askInChat(owner, { question: "Back to the old one?", chatId: old }, deps(recorder(query(COUNT_SQL()))));

    const listed = (await listChats(owner)).chats;
    expect(listed.map((chat) => chat.id)).toEqual([old, recent]);
    expect(listed[0]).toMatchObject({ title: "ZZ old chat", turns: 2, lastAskedAt: clock.toISOString() });
  });

  it("a saved turn that cannot be read back does not take the rest of the chat with it", async () => {
    const chatId = await seedChat(owner, [{ question: "ZZ fine", answer: "Fine." }]);
    await testDb.basAnalyzeMessage.create({
      data: { chatId: BigInt(chatId), position: 2, question: "ZZ damaged", kind: "answered", shown: { kind: "answered", answer: 7 } },
    });
    const chat = await getChat(owner, chatId);
    expect(chat!.turns).toHaveLength(2);
    expect(chat!.turns[0]!.result.kind).toBe("clarify");
    expect(chat!.turns[1]!.result).toEqual({
      kind: "cannot_answer",
      reason: "This saved answer could not be read back.",
      attempts: [],
      retried: false,
    });
  });
});
