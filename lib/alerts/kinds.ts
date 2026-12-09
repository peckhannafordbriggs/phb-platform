/**
 * The platform's two alerts by name (2026-12-09). Pure: no imports, so the
 * admin page's client component can read the same words the email uses.
 */
export const ALERT_KINDS = ["collector_silent", "backup_missing"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export function isAlertKind(value: unknown): value is AlertKind {
  return typeof value === "string" && (ALERT_KINDS as readonly string[]).includes(value);
}

export const ALERT_LABELS: Record<AlertKind, string> = {
  collector_silent: "Collector silent",
  backup_missing: "Backup missing",
};

/** The runbook.md heading each email names, word for word. tests/platform-alerts.test.ts holds runbook.md to these. */
export const ALERT_RUNBOOK_ENTRY: Record<AlertKind, string> = {
  collector_silent: "You received a collector silent email",
  backup_missing: "You received a backup missing email",
};

/** Who each alert is for, in the words the admin page and the docs use. */
export const ALERT_AUDIENCE: Record<AlertKind, string> = {
  collector_silent: "every active Building Automation module admin",
  backup_missing: "every active platform admin",
};

/** The Windows scheduled task that runs the collector on the office PC (phb-bas). Named in the email. */
export const COLLECTOR_TASK_NAME = "BAS Collector Sync";
