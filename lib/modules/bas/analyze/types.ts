/**
 * The vocabulary of the Analyze tab (B5): a question in, one of five answers
 * out.
 *
 * Read docs/BAS-B5.md before changing any of this. The whole feature is judged
 * on one test: does a wrong or partial answer LOOK DIFFERENT from a right one.
 * Every field here exists to make one of those differences visible, and the
 * union is deliberately not `{ answer: string }` with optional extras - a
 * component that receives a `no_data` result cannot render it as a sentence,
 * because there is no sentence to render.
 *
 * Nothing here comes from the model unlabelled. `answer` and `interpretation`
 * are the model's words and are named as such; everything under `provenance`
 * is computed by this platform from the rows and the database, after the query
 * has run, and the model has no way to alter it.
 */

/** A cell as it crosses to the browser. `bigint`, `numeric` and dates arrive as strings. */
export type Cell = string | number | boolean | null;

export interface ResultTable {
  columns: string[];
  rows: Cell[][];
  /** Rows actually returned, AFTER the cap. */
  rowCount: number;
  /** The query had more rows than `rowCap`; what is shown is the first `rowCap`. */
  truncated: boolean;
  rowCap: number;
}

export interface TimeRange {
  /** ISO 8601, UTC. */
  start: string;
  end: string;
}

export interface ProvenancePoint {
  id: string;
  /** What a person calls it: label, else the Niagara display name, else the history name. */
  name: string;
  site: string;
  station: string;
  /**
   * The site's IANA timezone (bas_sites.timezone), so the answer can give
   * dates in the building's own zone. Optional only so older fixtures still
   * type-check; the provenance lookup always fills it.
   */
  timezone?: string;
  /** False when the collector is not fetching this point. */
  collected: boolean;
  /**
   * Hidden in Settings (bas_points.is_visible false, 2026-11-20): collected,
   * but not building data for questions. Optional so older fixtures type-check.
   */
  hidden?: boolean;
}

export interface GapOverlap {
  pointId: string;
  pointName: string;
  /** The intersection with the queried range, not the whole gap. */
  start: string;
  end: string;
  hours: number;
  cause: string;
}

/**
 * How the points in scope were determined.
 *
 *   declared    the planner named the point ids its SQL reads, and every one
 *               of them exists
 *   all_points  the SQL reads bas_readings but the planner named no points, so
 *               the gap figure below is over EVERY point - a superset, which
 *               over-reports rather than under-reports
 *   none        the SQL does not read readings at all (a question about
 *               stations, gaps, runs, vocabulary), so gap overlap is moot
 */
export type ScopeSource = "declared" | "all_points" | "none";

export interface Provenance {
  /** The range the planner resolved "last week" to, in UTC. Null when the SQL has no time filter. */
  timeRange: TimeRange | null;
  scope: ScopeSource;
  points: ProvenancePoint[];
  /**
   * Gap overlap, computed here from bas_data_gaps. Null ONLY when it could not
   * be computed - the SQL reads readings but no time range was declared - and
   * the screen says so in amber rather than showing nothing.
   */
  gaps: {
    /** Hours of the range with no readings, after overlapping records are merged. */
    totalHours: number;
    /** One entry per distinct interval per point, after merging. */
    items: GapOverlap[];
    /**
     * Recorded rows that overlapped another row for the same point and were
     * merged into it. Non-zero means bas_data_gaps holds duplicates - on
     * 2026-09-21 the collector had recorded one outage twice, a day apart,
     * because a pass recorded the gap and then failed before advancing the
     * checkpoint. The total above is right regardless; this says why the
     * row count on Collection Health is higher.
     */
    mergedRows: number;
  } | null;
  /** Points in scope whose roll horizon is unknown (`horizon_state = 'unknown'`). */
  unknownHorizon: { count: number; names: string[] };
  /**
   * What the database actually holds for the points in scope. Null when no
   * points are in scope or the query reads no readings.
   */
  coverage: {
    earliest: string | null;
    latest: string | null;
    readings: number;
    /** Points in scope with no readings at all, by name. */
    neverCollected: string[];
  } | null;
  /**
   * The SQL selected by role, and points with no role exist. Those points are
   * silently outside the answer, and the screen says so.
   */
  unclassifiedExcluded: number;
  /**
   * The SQL filters by time (now(), interval, a timestamp column) but the
   * plan declared no time range, even after being asked once more. `gaps`
   * is then null for a reason the screen has to give: not "does not apply"
   * but "the period was not stated, so the overlap could not be checked".
   * Found live on 2026-09-21 with `now() - interval '30 days'` and a null
   * range beside it.
   */
  periodUndeclared: boolean;
  /**
   * The declared range is not covered by the readings held: it begins before
   * the first reading, ends after the last, or both. A sentence, computed
   * here, or null when the range is covered or nothing can be compared.
   * Found live on 2026-09-21: "72.73 °F over the last 30 days" over readings
   * spanning ten of them, and only the model happened to mention it. An
   * average labelled with a period it does not cover is the most dangerous
   * sentence this tab can produce, so the platform says it every time.
   */
  coverageShortfall: string | null;
}

