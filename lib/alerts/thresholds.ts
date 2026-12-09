/**
 * Every number the platform alerts decide by, in one place (2026-12-09).
 *
 * No imports and no side effects: the scheduler job, the admin page and the
 * tests all read these, and a number written anywhere else is a second
 * opinion about when to email somebody.
 */

/**
 * COLLECTOR SILENT: a station the collector connects to directly whose newest
 * SUCCESSFUL pass finished more than this many minutes ago.
 *
 * Why 60. The collector on the office PC syncs every 15 minutes, so an hour
 * is four missed passes in a row - not a slow pass, not one refused
 * connection. And it has to be well inside the shortest roll horizon the
 * platform holds: a change-of-value point on the office JACE rolls its
 * history off in about two hours (runbook.md -> "The roll horizon column
 * shows two numbers"), so an alert at one hour, checked every fifteen
 * minutes, still leaves a person part of an hour to act before readings stop
 * existing. From 1 to 3 December 2026 the PC sat in standby for 47.6 hours
 * and nothing said so.
 *
 * The same number as the template's basCollectorSilenceMinutes (the Phase 13
 * collector check job); tests/platform-alerts.test.ts holds the two equal.
 */
export const COLLECTOR_SILENT_AFTER_MINUTES = 60;

/**
 * BACKUP MISSING: the newest dump in the backup container is older than this
 * many hours (or under the job's size floor).
 *
 * Why 26. The backup job runs once a night (dbBackupCron, 08:30 UTC) and a
 * dump of this database takes about five minutes, so consecutive dumps are 24
 * hours apart give or take minutes. Twenty-six hours is one missed night plus
 * two hours of room for a slow dump, a retry, or a schedule that drifts with
 * a deployment - it does not fire on a healthy night, and it fires the same
 * morning a night is missed. The same number as the template's
 * alertDbBackupSilenceHours; the test file holds the two equal.
 */
export const BACKUP_MISSING_AFTER_HOURS = 26;

/**
 * REMINDER: while a problem lasts, one more email this many hours after the
 * last one.
 *
 * Why 24. Once a day is often enough that a problem cannot be forgotten over
 * a weekend and rare enough that the email is still read: a reminder every
 * pass would be ninety-six a day, and people filter what arrives ninety-six
 * times a day.
 */
export const REMINDER_EVERY_HOURS = 24;

/**
 * The backup job's own size floor (dbBackupMinBytes in the template,
 * BACKUP_MIN_BYTES in infra/db-backup/backup.sh), used when the scheduler's
 * environment does not carry the number. An empty, freshly migrated database
 * dumps to 0.4 MB and no production dump has been under 534 MB, so ten
 * megabytes is far from both. Held equal to the template's default by the
 * test file.
 */
export const DEFAULT_BACKUP_MIN_BYTES = 10_000_000;

/**
 * A TEST alert asked for on Admin -> Alerts is sent by the scheduler's next
 * pass. A request nobody answered within this many minutes is dropped, so a
 * test asked for while alerts were switched off, or while the scheduler was
 * stopped, does not arrive days later as a surprise. Four passes of the
 * fifteen-minute schedule.
 */
export const TEST_REQUEST_VALID_MINUTES = 60;

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
