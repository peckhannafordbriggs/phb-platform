import type { BackupDump, BackupVerdict } from "./backup";
import type { StationPass } from "./collector";
import { ALERT_AUDIENCE, ALERT_RUNBOOK_ENTRY, COLLECTOR_TASK_NAME, type AlertKind } from "./kinds";
import { BACKUP_MISSING_AFTER_HOURS, COLLECTOR_SILENT_AFTER_MINUTES, REMINDER_EVERY_HOURS } from "./thresholds";

/**
 * What an alert email says (2026-12-09). Pure: the pass hands in what it
 * found, this returns a subject and HTML, and a test reads both without a
 * database or Graph.
 *
 * Written for the person who has to act and has never seen this platform:
 * what stopped, since when, what to look at FIRST, in order, and which
 * runbook entry has the rest. Plain words; the one technical name kept is
 * the scheduled task's, because it is what they will search Task Scheduler
 * for.
 *
 * WHAT IS NEVER IN ONE: a password, a key, a connection string, a storage
 * URL, a token. The body names stations, buildings, a dump's file name, a
 * time and a size, and links only to the platform's own address. Every
 * string that came from the database or the storage service - a station's
 * name is typed by a person, a blob's by a script - is escaped.
 */

export interface AlertEmail {
  subject: string;
  html: string;
}

export type AlertEmailKind = "raise" | "remind" | "recover";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const e = escapeHtml;
const p = (html: string, style = "") => `<p style="margin:0 0 12px;${style}">${html}</p>`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Tue, Dec 1, 2026, 3:14 PM EST" - where the building is, with the zone said. */
export function formatWhen(when: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(when);
  } catch {
    // A zone the runtime does not know: the instant itself, unambiguous.
    return when.toISOString();
  }
}

/** "2 days 3 hours", "5 hours 10 minutes", "61 minutes". */
export function formatAge(from: Date, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - from.getTime()) / 60_000));
  if (minutes < 120) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    const rest = minutes % 60;
    return rest === 0 ? plural(hours, "hour") : `${plural(hours, "hour")} ${plural(rest, "minute")}`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours === 0 ? plural(days, "day") : `${plural(days, "day")} ${plural(restHours, "hour")}`;
}

/** "803.4 MB", "0.4 MB", "1.2 GB". Decimal units, as the portal shows them. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  if (bytes >= 100_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${Math.round(bytes / 1000)} kB`;
}

/** The platform's own time zone for a line that belongs to no building: the company's. */
export const PLATFORM_TIMEZONE = "America/New_York";

const link = (platformUrl: string | null, path: string, words: string, fallback: string) =>
  platformUrl === null ? p(e(fallback)) : p(`<a href="${e(`${platformUrl}${path}`)}">${e(words)}</a>`);

function footer(kind: AlertKind, mode: AlertEmailKind | "test"): string {
  const cadence =
    mode === "test"
      ? "This was a test. It changed nothing and no reminder follows."
      : mode === "recover"
        ? "Nothing more is sent unless the problem comes back."
        : `One reminder follows every ${REMINDER_EVERY_HOURS} hours while this lasts, and one email when it clears.`;
  return p(
    `Sent by the PH+B platform to ${e(ALERT_AUDIENCE[kind])}. ${e(cadence)}`,
    "color:#5c5873;font-size:12px;",
  );
}

const wrap = (parts: string[]) =>
  `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.45;color:#1f1b2e;">${parts.join("")}</body></html>`;

const runbookLine = (kind: AlertKind) =>
  `The runbook entry <strong>${e(ALERT_RUNBOOK_ENTRY[kind])}</strong> (runbook.md, at the top of the platform's repository) has the rest, in order.`;

const TEST_BANNER = p(
  "<strong>THIS IS A TEST.</strong> Nothing is wrong. A platform admin asked for this email from Admin &rarr; Alerts to prove that an alert reaches you. What follows is what the real email looks like, with example figures.",
  "padding:8px 10px;border:1px solid #6b4fbb;background:#f3effb;",
);

// ---------------------------------------------------------------------------
// Collector silent
// ---------------------------------------------------------------------------

export interface CollectorEmailInput {
  mode: AlertEmailKind;
  now: Date;
  /** Every station silent now. */
  silent: readonly StationPass[];
  /** Ids of the silent stations the previous email did not name. */
  startedIds: readonly string[];
  /** Stations the previous email named that have had a successful pass since. */
  cleared: readonly StationPass[];
  platformUrl: string | null;
}

function stationRows(stations: readonly StationPass[], now: Date, startedIds: ReadonlySet<string>): string {
  const cell = "padding:4px 12px 4px 0;vertical-align:top;border-bottom:1px solid #e6e3ee;";
  const head = `<tr><th align="left" style="${cell}">Station</th><th align="left" style="${cell}">Building</th><th align="left" style="${cell}">Last successful pass</th></tr>`;
  const rows = stations
    .map((s) => {
      const last =
        s.lastSuccessAt === null
          ? "never"
          : `${e(formatWhen(s.lastSuccessAt, s.timezone))} (${e(formatAge(s.lastSuccessAt, now))} ago)`;
      const isNew = startedIds.has(s.stationId) && startedIds.size < stations.length;
      return `<tr><td style="${cell}"><strong>${e(s.stationName)}</strong>${isNew ? " (new)" : ""}</td><td style="${cell}">${e(s.buildingName)}</td><td style="${cell}">${last}</td></tr>`;
    })
    .join("");
  return `<table cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:0 0 12px;">${head}${rows}</table>`;
}

