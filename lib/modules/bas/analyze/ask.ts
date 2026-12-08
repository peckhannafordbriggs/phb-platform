import type { Viewer } from "@/lib/authz";
import { logUnexpected } from "@/lib/logger";
import { ChatFull, ChatNotFound, loadHistory, saveTurn, type ChatSummary, type ChatTurn } from "./chats";
import { EMPTY_HISTORY, type History } from "./history";
import { analyzeQuestion, type AnalyzeDeps } from "./service";
import { CHAT_MAX_TURNS, type AnalyzeResult } from "./types";

/**
 * Asking a question in a saved chat (2026-12-07). The one place the chat
 * store (chats.ts) and the question service (service.ts) meet: read the
 * earlier turns of the chat, ask, save what came back.
 *
 * Separate from chats.ts so that file stays storage only. Listing, reopening,
 * renaming and deleting a chat import chats.ts and therefore cannot reach a
 * model or the sensor data; only this file can, and only for a new question.
 */

export interface AskOutcome {
  result: AnalyzeResult;
  /** The chat the turn was saved in. Null when nothing was saved. */
  chat: ChatSummary | null;
  /** The saved turn, as reopening the chat will show it. Null when nothing was saved. */
  turn: ChatTurn | null;
  /**
   * False when the answer exists and the save did not happen: Analyze is not
   * configured (nothing to save), or the write failed. The answer is still
   * returned - it was paid for - and the screen says it was not kept.
   */
  saved: boolean;
  context: { sent: number; omitted: number };
}

/**
 * One question, asked in a chat. With `chatId` it is a follow-up: the
 * earlier turns of THAT chat - and no other - are read from the database,
 * cut to the window and given to the planner as data. Without one it is a
 * first question and the planner is given nothing; the chat is created when
 * the answer is saved.
 *
 * Everything between the history and the save is `analyzeQuestion`,
 * unchanged: the same configuration check, rate limit, guard, read-only
 * role, provenance, audit row and usage record a question has always had.
 */
export async function askInChat(
  viewer: Viewer,
  input: { question: string; chatId: string | null },
  deps: AnalyzeDeps,
): Promise<AskOutcome> {
  let history: History = EMPTY_HISTORY;
  let chatId: bigint | null = null;

  if (input.chatId !== null) {
    // loadHistory answers null for a malformed id, a chat that is not there
    // and a chat that is somebody else's alike.
    const loaded = await loadHistory(viewer, input.chatId);
    if (loaded === null) throw new ChatNotFound();
    chatId = BigInt(input.chatId);
    if (loaded.total >= CHAT_MAX_TURNS) throw new ChatFull();
    history = loaded.history;
  }

  const context = { sent: history.turns.length, omitted: history.omitted };
  const result = await analyzeQuestion(viewer, input.question, deps, {
    priorTurns: history.turns,
    priorTurnsOmitted: history.omitted,
    chatId: chatId === null ? null : chatId.toString(),
  });

  if (result.kind === "not_configured") {
    return { result, chat: null, turn: null, saved: false, context };
  }

  try {
    const now = (deps.now ?? (() => new Date()))();
    const saved = await saveTurn(viewer, {
      chatId,
      question: input.question.trim(),
      result,
      context,
      now,
    });
    return { result, chat: saved.chat, turn: saved.turn, saved: true, context };
  } catch (error) {
    // The chat was deleted while the question was being answered, or the
    // write failed. Either way the answer goes back and says it was not kept.
    logUnexpected("bas.analyze.chat_save_failed", error, { employeeId: viewer.id });
    return { result, chat: null, turn: null, saved: false, context };
  }
}
