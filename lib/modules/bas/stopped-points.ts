/**
 * Histories that have stopped at the station: the rules (2026-12-07).
 *
 * No database here. lib/modules/bas/auto-hide-stopped.ts reads the facts and
 * writes what this file decides; lib/modules/bas/shown-risk.ts turns the mark
 * it leaves into the status the screens show.
 *
 * WHAT IT IS FOR. Read from production on 7 December 2026: thirteen points on
 * CEI_AHU_7 and CEI_AHU_8 had their newest reading on 5-8 January. The
 * collector reads their station every fifteen minutes, the station answers
 * for each history, and it has nothing newer - the trend was stopped on the
 * station eleven months ago. Each has a measured roll horizon of 24.9 hours
 * to 3.7 days, so the health view calls every one `data_lost`, they stood in
 * "points at risk" for a loss that is not happening, and three of them carry
 * roles the reports read from a value frozen in January. Six more list a
 * history that holds zero records.
 *
 * THE DEFINITION. A point is STOPPED AT THE STATION when ALL of these hold:
 *
 *   a. It has at least one reading, and its newest reading is more than
 *      STOPPED_MIN_SILENCE_DAYS old.
 *   b. It has a MEASURED roll horizon - a full buffer has been seen, the
 *      view's `horizon_state = 'measured'` - and the silence is at least
 *      STOPPED_HORIZON_MULTIPLE times that horizon. "Not full yet" and
 *      "unknown" never qualify. This is what keeps a quiet alarm point
 *      visible: an alarm that last changed in January has one record, has
 *      never filled a buffer, and is not stopped - it is an alarm that has not
 *      gone off.
 *   c. The station is answering FOR THIS POINT, by what the collector records:
 *        - on the point's checkpoint, the last attempt succeeded
 *          (`last_status = 'ok'`) inside STATION_ANSWER_WINDOW_HOURS. The
 *          collector's first step for every point is a GET of the history
 *          object itself; a history the station no longer lists fails that
 *          GET and the status is `error`;
 *        - the answer was recorded in the same window
 *          (`completeness_checked_at`, with a `station_count`);
 *        - the station's own newest record for the history (`station_end`) is
 *          not newer than the newest reading held - it has nothing we lack;
 *        - the station's most recent finished pass, inside the window, ended
 *          `ok` or `partial` (PASS_STATUSES_THAT_COLLECTED). Nothing on a
 *          station whose passes are failing, or that has not been reached
 *          today, qualifies - silence there is the collector's, not the
 *          history's.
 *   d. No person has decided the point's visibility (`hidden_source` is not
 *      'manual'). A person's Show after an automatic hide, or a person's Hide,
 *      is never overruled - exactly as for duplicate copies.
 *
 * EMPTY AT THE STATION is the same finding for a history that never had a
 * record: no reading ever, first listed more than EMPTY_MIN_LISTED_DAYS ago
 * (`first_seen_at`), and (c) with the station reporting a count of zero in
 * place of "nothing newer". (b) cannot apply: a buffer that never held a
 * record has no horizon.
 *
 * WHAT IS NOT STOPPED, each for its own reason:
 *
 *   - a sensor reporting one value for ever. It still writes records, so (a)
 *     fails; the stuck-value check owns it;
 *   - an alarm or status point that has not changed and has no measured
 *     horizon. (b) fails;
 *   - anything on a station whose passes fail. (c) fails;
 *   - a point silent for ten days. (a) fails, and Data Health reports it
 *     exactly as before.
 *
 * RETURN. A point this pass hid is shown again when a reading newer than the
 * one it was hidden on arrives (stopped), or its first reading arrives
 * (empty). Nothing else shows it: a station that goes offline for a day does
 * not un-hide its stopped points, because (c) is evidence for hiding, not a
 * condition of staying hidden.
 */

import type { HiddenSource } from "./types";

// ---------------------------------------------------------------------------
// The numbers. All of them, here and nowhere else.
// ---------------------------------------------------------------------------

/**
 * How old the newest reading must be: more than 30 days.
 *
 * Why 30: a point silent for less than this is a live finding - Data Health
 * reports it as offline or stale, and a person may be about to fix it - and
 * hiding it would take a real fault out of the weekly report. A month is
 * longer than any outage this platform has recorded (the longest collector
 * outage was thirteen days, 6-19 November 2026) and longer than a holiday
 * shutdown, so a seasonal or paused trend is not swept up on its first quiet
 * fortnight. The thirteen production points were 333 to 336 days silent.
 */
export const STOPPED_MIN_SILENCE_DAYS = 30;

