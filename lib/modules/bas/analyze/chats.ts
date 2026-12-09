import type { Viewer } from "@/lib/authz";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { answerTextOf, querySqlOf, selectHistory, type History } from "./history";
import {
  CHAT_MAX_TURNS,
  CHAT_PAGE_SIZE,
  CHAT_TITLE_MAX_CHARS,
  CHAT_TITLE_WORDS_MAX_CHARS,
  HISTORY_MAX_TURNS,
  STORED_ROWS_MAX,
  STORED_ROWS_MAX_BYTES,
  type Cell,
  type PriorTurn,
  type SavedResult,
} from "./types";

/**
 * Saved Analyze chats (2026-12-07): what a person asked and what the screen
 * showed, kept on the server so a chat can be reopened, and so a follow-up
 * is read against the earlier turns of the chat it belongs to.
 *
 * Two tables. `bas_analyze_chats` is one chat: its owner, its title,
 * and the building or project its first located answer covered.
 * `bas_analyze_messages` is one turn: the question, the answer text, the
 * query, and the result exactly as the screen showed it.
 *
 * THREE RULES, each held by tests/bas-analyze-chats.test.ts:
 *
 *   PRIVATE. Every read and write here names `employeeId: viewer.id` in its
 *   WHERE. There is no admin path and no "all chats" query: a module admin
 *   asking for somebody else's chat gets what a stranger gets, not found.
 *   A turn is only ever reached through a chat whose owner was checked in
 *   the same statement.
 *
 *   REOPENING COSTS NOTHING. This file is storage and nothing else: it
 *   imports no planner, no question service and no analyze pool, so nothing
 *   in it CAN call the model or run a query against the sensor data. Asking
 *   is ask.ts, which imports this file and not the other way round. A test
 *   reads the import lines.
 *
 *   A FOLLOW-UP IS GIVEN THE QUESTION, THE ANSWER TEXT AND THE QUERY, AND
 *   NOT THE ROWS. `loadHistory` selects those three columns and never the
 *   `shown` document, from this chat only.
 *
 * These tables are the platform's own record, read and written here through
 * Prisma as the platform's role. The `bas_analyze` role the generated SQL
 * runs under is refused both by name (role.ts), and so is `bas_collector`.
 */

export class ChatNotFound extends Error {
  constructor() {
    super("That chat was not found.");
    this.name = "ChatNotFound";
  }
}

export class ChatFull extends Error {
  constructor() {
    super(`This chat has reached ${CHAT_MAX_TURNS} questions. Start a new chat to keep going.`);
    this.name = "ChatFull";
  }
}

export class InvalidTitle extends Error {
  constructor() {
    super(`A chat's name is between 1 and ${CHAT_TITLE_MAX_CHARS} characters.`);
    this.name = "InvalidTitle";
  }
}

export interface ChatSummary {
  id: string;
  title: string;
  /** ISO 8601. When the newest question in the chat was asked. */
  lastAskedAt: string;
  createdAt: string;
  turns: number;
  /** The building or project the chat is about, when an answer in it located one. */
  about: { kind: "building" | "project"; name: string } | null;
}

export interface ChatTurn {
  id: string;
  position: number;
  /** ISO 8601. */
  askedAt: string;
  question: string;
  result: SavedResult;
  /** Set only when fewer rows were kept than the screen showed at the time. */
  rowsKept: { kept: number; of: number } | null;
  /** How many earlier turns of the chat the planner was given for this question, and how many it was not. */
  context: { sent: number; omitted: number };
}

export interface ChatDetail {
  chat: ChatSummary;
  turns: ChatTurn[];
}

export interface ChatList {
  chats: ChatSummary[];
  /** Pass back as `before` for the next page; null when this was the last. */
  nextCursor: string | null;
}

/** A chat id as the browser sends it. Eighteen digits is inside a bigint. */
function parseId(text: string | null | undefined): bigint | null {
  return typeof text === "string" && /^[0-9]{1,18}$/.test(text) ? BigInt(text) : null;
}

const SUMMARY_SELECT = {
  chatId: true,
  title: true,
  lastAskedAt: true,
  createdAt: true,
  site: { select: { name: true } },
  project: { select: { name: true } },
  _count: { select: { messages: true } },
} satisfies Prisma.BasAnalyzeChatSelect;

type SummaryRow = Prisma.BasAnalyzeChatGetPayload<{ select: typeof SUMMARY_SELECT }>;

function toSummary(row: SummaryRow): ChatSummary {
  return {
    id: row.chatId.toString(),
    title: row.title,
    lastAskedAt: row.lastAskedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    turns: row._count.messages,
    about:
      row.site !== null
        ? { kind: "building", name: row.site.name }
        : row.project !== null
          ? { kind: "project", name: row.project.name }
          : null,
  };
}

