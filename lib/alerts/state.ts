import { writeAuditEvent, type AuditAction } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { NO_ALERT_STATE, type AlertState } from "./decide";
import { isAlertKind, type AlertKind } from "./kinds";
import { BAS_MODULE_KEY } from "./recipients";
import { MINUTE_MS, TEST_REQUEST_VALID_MINUTES } from "./thresholds";

/**
 * Where "already sent" lives: the audit log, and nowhere else (2026-12-09).
 *
 * Every alert email is one audit row (`alert.raised`, `alert.reminded`,
 * `alert.recovered`), written only after the mail service accepted at least
 * one recipient's message. The NEWEST of those rows for an alert is its
 * state: `metadata.open` is what that email said was in trouble, and the
 * row's own time is when somebody was last told. No table was added - an
 * alert's memory and its audit trail are the same rows, so they cannot
 * disagree, and reading the log reads the state.
 *
 * What follows from keeping it there:
 *
 *   - nothing is recorded for an email that did not go. With sending
 *     disabled, with no recipient, or with every send refused, no row is
 *     written, the alert is still "not yet told", and the next pass tries
 *     again - so opening the send gate during a problem sends the first
 *     email on the next pass rather than never;
 *   - audit_events is append-only and nothing here updates or deletes a row;
 *   - a TEST alert uses two other actions (`alert.test_requested`,
 *     `alert.test_sent`) that readAlertState never selects, so a test cannot
 *     open, close or silence a real alert.
 */

export const ALERT_STATE_ACTIONS = ["alert.raised", "alert.reminded", "alert.recovered"] as const satisfies readonly AuditAction[];
export type AlertStateAction = (typeof ALERT_STATE_ACTIONS)[number];

const moduleKeyFor = (kind: AlertKind): string | null => (kind === "collector_silent" ? BAS_MODULE_KEY : null);

const stringArray = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

export async function readAlertState(kind: AlertKind): Promise<AlertState> {
  const row = await prisma.auditEvent.findFirst({
    where: { action: { in: [...ALERT_STATE_ACTIONS] }, metadata: { path: ["alert"], equals: kind } },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    select: { occurredAt: true, metadata: true },
  });
  if (row === null) return NO_ALERT_STATE;
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  return { open: stringArray(meta.open), lastNotifiedAt: row.occurredAt };
}

export interface AlertSentRecord {
  kind: AlertKind;
  action: AlertStateAction;
  at: Date;
  /** What is in trouble after this email: the next pass's `open`. */
  open: string[];
  started: string[];
  cleared: string[];
  /** Employee ids whose message the mail service accepted. */
  accepted: string[];
  /** How many recipients' messages were refused or failed. */
  failed: number;
  /** What the email said, in data: the stations, or the dump. Never an address, never a secret. */
  detail: Record<string, unknown>;
}

export async function recordAlertSent(record: AlertSentRecord): Promise<void> {
  await writeAuditEvent(prisma, {
    action: record.action,
    actorEmployeeId: null,
    moduleKey: moduleKeyFor(record.kind),
    occurredAt: record.at,
    metadata: {
      alert: record.kind,
      open: record.open,
      started: record.started,
      cleared: record.cleared,
      recipients: record.accepted.length,
      failed: record.failed,
      recipientEmployeeIds: record.accepted,
      ...record.detail,
    },
  });
}

// ---------------------------------------------------------------------------
// Test alerts
// ---------------------------------------------------------------------------

export interface TestRequest {
  requestId: string;
  kind: AlertKind;
  requestedAt: Date;
  requestedById: string | null;
}

const windowStart = (now: Date) => new Date(now.getTime() - TEST_REQUEST_VALID_MINUTES * MINUTE_MS);

/** Test requests from the last hour that no `alert.test_sent` row has answered, oldest first. */
export async function pendingTestRequests(now: Date): Promise<TestRequest[]> {
  const since = windowStart(now);
  const [requested, sent] = await Promise.all([
    prisma.auditEvent.findMany({
      where: { action: "alert.test_requested", occurredAt: { gt: since } },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
      select: { id: true, occurredAt: true, actorEmployeeId: true, metadata: true },
    }),
    prisma.auditEvent.findMany({
      where: { action: "alert.test_sent", occurredAt: { gt: since } },
      select: { metadata: true },
    }),
  ]);
  const answered = new Set(sent.flatMap((row) => stringArray(((row.metadata ?? {}) as Record<string, unknown>).requestIds)));
  const out: TestRequest[] = [];
  for (const row of requested) {
    if (answered.has(row.id)) continue;
    const kind = ((row.metadata ?? {}) as Record<string, unknown>).alert;
    if (!isAlertKind(kind)) continue;
    out.push({ requestId: row.id, kind, requestedAt: row.occurredAt, requestedById: row.actorEmployeeId });
  }
  return out;
}

export type TestRequestResult = { ok: true; requestedAt: Date } | { ok: false; code: "already_pending"; requestedAt: Date };

/**
 * A platform admin asks for a test alert. This WRITES ONE AUDIT ROW and
 * sends nothing: the web app never imports the mail sender, and the
 * scheduler's next pass sends the test and answers the row. One test per
 * alert may wait at a time, so pressing the button ten times is one email.
 */
export async function requestTestAlert(kind: AlertKind, actorEmployeeId: string, now: Date = new Date()): Promise<TestRequestResult> {
  const waiting = (await pendingTestRequests(now)).find((r) => r.kind === kind);
  if (waiting !== undefined) return { ok: false, code: "already_pending", requestedAt: waiting.requestedAt };
  await writeAuditEvent(prisma, {
    action: "alert.test_requested",
    actorEmployeeId,
    moduleKey: moduleKeyFor(kind),
    occurredAt: now,
    metadata: { alert: kind },
  });
  return { ok: true, requestedAt: now };
}

export async function recordTestSent(input: {
  kind: AlertKind;
  at: Date;
  requestIds: string[];
  accepted: string[];
  failed: number;
}): Promise<void> {
  await writeAuditEvent(prisma, {
    action: "alert.test_sent",
    actorEmployeeId: null,
    moduleKey: moduleKeyFor(input.kind),
    occurredAt: input.at,
    metadata: {
      alert: input.kind,
      requestIds: input.requestIds,
      recipients: input.accepted.length,
      failed: input.failed,
      recipientEmployeeIds: input.accepted,
    },
  });
}

/** For Admin -> Alerts: what each alert last said, and when. Read-only. */
export async function describeAlertState(kind: AlertKind): Promise<{ open: number; lastNotifiedAt: Date | null; lastAction: AlertStateAction | null }> {
  const row = await prisma.auditEvent.findFirst({
    where: { action: { in: [...ALERT_STATE_ACTIONS] }, metadata: { path: ["alert"], equals: kind } },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    select: { occurredAt: true, action: true, metadata: true },
  });
  if (row === null) return { open: 0, lastNotifiedAt: null, lastAction: null };
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  return { open: stringArray(meta.open).length, lastNotifiedAt: row.occurredAt, lastAction: row.action as AlertStateAction };
}
