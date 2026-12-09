import { logger } from "@/lib/logger";
import { judgeBackup, type BackupStore, type BackupVerdict } from "./backup";
import { readDirectStationPasses, silentStations, type StationPass } from "./collector";
import { decideAlert, type AlertDecision } from "./decide";
import type { AlertEnv } from "./env";
import { ALERT_KINDS, ALERT_LABELS, type AlertKind } from "./kinds";
import { buildBackupEmail, buildCollectorEmail, buildTestEmail, type AlertEmail, type AlertEmailKind } from "./message";
import { alertRecipients, type AlertRecipient } from "./recipients";
import { pendingTestRequests, readAlertState, recordAlertSent, recordTestSent, type AlertStateAction } from "./state";

/**
 * The alert step of the scheduler job (2026-12-09): two checks, at most one
 * email each per pass, and any test alert an admin asked for.
 *
 * WHY HERE. The collector runs on the office PC, and the PC is the thing
 * that fails - asleep for 47.6 hours from 1 to 3 December 2026 - so nothing
 * on the PC can be what notices. The scheduler job already runs in Azure
 * every fifteen minutes, already reaches the database, and already runs as
 * the identity that may read the backup container. So the checks are a step
 * of it: no new job, no new Azure resource, no new role.
 *
 * THE LIMIT, said plainly. If the scheduler job itself stops, neither alert
 * fires: a watchman who is asleep reports nothing. What covers that is
 * outside this code - the Phase 13 "job silent" rule on the scheduler job,
 * which is Azure Monitor's and emails on its own
 * (WHY-ITS-BUILT-THIS-WAY.md, the alerts section).
 *
 * THE ONE PROMISE THIS FILE MAKES TO ITS CALLER: runAlertPass NEVER THROWS.
 * The scheduler's real work - queueing reports, retention, assignment - must
 * not stop because the storage service refused a listing or Graph refused a
 * send. Every stage is caught, logged, and reported in the result; the pass
 * carries on with the next alert.
 *
 * NOTHING IS RECORDED FOR AN EMAIL THAT DID NOT GO (state.ts). With sending
 * disabled, with no recipient, or with every send refused, the alert stays
 * "not yet told" and the next pass tries again.
 *
 * No address is logged, only counts; no secret is in a log line or an email.
 */

/** The part of the report mailer this needs. Structural, so this file never imports the sender - only the job script does. */
export interface AlertMailer {
  readonly allowSend: boolean;
  send(mail: { to: string; subject: string; html: string; attachment: null; deliveryId: string }): Promise<{ requestId: string | null }>;
}

export interface AlertPassOptions {
  now: Date;
  env: AlertEnv;
  /** Null: no sender at all in this process. Everything is checked and logged, nothing is sent. */
  mailer: AlertMailer | null;
  platformUrl: string | null;
  /** Null: the backup is not deployed here, or its location is not configured. The backup check is skipped. */
  backupStore: BackupStore | null;
}

export type AlertOutcome =
  /** Nothing to say this pass. */
  | "quiet"
  | "sent"
  | "no_recipients"
  | "send_disabled"
  | "send_failed"
  | "check_failed"
  | "skipped";

export interface AlertResult {
  kind: AlertKind;
  outcome: AlertOutcome;
  /** What the pass would say or said: raise, remind, recover. Null when quiet, skipped or failed. */
  decision: AlertEmailKind | null;
  accepted: number;
  failed: number;
  /** One plain line for the job log. */
  line: string;
}

export interface TestAlertResult {
  kind: AlertKind;
  outcome: "sent" | "no_recipients" | "send_disabled" | "send_failed";
  accepted: number;
  failed: number;
  line: string;
}

export interface AlertPassResult {
  enabled: boolean;
  alerts: AlertResult[];
  tests: TestAlertResult[];
  /** Stages that threw. Logged already; here so the caller can print them. Never rethrown. */
  errors: string[];
}

