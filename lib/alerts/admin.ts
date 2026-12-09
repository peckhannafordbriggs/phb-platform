import { ALERT_AUDIENCE, ALERT_KINDS, ALERT_LABELS, type AlertKind } from "./kinds";
import { alertRecipientCount } from "./recipients";
import { describeAlertState, pendingTestRequests } from "./state";

/**
 * What Admin -> Alerts shows (2026-12-09): for each alert, who would receive
 * it today as a COUNT, what its last email said, and whether a test is
 * waiting for the scheduler. Read-only, and never an address: the page is
 * for proving an alert arrives, not for listing people.
 *
 * It cannot say whether the scheduler job has alerts switched on or the send
 * gate open - those are that job's settings, in another container - so it
 * does not pretend to; the job's own log says, on every pass.
 */

export interface AlertAdminRow {
  kind: AlertKind;
  label: string;
  audience: string;
  recipients: number;
  /** How many subjects the last email left open: silent stations, or 1 for a missing backup. */
  open: number;
  lastAction: "alert.raised" | "alert.reminded" | "alert.recovered" | null;
  lastNotifiedAt: string | null;
  /** When a test was asked for that the scheduler has not sent yet. */
  testWaitingSince: string | null;
}

export async function getAlertAdminRows(now: Date = new Date()): Promise<AlertAdminRow[]> {
  const pending = await pendingTestRequests(now);
  return Promise.all(
    ALERT_KINDS.map(async (kind) => {
      const [recipients, state] = await Promise.all([alertRecipientCount(kind), describeAlertState(kind)]);
      const waiting = pending.find((r) => r.kind === kind);
      return {
        kind,
        label: ALERT_LABELS[kind],
        audience: ALERT_AUDIENCE[kind],
        recipients,
        open: state.open,
        lastAction: state.lastAction,
        lastNotifiedAt: state.lastNotifiedAt === null ? null : state.lastNotifiedAt.toISOString(),
        testWaitingSince: waiting === undefined ? null : waiting.requestedAt.toISOString(),
      };
    }),
  );
}