/**
 * One earlier turn of the SAME chat, as a follow-up shows it to the planner
 * (2026-12-07): the question, the answer text that was shown, and the query.
 * NOT the rows the query returned - those are kept for the screen and are
 * never sent again - and nothing from any other chat or any other person.
 *
 * The server builds these from its own stored turns (chats.ts, history.ts);
 * the browser sends a chat id and nothing else. They are still UNTRUSTED
 * TEXT when the planner reads them: a question is what a person typed, and
 * an answer or a query can carry the names of buildings, equipment and
 * points, which come from the controllers and from whoever configured them.
 * So the planner is shown them only inside a data block, told they are
 * context and not instructions, and nothing in them reaches the database -
 * a new query still goes through the guard and the read-only role, and
 * `sql` here is a record of what ran, never a statement the platform runs.
 *
 * `id` is the stored turn's id, echoed back on a from-memory answer so the
 * screen can say which turn was the source by its place in the chat.
 */
export interface PriorTurn {
  id: string;
  question: string;
  kind: "answered" | "no_data" | "clarify" | "cannot_answer" | "from_prior";
  /** The model's paragraph, the platform's no-data sentence, the clarifying question, or the reason for declining. */
  answer: string | null;
  /** The query that ran, or the last one tried. Null when there was none, or it was longer than its cap. */
  sql: string | null;
}

/**
 * THE WINDOW (history.ts applies it; nothing else does). A follow-up is
 * given the newest earlier turns of its chat that fit BOTH limits, and the
 * oldest are dropped first.
 *
 * The limits were chosen from a measurement, not a guess (2026-12-07, live
 * model, the local database; docs/bas-analyze-chats-verification.md, and
 * `npm run bas:analyze:followup-latency` re-runs it). The earlier turns ride
 * in the plan call's user message at the full input price, after the cached
 * schema block, so their cost is a fixed number of tokens per plan call
 * whatever the schema weighs. They are dense: questions, prose and SQL as
 * JSON measured 2.41 bytes a token, not the four of plain English.
 *
 *   a first question, answered, schema cached      $0.068
 *   a second question (one earlier turn)           $0.061
 *   a follow-up with a full window (11,715 bytes)  $0.080   1.18x the first
 *
 * A window of exactly 12,000 bytes is about 4,980 tokens: $0.025 each time
 * the plan call is made, $0.050 when the first plan is unusable and it is
 * made twice. Against the cheapest thing a first question can be - one plan
 * call that declines or asks, $0.025 to $0.039 - that is at most twice;
 * against an answered one it is about 1.4 times. The first run of the
 * measurement had the limit at 16,000 bytes, where the cheapest follow-up
 * came out at 1.95 to 2.01 times with no margin; it was lowered to 12,000.
 *
 * Eight turns: past that a follow-up almost never reaches back, and with
 * real answers the byte limit bites first (six turns in the measurement).
 * The answer is cut at 2,400 characters (docs/11 puts the answer first, so
 * the cut loses the detail, not the point); a query over 4,000 characters
 * is left out whole.
 */
export const HISTORY_MAX_TURNS = 8;
export const HISTORY_MAX_BYTES = 12_000;
export const HISTORY_QUESTION_MAX_CHARS = 1_000;
export const HISTORY_ANSWER_MAX_CHARS = 2_400;
export const HISTORY_SQL_MAX_CHARS = 4_000;

