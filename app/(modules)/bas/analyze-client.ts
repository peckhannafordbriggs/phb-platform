import type { AskOutcome } from "@/lib/modules/bas/analyze/ask";
import type {
  AnalyzeResult,
  Provenance,
  ResultTable,
} from "@/lib/modules/bas/analyze/types";
import type { Tone } from "./health-client";
import { ApiError } from "./health-client";

/**
 * The browser's view of the Analyze API, plus the pure functions that decide
 * how each outcome is worded and coloured.
 *
 * Separate from the component for the same reason health-client.ts is: the
 * suite has no DOM, and the rules here have to be PROVED - above all that a
 * `no_data` result and an answer whose value is 0 never read the same. See
 * tests/bas-analyze-ui.test.ts.
 */

const BASE = "/api/modules/bas/analyze";

export interface AnalyzeStatus {
  configured: boolean;
  missing: string[];
}

/**
 * A cancelled request is a navigation or a re-render, not a failure.
 *
 * In development React Strict Mode runs the mounting effect twice and aborts
 * the first run. The status fetch turned that abort into "Could not reach the
 * server", so the tab opened with that banner on every load, marked itself
 * not configured, and the real answer arrived a moment later underneath.
 * Found live on 2026-09-21; the route itself was answering in five seconds.
 *
 * Matched by NAME, not by `instanceof DOMException`: browsers and Node both
 * throw a DOMException, but some fetch polyfills throw a plain Error named
 * AbortError, and the component's decision to stay quiet must not depend on
 * which. The signal is checked BEFORE fetch as well, because Node rejects a
 * relative URL before it looks at the signal and a browser looks first - the
 * helper should behave the same in both.
 */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new DOMException("The request was cancelled.", "AbortError");
  }
}

/**
 * One request to the Analyze API, unwrapped. `path` is relative to the
 * module's analyze route ("" for the route itself, "/chats", "/chats/12").
 * Shared with analyze-chats-client.ts so every Analyze request fails the
 * same way: a cancelled one as an AbortError, an unreachable server as
 * `network`, anything else with the server's own code and sentence.
 */
export async function analyzeRequest<T>(
  path: string,
  init: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown } = {},
  signal?: AbortSignal,
): Promise<T> {
  throwIfAborted(signal);
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: init.method ?? "GET",
      ...(init.body === undefined
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
      signal,
      cache: "no-store",
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiError("network", "Could not reach the server.");
  }
  return unwrap<T>(response);
}

export async function fetchAnalyzeStatus(signal?: AbortSignal): Promise<AnalyzeStatus> {
  return analyzeRequest<AnalyzeStatus>("", {}, signal);
}

/**
 * One question. For a follow-up the body names the chat it belongs to and
 * NOTHING ELSE about what came before (2026-12-07): the earlier turns are
 * the server's, read from its own stored chat for the signed-in person. The
 * browser has no way to send a turn, so it has no way to send a wrong one.
 * `chatId` is omitted for the question that starts a chat.
 */
export async function askInChat(
  question: string,
  chatId: string | null,
  signal?: AbortSignal,
): Promise<AskOutcome> {
  return analyzeRequest<AskOutcome>(
    "",
    { method: "POST", body: chatId === null ? { question } : { question, chatId } },
    signal,
  );
}

async function unwrap<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as
    | { data?: T; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || payload?.error !== undefined) {
    throw new ApiError(
      payload?.error?.code ?? "unexpected",
      payload?.error?.message ?? "Something went wrong.",
    );
  }
  if (payload?.data === undefined) {
    throw new ApiError("unexpected", "The server returned nothing.");
  }
  return payload.data;
}

// ------------------------------------------------------------------ wording

/**
 * The heading over a result. The point of this function is the FIRST TWO
 * cases: a `no_data` result and an `answered` one are different kinds, and
 * they get different words before a reader sees any number.
 */
export function resultHeading(result: AnalyzeResult): string {
  switch (result.kind) {
    case "no_data":
      return "No data matched";
    case "answered":
      return "Answer";
    case "from_prior":
      return "Answer, read from an earlier answer";
    case "clarify":
      return "One question first";
    case "cannot_answer":
      return "Could not answer";
    case "not_configured":
      return "Analyze is not configured";
  }
}

export function resultTone(result: AnalyzeResult): Tone {
  switch (result.kind) {
    case "no_data":
      // Not an error and not a value. Amber says "read this before deciding".
      return "warn";
    case "answered":
      return "neutral";
    case "from_prior":
      return "neutral";
    case "clarify":
      return "neutral";
    case "cannot_answer":
      return "warn";
    case "not_configured":
      return "neutral";
  }
}

/**
 * Which earlier question a from-memory answer was read from, for the
 * provenance panel. The ordinal is the turn's place in the chat when the
 * screen can find it; the question is always quoted, so the source is named
 * either way.
 */