/**
 * A chat's first title: the first words of its first question, cut at a word
 * where one is near, with an ellipsis when cut. No model call - a title is a
 * label for finding the chat again, and the person can rename it.
 */
export function titleFromQuestion(question: string): string {
  const flat = question.replace(/\s+/g, " ").trim();
  if (flat.length <= CHAT_TITLE_WORDS_MAX_CHARS) return flat.length === 0 ? "Untitled chat" : flat;
  const cut = flat.slice(0, CHAT_TITLE_WORDS_MAX_CHARS);
  const lastSpace = cut.lastIndexOf(" ");
  const words = lastSpace >= CHAT_TITLE_WORDS_MAX_CHARS / 2 ? cut.slice(0, lastSpace) : cut;
  return `${words.replace(/[\s,;:.\-]+$/, "")}…`;
}

/** A name a person typed: one line, trimmed. Null when it is empty or too long. */
export function cleanTitle(raw: string): string | null {
  const title = raw.replace(/\s+/g, " ").trim();
  return title.length >= 1 && title.length <= CHAT_TITLE_MAX_CHARS ? title : null;
}

/**
 * The cursor is the last row's sort key: when it was last asked in, and its
 * id as the tiebreak. `last_asked_at` is always written from the server's
 * clock in whole milliseconds, never by a database default, so the instant a
 * Date carries is the instant stored and the comparison below skips nothing.
 */
function parseCursor(text: string | null | undefined): { at: Date; id: bigint } | null {
  if (typeof text !== "string") return null;
  const match = /^([0-9]{1,15}):([0-9]{1,18})$/.exec(text);
  if (match === null) return null;
  return { at: new Date(Number(match[1])), id: BigInt(match[2]!) };
}

/** The viewer's own chats, newest first, a page at a time. */
export async function listChats(
  viewer: Viewer,
  before: string | null = null,
  limit: number = CHAT_PAGE_SIZE,
): Promise<ChatList> {
  const cursor = parseCursor(before);
  const take = Math.max(1, Math.min(limit, CHAT_PAGE_SIZE));
  const rows = await prisma.basAnalyzeChat.findMany({
    where: {
      employeeId: viewer.id,
      ...(cursor === null
        ? {}
        : {
            OR: [
              { lastAskedAt: { lt: cursor.at } },
              { lastAskedAt: cursor.at, chatId: { lt: cursor.id } },
            ],
          }),
    },
    orderBy: [{ lastAskedAt: "desc" }, { chatId: "desc" }],
    take: take + 1,
    select: SUMMARY_SELECT,
  });
  const page = rows.slice(0, take);
  const last = page[page.length - 1];
  return {
    chats: page.map(toSummary),
    nextCursor:
      rows.length > take && last !== undefined
        ? `${last.lastAskedAt.getTime()}:${last.chatId.toString()}`
        : null,
  };
}

const KINDS: ReadonlySet<string> = new Set(["answered", "no_data", "clarify", "cannot_answer", "from_prior"]);

/**
 * A stored document, checked for the shape the screen renders before it is
 * handed to it. The row was written by this file from a typed value, so a
 * failure here is a defect or a hand edit - and one unreadable turn should
 * not take the rest of the chat off the screen with it.
 */
function readShown(value: unknown): SavedResult {
  const unreadable: SavedResult = {
    kind: "cannot_answer",
    reason: "This saved answer could not be read back.",
    attempts: [],
    retried: false,
  };
  if (typeof value !== "object" || value === null) return unreadable;
  const doc = value as Record<string, unknown>;
  if (typeof doc.kind !== "string" || !KINDS.has(doc.kind)) return unreadable;
  const text = (key: string) => typeof doc[key] === "string";
  const table = () => {
    const t = doc.table as Record<string, unknown> | null | undefined;
    return typeof t === "object" && t !== null && Array.isArray(t.columns) && Array.isArray(t.rows);
  };
  const provenance = () => typeof doc.provenance === "object" && doc.provenance !== null;
  switch (doc.kind) {
    case "answered":
      return text("answer") && text("sql") && table() && provenance() ? (doc as unknown as SavedResult) : unreadable;
    case "no_data":
      return text("explanation") && text("sql") && table() && provenance() ? (doc as unknown as SavedResult) : unreadable;
    case "clarify":
      return text("question") ? (doc as unknown as SavedResult) : unreadable;
    case "from_prior":
      return text("answer") && typeof doc.source === "object" && doc.source !== null
        ? (doc as unknown as SavedResult)
        : unreadable;
    default:
      return text("reason") && Array.isArray(doc.attempts) ? (doc as unknown as SavedResult) : unreadable;
  }
}

