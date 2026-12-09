import "./load-env";
import { prisma } from "../lib/db";
import { readSchedulerJobEnv } from "../lib/modules/bas/reports/job-env";
import { abandonedCount, runSchedulerPass } from "../lib/modules/bas/reports/scheduler";
import { runRetentionPass } from "../lib/modules/bas/reports/run-deletion";
import { runAutoAssignPass } from "../lib/modules/bas/auto-assign";
import { refreshMeasuredIntervals } from "../lib/modules/bas/measured-interval";
import { readWorkerMailEnv } from "../lib/modules/bas/reports/job-env";
import { createReportMailer } from "../lib/modules/bas/reports/email/mailer";
import { createAzureBackupStore } from "../lib/alerts/backup";
import { readAlertEnv } from "../lib/alerts/env";
import { runAlertPass, type AlertPassResult } from "../lib/alerts/pass";

/**
 * The report scheduler, one pass (Reports, Phase 3).
 *
 *   npm run bas:reports:scheduler
 *
 * In Azure a Container Apps Job runs this on a cron every fifteen minutes
 * (infra/main.bicep, basReportsSchedulerJob). For every active report whose
 * next run time has passed it queues ONE run and advances the next run time
 * in the same transaction; a report that missed several ticks gets one run,
 * for the latest occurrence, never a backfill. Active reports whose owner's
 * account is disabled are paused with the reason recorded. Before any of
 * that it fails abandoned work (2026-11-13): a run queued for an hour that
 * no worker claimed, a run lost twice, a PDF render queued for an hour -
 * so a worker that cannot start does not keep the scaler restarting it.
 * Needs DATABASE_URL and nothing else; prints what it did and exits 0, or
 * exits 1 if the pass threw, which Container Apps shows as a failed
 * execution.
 *
 * THE RETENTION AND PURGE STEP (2026-11-20). Next, every report with "Keep
 * generated runs for" set has its finished runs older than that moved to
 * Recently deleted, as a person's Delete would (deleted_by 'retention'),
 * and every run deleted RECYCLE_DAYS (15) ago or more is purged for good
 * with its findings, deliveries and PDF
 * (lib/modules/bas/reports/run-deletion.ts). Logged, not audited per run. A
 * failure is printed and the execution exits 1 after the steps below have
 * run. runbook.md -> "Reports: a run is missing from the list, or Recently
 * deleted".
 *
 * THE ASSIGNMENT STEP (2026-11-19). After the reports, the same execution
 * runs the automatic point assignment over every station
 * (lib/modules/bas/auto-assign.ts): high-confidence roles and equipment for
 * collected points nobody has classified, never a point a person set, never
 * a half that has a value. A station with nothing new costs one aggregate
 * query; one that fails is printed and the others still run, and then the
 * execution exits 1 so it reads Failed - the reports above it are already
 * committed. runbook.md -> "A point was given a role or equipment nobody
 * chose".
 *
 * THE DUPLICATE-COPY STEP (2026-11-23). Part of the assignment step, after
 * every station: for each building with more than one station, a point that
 * read one value for seven days while the point its name matches on another
 * station varied is hidden as a dead copy of it (lib/modules/bas/auto-hide.ts;
 * the rules in duplicate-copies.ts), and a former copy that varies again is
 * shown. Never a point a person showed or hid. Each change is printed; a
 * building that fails is printed and the execution exits 1. runbook.md ->
 * "A point was hidden automatically as a duplicate copy".
 *
 * THE INTERVAL STEP (2026-11-20). Last, the same execution measures how often
 * every collected point reports over the last seven days and stores it on
 * the point (bas_points.measured_interval_s, lib/modules/bas/measured-interval.ts)
 * - the number Point Explorer, Collection Health, the roll horizon and the
 * collector's guard use where no interval is entered. A failure is printed
 * and the execution exits 1, after everything above has committed.
 *
 * THE ALERT STEP (2026-12-09). Last of all, and whatever happened above -
 * even when the report pass itself threw - the execution runs the two
 * platform alerts (lib/alerts/pass.ts): a station the collector connects to
 * directly with no successful pass in over an hour, and a nightly backup
 * whose newest dump in the storage container is over 26 hours old or under
 * the size floor. Each sends one email when its problem starts, one a day
 * while it lasts and one when it clears, through the report sender, to the
 * people who hold the right today; it also sends any TEST alert a platform
 * admin asked for on Admin -> Alerts. The step NEVER changes this script's
 * exit code and never stops the work above: it catches its own failures,
 * prints them, and is abandoned after ALERT_STEP_TIMEOUT_MS if a service it
 * calls hangs. PLATFORM_ALERTS_ENABLED=false skips it. runbook.md -> "You
 * received a collector silent email", "You received a backup missing email".
 *
 * Read through lib/modules/bas/reports/job-env.ts and lib/alerts/env.ts and
 * never lib/env.ts, which is the web app's boot schema and fails a job that
 * imports it (the worker did, 2026-11-11). tests/bas-reports-jobs-env.test.ts
 * boots this script with only the template's variables.
 */