export function describeSource(
  source: Extract<AnalyzeResult, { kind: "from_prior" }>["source"],
  ordinal: number | null,
): string {
  const which = ordinal === null ? "an earlier question" : `question ${ordinal} of this chat`;
  return `Read from the answer to ${which}: “${source.question}”.`;
}

/**
 * What a from-memory answer rests on, said plainly and always in amber. Since
 * 2026-12-07 the model is given an earlier turn's question, answer text and
 * query and never its rows, so there is one case, not three: the answer was
 * written from words, and no figure in it was computed afresh.
 */
export function describeSourceRows(): { text: string; tone: "warn" } {
  return {
    text: "Not read again. This was written from that answer's words; the rows behind it were not available, so no new figure was worked out. Ask the question afresh for one.",
    tone: "warn",
  };
}

/**
 * The sentence under the gap figure. Three states, deliberately three
 * sentences, because "0 hours" and "not computed" must never render alike.
 */
export function describeGaps(provenance: Provenance): string {
  if (provenance.gaps === null) {
    if (provenance.periodUndeclared) {
      return "Gap overlap could not be computed: the SQL filters by time (now(), an interval, a timestamp column) but the plan did not state the period, even when asked again. Treat any figure above as unverified - the hours nobody was watching are unknown for it.";
    }
    if (provenance.timeRange === null && provenance.scope !== "none") {
      return "Gap overlap could not be computed: the query reads readings but no time range was stated. Treat any figure above as unverified.";
    }
    return "Gap overlap does not apply: the query has no period and reads no readings.";
  }
  const { totalHours, items, mergedRows } = provenance.gaps;
  if (items.length === 0) {
    return provenance.scope === "all_points"
      ? "No recorded gap overlaps this period for any point."
      : "No recorded gap overlaps this period for the points in scope.";
  }
  const scope =
    provenance.scope === "all_points"
      ? "across every point, because the query did not say which points it reads"
      : `across ${provenance.points.length} point${provenance.points.length === 1 ? "" : "s"}`;
  const merged =
    mergedRows > 0
      ? ` ${mergedRows} overlapping record${mergedRows === 1 ? "" : "s"} for the same outage ${mergedRows === 1 ? "was" : "were"} merged before counting, so the hours are not inflated by them.`
      : "";
  return `${formatHours(totalHours)} of this period ${items.length === 1 ? "has" : "have"} no readings - ${items.length} gap${items.length === 1 ? "" : "s"}, ${scope}. The platform was not watching; that says nothing about the equipment.${merged}`;
}

export function gapsTone(provenance: Provenance): Tone {
  if (provenance.gaps === null) {
    if (provenance.periodUndeclared) return "warn";
    return provenance.timeRange === null && provenance.scope !== "none" ? "warn" : "neutral";
  }
  return provenance.gaps.items.length === 0 ? "ok" : "warn";
}

export function describeUnknownHorizon(provenance: Provenance): string {
  const { count, names } = provenance.unknownHorizon;
  if (count === 0) return "";
  const list = names.slice(0, 4).join(", ") + (names.length > 4 ? ` and ${names.length - 4} more` : "");
  return `${count} point${count === 1 ? "" : "s"} in scope ${count === 1 ? "has" : "have"} an unknown roll horizon (${list}): nobody knows how long the station keeps their history, so records may have been overwritten before collection without anything recording a gap.`;
}

export function describeScope(provenance: Provenance): string {
  switch (provenance.scope) {
    case "none":
      return "This query reads no readings, so no points are in scope.";
    case "all_points":
      return `Every point (${provenance.points.length}) is treated as in scope, because the plan did not name which ones its SQL reads. Figures below are over all of them.`;
    case "declared":
      return `${provenance.points.length} point${provenance.points.length === 1 ? "" : "s"} in scope, as declared by the plan and confirmed to exist.`;
  }
}

/**
 * The plan named a point a person hid in Settings (2026-11-20). Hidden points
 * are left out of the catalogue and the planner is told to leave them out, so
 * this is a question that named one - or a plan that ignored the rule - and
 * either way the answer rests on a point that is not building data. Only for
 * a declared scope: a widened one holds every point by construction.
 */
export function describeHiddenInScope(provenance: Provenance): string {
  if (provenance.scope !== "declared") return "";
  const hidden = provenance.points.filter((p) => p.hidden === true);
  if (hidden.length === 0) return "";
  const one = hidden.length === 1;
  const names = hidden.slice(0, 5).map((p) => p.name).join(", ");
  return (
    `This answer read ${hidden.length} point${one ? "" : "s"} hidden in Settings (${names}${hidden.length > 5 ? ", ..." : ""}). ` +
    `Hidden points are collected but are not building data - usually a controller's copy of a history kept on another station.`
  );
}