const TURN_SELECT = {
  messageId: true,
  position: true,
  createdAt: true,
  question: true,
  shown: true,
  rowsShown: true,
  rowsStored: true,
  priorTurnsSent: true,
  priorTurnsOmitted: true,
} satisfies Prisma.BasAnalyzeMessageSelect;

type TurnRow = Prisma.BasAnalyzeMessageGetPayload<{ select: typeof TURN_SELECT }>;

function toTurn(row: TurnRow): ChatTurn {
  return {
    id: row.messageId.toString(),
    position: row.position,
    askedAt: row.createdAt.toISOString(),
    question: row.question,
    result: readShown(row.shown),
    rowsKept:
      row.rowsShown !== null && row.rowsStored !== null && row.rowsStored < row.rowsShown
        ? { kept: row.rowsStored, of: row.rowsShown }
        : null,
    context: { sent: row.priorTurnsSent, omitted: row.priorTurnsOmitted },
  };
}

/**
 * One of the viewer's chats with every turn as it was shown, or null. Rows
 * only: no model call and no query against the sensor data happens here, or
 * can - this file's reads are Prisma's (see the header).
 */
export async function getChat(viewer: Viewer, chatId: string): Promise<ChatDetail | null> {
  const id = parseId(chatId);
  if (id === null) return null;
  const row = await prisma.basAnalyzeChat.findFirst({
    where: { chatId: id, employeeId: viewer.id },
    select: { ...SUMMARY_SELECT, messages: { orderBy: { position: "asc" }, select: TURN_SELECT } },
  });
  if (row === null) return null;
  return { chat: toSummary(row), turns: row.messages.map(toTurn) };
}

/** Renames one of the viewer's chats. Null when it is not theirs or not there. */
export async function renameChat(viewer: Viewer, chatId: string, rawTitle: string): Promise<ChatSummary | null> {
  const title = cleanTitle(rawTitle);
  if (title === null) throw new InvalidTitle();
  const id = parseId(chatId);
  if (id === null) return null;
  const changed = await prisma.basAnalyzeChat.updateMany({
    where: { chatId: id, employeeId: viewer.id },
    data: { title },
  });
  if (changed.count === 0) return null;
  const row = await prisma.basAnalyzeChat.findFirst({
    where: { chatId: id, employeeId: viewer.id },
    select: SUMMARY_SELECT,
  });
  return row === null ? null : toSummary(row);
}

/**
 * Deletes one of the viewer's chats and, by the foreign key's cascade, every
 * turn in it. False when it is not theirs or not there. The audit row each
 * question wrote when it was asked is not touched: it holds the question and
 * the query, never the answer, and is not part of the chat.
 */
export async function deleteChat(viewer: Viewer, chatId: string): Promise<boolean> {
  const id = parseId(chatId);
  if (id === null) return false;
  const removed = await prisma.basAnalyzeChat.deleteMany({
    where: { chatId: id, employeeId: viewer.id },
  });
  return removed.count > 0;
}

/**
 * What a follow-up in this chat is given: the newest turns that fit the
 * window, as question, answer text and query. The `shown` document - the
 * rows - is not selected, so it cannot be sent. Null when the chat is not
 * the viewer's.
 */
export async function loadHistory(
  viewer: Viewer,
  chatId: string,
): Promise<{ history: History; total: number } | null> {
  const id = parseId(chatId);
  if (id === null) return null;
  const chat = await prisma.basAnalyzeChat.findFirst({
    where: { chatId: id, employeeId: viewer.id },
    select: { _count: { select: { messages: true } } },
  });
  if (chat === null) return null;
  const recent = await prisma.basAnalyzeMessage.findMany({
    where: { chatId: id, chat: { employeeId: viewer.id } },
    orderBy: { position: "desc" },
    take: HISTORY_MAX_TURNS,
    select: { messageId: true, question: true, kind: true, answer: true, querySql: true },
  });
  const total = chat._count.messages;
  const stored = recent.reverse().map((row) => ({
    id: row.messageId.toString(),
    question: row.question,
    kind: row.kind as PriorTurn["kind"],
    answer: row.answer,
    sql: row.querySql,
  }));
  return { history: selectHistory(stored, total), total };
}

function bytesOf(rows: Cell[][]): number {
  return new TextEncoder().encode(JSON.stringify(rows)).length;
}

/**
 * The result as it is kept. A result with a table keeps at most
 * STORED_ROWS_MAX rows - the most the screen ever shows - and at most
 * STORED_ROWS_MAX_BYTES of them, dropping rows from the end until it fits.
 * `rowCount`, `truncated` and `rowCap` are left as they were: they describe
 * what the query returned, and the screen's own sentences are written from
 * them. When rows were dropped the turn says so on reopening.
 */