/** An error's words with anything shaped like an address removed: a refused recipient's address is in the mailer's message. */
function safeMessage(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.replace(/[^\s@<>"']+@[^\s@<>"']+/g, "<address>").replace(/\s+/g, " ").slice(0, 400);
}

interface SendTally {
  accepted: string[];
  failed: number;
  firstError: string | null;
}

async function sendToAll(mailer: AlertMailer, recipients: readonly AlertRecipient[], email: AlertEmail, deliveryId: string): Promise<SendTally> {
  const tally: SendTally = { accepted: [], failed: 0, firstError: null };
  // One message per recipient, never a list: the report sender's own rule.
  for (const recipient of recipients) {
    try {
      await mailer.send({ to: recipient.email, subject: email.subject, html: email.html, attachment: null, deliveryId });
      tally.accepted.push(recipient.employeeId);
    } catch (error) {
      tally.failed += 1;
      tally.firstError ??= safeMessage(error);
    }
  }
  return tally;
}

const ACTION_FOR: Record<AlertEmailKind, AlertStateAction> = { raise: "alert.raised", remind: "alert.reminded", recover: "alert.recovered" };

interface Evaluation {
  watched: string[];
  current: string[];
  /** For the log line when nothing is sent. */
  summary: string;
  build(decision: Exclude<AlertDecision, { kind: "none" }>): AlertEmail;
  detail(decision: Exclude<AlertDecision, { kind: "none" }>): Record<string, unknown>;
}

async function evaluateCollector(options: AlertPassOptions): Promise<Evaluation> {
  const stations = await readDirectStationPasses();
  const silent = silentStations(stations, options.now);
  const byId = new Map(stations.map((s) => [s.stationId, s]));
  const pick = (ids: readonly string[]) => ids.map((id) => byId.get(id)).filter((s): s is StationPass => s !== undefined);
  return {
    watched: stations.map((s) => s.stationId),
    current: silent.map((s) => s.stationId),
    summary: `${stations.length} station(s) connected to directly, ${silent.length} silent`,
    build: (decision) =>
      buildCollectorEmail({
        mode: decision.kind,
        now: options.now,
        silent,
        startedIds: decision.kind === "raise" ? decision.started : [],
        cleared: decision.kind === "remind" ? [] : pick(decision.cleared),
        platformUrl: options.platformUrl,
      }),
    detail: () => ({
      stations: silent.map((s) => ({
        stationId: s.stationId,
        stationName: s.stationName,
        buildingName: s.buildingName,
        lastSuccessAt: s.lastSuccessAt === null ? null : s.lastSuccessAt.toISOString(),
      })),
    }),
  };
}

const BACKUP_SUBJECT = "backup";

async function evaluateBackup(options: AlertPassOptions, store: BackupStore, minBytes: number): Promise<Evaluation> {
  const dumps = await store.listDumps();
  const verdict: BackupVerdict = judgeBackup(dumps, options.now, minBytes);
  return {
    watched: [BACKUP_SUBJECT],
    current: verdict.missing ? [BACKUP_SUBJECT] : [],
    summary: verdict.missing
      ? `${dumps.length} dump(s) in the container, the backup is missing (${verdict.reason})`
      : `${dumps.length} dump(s) in the container, the newest is ${verdict.newest.bytes} bytes written ${verdict.newest.lastModified.toISOString()}`,
    build: (decision) => buildBackupEmail({ mode: decision.kind, now: options.now, verdict, minBytes, platformUrl: options.platformUrl }),
    detail: () => ({
      reason: verdict.missing ? verdict.reason : null,
      newest:
        verdict.newest === null
          ? null
          : { name: verdict.newest.name, lastModified: verdict.newest.lastModified.toISOString(), bytes: verdict.newest.bytes },
      minBytes,
    }),
  };
}

async function runOne(kind: AlertKind, options: AlertPassOptions, evaluate: () => Promise<Evaluation>, errors: string[]): Promise<AlertResult> {
  const label = ALERT_LABELS[kind];
  const base = { kind, accepted: 0, failed: 0 };
  try {
    const evaluation = await evaluate();
    const state = await readAlertState(kind);
    const decision = decideAlert({ current: evaluation.current, watched: evaluation.watched, state, now: options.now });
    if (decision.kind === "none") {
      return { ...base, outcome: "quiet", decision: null, line: `${label}: ${evaluation.summary}; nothing to send` };
    }

    const recipients = await alertRecipients(kind);
    if (recipients.length === 0) {
      logger.warn("alerts.no_recipients", { outcome: decision.kind, reason: `${label}: ${evaluation.summary}; there is nobody to tell`, count: 0 });
      return {
        ...base,
        outcome: "no_recipients",
        decision: decision.kind,
        line: `${label}: ${evaluation.summary}; a ${decision.kind} email is due and NOBODY HOLDS THE RIGHT that receives it, so nothing was sent`,
      };
    }
    if (options.mailer === null || !options.mailer.allowSend) {
      logger.warn("alerts.not_sent", { outcome: decision.kind, reason: `${label}: ${evaluation.summary}; sending is disabled here`, count: recipients.length });
      return {
        ...base,
        outcome: "send_disabled",
        decision: decision.kind,
        line: `${label}: ${evaluation.summary}; a ${decision.kind} email is due for ${recipients.length} recipient(s) and SENDING IS DISABLED here (BAS_REPORTS_ALLOW_SEND), so nothing was sent`,
      };
    }

    const email = evaluation.build(decision);
    const tally = await sendToAll(options.mailer, recipients, email, `alert:${kind}:${decision.kind}:${options.now.toISOString()}`);
    if (tally.accepted.length === 0) {
      logger.error("alerts.send_failed", { outcome: decision.kind, reason: `${label}: every send failed - ${tally.firstError ?? "no reason given"}`, count: tally.failed });
      return {
        ...base,
        failed: tally.failed,
        outcome: "send_failed",
        decision: decision.kind,
        line: `${label}: ${evaluation.summary}; a ${decision.kind} email is due and every one of ${tally.failed} send(s) failed (${tally.firstError ?? "no reason given"}); the next pass tries again`,
      };
    }

    await recordAlertSent({
      kind,
      action: ACTION_FOR[decision.kind],
      at: options.now,
      open: decision.open,
      started: decision.kind === "raise" ? decision.started : [],
      cleared: decision.kind === "remind" ? [] : decision.cleared,
      accepted: tally.accepted,
      failed: tally.failed,
      detail: evaluation.detail(decision),
    });
    logger.info("alerts.sent", { outcome: decision.kind, reason: `${label}: ${evaluation.summary}`, count: tally.accepted.length });
    return {
      ...base,
      accepted: tally.accepted.length,
      failed: tally.failed,
      outcome: "sent",
      decision: decision.kind,
      line: `${label}: ${evaluation.summary}; sent a ${decision.kind} email to ${tally.accepted.length} recipient(s)${tally.failed > 0 ? `, ${tally.failed} failed (${tally.firstError ?? "no reason given"})` : ""}`,
    };
  } catch (error) {
    const message = safeMessage(error);
    errors.push(`${label}: ${message}`);
    logger.error("alerts.check_failed", { outcome: "check_failed", reason: `${label}: ${message}` });
    return { ...base, outcome: "check_failed", decision: null, line: `${label}: the check failed and the pass carried on - ${message}` };
  }
}

async function runTests(options: AlertPassOptions, errors: string[]): Promise<TestAlertResult[]> {
  const results: TestAlertResult[] = [];
  let pending: Awaited<ReturnType<typeof pendingTestRequests>>;
  try {
    pending = await pendingTestRequests(options.now);
  } catch (error) {
    const message = safeMessage(error);
    errors.push(`Test alerts: ${message}`);
    logger.error("alerts.check_failed", { outcome: "check_failed", reason: `test alerts: ${message}` });
    return results;
  }
  for (const kind of ALERT_KINDS) {
    const requests = pending.filter((r) => r.kind === kind);
    if (requests.length === 0) continue;
    const label = `Test alert (${ALERT_LABELS[kind]})`;
    try {
      const recipients = await alertRecipients(kind);
      if (recipients.length === 0) {
        logger.warn("alerts.no_recipients", { outcome: "test", reason: `${label}: there is nobody to tell`, count: 0 });
        results.push({ kind, outcome: "no_recipients", accepted: 0, failed: 0, line: `${label}: asked for, and nobody holds the right that receives it, so nothing was sent` });
        continue;
      }
      if (options.mailer === null || !options.mailer.allowSend) {
        logger.warn("alerts.not_sent", { outcome: "test", reason: `${label}: sending is disabled here`, count: recipients.length });
        results.push({ kind, outcome: "send_disabled", accepted: 0, failed: 0, line: `${label}: asked for, and SENDING IS DISABLED here (BAS_REPORTS_ALLOW_SEND), so nothing was sent` });
        continue;
      }
      const email = buildTestEmail(kind, options.now, options.platformUrl);
      const tally = await sendToAll(options.mailer, recipients, email, `alert-test:${kind}:${options.now.toISOString()}`);
      if (tally.accepted.length === 0) {
        logger.error("alerts.send_failed", { outcome: "test", reason: `${label}: every send failed - ${tally.firstError ?? "no reason given"}`, count: tally.failed });
        results.push({ kind, outcome: "send_failed", accepted: 0, failed: tally.failed, line: `${label}: every one of ${tally.failed} send(s) failed (${tally.firstError ?? "no reason given"}); the next pass tries again` });
        continue;
      }
      await recordTestSent({ kind, at: options.now, requestIds: requests.map((r) => r.requestId), accepted: tally.accepted, failed: tally.failed });
      logger.info("alerts.sent", { outcome: "test", reason: label, count: tally.accepted.length });
      results.push({
        kind,
        outcome: "sent",
        accepted: tally.accepted.length,
        failed: tally.failed,
        line: `${label}: sent to ${tally.accepted.length} recipient(s)${tally.failed > 0 ? `, ${tally.failed} failed (${tally.firstError ?? "no reason given"})` : ""}`,
      });
    } catch (error) {
      const message = safeMessage(error);
      errors.push(`${label}: ${message}`);
      logger.error("alerts.check_failed", { outcome: "check_failed", reason: `${label}: ${message}` });
    }
  }
  return results;
}

export async function runAlertPass(options: AlertPassOptions): Promise<AlertPassResult> {
  const errors: string[] = [];
  if (!options.env.enabled) return { enabled: false, alerts: [], tests: [], errors };
  try {
    const alerts: AlertResult[] = [];
    alerts.push(await runOne("collector_silent", options, () => evaluateCollector(options), errors));
    const backup = options.env.backup;
    if (backup === null || options.backupStore === null) {
      alerts.push({
        kind: "backup_missing",
        outcome: "skipped",
        decision: null,
        accepted: 0,
        failed: 0,
        line: `${ALERT_LABELS.backup_missing}: not checked - the backup container is not configured here (BACKUP_BLOB_ENDPOINT and BACKUP_CONTAINER)`,
      });
    } else {
      const store = options.backupStore;
      alerts.push(await runOne("backup_missing", options, () => evaluateBackup(options, store, backup.minBytes), errors));
    }
    const tests = await runTests(options, errors);
    return { enabled: true, alerts, tests, errors };
  } catch (error) {
    // Unreachable by construction - every stage above catches its own - and
    // here anyway, because the promise is that this never throws.
    const message = safeMessage(error);
    errors.push(message);
    logger.error("alerts.check_failed", { outcome: "check_failed", reason: message });
    return { enabled: true, alerts: [], tests: [], errors };
  }
}