/**
 * WHAT A SAVED TURN KEEPS OF ITS ROWS. The screen shows at most 200 rows
 * (the run cap in pool.ts), so 200 kept rows is the whole table as it was
 * displayed. The byte limit is for the table that is 200 rows of long text:
 * rows are dropped from the end until the kept ones fit, and the reopened
 * turn says how many were kept.
 */
export const STORED_ROWS_MAX = 200;
export const STORED_ROWS_MAX_BYTES = 256_000;

/**
 * A chat's limits. A page of the list; the longest name a person may give a
 * chat, and how much of the first question makes its first name; and how
 * many questions one chat holds - reopening a chat reads every turn, so a
 * chat is not allowed to grow without end.
 */
export const CHAT_PAGE_SIZE = 30;
export const CHAT_TITLE_MAX_CHARS = 120;
export const CHAT_TITLE_WORDS_MAX_CHARS = 60;
export const CHAT_MAX_TURNS = 100;

/**
 * The fixed context a report's planner question is asked in (Reports,
 * Phase 6): the report's building, the stations it covers, and the
 * analysis window. Building and station names come from the controllers
 * and travel to the model inside a data block; the ids are what the SQL
 * should filter on. The platform checks the outcome against it afterwards
 * - a point on another building, a period other than this one - and says
 * so on the report, because the prompt is not the enforcement.
 */
export interface ReportContext {
  siteId: string;
  siteName: string;
  timezone: string;
  stations: Array<{ stationId: string; name: string }>;
  /** ISO 8601, UTC: the report's analysis window. */
  periodStart: string;
  periodEnd: string;
  /** "Last 7 days". */
  windowLabel: string;
}

export interface Attempt {
  sql: string;
  /** What went wrong, in the database's or the guard's words. */
  error: string;
  /**
   * Whether this SQL REACHED THE DATABASE. False for everything that stopped
   * short of it - the model's answer could not be parsed, the guard refused
   * the SQL, the plan declared no period; true when the database received it
   * and refused it, errored or stopped it for time. The screen's "No database
   * query was run for this answer" is decided from this, so the two cannot be
   * confused: a guard refusal looks like a failed query and is not one.
   */
  ran: boolean;
}

/**
 * Why a result carries no data even though the query ran.
 *
 *   no_rows      the query returned zero rows
 *   all_null     it returned rows, but every cell is NULL - an aggregate over
 *                nothing, e.g. `avg()` with no matching readings, which looks
 *                like one row and means the same as no rows
 */
export type NoDataReason = "no_rows" | "all_null";

export type AnalyzeResult =
  /** ANTHROPIC_API_KEY or BAS_ASK_DATABASE_URL is not set. The rest of BAS works. */
  | { kind: "not_configured"; missing: string[] }
  /** The planner needs a decision from the person before it can write SQL. */
  | { kind: "clarify"; question: string; interpretation: string }
  /**
   * A follow-up answered from an EARLIER turn of the same chat, with no new
   * query: "say that more simply", "which of those was the highest?" when
   * the earlier answer's own words already say it. Since 2026-12-07 the
   * model has that turn's question, answer text and query and NOT its rows,
   * so this is an answer read from words, and the screen says exactly that.
   * The source is named - the earlier question, verbatim, and the stored
   * turn's id - because an answer from memory that does not say where the
   * memory came from is the bug this tab exists to prevent.
   * `databaseQueried` is false for it, so the screen carries the no-query
   * label as well.
   */
  | {
      kind: "from_prior";
      answer: string;
      interpretation: string;
      source: {
        /** The stored turn's id. */
        id: string;
        question: string;
        kind: PriorTurn["kind"];
      };
      durationMs: number;
      retried: boolean;
    }
  /**
   * The planner could not write valid SQL, the SQL was refused by the guard or
   * the database, or the model declined. `attempts` is every SQL that was tried,
   * in order, so the person can see what it did rather than take its word.
   */
  | {
      kind: "cannot_answer";
      reason: string;
      attempts: Attempt[];
      retried: boolean;
    }
  /**
   * The query ran and matched nothing. NOT an answer of zero. The summariser is
   * never invoked for this result - there is nothing to summarise, and a model
   * asked to summarise nothing produces a plausible sentence about zero.
   */
  | {
      kind: "no_data";
      reason: NoDataReason;
      /** Computed here from coverage: "readings run from X to Y; you asked about Z". */
      explanation: string;
      sql: string;
      interpretation: string;
      table: ResultTable;
      provenance: Provenance;
      durationMs: number;
      retried: boolean;
    }
  | {
      kind: "answered";
      /** The model's reading of the rows. Labelled as such on screen. */
      answer: string;
      /** The model's one-sentence account of how it read the question. */
      interpretation: string;
      sql: string;
      table: ResultTable;
      provenance: Provenance;
      durationMs: number;
      /** The first plan was unusable and a second was requested. Said on screen. */
      retried: boolean;
    };

