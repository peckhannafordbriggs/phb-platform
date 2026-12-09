import { MANAGED_IDENTITY_CLIENT_ID_VAR, WORKER_MAIL_VARS, type EnvLike } from "@/lib/modules/bas/reports/job-env";
import { DEFAULT_BACKUP_MIN_BYTES } from "./thresholds";

/**
 * What the alert step of the scheduler job reads from its environment, and
 * nothing else (2026-12-09). Never lib/env.ts: that is the web app's boot
 * schema and fails a job that imports it
 * (tests/bas-reports-jobs-env.test.ts walks the scheduler's import graph).
 *
 * Plain values, no secret. The email goes through the report sender, so the
 * scheduler carries the same six mail variables the Reports worker does
 * (WORKER_MAIL_VARS - the sender app's ids, the mailbox, the send gate, the
 * identity, the platform's address); the backup check needs to know where
 * the dumps are; and one switch turns the whole step off.
 */

/**
 * THE ONE SWITCH. Alerts are ON unless this is exactly the lowercase string
 * "false" - absent, blank, "true" and a typo all mean on, because the
 * failure this must not have is alerts that are off and nobody knows. The
 * template writes it from a boolean (platformAlertsEnabled, default true),
 * so in Azure it is only ever 'true' or 'false'.
 *
 * Off means the whole step is skipped: no check, no email, no reminder, no
 * recovery email, no test alert. What was open when it went off is still
 * open when it comes back on, and the next pass picks up from there.
 */
export const PLATFORM_ALERTS_ENABLED_VAR = "PLATFORM_ALERTS_ENABLED";

/** Where the nightly dumps are: the backup job's own two variables, same names, same values. */
export const BACKUP_BLOB_ENDPOINT_VAR = "BACKUP_BLOB_ENDPOINT";
export const BACKUP_CONTAINER_VAR = "BACKUP_CONTAINER";
/** The backup job's size floor, the same number the job refuses a dump under. */
export const BACKUP_MIN_BYTES_VAR = "BACKUP_MIN_BYTES";

/** What the scheduler's template entry carries for the alerts, as plain values beside SCHEDULER_JOB_VARS. */
export const SCHEDULER_ALERT_VARS = [
  ...WORKER_MAIL_VARS,
  PLATFORM_ALERTS_ENABLED_VAR,
  BACKUP_BLOB_ENDPOINT_VAR,
  BACKUP_CONTAINER_VAR,
  BACKUP_MIN_BYTES_VAR,
] as const;

export interface BackupCheckEnv {
  blobEndpoint: string;
  container: string;
  minBytes: number;
  managedIdentityClientId: string | null;
}

export interface AlertEnv {
  enabled: boolean;
  /** Null when the backup is not deployed here (no endpoint or no container): the backup check is skipped and says so. */
  backup: BackupCheckEnv | null;
}

const trimmedOrNull = (value: string | undefined): string | null => {
  const t = value?.trim() ?? "";
  return t.length === 0 ? null : t;
};

export function alertsEnabled(env: EnvLike = process.env): boolean {
  return env[PLATFORM_ALERTS_ENABLED_VAR] !== "false";
}

export function readAlertEnv(env: EnvLike = process.env): AlertEnv {
  const endpoint = trimmedOrNull(env[BACKUP_BLOB_ENDPOINT_VAR]);
  const container = trimmedOrNull(env[BACKUP_CONTAINER_VAR]);
  const rawMin = trimmedOrNull(env[BACKUP_MIN_BYTES_VAR]);
  const parsedMin = rawMin !== null && /^[0-9]+$/.test(rawMin) ? Number(rawMin) : Number.NaN;
  return {
    enabled: alertsEnabled(env),
    backup:
      endpoint === null || container === null
        ? null
        : {
            blobEndpoint: endpoint,
            container,
            // A blank or unreadable floor falls back to the job's own default rather than to zero: zero would call any blob a backup.
            minBytes: Number.isFinite(parsedMin) && parsedMin > 0 ? parsedMin : DEFAULT_BACKUP_MIN_BYTES,
            managedIdentityClientId: trimmedOrNull(env[MANAGED_IDENTITY_CLIENT_ID_VAR]),
          },
  };
}
