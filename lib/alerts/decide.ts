import { HOUR_MS, REMINDER_EVERY_HOURS } from "./thresholds";

/**
 * What to send, if anything, for one alert on one pass (2026-12-09). Pure.
 *
 * An alert watches SUBJECTS - for the collector, the stations it connects to
 * directly; for the backup, the one subject "backup". `current` is the
 * subjects in trouble now; `open` is the subjects the last email said were in
 * trouble. From those two sets and the time of the last email:
 *
 *   raise    a subject is in trouble that the last email did not name. ONE
 *            email, listing everything in trouble now;
 *   recover  nothing new, and a subject the last email named is no longer in
 *            trouble. ONE email, naming what cleared and what is still open;
 *   remind   nothing changed, something is still open, and the last email was
 *            REMINDER_EVERY_HOURS ago or more. ONE email;
 *   none     everything else - including "still in trouble, told you an hour
 *            ago", which is the case that must stay quiet.
 *
 * So: once when a problem starts, once a day while it lasts, once when it
 * clears, and never more. A station that goes silent while another is
 * already open is a problem starting - a JACE that has been unreachable for a
 * week must not hide the collector's PC going to sleep until the next daily
 * reminder.
 */

export interface AlertState {
  /** The subjects the newest state-changing email left open. Empty: no problem is open. */
  open: string[];
  /** When that email was sent. Null when there has never been one. */
  lastNotifiedAt: Date | null;
}

export const NO_ALERT_STATE: AlertState = { open: [], lastNotifiedAt: null };

export type AlertDecision =
  | { kind: "raise"; started: string[]; cleared: string[]; open: string[] }
  | { kind: "recover"; cleared: string[]; open: string[] }
  | { kind: "remind"; open: string[] }
  | { kind: "none" };

export function decideAlert(input: {
  /** Subjects in trouble now. */
  current: readonly string[];
  /** Subjects the alert watches now. An open subject that is no longer watched is dropped without a word: a deleted station did not recover. */
  watched: readonly string[];
  state: AlertState;
  now: Date;
}): AlertDecision {
  const watched = new Set(input.watched);
  const current = [...new Set(input.current)];
  const open = input.state.open.filter((s) => watched.has(s));
  const openSet = new Set(open);
  const currentSet = new Set(current);

  const started = current.filter((s) => !openSet.has(s));
  const cleared = open.filter((s) => !currentSet.has(s));

  if (started.length > 0) return { kind: "raise", started, cleared, open: current };
  if (cleared.length > 0) return { kind: "recover", cleared, open: current };
  if (current.length > 0) {
    const last = input.state.lastNotifiedAt;
    if (last === null || input.now.getTime() - last.getTime() >= REMINDER_EVERY_HOURS * HOUR_MS) {
      return { kind: "remind", open: current };
    }
  }
  return { kind: "none" };
}