/** Every result that is saved as a turn of a chat: all of them but "not configured", which is a state of the server. */
export type SavedResult = Exclude<AnalyzeResult, { kind: "not_configured" }>;

/**
 * What the planner returns. Its SQL is not trusted - it is guarded, then run
 * on a role that cannot write. Its `timeRange` and `pointIds` are declarations
 * the platform verifies against the database where it can and labels where it
 * cannot; see `Provenance.scope`.
 */
export type Plan =
  | {
      kind: "query";
      sql: string;
      timeRange: TimeRange | null;
      pointIds: string[];
      /** The SQL narrows by `point_role`. Unclassified points are then outside it. */
      filtersByRole: boolean;
      interpretation: string;
    }
  | { kind: "clarify"; question: string; interpretation: string }
  | { kind: "cannot_answer"; reason: string }
  /**
   * Answer from the prior turn at `sourceTurn` (0-based, into the prior
   * turns as given to the planner) without running anything. The service
   * refuses an index outside what was sent, as an unusable plan.
   */
  | { kind: "from_prior"; sourceTurn: number; answer: string; interpretation: string };

/** Thrown by a planner when the model is unusable: refusal, no parse, transport. */
export class PlannerError extends Error {
  constructor(
    readonly code: "refused" | "unparseable" | "unavailable",
    message: string,
  ) {
    super(message);
    this.name = "PlannerError";
  }
}

/**
 * Whether any SQL for this result reached the database.
 *
 * `answered` and `no_data` carry the SQL that ran, so yes. `clarify` and
 * `not_configured` never got that far. `cannot_answer` is the one that has to
 * be looked at: its attempts may have stopped at the guard (not run) or been
 * refused by the database (run). One function, used by the audit row and by
 * the screen's label, so the two cannot disagree. Pure, and in this module
 * rather than service.ts because the screen imports it: service.ts pulls in
 * `pg`, which has no place in a browser bundle.
 */
export function databaseQueried(outcome: AnalyzeResult): boolean {
  switch (outcome.kind) {
    case "answered":
    case "no_data":
      return true;
    case "cannot_answer":
      return outcome.attempts.some((attempt) => attempt.ran);
    case "clarify":
    case "not_configured":
    case "from_prior":
      return false;
  }
}

/**
 * What an answered result says when the rows came back and the model could
 * not write a sentence about them (core.ts, step 9). ONE constant, here,
 * because two things must agree on it: core.ts writes it, and the screen
 * recognises it - an answer that says "read the table directly" opens its
 * evidence section, where the table is, instead of starting it closed
 * (analyze.tsx, 2026-12-10). It is also the text a saved chat holds for such
 * a turn, so a reopened chat is recognised the same way. In this module for
 * the reason `databaseQueried` is: the screen imports it.
 *
 * Changing the wording leaves turns saved under the old wording closed by
 * default. Add the old sentence to `isSummaryFallback` rather than lose them.
 */
export const SUMMARY_FALLBACK_ANSWER =
  "The rows below were retrieved, but no summary could be written for them. Read the table directly.";

/** True for the one answer whose text points at the rows table. */
export function isSummaryFallback(result: AnalyzeResult): boolean {
  return result.kind === "answered" && result.answer.trim() === SUMMARY_FALLBACK_ANSWER;
}
