import {
  HISTORY_ANSWER_MAX_CHARS,
  HISTORY_MAX_BYTES,
  HISTORY_MAX_TURNS,
  HISTORY_QUESTION_MAX_CHARS,
  HISTORY_SQL_MAX_CHARS,
  type PriorTurn,
  type SavedResult,
} from "./types";

/**
 * What a follow-up tells the planner about the chat it belongs to
 * (2026-12-07): the newest earlier turns of THAT chat that fit a fixed
 * size, each cut to its question, the answer text that was shown, and the
 * query. Never the rows a query returned, never a turn of another chat.
 *
 * Pure, and the only place the limits are applied. The chat service reads
 * the newest stored turns and hands them here; the planner serialises
 * exactly what `wireTurns` returns, so the size this file measures is the
 * size that is sent.
 *
 * WHY A FIXED WINDOW AND NO SUMMARY. A chat can run to any length, and each
 * question already costs two model calls. The earlier turns ride in the plan
 * call's user message, after the cached schema block, at the full input
 * price; a window that grew with the chat would make the hundredth question
 * cost many times the first. So the window is fixed - at most
 * HISTORY_MAX_TURNS turns and HISTORY_MAX_BYTES bytes - and when the chat is
 * longer the oldest turns are left out, the planner is told how many, and it
 * is told to ask rather than guess when a question leans on one of them.
 * Summarising the dropped turns would be a third model call writing text
 * that later calls would read back as fact; it is not done.
 */

/** A stored turn, as much of it as the window reads. Oldest first where a list. */
export interface StoredTurn {
  id: string;
  question: string;
  kind: PriorTurn["kind"];
  answer: string | null;
  sql: string | null;
}

export interface History {
  /** The turns given to the planner, oldest first. */
  turns: PriorTurn[];
  /** Earlier turns of the chat that exist and were NOT given. */
  omitted: number;
  /** UTF-8 bytes of the turns as serialised for the planner; 0 when none. */
  bytes: number;
}

export const EMPTY_HISTORY: History = { turns: [], omitted: 0, bytes: 0 };

/**
 * The answer text a turn showed, whatever its kind: what a later follow-up
 * is told was said. Stored in its own column when the turn is saved, so the
 * window never has to open the `shown` document - where the rows are.
 */
export function answerTextOf(result: SavedResult): string {
  switch (result.kind) {
    case "answered":
    case "from_prior":
      return result.answer;
    case "no_data":
      return result.explanation;
    case "clarify":
      return result.question;
    case "cannot_answer":
      return result.reason;
  }
}

/** The query a turn ran, or the last one it tried. Null when there was none. */
export function querySqlOf(result: SavedResult): string | null {
  if (result.kind === "answered" || result.kind === "no_data") return result.sql;
  if (result.kind === "cannot_answer") {
    const last = result.attempts[result.attempts.length - 1];
    return last === undefined || last.sql.length === 0 ? null : last.sql;
  }
  return null;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/**
 * One stored turn, cut to what is sent. An answer longer than its cap is cut
 * with an ellipsis: its opening sentences are the answer (docs/11 puts the
 * answer first). A query longer than its cap is left out whole rather than
 * cut - half a statement is not an example of anything.
 */
export function toPriorTurn(stored: StoredTurn): PriorTurn {
  return {
    id: stored.id,
    question: clip(stored.question, HISTORY_QUESTION_MAX_CHARS),
    kind: stored.kind,
    answer: stored.answer === null ? null : clip(stored.answer, HISTORY_ANSWER_MAX_CHARS),
    sql: stored.sql !== null && stored.sql.length <= HISTORY_SQL_MAX_CHARS ? stored.sql : null,
  };
}

/**
 * The turns exactly as the plan call carries them: numbered from 1, oldest
 * first, with the three things a follow-up is given and the kind of outcome
 * each was. `n` is what a from-memory plan names as its source.
 */
export function wireTurns(
  turns: readonly PriorTurn[],
): Array<{ n: number; kind: PriorTurn["kind"]; question: string; answer: string | null; sql: string | null }> {
  return turns.map((turn, index) => ({
    n: index + 1,
    kind: turn.kind,
    question: turn.question,
    answer: turn.answer,
    sql: turn.sql,
  }));
}

/** UTF-8 bytes of the block the planner is sent for these turns. */
export function historyBytes(turns: readonly PriorTurn[]): number {
  return new TextEncoder().encode(JSON.stringify(wireTurns(turns))).length;
}

/**
 * The window: walk back from the newest turn, keep each while both limits
 * hold, stop at the first that does not fit. Contiguous on purpose - a
 * window that skipped a large turn and kept an older small one would show
 * the planner a conversation with a hole it cannot see.
 *
 * `recent` is the chat's newest stored turns, oldest first; the caller reads
 * no more than HISTORY_MAX_TURNS of them. `total` is how many turns the chat
 * holds in all, so `omitted` counts the ones never read as well as the ones
 * read and dropped for size.
 */
export function selectHistory(recent: readonly StoredTurn[], total: number = recent.length): History {
  const kept: PriorTurn[] = [];
  for (let i = recent.length - 1; i >= 0 && kept.length < HISTORY_MAX_TURNS; i -= 1) {
    const candidate = toPriorTurn(recent[i]!);
    if (historyBytes([candidate, ...kept]) > HISTORY_MAX_BYTES) break;
    kept.unshift(candidate);
  }
  return {
    turns: kept,
    omitted: Math.max(0, total - kept.length),
    bytes: kept.length === 0 ? 0 : historyBytes(kept),
  };
}