/**
 * How many measured roll horizons the silence must span: at least 20.
 *
 * Why a multiple at all: the horizon is how long the history takes to fill
 * when it is recording, so it is the point's own measure of how busy it is.
 * A history that used to fill in a day and has written nothing for twenty
 * days running is not quiet, it is off. Why 20: a change-of-value point's
 * measured horizon is its SHORTEST full-buffer span (the busiest it has ever
 * been), and a quiet season can stretch its real pace many times over - an
 * office unit that cycled every two hours in a heat wave may sit ten times
 * longer in spring. Twenty leaves room for that and is still far below the
 * production cases, which were 158 to 323 horizons silent.
 */
export const STOPPED_HORIZON_MULTIPLE = 20;

/**
 * How recent the station's answer must be: inside 24 hours.
 *
 * Why 24: the collector polls every fifteen minutes, so a healthy station
 * answers 96 times in the window; one answer is required. A full day rides
 * through an evening's network trouble without making the evidence stale
 * enough to hide a point on.
 */
export const STATION_ANSWER_WINDOW_HOURS = 24;

/**
 * How long the station must have listed an empty history: more than 30 days.
 *
 * Why 30: a history created last week and not yet enabled is somebody's work
 * in progress. `first_seen_at` is when the platform first saw the station
 * list it, which is the only record of how long it has existed.
 */
export const EMPTY_MIN_LISTED_DAYS = 30;

/**
 * The run statuses that mean the station was reached and collected: the
 * collector's own two (`_pass_status` in phb-bas). `partial` is "something was
 * collected and something else faulted or was degraded" - the station
 * answered - and the per-point status then says whether it answered for THIS
 * point. `failed` and `awaiting` are not here.
 */
export const PASS_STATUSES_THAT_COLLECTED: readonly string[] = ["ok", "partial"];

// ---------------------------------------------------------------------------
// The reasons
// ---------------------------------------------------------------------------

/** `bas_points.hidden_reason` for the two findings. Closed by the CHECK. */
export const STOPPED_AT_STATION = "stopped_at_station";
export const EMPTY_AT_STATION = "empty_at_station";

export type StoppedReason = typeof STOPPED_AT_STATION | typeof EMPTY_AT_STATION;

export const STOPPED_REASONS: readonly StoppedReason[] = [STOPPED_AT_STATION, EMPTY_AT_STATION];

export function isStoppedReason(value: string | null | undefined): value is StoppedReason {
  return value === STOPPED_AT_STATION || value === EMPTY_AT_STATION;
}

// ---------------------------------------------------------------------------
// The facts
// ---------------------------------------------------------------------------

/** The station's most recent finished collector pass. */
export interface StationPass {
  finishedAt: Date;
  status: string;
}

/** Everything the definition reads about one point. */
export interface StoppedFacts {
  pointId: string;
  /** `is_active`: the collector fetches it. */
  collected: boolean;
  visible: boolean;
  hiddenSource: HiddenSource | null;
  /** Whatever reason the row carries - a duplicate copy's included. */
  hiddenReason: string | null;
  /** The checkpoint's newest record; null when the point has never had one. */
  newestReadingAt: Date | null;
  /**
   * The checkpoint's newest record is later than `stopped_since`. Compared in
   * SQL, where both are microseconds; a JavaScript Date would round them.
   */
  newerThanMarked: boolean;
  /** When the platform first saw the station list this history. */
  firstSeenAt: Date;
  /** The health view's `horizon_state`. */
  horizonState: string | null;
  /** The health view's `measured_horizon_s`. */
  measuredHorizonS: number | null;
  /** The checkpoint: the collector's last attempt at this point. */
  lastStatus: string | null;
  lastRunAt: Date | null;
  /** `completeness_checked_at`: when the station's count was last recorded. */
  checkedAt: Date | null;
  stationCount: number | null;
  /**
   * The station's newest record for this history is not newer than the newest
   * reading held (`station_end <= last_record_ts`). Compared in SQL.
   */
  stationHasNothingNewer: boolean;
  /** The station's most recent finished pass, or null when none is on record. */
  stationPass: StationPass | null;
}

/** Why a point is not stopped; the first condition that fails, in the definition's order. */
export type NotStoppedWhy =
  | "not_collected"
  | "a_person_decided"
  | "has_recent_reading"
  | "no_measured_horizon"
  | "silence_under_multiple"
  | "listed_too_recently"
  | "point_not_answered"
  | "station_holds_newer"
  | "station_holds_records"
  | "station_pass_missing_or_failing";