export function describeUnclassified(provenance: Provenance): string {
  if (provenance.unclassifiedExcluded === 0) return "";
  return `${provenance.unclassifiedExcluded} collected point${provenance.unclassifiedExcluded === 1 ? " has" : "s have"} no role and ${provenance.unclassifiedExcluded === 1 ? "was" : "were"} outside this search, which selected by what a point measures.`;
}

export function describeRowCount(table: ResultTable): string {
  if (table.truncated) {
    return `First ${table.rowCount} rows of more - the query was capped at ${table.rowCap}.`;
  }
  return `${table.rowCount} row${table.rowCount === 1 ? "" : "s"}`;
}

export function describeTimeRange(
  range: Provenance["timeRange"],
  format: (iso: string) => string = (iso) => iso,
  periodUndeclared = false,
): string {
  if (range === null) {
    return periodUndeclared
      ? "Not stated. The SQL filters by time, but the plan did not say which period it covers."
      : "No time range - the query does not filter by time.";
  }
  return `${format(range.start)} to ${format(range.end)} (UTC as resolved by the plan)`;
}

/**
 * The closed header's one line (2026-12-10): every caveat the evidence
 * section holds, each as a few words, in the order the section lists them.
 *
 * The section under an answer is a dropdown, closed by default, and a closed
 * section must not hide a warning. So each line the open section sets in its
 * warning colour has a fragment here - recorded gaps, a gap check that could
 * not be made, a period the readings do not cover, an unknown roll horizon, a
 * point that is not collected, points with no role left out, a hidden point
 * read, a capped result - and a section with none of them returns nothing,
 * so the header says nothing extra.
 *
 * NOTHING IS WORKED OUT HERE. Every figure is one the section already
 * receives and already prints: the gap count and hours are `provenance.gaps`,
 * the cap is `table.rowCap`. A line that turns amber in the open section
 * without a fragment here is the regression; tests/bas-analyze-evidence-
 * dropdown.test.tsx walks each one.
 */
export function evidenceCaveats(provenance: Provenance, table: ResultTable): string[] {
  const parts: string[] = [];
  const plural = (n: number) => (n === 1 ? "" : "s");

  if (provenance.gaps !== null) {
    const gaps = provenance.gaps.items.length;
    if (gaps > 0) {
      parts.push(`${gaps} gap${plural(gaps)}, ${formatHours(provenance.gaps.totalHours)} with no readings`);
    }
    if (provenance.periodUndeclared) parts.push("period not stated");
  } else if (gapsTone(provenance) === "warn") {
    parts.push(
      provenance.periodUndeclared
        ? "period not stated, gaps not checked"
        : "no time range, gaps not checked",
    );
  }

  if (provenance.coverageShortfall !== null) {
    parts.push("readings do not cover the whole period");
  }

  const unknownHorizon = provenance.unknownHorizon.count;
  if (unknownHorizon > 0) {
    parts.push(`${unknownHorizon} point${plural(unknownHorizon)} with an unknown roll horizon`);
  }

  if (provenance.scope === "declared") {
    const notCollected = provenance.points.filter((p) => !p.collected).length;
    if (notCollected > 0) parts.push(`${notCollected} point${plural(notCollected)} not collected`);
  }

  if (provenance.unclassifiedExcluded > 0) {
    const n = provenance.unclassifiedExcluded;
    parts.push(`${n} point${plural(n)} with no role left out`);
  }

  if (provenance.scope === "declared") {
    const hidden = provenance.points.filter((p) => p.hidden === true).length;
    if (hidden > 0) parts.push(`${hidden} hidden point${plural(hidden)} read`);
  }

  if (table.truncated) parts.push(`results cut off at ${table.rowCap} rows`);

  return parts;
}

/**
 * The same line for an answer read from an earlier answer. Its section holds
 * one caveat and holds it every time - the Rows line, always amber - so the
 * closed header always carries it.
 */
export function sourceCaveats(): string[] {
  return ["not read again, no new figure worked out"];
}

export function formatHours(hours: number): string {
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  return `${hours % 1 === 0 ? hours : hours.toFixed(1)} hours`;
}

/**
 * A cell for display. `null` is shown AS the word NULL, in a muted style, and
 * never as an empty string or a dash that could pass for "nothing to show" -
 * a NULL aggregate is the disguised no-data case and it has to be legible.
 */
export function cellText(cell: string | number | boolean | null): string {
  if (cell === null) return "NULL";
  if (typeof cell === "boolean") return cell ? "true" : "false";
  return String(cell);
}

/** What a 429 says to the person. */
export function rateLimitMessage(): string {
  return "Too many questions in a short time. Wait a moment and ask again.";
}