const COLLECTOR_CHECKS =
  `${p("<strong>What to check first, in this order:</strong>", "margin-bottom:4px;")}` +
  `<ol style="margin:0 0 12px;padding-left:22px;">` +
  `<li style="margin:0 0 6px;">The collector PC is <strong>on</strong>, <strong>plugged in</strong> and <strong>on the office network</strong>. It is the office PC that reads the buildings; asleep or unplugged, it collects nothing.</li>` +
  `<li style="margin:0 0 6px;">On that PC, in Task Scheduler, the scheduled task <strong>&ldquo;${e(COLLECTOR_TASK_NAME)}&rdquo;</strong> is <strong>enabled</strong>, and its last run was within the last fifteen minutes.</li>` +
  `<li style="margin:0 0 6px;">${runbookLine("collector_silent")}</li>` +
  `</ol>`;

export function collectorEmailSubject(mode: AlertEmailKind, silentCount: number): string {
  const stations = plural(silentCount, "station");
  if (mode === "recover") {
    return silentCount === 0
      ? "Recovered: the BAS collector is collecting again"
      : `Partly recovered: the BAS collector is still silent on ${stations}`;
  }
  return mode === "remind"
    ? `Reminder: the BAS collector is still silent on ${stations}`
    : `PH+B platform alert: the BAS collector is silent on ${stations}`;
}

export function buildCollectorEmail(input: CollectorEmailInput): AlertEmail {
  const parts: string[] = [];
  const started = new Set(input.startedIds);
  const count = input.silent.length;

  if (input.mode === "recover") {
    const names = input.cleared.map((s) => `<strong>${e(s.stationName)}</strong> (${e(s.buildingName)})`).join(", ");
    parts.push(
      p(
        count === 0
          ? "The BAS collector is collecting again. Every station it connects to has had a successful pass."
          : `The BAS collector is collecting again from ${plural(input.cleared.length, "station")}, and is <strong>still silent</strong> on ${plural(count, "station")}.`,
      ),
    );
    if (names.length > 0) parts.push(p(`Collecting again: ${names}.`));
    if (count > 0) {
      parts.push(p("Still silent:", "margin-bottom:4px;"));
      parts.push(stationRows(input.silent, input.now, new Set()));
      parts.push(COLLECTOR_CHECKS);
    } else {
      parts.push(
        p(
          "Readings from the time it was silent are filled in only as far back as each station still holds them. Collection Health shows any gap that could not be recovered.",
        ),
      );
    }
  } else {
    parts.push(
      p(
        input.mode === "remind"
          ? `The BAS collector is <strong>still silent</strong> on ${plural(count, "station")}: no successful pass in more than ${COLLECTOR_SILENT_AFTER_MINUTES} minutes.`
          : `The BAS collector has not completed a successful pass on ${plural(count, "station")} in more than ${COLLECTOR_SILENT_AFTER_MINUTES} minutes.`,
      ),
    );
    parts.push(stationRows(input.silent, input.now, started));
    if (input.cleared.length > 0) {
      parts.push(p(`Collecting again since the last email: ${input.cleared.map((s) => `<strong>${e(s.stationName)}</strong>`).join(", ")}.`));
    }
    parts.push(
      p(
        "A station that is read through one of these is silent with it. A pass that failed, or started and never finished, does not count as successful.",
      ),
    );
    parts.push(COLLECTOR_CHECKS);
    parts.push(
      p(
        "Why it cannot wait: a building's controller keeps only a few hours of some readings. What the collector does not fetch in that time is gone for good.",
      ),
    );
  }

  parts.push(link(input.platformUrl, "/bas/health", "Open Collection Health on the platform", "On the platform: Building Automation, then Collection Health."));
  parts.push(footer("collector_silent", input.mode));
  return { subject: collectorEmailSubject(input.mode, count), html: wrap(parts) };
}

// ---------------------------------------------------------------------------
// Backup missing
// ---------------------------------------------------------------------------

export interface BackupEmailInput {
  mode: AlertEmailKind;
  now: Date;
  verdict: BackupVerdict;
  minBytes: number;
  platformUrl: string | null;
}

export function backupEmailSubject(mode: AlertEmailKind): string {
  if (mode === "recover") return "Recovered: the nightly database backup is back";
  return mode === "remind"
    ? "Reminder: the nightly database backup is still missing"
    : "PH+B platform alert: the nightly database backup is missing";
}