/** Three minutes: the two checks and a handful of sends take seconds, and the replica's own timeout is ten minutes. */
const ALERT_STEP_TIMEOUT_MS = 180_000;

/**
 * The alert step. Never throws and never rejects: a failure is a printed
 * line. The mail sender is built here, in the job script, and nowhere under
 * app/ - the web app queues a test alert as an audit row and this sends it.
 */
async function alertStep(): Promise<void> {
  const tag = "[bas-reports-scheduler] alerts:";
  try {
    const env = readAlertEnv();
    if (!env.enabled) {
      console.log(`${tag} switched off (PLATFORM_ALERTS_ENABLED=false); nothing was checked and nothing was sent`);
      return;
    }
    const mail = readWorkerMailEnv();
    const pass = runAlertPass({
      now: new Date(),
      env,
      mailer: createReportMailer(mail),
      platformUrl: mail.platformUrl,
      backupStore:
        env.backup === null
          ? null
          : createAzureBackupStore({
              blobEndpoint: env.backup.blobEndpoint,
              container: env.backup.container,
              managedIdentityClientId: env.backup.managedIdentityClientId,
            }),
    });
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ALERT_STEP_TIMEOUT_MS);
    });
    const result: AlertPassResult | null = await Promise.race([pass, timeout]);
    if (timer !== undefined) clearTimeout(timer);
    if (result === null) {
      console.error(`${tag} abandoned after ${ALERT_STEP_TIMEOUT_MS / 1000} s without an answer; the next pass runs the checks again`);
      return;
    }
    for (const alert of result.alerts) console.log(`${tag} ${alert.line}`);
    for (const test of result.tests) console.log(`${tag} ${test.line}`);
    if (result.errors.length > 0) {
      console.error(`${tag} ${result.errors.length} check(s) failed and the pass carried on; see the lines above`);
    }
  } catch (error) {
    console.error(`${tag} the step failed and the pass carried on:`, error instanceof Error ? error.message : error);
  }
}

async function main(): Promise<void> {
  readSchedulerJobEnv();
  // The alerts run whatever the work above them did, and their own outcome
  // never reaches the exit code: the work's error, if any, is what is thrown.
  let workError: unknown = null;
  try {
    await scheduledWork();
  } catch (error) {
    workError = error;
    console.error("[bas-reports-scheduler] the scheduled work failed; the alert step runs before this execution exits 1 with the reason");
  }
  await alertStep();
  if (workError !== null) throw workError;
}

