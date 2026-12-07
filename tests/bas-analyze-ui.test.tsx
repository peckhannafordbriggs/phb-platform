import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnswerText, Result } from "@/app/(modules)/bas/analyze";
import {
  askInChat,
  cellText,
  describeGaps,
  fetchAnalyzeStatus,
  describeRowCount,
  describeScope,
  describeUnknownHorizon,
  gapsTone,
  isAbortError,
  resultHeading,
  resultTone,
} from "@/app/(modules)/bas/analyze-client";
import type { AnalyzeResult, Provenance } from "@/lib/modules/bas/analyze/types";

/**
 * What the screen SAYS for each outcome - pure functions, and the real
 * `Result` component rendered to static markup.
 *
 * The one assertion this file exists for is the first: a `no_data` result and
 * an `answered` result whose value is 0 must not read alike. docs/BAS-B5.md
 * makes it an acceptance criterion, and it is the easiest thing in the tab to
 * regress by accident - a refactor that rendered every result through one
 * "answer" string would pass every other test.
 */

const provenance: Provenance = {
  timeRange: { start: "2026-09-14T00:00:00.000Z", end: "2026-09-21T00:00:00.000Z" },
  scope: "declared",
  points: [{ id: "1", name: "Zone Temp", site: "PHBoffice", station: "JACE", collected: true }],
  gaps: {
    totalHours: 64,
    mergedRows: 0,
    items: [
      {
        pointId: "1",
        pointName: "Zone Temp",
        start: "2026-09-17T12:00:00.000Z",
        end: "2026-09-20T04:00:00.000Z",
        hours: 64,
        cause: "collector_down",
      },
    ],
  },
  unknownHorizon: { count: 0, names: [] },
  coverage: {
    earliest: "2026-09-01T00:00:00.000Z",
    latest: "2026-09-21T00:00:00.000Z",
    readings: 1200,
    neverCollected: [],
  },
  unclassifiedExcluded: 0,
  periodUndeclared: false,
  coverageShortfall: null,
};

const table = (rows: (string | number | boolean | null)[][]) => ({
  columns: ["avg_temp"],
  rows,
  rowCount: rows.length,
  truncated: false,
  rowCap: 200,
});

const noData: AnalyzeResult = {
  kind: "no_data",
  reason: "no_rows",
  explanation: "The query returned no rows. That is not an answer of zero: no data matched.",
  sql: "SELECT avg(value_num) AS avg_temp FROM bas_readings WHERE false",
  interpretation: "Average over nothing.",
  table: table([]),
  provenance,
  durationMs: 1200,
  retried: false,
};

const zero: AnalyzeResult = {
  kind: "answered",
  answer: "The average was 0 fahrenheit, with 64 hours of the period unrecorded.",
  interpretation: "Average of Zone Temp over the week.",
  sql: "SELECT avg(value_num) AS avg_temp FROM bas_readings WHERE point_id = 1",
  table: table([[0]]),
  provenance,
  durationMs: 1300,
  retried: false,
};

function render(result: AnalyzeResult): string {
  return renderToStaticMarkup(createElement(Result, { result, asked: "average?" }));
}

describe("zero rows renders differently from a zero result", () => {
  it("gives them different headings and tones", () => {
    expect(resultHeading(noData)).toBe("No data matched");
    expect(resultHeading(zero)).toBe("Answer");
    expect(resultTone(noData)).toBe("warn");
    expect(resultTone(zero)).toBe("neutral");
  });

  it("renders them as different markup, with the words that matter", () => {
    const empty = render(noData);
    const answered = render(zero);

    expect(empty).not.toBe(answered);

    expect(empty).toContain("No data matched");
    expect(empty).toContain("not an answer of zero");
    expect(empty).toContain("Zero rows. There is no table to show");
    expect(empty).not.toContain("<td");

    expect(answered).toContain(">Answer<");
    expect(answered).toContain("<td");
    expect(answered).toMatch(/<td[^>]*>0<\/td>/);
    expect(answered).not.toContain("No data matched");
  });

  it("renders the all-NULL row as the word NULL, never blank", () => {
    const allNull: AnalyzeResult = { ...noData, reason: "all_null", table: table([[null]]) };
    const html = render(allNull);
    expect(html).toContain("every cell is NULL");
    expect(html).toMatch(/<td[^>]*>NULL<\/td>/);
    expect(cellText(null)).toBe("NULL");
    expect(cellText(0)).toBe("0");
    expect(cellText(false)).toBe("false");
  });
});

