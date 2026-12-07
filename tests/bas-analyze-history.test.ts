import { describe, expect, it } from "vitest";
import {
  EMPTY_HISTORY,
  answerTextOf,
  historyBytes,
  querySqlOf,
  selectHistory,
  toPriorTurn,
  wireTurns,
  type StoredTurn,
} from "@/lib/modules/bas/analyze/history";
import { planUserMessage } from "@/lib/modules/bas/analyze/planner";
import {
  HISTORY_ANSWER_MAX_CHARS,
  HISTORY_MAX_BYTES,
  HISTORY_MAX_TURNS,
  HISTORY_QUESTION_MAX_CHARS,
  HISTORY_SQL_MAX_CHARS,
  type SavedResult,
} from "@/lib/modules/bas/analyze/types";

/**
 * The window a follow-up is given (2026-12-07), as pure functions: no
 * database, no model. tests/bas-analyze-chats.test.ts drives the same
 * functions through stored chats; this file holds the rule itself, over
 * many shapes of chat, so "never exceeds the size limit" is a property and
 * not three examples.
 */

const stored = (n: number, over: Partial<StoredTurn> = {}): StoredTurn => ({
  id: `m${n}`,
  question: `question ${n}`,
  kind: "answered",
  answer: `answer ${n}`,
  sql: `SELECT ${n}`,
  ...over,
});