function dumpLine(dump: BackupDump, now: Date): string {
  return (
    `Newest backup in storage: <strong>${e(dump.name)}</strong><br>` +
    `Written: ${e(formatWhen(dump.lastModified, PLATFORM_TIMEZONE))} (${e(formatAge(dump.lastModified, now))} ago)<br>` +
    `Size: ${e(formatBytes(dump.bytes))}`
  );
}

export function backupReasonSentence(verdict: BackupVerdict, minBytes: number): string {
  if (!verdict.missing) return "Last night's backup is in storage.";
  switch (verdict.reason) {
    case "no_dump":
      return "The backup storage holds no backup at all.";
    case "too_old":
      return `The newest backup is more than ${BACKUP_MISSING_AFTER_HOURS} hours old, so at least one night's backup was not made.`;
    case "too_small":
      return `The newest backup is ${formatBytes(verdict.newest.bytes)}, under the ${formatBytes(minBytes)} a real backup of this database is never smaller than. It is not a usable backup.`;
  }
}

const BACKUP_CHECKS =
  `${p("<strong>What to check first, in this order:</strong>", "margin-bottom:4px;")}` +
  `<ol style="margin:0 0 12px;padding-left:22px;">` +
  `<li style="margin:0 0 6px;">In the Azure portal, open the Container Apps job whose name ends <strong>-db-backup</strong>, then <strong>Execution history</strong>. Did last night's execution run, and did it end Succeeded or Failed?</li>` +
  `<li style="margin:0 0 6px;">If it Failed, or never ran, the reason is in that execution's logs.</li>` +
  `<li style="margin:0 0 6px;">${runbookLine("backup_missing")}</li>` +
  `</ol>`;

export function buildBackupEmail(input: BackupEmailInput): AlertEmail {
  const parts: string[] = [];
  const { verdict } = input;

  if (input.mode === "recover") {
    parts.push(p("The nightly database backup is back: a new, full-sized backup is in storage."));
    if (verdict.newest !== null) parts.push(p(dumpLine(verdict.newest, input.now)));
    parts.push(p("The nights that were missed are not made up. The backups that do exist are listed in the storage container."));
  } else {
    parts.push(
      p(
        input.mode === "remind"
          ? `The nightly database backup is <strong>still missing</strong>. ${e(backupReasonSentence(verdict, input.minBytes))}`
          : `The nightly database backup is <strong>missing</strong>. ${e(backupReasonSentence(verdict, input.minBytes))}`,
      ),
    );
    parts.push(p(verdict.newest === null ? "Newest backup in storage: none." : dumpLine(verdict.newest, input.now)));
    parts.push(
      p(
        "This is judged from the backup itself, in storage, not from whether the backup job reported success.",
      ),
    );
    parts.push(BACKUP_CHECKS);
    parts.push(
      p(
        "Why it matters: this backup is the only copy of the database outside the database server. The building readings in it exist nowhere else once a controller has rolled them off.",
      ),
    );
  }

  parts.push(footer("backup_missing", input.mode));
  return { subject: backupEmailSubject(input.mode), html: wrap(parts) };
}

// ---------------------------------------------------------------------------
// The test alert
// ---------------------------------------------------------------------------

/** How old the test email's example station is: a month, so it reads as an established one. Not a threshold. */
const EXAMPLE_STATION_AGE_MS = 2_592_000_000;

/**
 * A clearly labelled TEST of one alert: the word TEST first in the subject
 * and a banner first in the body, then the real email's own wording over
 * EXAMPLE figures - an invented station, an invented dump - so nobody reads
 * a test as news about a real building. The checks and the runbook entry are
 * the real ones, because seeing them arrive is the point.
 */
export function buildTestEmail(kind: AlertKind, now: Date, platformUrl: string | null): AlertEmail {
  if (kind === "collector_silent") {
    const example: StationPass = {
      stationId: "example",
      stationName: "EXAMPLE_STATION",
      buildingName: "Example building",
      timezone: PLATFORM_TIMEZONE,
      lastSuccessAt: new Date(now.getTime() - 75 * 60_000),
      firstSeenAt: new Date(now.getTime() - EXAMPLE_STATION_AGE_MS),
    };
    const real = buildCollectorEmail({ mode: "raise", now, silent: [example], startedIds: ["example"], cleared: [], platformUrl });
    return {
      subject: "TEST, nothing is wrong: PH+B platform alert (BAS collector silent)",
      html: real.html.replace(/<body([^>]*)>/, (m) => `${m}${TEST_BANNER}`).replace(footer(kind, "raise"), footer(kind, "test")),
    };
  }
  const example: BackupVerdict = {
    missing: true,
    reason: "too_old",
    newest: { name: "example_2026-01-01_0830Z.dump", lastModified: new Date(now.getTime() - 30 * 3_600_000), bytes: 800_000_000 },
  };
  const real = buildBackupEmail({ mode: "raise", now, verdict: example, minBytes: 10_000_000, platformUrl });
  return {
    subject: "TEST, nothing is wrong: PH+B platform alert (nightly database backup missing)",
    html: real.html.replace(/<body([^>]*)>/, (m) => `${m}${TEST_BANNER}`).replace(footer(kind, "raise"), footer(kind, "test")),
  };
}