describe("provenance is on screen for every result that ran", () => {
  it("shows the gap hours, the SQL and the row count on both", () => {
    for (const html of [render(noData), render(zero)]) {
      expect(html).toContain("What was actually queried");
      expect(html).toContain("64 hours of this period");
      expect(html).toContain("collector down");
      expect(html).toContain("Zone Temp");
      // The SQL is NOT on screen, by decision on 2026-09-21. It is in the
      // audit row and the log line, and stays in the payload for them.
      expect(html).not.toContain("SELECT avg(value_num)");
      expect(html).not.toContain("SQL that ran");
    }
  });

  it("no longer labels the model's paragraph, reads back the plan, or notes a retry - removed 2026-10-12", () => {
    for (const html of [render(zero), render(noData), render({ ...zero, retried: true })]) {
      expect(html).not.toContain("reading of the rows");
      expect(html).not.toContain("rows are right");
      expect(html).not.toContain("How the question was read");
      expect(html).not.toContain(zero.interpretation);
      expect(html).not.toContain("a second was requested");
    }
  });

  it("puts nothing between the answer paragraph and the evidence panel", () => {
    const html = render(zero);
    const from = html.indexOf(zero.answer) + zero.answer.length;
    const to = html.indexOf("What was actually queried");
    expect(from).toBeGreaterThan(zero.answer.length - 1);
    expect(to).toBeGreaterThan(from);
    // Markup only in between: no words, no figures.
    expect(html.slice(from, to).replace(/<[^>]+>/g, "").trim()).toBe("");
  });

  it("renders a coverage shortfall as its own amber row on an answered result", () => {
    // 72.73 °F "over the last 30 days" from ten days of readings, live on
    // 2026-09-21. The number is right about ten days and wrong about thirty,
    // and only the platform can be relied on to say which.
    const short: Provenance = {
      ...provenance,
      coverageShortfall:
        "The period asked about is only partly covered: readings for these points run from A to B, so the first 20 days of the period has no readings at all.",
    };
    const html = render({ ...zero, provenance: short });
    expect(html).toContain(">Coverage<");
    expect(html).toContain("only partly covered");
    expect(render(zero)).not.toContain(">Coverage<");
  });

  it("a retry is in the payload and never on screen", () => {
    expect(render({ ...zero, retried: true })).not.toContain("a second was requested");
    expect(render({ ...zero, retried: true })).not.toContain("retried");
  });
});

describe("the gap sentence has three states, not two", () => {
  it("zero overlapping gaps is a sentence, and green", () => {
    const none: Provenance = { ...provenance, gaps: { totalHours: 0, items: [], mergedRows: 0 } };
    expect(describeGaps(none)).toContain("No recorded gap overlaps");
    expect(gapsTone(none)).toBe("ok");
  });

  it("gaps present is a sentence with the hours, and amber", () => {
    expect(describeGaps(provenance)).toContain("64 hours of this period");
    expect(describeGaps(provenance)).toContain("The platform was not watching");
    expect(describeGaps(provenance)).not.toContain("merged");
    expect(gapsTone(provenance)).toBe("warn");
  });

  it("says when overlapping records were merged, so a duplicate row is visible rather than counted", () => {
    const merged: Provenance = {
      ...provenance,
      gaps: { ...provenance.gaps!, mergedRows: 1 },
    };
    expect(describeGaps(merged)).toContain("1 overlapping record for the same outage was merged");
  });

  it("not computed is its own sentence, and amber - never 'no gaps'", () => {
    const uncomputed: Provenance = { ...provenance, gaps: null, timeRange: null };
    expect(describeGaps(uncomputed)).toContain("could not be computed");
    expect(describeGaps(uncomputed)).not.toContain("No recorded gap");
    expect(gapsTone(uncomputed)).toBe("warn");
  });

  it("says 'period not stated' in amber when the SQL filters by time and the plan declared none", () => {
    // The second live finding of 2026-09-21: `now() - interval '30 days'` in
    // the SQL, no range in the plan. This must never read as "does not apply".
    const undeclared: Provenance = {
      ...provenance,
      gaps: null,
      timeRange: null,
      scope: "none",
      points: [],
      periodUndeclared: true,
    };
    expect(describeGaps(undeclared)).toContain("did not state the period");
    expect(describeGaps(undeclared)).not.toContain("does not apply");
    expect(gapsTone(undeclared)).toBe("warn");

    const html = render({ ...zero, provenance: undeclared });
    expect(html).toContain("Not stated. The SQL filters by time");
    expect(html).toContain("did not state the period");
  });

  it("does not apply to a query that reads no readings, and is neutral", () => {
    const none: Provenance = { ...provenance, gaps: null, timeRange: null, scope: "none", points: [] };
    expect(describeGaps(none)).toContain("does not apply");
    expect(gapsTone(none)).toBe("neutral");
  });

  it("says when the figure is over every point because the plan named none", () => {
    const widened: Provenance = { ...provenance, scope: "all_points" };
    expect(describeGaps(widened)).toContain("across every point");
    expect(describeScope(widened)).toContain("did not name which ones");
  });
});