async function scheduledWork(): Promise<void> {
  const pass = await runSchedulerPass();
  console.log(`[bas-reports-scheduler] pass at ${pass.at}`);
  for (const r of pass.enqueued) {
    console.log(
      `[bas-reports-scheduler] queued run ${r.runId} of report ${r.reportId} (${r.name}) for the period ending ${r.periodEnd}; next run ${r.nextRunAt}${r.missedTicks > 0 ? `; ${r.missedTicks} missed tick(s) collapsed` : ""}`,
    );
  }
  for (const p of pass.paused) {
    console.log(`[bas-reports-scheduler] paused report ${p.reportId} (${p.name}): owner ${p.ownerEmail} is disabled`);
  }
  for (const s of pass.skipped) {
    console.log(`[bas-reports-scheduler] skipped report ${s.reportId} (${s.name}): ${s.reason}`);
  }
  for (const r of pass.abandoned.unclaimedRuns) {
    console.log(`[bas-reports-scheduler] failed run ${r.runId} of report ${r.reportId} (${r.name}): never claimed - ${r.error}`);
  }
  for (const r of pass.abandoned.stalledRuns) {
    console.log(`[bas-reports-scheduler] failed run ${r.runId} of report ${r.reportId} (${r.name}): stalled twice`);
  }
  for (const r of pass.abandoned.unclaimedPdfs) {
    console.log(`[bas-reports-scheduler] failed the PDF of run ${r.runId} (${r.name}): never claimed - ${r.error}`);
  }
  for (const d of pass.abandoned.abandonedDeliveries) {
    console.log(`[bas-reports-scheduler] failed delivery ${d.deliveryId} of run ${d.runId}: ${d.error}`);
  }
  console.log(
    `[bas-reports-scheduler] ${pass.enqueued.length} queued, ${pass.paused.length} paused, ${pass.skipped.length} skipped, ${abandonedCount(pass.abandoned)} abandoned`,
  );

  let retentionError: unknown = null;
  try {
    const retention = await runRetentionPass();
    for (const r of retention.retained) {
      console.log(
        `[bas-reports-scheduler] moved run ${r.runId} of report ${r.reportId} (${r.name}) to Recently deleted: created ${r.createdAt}, the report keeps runs ${r.months} months`,
      );
    }
    for (const r of retention.purged) {
      console.log(`[bas-reports-scheduler] purged run ${r.runId} of report ${r.reportId}: deleted ${r.deletedAt} by ${r.deletedBy}`);
    }
    console.log(
      `[bas-reports-scheduler] retention: ${retention.retained.length} run(s) moved to Recently deleted, ${retention.purged.length} purged`,
    );
  } catch (error) {
    retentionError = error;
    console.error("[bas-reports-scheduler] the retention step failed:", error instanceof Error ? error.message : error);
  }

  const assignment = await runAutoAssignPass();
  for (const s of assignment.stations) {
    if (s.outcome !== "assigned") continue;
    console.log(
      `[bas-reports-scheduler] assigned station ${s.stationId} (${s.stationName}): a role on ${s.roleAssigned}, equipment on ${s.equipmentAttached}, ${s.equipmentCreated.length} piece(s) of equipment created; ${s.needDecision} need a decision`,
    );
  }
  for (const f of assignment.failed) {
    console.error(`[bas-reports-scheduler] assignment failed on station ${f.stationId} (${f.stationName}): ${f.error}`);
  }
  const assigned = assignment.stations.filter((s) => s.outcome === "assigned").length;
  console.log(
    `[bas-reports-scheduler] assignment: ${assignment.stations.length} station(s), ${assigned} assigned, ${assignment.failed.length} failed`,
  );
  const copies = assignment.duplicates;
  for (const c of copies.changes) {
    const partner = c.partner === null ? "a point no longer there" : `${c.partner.stationName}/${c.partner.pointName}`;
    console.log(
      c.kind === "hidden"
        ? `[bas-reports-scheduler] hid ${c.stationName}/${c.pointName} (point ${c.pointId}) as a dead copy of ${partner}${c.swap ? ", in a swap" : ""}`
        : `[bas-reports-scheduler] showed ${c.stationName}/${c.pointName} (point ${c.pointId}) again: ${c.swap ? `it varies and ${partner} is now the flat one` : "its readings vary"}`,
    );
  }
  for (const f of copies.failed) {
    console.error(`[bas-reports-scheduler] duplicate-copy step failed on building ${f.siteId} (${f.siteName}): ${f.error}`);
  }
  console.log(
    `[bas-reports-scheduler] duplicate copies: ${copies.buildings} building(s) with more than one station, ${copies.changes.filter((c) => c.kind === "hidden").length} hidden, ${copies.changes.filter((c) => c.kind === "shown").length} shown, ${copies.failed.length} failed`,
  );
  const stopped = assignment.stopped;
  for (const c of stopped.changes) {
    const what = c.reason === "empty_at_station" ? "empty at the station" : "stopped at the station";
    console.log(
      c.kind === "hidden"
        ? `[bas-reports-scheduler] hid ${c.stationName}/${c.pointName} (point ${c.pointId}): ${what}${c.since === null ? "" : ` since ${c.since}`}`
        : `[bas-reports-scheduler] showed ${c.stationName}/${c.pointName} (point ${c.pointId}) again: a new reading arrived (it had been hidden as ${what})`,
    );
  }
  if (stopped.error !== null) {
    console.error(`[bas-reports-scheduler] the stopped-at-the-station step failed: ${stopped.error}`);
  }
  console.log(
    `[bas-reports-scheduler] stopped at the station: ${stopped.changes.filter((c) => c.kind === "hidden").length} hidden, ${stopped.changes.filter((c) => c.kind === "shown").length} shown`,
  );
  let intervalError: unknown = null;
  try {
    const intervals = await refreshMeasuredIntervals();
    console.log(
      `[bas-reports-scheduler] intervals: ${intervals.measured} point(s) measured, ${intervals.changed} stored value(s) changed, ${intervals.cleared} cleared as change-of-value`,
    );
  } catch (error) {
    intervalError = error;
    console.error("[bas-reports-scheduler] the interval step failed:", error instanceof Error ? error.message : error);
  }

  if (retentionError !== null) {
    throw new Error("the retention step failed; see the line above");
  }
  if (assignment.failed.length > 0) {
    throw new Error(`the point assignment failed on ${assignment.failed.length} station(s); see the lines above`);
  }
  if (copies.failed.length > 0) {
    throw new Error(`the duplicate-copy step failed on ${copies.failed.length} building(s); see the lines above`);
  }
  if (stopped.error !== null) {
    throw new Error("the stopped-at-the-station step failed; see the line above");
  }
  if (intervalError !== null) {
    throw new Error("the interval step failed; see the line above");
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (error: unknown) => {
    console.error("[bas-reports-scheduler]", error instanceof Error ? error.message : error);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
  });