/** A small deterministic generator: the same chats on every run, so a failure can be reproduced. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

describe("the window: the newest turns that fit, oldest dropped first", () => {
  it("is empty for a chat with no turns", () => {
    expect(selectHistory([])).toEqual(EMPTY_HISTORY);
    expect(EMPTY_HISTORY).toEqual({ turns: [], omitted: 0, bytes: 0 });
  });

  it("keeps every turn of a short chat, in the order asked", () => {
    const turns = [stored(1), stored(2), stored(3)];
    const history = selectHistory(turns);
    expect(history.turns.map((turn) => turn.id)).toEqual(["m1", "m2", "m3"]);
    expect(history.omitted).toBe(0);
    expect(history.bytes).toBe(historyBytes(history.turns));
  });

  it("at the turn limit keeps the newest, and counts turns it was never handed", () => {
    const all = Array.from({ length: HISTORY_MAX_TURNS + 5 }, (_, i) => stored(i + 1));
    const history = selectHistory(all);
    expect(history.turns.map((turn) => turn.id)).toEqual(
      all.slice(-HISTORY_MAX_TURNS).map((turn) => turn.id),
    );
    expect(history.omitted).toBe(5);

    // The chat service reads only the newest few and says how many the chat holds.
    const newest = all.slice(-HISTORY_MAX_TURNS);
    const fromService = selectHistory(newest, 60);
    expect(fromService.turns).toEqual(history.turns);
    expect(fromService.omitted).toBe(60 - HISTORY_MAX_TURNS);
  });

  it("never exceeds either limit, is always the newest contiguous run, and is as long as fits - over 400 generated chats", () => {
    const random = generator(20261207);
    const filler = ["a", "é", "€", "°F — ", '"', "\\", "\n", "<data>", "😀"];
    const text = (length: number): string => {
      const unit = filler[Math.floor(random() * filler.length)]!;
      return unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
    };
    for (let chat = 0; chat < 400; chat += 1) {
      const count = Math.floor(random() * 15);
      const turns = Array.from({ length: count }, (_, i) =>
        stored(i + 1, {
          question: `q${i + 1} ${text(Math.floor(random() * 1_200))}`,
          answer: random() < 0.1 ? null : `a${i + 1} ${text(Math.floor(random() * 6_000))}`,
          sql: random() < 0.3 ? null : `SELECT ${i + 1} /* ${text(Math.floor(random() * 5_000))} */`,
          kind: random() < 0.2 ? "clarify" : "answered",
        }),
      );
      const recent = turns.slice(-HISTORY_MAX_TURNS);
      const history = selectHistory(recent, turns.length);
      const kept = history.turns.length;

      // Both limits.
      expect(kept).toBeLessThanOrEqual(HISTORY_MAX_TURNS);
      expect(history.bytes).toBeLessThanOrEqual(HISTORY_MAX_BYTES);
      expect(history.bytes).toBe(kept === 0 ? 0 : historyBytes(history.turns));
      // The newest, contiguous, oldest first: exactly the last `kept` turns.
      expect(history.turns).toEqual(turns.slice(turns.length - kept).map(toPriorTurn));
      expect(history.omitted).toBe(turns.length - kept);
      // As long as fits: it stopped at a limit, or it ran out of turns.
      if (kept < Math.min(turns.length, HISTORY_MAX_TURNS)) {
        const nextOlder = toPriorTurn(turns[turns.length - kept - 1]!);
        expect(historyBytes([nextOlder, ...history.turns])).toBeGreaterThan(HISTORY_MAX_BYTES);
      }
      // What is measured is what is sent: the block in the plan message is that many bytes.
      if (kept > 0) {
        const message = planUserMessage({
          question: "next",
          nowUtc: "2026-12-07T15:00:00.000Z",
          previous: null,
          priorTurns: history.turns,
          priorTurnsOmitted: history.omitted,
        });
        const line = message.split("\n").find((candidate) => candidate.startsWith('[{"n":1,'))!;
        expect(new TextEncoder().encode(line).length).toBe(history.bytes);
      }
    }
  });

  it("does not reach past a turn that is too large to an older one that would fit", () => {
    const small = stored(1, { answer: "small" });
    const wide = stored(2, { answer: "€".repeat(HISTORY_ANSWER_MAX_CHARS), sql: `SELECT '${"€".repeat(3_900)}'` });
    expect(historyBytes([toPriorTurn(wide)])).toBeGreaterThan(HISTORY_MAX_BYTES);
    const history = selectHistory([small, wide]);
    // A window that skipped the wide turn would show the planner a
    // conversation with a hole in it that it could not see.
    expect(history).toEqual({ turns: [], omitted: 2, bytes: 0 });
    // The other way round, the newest small turn is kept and the wide one behind it is dropped.
    const reversed = selectHistory([wide, small]);
    expect(reversed.turns.map((turn) => turn.id)).toEqual(["m1"]);
    expect(reversed.omitted).toBe(1);
  });
});

describe("one turn, cut to what is sent", () => {
  it("is the question, the answer text, the query, the kind and the stored id - five fields, no more", () => {
    const turn = toPriorTurn(stored(1));
    expect(turn).toEqual({ id: "m1", question: "question 1", kind: "answered", answer: "answer 1", sql: "SELECT 1" });
    // Anything else on the stored row - rows, a result document - cannot ride along.
    const withExtras = { ...stored(2), rows: [["secret"]], shown: { table: { rows: [["secret"]] } } } as StoredTurn;
    expect(Object.keys(toPriorTurn(withExtras)).sort()).toEqual(["answer", "id", "kind", "question", "sql"]);
    expect(JSON.stringify(toPriorTurn(withExtras))).not.toContain("secret");
  });

  it("cuts a long question and a long answer with an ellipsis, and leaves an over-long query out whole", () => {
    const turn = toPriorTurn(
      stored(1, {
        question: "q".repeat(HISTORY_QUESTION_MAX_CHARS + 500),
        answer: `The answer comes first. ${"detail ".repeat(1_000)}`,
        sql: `SELECT 1 /* ${"x".repeat(HISTORY_SQL_MAX_CHARS)} */`,
      }),
    );
    expect(turn.question).toHaveLength(HISTORY_QUESTION_MAX_CHARS);
    expect(turn.question.endsWith("…")).toBe(true);
    expect(turn.answer).toHaveLength(HISTORY_ANSWER_MAX_CHARS);
    expect(turn.answer!.startsWith("The answer comes first.")).toBe(true);
    expect(turn.answer!.endsWith("…")).toBe(true);
    // Half a statement is not an example of anything.
    expect(turn.sql).toBeNull();
    // At the limit exactly, nothing is cut.
    const exact = toPriorTurn(stored(2, { answer: "a".repeat(HISTORY_ANSWER_MAX_CHARS), sql: "s".repeat(HISTORY_SQL_MAX_CHARS) }));
    expect(exact.answer).toBe("a".repeat(HISTORY_ANSWER_MAX_CHARS));
    expect(exact.sql).toBe("s".repeat(HISTORY_SQL_MAX_CHARS));
    expect(toPriorTurn(stored(3, { answer: null, sql: null }))).toMatchObject({ answer: null, sql: null });
  });

  it("goes on the wire numbered from 1, oldest first, without the stored id", () => {
    const wire = wireTurns([toPriorTurn(stored(7)), toPriorTurn(stored(9, { kind: "clarify", sql: null }))]);
    expect(wire).toEqual([
      { n: 1, kind: "answered", question: "question 7", answer: "answer 7", sql: "SELECT 7" },
      { n: 2, kind: "clarify", question: "question 9", answer: "answer 9", sql: null },
    ]);
  });
});

describe("what a saved turn's answer text and query are, for each kind of result", () => {
  const table = { columns: ["c"], rows: [["ROW VALUE"]], rowCount: 1, truncated: false, rowCap: 200 };
  const results: Array<[SavedResult, string, string | null]> = [
    [
      { kind: "answered", answer: "About 72.", interpretation: "i", sql: "SELECT avg", table, provenance: {}, durationMs: 1, retried: false } as unknown as SavedResult,
      "About 72.",
      "SELECT avg",
    ],
    [
      { kind: "no_data", explanation: "No readings in that week.", interpretation: "i", sql: "SELECT none", table, provenance: {}, durationMs: 1, retried: false } as unknown as SavedResult,
      "No readings in that week.",
      "SELECT none",
    ],
    [{ kind: "clarify", question: "Which building?", interpretation: "i" }, "Which building?", null],
    [
      { kind: "cannot_answer", reason: "No damper feedback.", attempts: [], retried: false },
      "No damper feedback.",
      null,
    ],
    [
      {
        kind: "cannot_answer",
        reason: "The query was refused.",
        attempts: [
          { sql: "SELECT first", error: "x", ran: true },
          { sql: "SELECT second", error: "y", ran: true },
        ],
        retried: true,
      },
      "The query was refused.",
      "SELECT second",
    ],
    [
      { kind: "cannot_answer", reason: "Unusable.", attempts: [{ sql: "", error: "no plan", ran: false }], retried: false },
      "Unusable.",
      null,
    ],
    [
      {
        kind: "from_prior",
        answer: "The lab, as said before.",
        interpretation: "i",
        source: { id: "m1", question: "q", kind: "answered" },
        durationMs: 1,
        retried: false,
      },
      "The lab, as said before.",
      null,
    ],
  ];

  it("is the text the screen showed, and the query that ran or was last tried", () => {
    for (const [result, answer, sql] of results) {
      expect(answerTextOf(result), result.kind).toBe(answer);
      expect(querySqlOf(result), result.kind).toBe(sql);
    }
  });

  it("never includes a row: neither function reads the table", () => {
    for (const [result] of results) {
      expect(`${answerTextOf(result)} ${querySqlOf(result) ?? ""}`).not.toContain("ROW VALUE");
    }
  });
});