describe("a cancelled request is not a failed one", () => {
  /**
   * Found live on 2026-09-21. React Strict Mode runs the mounting effect
   * twice in development and aborts the first run; the status fetch turned
   * that abort into ApiError("network") and the tab opened with "Could not
   * reach the server" while the route was answering in five seconds. Both
   * helpers must let an AbortError through untouched so the component can
   * ignore it, and must still turn a real network failure into the message.
   */
  it("lets an AbortError through both helpers, untouched", async () => {
    const aborted = new AbortController();
    aborted.abort();

    await expect(fetchAnalyzeStatus(aborted.signal)).rejects.toSatisfy(isAbortError);
    await expect(askInChat("anything at all", null, aborted.signal)).rejects.toSatisfy(isAbortError);
    // And the predicate itself, since the component's silence depends on it.
    expect(isAbortError(new DOMException("x", "AbortError"))).toBe(true);
    expect(isAbortError(Object.assign(new Error("x"), { name: "AbortError" }))).toBe(true);
    expect(isAbortError(new TypeError("fetch failed"))).toBe(false);
  });

  it("still reports a real network failure as 'Could not reach the server'", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new TypeError("fetch failed"))) as typeof fetch;
    try {
      await expect(fetchAnalyzeStatus()).rejects.toMatchObject({
        name: "ApiError",
        code: "network",
        message: "Could not reach the server.",
      });
      await expect(askInChat("anything at all", "12")).rejects.toMatchObject({ code: "network" });
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("the other sentences", () => {
  it("names unknown-horizon points and says what it means", () => {
    const text = describeUnknownHorizon({
      ...provenance,
      unknownHorizon: { count: 2, names: ["A", "B"] },
    });
    expect(text).toContain("2 points in scope have an unknown roll horizon (A, B)");
    expect(text).toContain("overwritten before collection");
    expect(describeUnknownHorizon(provenance)).toBe("");
  });

  it("says a capped result is the first N of more", () => {
    expect(describeRowCount({ ...table([[1]]), truncated: true, rowCount: 200 })).toContain(
      "First 200 rows of more",
    );
    expect(describeRowCount(table([[1]]))).toBe("1 row");
  });

  it("renders the honest outcomes with their own headings", () => {
    const clarify: AnalyzeResult = {
      kind: "clarify",
      question: "Which building?",
      interpretation: "Two match.",
    };
    const cannot: AnalyzeResult = {
      kind: "cannot_answer",
      reason: "bas_equipment is empty.",
      attempts: [{ sql: "SELECT 1", error: "permission denied", ran: true }],
      retried: true,
    };
    const notConfigured: AnalyzeResult = { kind: "not_configured", missing: ["ANTHROPIC_API_KEY"] };

    expect(render(clarify)).toContain("One question first");
    expect(render(clarify)).toContain("No database query was run for this answer.");
    expect(render(cannot)).toContain("Could not answer");
    expect(render(cannot)).toContain("permission denied");
    // A FAILED answer shows each SQL that was tried beside its reason - the
    // one place the SQL is rendered. Decision of 2026-09-21, both halves.
    expect(render(cannot)).toContain("SELECT 1");
    expect(render(cannot)).not.toContain("a second was requested");
    expect(render(notConfigured)).toContain("ANTHROPIC_API_KEY");
    expect(render(notConfigured)).toContain("rest of Building Automation is unaffected");
  });
});

describe("whether the database was consulted is said, plainly, and only when it was not", () => {
  const LABEL = "No database query was run for this answer.";
  const answered: AnalyzeResult = {
    kind: "answered",
    answer: "About 72.",
    interpretation: "Average zone temperature last week.",
    sql: "SELECT avg(value_num) FROM bas_readings",
    table: { columns: ["avg"], rows: [[72]], rowCount: 1, truncated: false, rowCap: 200 },
    provenance,
    durationMs: 12,
    retried: false,
  };
  const noData: AnalyzeResult = {
    kind: "no_data",
    reason: "no_rows",
    explanation: "The query returned no rows.",
    sql: "SELECT 1 WHERE false",
    interpretation: "Nothing.",
    table: { columns: ["x"], rows: [], rowCount: 0, truncated: false, rowCap: 200 },
    provenance,
    durationMs: 3,
    retried: false,
  };

  it("a clarifying question: the label, in those words", () => {
    const html = render({ kind: "clarify", question: "Which building?", interpretation: "Two match." });
    expect(html).toContain(LABEL);
    expect(html).toContain('data-testid="bas-analyze-no-query"');
  });

  it("a decline with no attempt at all: the label", () => {
    const html = render({ kind: "cannot_answer", reason: "bas_equipment is empty.", attempts: [], retried: false });
    expect(html).toContain(LABEL);
  });

  it("a failure whose every attempt stopped at the guard: the label, beside the SQL that was refused", () => {
    const html = render({
      kind: "cannot_answer",
      reason: "The query for this question could not be run. What was tried is below.",
      attempts: [
        { sql: "DELETE FROM bas_orgs", error: "Only a SELECT is allowed.", ran: false },
        { sql: "SELECT 1; SELECT 2", error: "One statement only.", ran: false },
      ],
      retried: true,
    });
    // The SQL is on screen and looks like a failed query. It is not one.
    expect(html).toContain("DELETE FROM bas_orgs");
    expect(html).toContain(LABEL);
  });

  it("a failure where an attempt reached the database: never the label", () => {
    const html = render({
      kind: "cannot_answer",
      reason: "Two attempts at a query for this question could not be run.",
      attempts: [
        { sql: "DELETE FROM bas_orgs", error: "Only a SELECT is allowed.", ran: false },
        { sql: "SELECT count(*) FROM employees", error: "permission denied", ran: true },
      ],
      retried: true,
    });
    expect(html).not.toContain(LABEL);
    expect(html).not.toContain("bas-analyze-no-query");
  });

  it("not configured: the label, because nothing ran", () => {
    expect(render({ kind: "not_configured", missing: ["ANTHROPIC_API_KEY"] })).toContain(LABEL);
  });

  it("an answer, and a no-data result, never carry it", () => {
    expect(render(answered)).not.toContain(LABEL);
    expect(render(answered)).not.toContain("bas-analyze-no-query");
    expect(render(noData)).not.toContain(LABEL);
    expect(render(noData)).not.toContain("bas-analyze-no-query");
  });
});

describe("the answer text shows paragraph breaks and short lists, and nothing else (docs/11, 2026-10-13)", () => {
  const listed =
    "Three rooms are warmer than their setpoints.\n\n- Room 107: 78 °F (set to 72 °F)\n- Room 130: 77 °F (set to 72 °F)\n\nThese rooms may not be cooling properly.\nCheck the dampers.";

  it("a one-paragraph answer renders as one paragraph, exactly as before", () => {
    const html = renderToStaticMarkup(createElement(AnswerText, { text: zero.answer, className: "x" }));
    expect(html).toBe(`<p class="x">${zero.answer}</p>`);
    expect(render(zero)).toContain(`<p class="text-[0.9375rem] leading-relaxed">${zero.answer}</p>`);
  });

  it("blank lines make paragraphs, lines starting with a dash make a list, a single break stays a break", () => {
    const html = renderToStaticMarkup(createElement(AnswerText, { text: listed }));
    expect(html).toContain("<p>Three rooms are warmer than their setpoints.</p>");
    expect(html).toContain("<ul");
    expect(html).toContain("<li>Room 107: 78 °F (set to 72 °F)</li>");
    expect(html).toContain("<li>Room 130: 77 °F (set to 72 °F)</li>");
    expect((html.match(/<li>/g) ?? []).length).toBe(2);
    expect(html).toContain("<p>These rooms may not be cooling properly.<br/>Check the dampers.</p>");
    // Nothing else is markup: no headings, no emphasis, no links.
    expect(html).not.toMatch(/<(h[1-6]|strong|em|a)\b/);
    // Bold the model was told not to write is dropped, not shown.
    const bold = renderToStaticMarkup(createElement(AnswerText, { text: "**Short answer:** 73 °F." }));
    expect(bold).toBe("<p>Short answer: 73 °F.</p>");
  });

  it("the listed answer renders inside an answered result, with the evidence panel still under it", () => {
    const html = render({ ...zero, answer: listed });
    expect(html).toContain("<li>Room 107: 78 °F (set to 72 °F)</li>");
    expect(html.indexOf("<ul")).toBeLessThan(html.indexOf("What was actually queried"));
  });

  it("a clarifying question and a reason for declining render their lists too", () => {
    const clarify = render({
      kind: "clarify",
      question: "Which rooms?\n\n- The one at Spring Grove\n- The ten at Steel Place",
      interpretation: "x",
    });
    expect(clarify).toContain("<li>The one at Spring Grove</li>");
    expect(clarify).toContain("One question first");
    const cannot = render({
      kind: "cannot_answer",
      reason: "I can't check that.\n\n- No damper feedback is collected\n- Nothing at Spring Grove",
      attempts: [],
      retried: false,
    });
    expect(cannot).toContain("<li>No damper feedback is collected</li>");
    expect(cannot).toContain("No database query was run for this answer.");
  });
});

describe("an answer read from an earlier answer says so, twice", () => {
  // Since 2026-12-07 a follow-up is given an earlier turn's question, answer
  // text and query and never its rows, so "read from an earlier result" is
  // "read from an earlier answer", and the Rows line has one state: amber.
  const fromPrior: AnalyzeResult = {
    kind: "from_prior",
    answer: "The lab's zone sensor is the worst: no reading since 24 August.",
    interpretation: "Read the answer to the stale-points question before.",
    source: {
      id: "41",
      question: "Which points are stale?",
      kind: "answered",
    },
    durationMs: 900,
    retried: false,
  };

  it("carries the no-query label AND names the question it read from, with its place in the chat", () => {
    const html = renderToStaticMarkup(
      createElement(Result, { result: fromPrior, asked: "which was worst?", sourceOrdinal: 2 }),
    );
    expect(html).toContain("No database query was run for this answer.");
    expect(html).toContain("Answer, read from an earlier answer");
    expect(html).toContain('data-testid="bas-analyze-source"');
    expect(html).toContain("What was actually queried");
    expect(html).toContain("Read from the answer to question 2 of this chat: “Which points are stale?”.");
    // The rows behind that answer were never available: said, in amber.
    expect(html).toContain("Not read again.");
    expect(html).toContain("the rows behind it were not available, so no new figure was worked out");
    expect(html).not.toContain("were available to the model");
    // No rows table and no fresh provenance: there is none to show.
    expect(html).not.toContain("Rows the database returned");
    expect(html).not.toContain("Gaps in the period");
  });

  it("names the question even when its turn cannot be placed, in the same amber words", () => {
    const html = renderToStaticMarkup(
      createElement(Result, { result: fromPrior, asked: "which was worst?", sourceOrdinal: null }),
    );
    expect(html).toContain("Read from the answer to an earlier question: “Which points are stale?”.");
    expect(html).toContain("Not read again.");
  });

  it("an answer that ran a query never carries the source panel", () => {
    const answered: AnalyzeResult = {
      kind: "answered",
      answer: "About 72.",
      interpretation: "x",
      sql: "SELECT 1",
      table: { columns: ["avg"], rows: [[72]], rowCount: 1, truncated: false, rowCap: 200 },
      provenance,
      durationMs: 12,
      retried: false,
    };
    const html = renderToStaticMarkup(createElement(Result, { result: answered, asked: "q" }));
    expect(html).not.toContain("bas-analyze-source");
    expect(html).not.toContain("Read from the results");
    expect(html).not.toContain("No database query was run");
  });
});