export function capStoredResult(result: SavedResult): {
  stored: SavedResult;
  rowsShown: number | null;
  rowsStored: number | null;
} {
  if (!("table" in result)) return { stored: result, rowsShown: null, rowsStored: null };
  const shown = result.table.rows.length;
  let rows = result.table.rows.slice(0, STORED_ROWS_MAX);
  if (bytesOf(rows) > STORED_ROWS_MAX_BYTES) {
    // The largest prefix that fits, found by halving the gap.
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (bytesOf(rows.slice(0, middle)) <= STORED_ROWS_MAX_BYTES) low = middle;
      else high = middle - 1;
    }
    rows = rows.slice(0, low);
  }
  if (rows.length === shown) return { stored: result, rowsShown: shown, rowsStored: shown };
  return {
    stored: { ...result, table: { ...result.table, rows } },
    rowsShown: shown,
    rowsStored: rows.length,
  };
}

/**
 * The building or project an answer covered, read from the points the
 * platform itself resolved for it (the provenance), never from the model's
 * words: one building, or one project when the points span several of its
 * buildings, or nothing when they span projects or no point is in scope.
 */
async function locate(result: SavedResult): Promise<{ siteId: bigint | null; projectId: bigint } | null> {
  if (!("provenance" in result)) return null;
  const ids = result.provenance.points.map((point) => parseId(point.id)).filter((id): id is bigint => id !== null);
  if (ids.length === 0) return null;
  const sites = await prisma.basSite.findMany({
    where: { stations: { some: { points: { some: { pointId: { in: ids } } } } } },
    select: { siteId: true, projectId: true },
  });
  if (sites.length === 0) return null;
  const projects = new Set(sites.map((site) => site.projectId.toString()));
  if (projects.size !== 1) return null;
  return { siteId: sites.length === 1 ? sites[0]!.siteId : null, projectId: sites[0]!.projectId };
}

/**
 * Appends a turn to the viewer's chat, or starts a chat with it. One
 * transaction, with the chat's row locked, so two questions sent to one chat
 * from two tabs take consecutive positions rather than the same one. Throws
 * ChatNotFound when the chat is not the viewer's (or was deleted while the
 * question was being answered) and ChatFull at the limit.
 */
export async function saveTurn(
  viewer: Viewer,
  args: {
    chatId: bigint | null;
    question: string;
    result: SavedResult;
    context: { sent: number; omitted: number };
    now: Date;
  },
): Promise<{ chat: ChatSummary; turn: ChatTurn }> {
  const { stored, rowsShown, rowsStored } = capStoredResult(args.result);
  const about = await locate(args.result);

  return prisma.$transaction(async (tx) => {
    let conversationId: bigint;
    let position: number;

    if (args.chatId === null) {
      const created = await tx.basAnalyzeChat.create({
        data: {
          employeeId: viewer.id,
          title: titleFromQuestion(args.question),
          siteId: about?.siteId ?? null,
          projectId: about?.projectId ?? null,
          createdAt: args.now,
          lastAskedAt: args.now,
        },
        select: { chatId: true },
      });
      conversationId = created.chatId;
      position = 1;
    } else {
      const locked = await tx.$queryRaw<Array<{ site_id: bigint | null; project_id: bigint | null }>>`
        SELECT site_id, project_id
          FROM bas_analyze_chats
         WHERE chat_id = ${args.chatId} AND employee_id = ${viewer.id}::uuid
           FOR UPDATE`;
      const current = locked[0];
      if (current === undefined) throw new ChatNotFound();
      conversationId = args.chatId;
      const newest = await tx.basAnalyzeMessage.aggregate({
        where: { chatId: conversationId },
        _max: { position: true },
      });
      position = (newest._max.position ?? 0) + 1;
      if (position > CHAT_MAX_TURNS) throw new ChatFull();
      // What the chat is about is set once, by the first answer that located
      // a building or a project, and is not moved by a later one.
      const unset = current.site_id === null && current.project_id === null;
      await tx.basAnalyzeChat.update({
        where: { chatId: conversationId },
        data: {
          lastAskedAt: args.now,
          ...(unset && about !== null ? { siteId: about.siteId, projectId: about.projectId } : {}),
        },
      });
    }

    const message = await tx.basAnalyzeMessage.create({
      data: {
        chatId: conversationId,
        position,
        question: args.question,
        kind: args.result.kind,
        answer: answerTextOf(args.result),
        querySql: querySqlOf(args.result),
        shown: stored as unknown as Prisma.InputJsonValue,
        rowsShown,
        rowsStored,
        priorTurnsSent: args.context.sent,
        priorTurnsOmitted: args.context.omitted,
        createdAt: args.now,
      },
      select: TURN_SELECT,
    });
    const chat = await tx.basAnalyzeChat.findUniqueOrThrow({
      where: { chatId: conversationId },
      select: SUMMARY_SELECT,
    });
    return { chat: toSummary(chat), turn: toTurn(message) };
  });
}