export type StoppedVerdict =
  | { kind: "stopped"; since: Date; silentDays: number; horizonMultiple: number }
  | { kind: "empty"; listedDays: number }
  | { kind: "none"; why: NotStoppedWhy };

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const within = (at: Date | null, now: Date, ms: number): boolean =>
  at !== null && now.getTime() - at.getTime() <= ms;

/** (c), the part that is the same for both findings. Null when it holds. */
function answerMissing(f: StoppedFacts, now: Date): NotStoppedWhy | null {
  const window = STATION_ANSWER_WINDOW_HOURS * HOUR_MS;
  if (f.lastStatus !== "ok" || !within(f.lastRunAt, now, window)) return "point_not_answered";
  if (f.stationCount === null || !within(f.checkedAt, now, window)) return "point_not_answered";
  if (
    f.stationPass === null ||
    !PASS_STATUSES_THAT_COLLECTED.includes(f.stationPass.status) ||
    !within(f.stationPass.finishedAt, now, window)
  ) {
    return "station_pass_missing_or_failing";
  }
  return null;
}

/**
 * The definition, for one point. Says nothing about whether the point is
 * already hidden - that is the plan's business.
 */
export function judgeStopped(f: StoppedFacts, now: Date): StoppedVerdict {
  if (!f.collected) return { kind: "none", why: "not_collected" };
  // (d)
  if (f.hiddenSource === "manual") return { kind: "none", why: "a_person_decided" };

  if (f.newestReadingAt === null) {
    // Empty at the station.
    const listedMs = now.getTime() - f.firstSeenAt.getTime();
    if (listedMs <= EMPTY_MIN_LISTED_DAYS * DAY_MS) return { kind: "none", why: "listed_too_recently" };
    const missing = answerMissing(f, now);
    if (missing !== null) return { kind: "none", why: missing };
    if (f.stationCount !== 0) return { kind: "none", why: "station_holds_records" };
    return { kind: "empty", listedDays: listedMs / DAY_MS };
  }

  // (a)
  const silentMs = now.getTime() - f.newestReadingAt.getTime();
  if (silentMs <= STOPPED_MIN_SILENCE_DAYS * DAY_MS) return { kind: "none", why: "has_recent_reading" };
  // (b)
  if (f.horizonState !== "measured" || f.measuredHorizonS === null || f.measuredHorizonS <= 0) {
    return { kind: "none", why: "no_measured_horizon" };
  }
  const horizonMultiple = silentMs / 1000 / f.measuredHorizonS;
  if (horizonMultiple < STOPPED_HORIZON_MULTIPLE) return { kind: "none", why: "silence_under_multiple" };
  // (c)
  const missing = answerMissing(f, now);
  if (missing !== null) return { kind: "none", why: missing };
  if (!f.stationHasNothingNewer) return { kind: "none", why: "station_holds_newer" };

  return { kind: "stopped", since: f.newestReadingAt, silentDays: silentMs / DAY_MS, horizonMultiple };
}

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

export type StoppedAction =
  | { kind: "hide"; pointId: string; reason: StoppedReason; verdict: StoppedVerdict & { kind: "stopped" | "empty" } }
  | { kind: "show"; pointId: string; previousReason: StoppedReason };

/** The platform hid it as stopped or empty, and may undo that. */
export const isAutoStopped = (f: Pick<StoppedFacts, "visible" | "hiddenSource" | "hiddenReason">): boolean =>
  !f.visible && f.hiddenSource === "auto" && isStoppedReason(f.hiddenReason);

/**
 * What to change. Each point is in at most one action.
 *
 *   - A point hidden as stopped whose newest reading is later than the one it
 *     was hidden on, or one hidden as empty that now has a reading, is shown.
 *   - A shown, collected point no person has decided, that the definition
 *     calls stopped or empty, is hidden with that reason.
 *   - Everything else is left exactly as it is: a point a person hid or
 *     showed, a point already hidden for any reason, a point not collected.
 */
export function planStoppedActions(facts: readonly StoppedFacts[], now: Date): StoppedAction[] {
  const actions: StoppedAction[] = [];
  for (const f of facts) {
    if (isAutoStopped(f)) {
      const reason = f.hiddenReason as StoppedReason;
      const returned = reason === STOPPED_AT_STATION ? f.newerThanMarked : f.newestReadingAt !== null;
      if (returned) actions.push({ kind: "show", pointId: f.pointId, previousReason: reason });
      continue;
    }
    if (!f.visible) continue;
    const verdict = judgeStopped(f, now);
    if (verdict.kind === "none") continue;
    actions.push({
      kind: "hide",
      pointId: f.pointId,
      reason: verdict.kind === "stopped" ? STOPPED_AT_STATION : EMPTY_AT_STATION,
      verdict,
    });
  }
  return actions;
}
