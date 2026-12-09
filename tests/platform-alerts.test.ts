import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { auth } from "@/auth";
import { AlertsView, type AlertViewRow } from "@/app/(platform)/admin/alerts/alerts-view";
import { describeAuditEvent } from "@/lib/admin/audit-describe";
import { getAlertAdminRows } from "@/lib/alerts/admin";
import {
  BackupListError,
  STORAGE_API_VERSION,
  createAzureBackupStore,
  judgeBackup,
  parseBlobList,
  type BackupDump,
  type BackupStore,
} from "@/lib/alerts/backup";
import { isSilent, readDirectStationPasses } from "@/lib/alerts/collector";
import { NO_ALERT_STATE, decideAlert } from "@/lib/alerts/decide";
import { SCHEDULER_ALERT_VARS, alertsEnabled, readAlertEnv, type AlertEnv } from "@/lib/alerts/env";
import { ALERT_KINDS, ALERT_RUNBOOK_ENTRY, COLLECTOR_TASK_NAME } from "@/lib/alerts/kinds";
import { buildBackupEmail, buildCollectorEmail, buildTestEmail, formatAge, formatBytes } from "@/lib/alerts/message";
import { runAlertPass, type AlertMailer, type AlertPassOptions, type AlertPassResult } from "@/lib/alerts/pass";
import { alertRecipients } from "@/lib/alerts/recipients";
import { pendingTestRequests, readAlertState, requestTestAlert } from "@/lib/alerts/state";
import {
  BACKUP_MISSING_AFTER_HOURS,
  COLLECTOR_SILENT_AFTER_MINUTES,
  DEFAULT_BACKUP_MIN_BYTES,
  HOUR_MS,
  MINUTE_MS,
  REMINDER_EVERY_HOURS,
  TEST_REQUEST_VALID_MINUTES,
} from "@/lib/alerts/thresholds";
import { REPORT_DELIVERY_HEADER, createReportMailer } from "@/lib/modules/bas/reports/email/mailer";
import { DEFAULT_BAS_MAILBOX, WORKER_MAIL_VARS, type BasMailEnv } from "@/lib/modules/bas/reports/job-env";
import { POST as testAlertRoute } from "@/app/api/admin/alerts/test/route";
import { createGraphStub, type GraphStub, type RecordedRequest } from "./graph-stub";
import { createEmployee, disconnectDb, grantModule, grantModuleAdmin, resetDb, seedBasModule, testDb } from "./db";

/**
 * The platform alerts (2026-12-09): collector silent and backup missing,
 * sent by the last step of the scheduler job.
 *
 * THE CLOCK IS THE TEST'S. Nothing under lib/alerts calls now(): the pass is
 * handed a Date, the collector's rows carry the times written here, the
 * backup store is a list of dumps with dates, and the audit rows that are
 * the alert's memory are stamped with the same handed-in time. So "59
 * minutes", "61 minutes" and "24 hours later" are exact.
 *
 * Graph is faked at the HTTP boundary (tests/graph-stub.ts) and the mailer
 * above it is the REAL report mailer - the requirement is that the alerts
 * reuse the sender the reports use, so the request asserted here is the one
 * that sender builds. The database, the recipients query, the audit rows
 * and the route are the real ones.
 */

const ROOT = path.resolve(process.cwd());
const authMock = vi.mocked(auth);
const NY = "America/New_York";

/** A Wednesday afternoon. Every time in this file is minutes from here. */
const T0 = new Date("2026-12-09T15:00:00.000Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * MINUTE_MS);
const DAY = 24 * 60;

function signedInAs(entraOid: string) {
  authMock.mockResolvedValue({
    entraOid,
    issuedAt: Math.floor(Date.now() / 1000),
    user: {},
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  } as unknown as Session as never);
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ORG = "ZZTEST_ALERTS_ORG";

interface Building {
  orgId: bigint;
  siteId: bigint;
}

async function building(name = "ZZTEST Alerts Building"): Promise<Building> {
  const org = (await testDb.basOrg.findFirst({ where: { name: ORG } })) ?? (await testDb.basOrg.create({ data: { name: ORG } }));
  const project = await testDb.basProject.create({ data: { orgId: org.orgId, name: `${name} project` } });
  const site = await testDb.basSite.create({ data: { orgId: org.orgId, projectId: project.projectId, name, timezone: NY } });
  return { orgId: org.orgId, siteId: site.siteId };
}

async function station(
  b: Building,
  name: string,
  over: { mode?: "direct" | "via_parent"; parentStationId?: bigint; firstSeenAt?: Date; isActive?: boolean; displayName?: string } = {},
): Promise<bigint> {
  const row = await testDb.basStation.create({
    data: {
      siteId: b.siteId,
      niagaraStationName: name,
      displayName: over.displayName ?? null,
      connectionMode: over.mode ?? "direct",
      baseUrl: (over.mode ?? "direct") === "direct" ? "https://192.0.2.10/obix/" : null,
      parentStationId: over.parentStationId ?? null,
      isActive: over.isActive ?? true,
      // Old enough that "never had a successful pass" is silence, unless a test says otherwise.
      firstSeenAt: over.firstSeenAt ?? at(-30 * DAY),
    },
  });
  return row.stationId;
}

async function pass(stationId: bigint, finishedAt: Date | null, status: "ok" | "partial" | "failed" | "running" = "ok", startedAt?: Date) {
  await testDb.basIngestRun.create({
    data: {
      stationId,
      startedAt: startedAt ?? new Date((finishedAt ?? T0).getTime() - 30_000),
      finishedAt,
      status,
      collectorHost: "ZZTEST-HOST",
    },
  });
}

async function cleanBas(): Promise<void> {
  const org = await testDb.basOrg.findFirst({ where: { name: ORG } });
  if (org === null) return;
  const sites = await testDb.basSite.findMany({ where: { orgId: org.orgId }, select: { siteId: true } });
  const siteIds = sites.map((s) => s.siteId);
  const stations = await testDb.basStation.findMany({ where: { siteId: { in: siteIds } }, select: { stationId: true } });
  await testDb.basIngestRun.deleteMany({ where: { stationId: { in: stations.map((s) => s.stationId) } } });
  await testDb.basStation.deleteMany({ where: { siteId: { in: siteIds }, parentStationId: { not: null } } });
  await testDb.basStation.deleteMany({ where: { siteId: { in: siteIds } } });
  await testDb.basSite.deleteMany({ where: { orgId: org.orgId } });
  await testDb.basProject.deleteMany({ where: { orgId: org.orgId } });
  await testDb.basOrg.deleteMany({ where: { orgId: org.orgId } });
}

/** An active Building Automation module admin: who the collector alert is for. */
async function moduleAdmin(email?: string) {
  const e = await createEmployee(email === undefined ? {} : { email });
  await grantModule(e.id, "bas");
  await grantModuleAdmin(e.id, "bas");
  return e;
}

/** An active platform admin: who the backup alert is for. */
const platformAdmin = (email?: string) => createEmployee({ isPlatformAdmin: true, ...(email === undefined ? {} : { email }) });

// ---------------------------------------------------------------------------
// The sender: the real report mailer over a fake Graph
// ---------------------------------------------------------------------------

const mailEnv = (over: Partial<BasMailEnv> = {}): BasMailEnv => ({
  clientId: "11111111-2222-3333-4444-555555555555",
  tenantId: "66666666-7777-8888-9999-000000000000",
  mailbox: DEFAULT_BAS_MAILBOX,
  clientSecret: null,
  managedIdentityClientId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  allowSend: true,
  production: true,
  platformUrl: "https://platform.example.test",
  ...over,
});

const accepted = (_request: RecordedRequest, index: number) => new Response(null, { status: 202, headers: { "request-id": `req-${index + 1}` } });

function mailerOver(stub: GraphStub, over: Partial<BasMailEnv> = {}): AlertMailer {
  return createReportMailer(mailEnv(over), {
    fetchImpl: stub.transport.fetchImpl,
    sleep: stub.transport.sleep,
    tokenProvider: stub.transport.tokenProvider,
  });
}

interface Sent {
  url: string;
  to: string[];
  subject: string;
  html: string;
  header: string | null;
  attachments: number;
}

function sent(request: RecordedRequest): Sent {
  const body = JSON.parse(request.body ?? "{}") as {
    message: {
      subject: string;
      body: { content: string };
      toRecipients: Array<{ emailAddress: { address: string } }>;
      internetMessageHeaders?: Array<{ name: string; value: string }>;
      attachments?: unknown[];
    };
  };
  return {
    url: request.url,
    to: body.message.toRecipients.map((r) => r.emailAddress.address),
    subject: body.message.subject,
    html: body.message.body.content,
    header: body.message.internetMessageHeaders?.find((h) => h.name === REPORT_DELIVERY_HEADER)?.value ?? null,
    attachments: body.message.attachments?.length ?? 0,
  };
}

const ENV_NO_BACKUP: AlertEnv = { enabled: true, backup: null };
const ENV_WITH_BACKUP: AlertEnv = {
  enabled: true,
  backup: { blobEndpoint: "https://example.blob.core.windows.net/", container: "dumps", minBytes: DEFAULT_BACKUP_MIN_BYTES, managedIdentityClientId: null },
};

/** A backup container that holds exactly these dumps. */
const storeOf = (dumps: BackupDump[]): BackupStore => ({ listDumps: async () => dumps });
const dump = (lastModified: Date, bytes = 800_000_000, name?: string): BackupDump => ({
  name: name ?? `phb_platform_${lastModified.toISOString().slice(0, 10)}_0830Z.dump`,
  lastModified,
  bytes,
});

let stub: GraphStub;
let logged: string[];

async function runPass(now: Date, over: Partial<AlertPassOptions> = {}): Promise<AlertPassResult> {
  return runAlertPass({
    now,
    env: ENV_NO_BACKUP,
    mailer: mailerOver(stub),
    platformUrl: "https://platform.example.test",
    backupStore: null,
    ...over,
  });
}

const alertRows = (action?: string) =>
  testDb.auditEvent.findMany({
    where: action === undefined ? { action: { startsWith: "alert." } } : { action },
    orderBy: [{ occurredAt: "asc" }],
    include: { actor: { select: { id: true, firstName: true, lastName: true, email: true } }, target: { select: { id: true, firstName: true, lastName: true, email: true } } },
  });

beforeEach(async () => {
  await resetDb();
  await cleanBas();
  await seedBasModule();
  stub = createGraphStub(accepted);
  logged = [];
  // The logger writes one JSON line per event to the console; the tests read
  // those lines, and the suite's own output stays quiet.
  vi.spyOn(console, "error").mockImplementation((line?: unknown) => void logged.push(String(line)));
  vi.spyOn(console, "log").mockImplementation((line?: unknown) => void logged.push(String(line)));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanBas();
});

afterAll(async () => {
  await cleanBas();
  await resetDb();
  await disconnectDb();
});

// ---------------------------------------------------------------------------
// The decision, pure
// ---------------------------------------------------------------------------

describe("one email when a problem starts, one a day while it lasts, one when it clears", () => {
  const watched = ["a", "b"];

  it("raises once, stays quiet, reminds at 24 hours, recovers once", () => {
    expect(decideAlert({ current: [], watched, state: NO_ALERT_STATE, now: at(0) })).toEqual({ kind: "none" });
    expect(decideAlert({ current: ["a"], watched, state: NO_ALERT_STATE, now: at(0) })).toEqual({ kind: "raise", started: ["a"], cleared: [], open: ["a"] });
    const open = { open: ["a"], lastNotifiedAt: at(0) };
    expect(decideAlert({ current: ["a"], watched, state: open, now: at(10) })).toEqual({ kind: "none" });
    expect(decideAlert({ current: ["a"], watched, state: open, now: at(DAY - 1) })).toEqual({ kind: "none" });
    expect(decideAlert({ current: ["a"], watched, state: open, now: at(DAY) })).toEqual({ kind: "remind", open: ["a"] });
    expect(decideAlert({ current: [], watched, state: open, now: at(30) })).toEqual({ kind: "recover", cleared: ["a"], open: [] });
    expect(decideAlert({ current: [], watched, state: { open: [], lastNotifiedAt: at(30) }, now: at(45) })).toEqual({ kind: "none" });
  });

  it("a second subject going wrong while the first is open is a problem starting, not something for tomorrow's reminder", () => {
    const state = { open: ["a"], lastNotifiedAt: at(0) };
    expect(decideAlert({ current: ["a", "b"], watched, state, now: at(120) })).toEqual({ kind: "raise", started: ["b"], cleared: [], open: ["a", "b"] });
    // One clearing while the other stays open is told once, and the rest stays open.
    expect(decideAlert({ current: ["b"], watched, state: { open: ["a", "b"], lastNotifiedAt: at(120) }, now: at(150) })).toEqual({
      kind: "recover",
      cleared: ["a"],
      open: ["b"],
    });
  });

  it("an open subject that is no longer watched did not recover: it is dropped without an email", () => {
    const state = { open: ["a"], lastNotifiedAt: at(0) };
    expect(decideAlert({ current: [], watched: ["b"], state, now: at(30) })).toEqual({ kind: "none" });
  });

  it("the reminder interval is the named constant", () => {
    expect(REMINDER_EVERY_HOURS).toBe(24);
    const state = { open: ["a"], lastNotifiedAt: at(0) };
    expect(decideAlert({ current: ["a"], watched, state, now: new Date(T0.getTime() + REMINDER_EVERY_HOURS * HOUR_MS - 1) }).kind).toBe("none");
    expect(decideAlert({ current: ["a"], watched, state, now: new Date(T0.getTime() + REMINDER_EVERY_HOURS * HOUR_MS) }).kind).toBe("remind");
  });
});

// ---------------------------------------------------------------------------
// Alert 1: collector silent
// ---------------------------------------------------------------------------

describe("collector silent", () => {
  it("59 minutes: nothing. 60 exactly: nothing. 61 minutes: one email, to the module admin, naming the station, its building and its last successful pass", async () => {
    const admin = await moduleAdmin("controls.admin@phb1899.com");
    const b = await building("ZZTEST Office");
    const s = await station(b, "ZZ_OFFICE_JACE");
    await pass(s, at(0));

    expect((await runPass(at(59))).alerts[0]).toMatchObject({ kind: "collector_silent", outcome: "quiet" });
    expect((await runPass(at(60))).alerts[0]).toMatchObject({ outcome: "quiet" });
    expect(stub.requests).toHaveLength(0);
    expect(await alertRows()).toHaveLength(0);

    const result = await runPass(at(61));
    expect(result.alerts[0]).toMatchObject({ kind: "collector_silent", outcome: "sent", decision: "raise", accepted: 1, failed: 0 });
    expect(result.errors).toEqual([]);
    expect(stub.requests).toHaveLength(1);

    const mail = sent(stub.requests[0]!);
    // The report sender's own request: the BAS mailbox, one recipient, no attachment.
    expect(mail.url).toBe(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(DEFAULT_BAS_MAILBOX)}/sendMail`);
    expect(mail.to).toEqual([admin.email]);
    expect(mail.attachments).toBe(0);
    expect(mail.header).toBe(`alert:collector_silent:raise:${at(61).toISOString()}`);
    expect(mail.subject).toBe("PH+B platform alert: the BAS collector is silent on 1 station");
    expect(mail.html).toContain("ZZ_OFFICE_JACE");
    expect(mail.html).toContain("ZZTEST Office");
    // 15:00 UTC on 9 December is 10:00 in New York, the building's zone.
    expect(mail.html).toContain("Wed, Dec 9, 2026, 10:00 AM EST (61 minutes ago)");
  });

  it("the email says what to check first, in order, in plain words, and names the runbook entry", async () => {
    await moduleAdmin();
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));
    await runPass(at(61));
    const { html } = sent(stub.requests[0]!);

    const on = html.indexOf("The collector PC is <strong>on</strong>, <strong>plugged in</strong> and <strong>on the office network</strong>");
    const task = html.indexOf(`the scheduled task <strong>&ldquo;${COLLECTOR_TASK_NAME}&rdquo;</strong> is <strong>enabled</strong>`);
    const runbook = html.indexOf(ALERT_RUNBOOK_ENTRY.collector_silent);
    expect(COLLECTOR_TASK_NAME).toBe("BAS Collector Sync");
    expect(on).toBeGreaterThan(-1);
    expect(task).toBeGreaterThan(on);
    expect(runbook).toBeGreaterThan(task);
    expect(html).toContain('<a href="https://platform.example.test/bas/health">Open Collection Health on the platform</a>');
    expect(html).toContain("Sent by the PH+B platform to every active Building Automation module admin.");
  });

  it("still silent 10 minutes later: no second email. 24 hours later: exactly one reminder, and not a minute before", async () => {
    await moduleAdmin();
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));

    await runPass(at(61));
    expect(stub.requests).toHaveLength(1);

    expect((await runPass(at(71))).alerts[0]).toMatchObject({ outcome: "quiet" });
    expect((await runPass(at(61 + DAY - 1))).alerts[0]).toMatchObject({ outcome: "quiet" });
    expect(stub.requests).toHaveLength(1);

    const reminded = await runPass(at(61 + DAY));
    expect(reminded.alerts[0]).toMatchObject({ outcome: "sent", decision: "remind", accepted: 1 });
    expect(stub.requests).toHaveLength(2);
    expect(sent(stub.requests[1]!).subject).toBe("Reminder: the BAS collector is still silent on 1 station");
    expect(sent(stub.requests[1]!).html).toContain("still silent");

    // And then quiet again until the next day.
    expect((await runPass(at(61 + DAY + 15))).alerts[0]).toMatchObject({ outcome: "quiet" });
    expect((await runPass(at(61 + 2 * DAY))).alerts[0]).toMatchObject({ outcome: "sent", decision: "remind" });
    expect(stub.requests).toHaveLength(3);
    expect((await alertRows()).map((r) => r.action)).toEqual(["alert.raised", "alert.reminded", "alert.reminded"]);
  });

  it("a successful pass arrives: one recovered email, then nothing", async () => {
    await moduleAdmin();
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));
    await runPass(at(61));

    await pass(s, at(200));
    const recovered = await runPass(at(205));
    expect(recovered.alerts[0]).toMatchObject({ outcome: "sent", decision: "recover", accepted: 1 });
    expect(stub.requests).toHaveLength(2);
    const mail = sent(stub.requests[1]!);
    expect(mail.subject).toBe("Recovered: the BAS collector is collecting again");
    expect(mail.html).toContain("Collecting again: <strong>ZZ_JACE</strong>");
    expect(mail.html).toContain("Nothing more is sent unless the problem comes back.");

    expect((await runPass(at(220))).alerts[0]).toMatchObject({ outcome: "quiet" });
    // 55 minutes after the pass at 200: still inside the hour.
    expect((await runPass(at(255))).alerts[0]).toMatchObject({ outcome: "quiet" });
    expect(stub.requests).toHaveLength(2);
    expect((await alertRows()).map((r) => r.action)).toEqual(["alert.raised", "alert.recovered"]);

    // The problem coming back is a new problem: one email again.
    expect((await runPass(at(200 + 61))).alerts[0]).toMatchObject({ outcome: "sent", decision: "raise" });
    expect(stub.requests).toHaveLength(3);
  });

  it("a failing pass every 15 minutes still counts as silent, and so does a pass that never finishes", async () => {
    await moduleAdmin();
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));
    for (const m of [15, 30, 45, 60]) await pass(s, at(m), "failed");
    await pass(s, null, "running", at(60));

    const result = await runPass(at(61));
    expect(result.alerts[0]).toMatchObject({ outcome: "sent", decision: "raise" });
    // The time in the email is the last SUCCESSFUL pass, not the last attempt.
    expect(sent(stub.requests[0]!).html).toContain("10:00 AM EST (61 minutes ago)");
    expect(sent(stub.requests[0]!).html).toContain("A pass that failed, or started and never finished, does not count as successful.");
  });

  it("a partial pass is a pass: data arrived, and it is not silence", async () => {
    await moduleAdmin();
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));
    await pass(s, at(50), "partial");
    expect((await runPass(at(61))).alerts[0]).toMatchObject({ outcome: "quiet" });
    expect(stub.requests).toHaveLength(0);
  });

  it("a via-parent station never alerts on its own: not when it has no passes, and not as a second line when its parent is silent", async () => {
    await moduleAdmin();
    const b = await building();
    const parent = await station(b, "ZZ_PARENT_JACE");
    const child = await station(b, "ZZ_CHILD_AHU", { mode: "via_parent", parentStationId: parent });

    // The parent is healthy; the child has never had a pass of its own, for a month.
    await pass(parent, at(55));
    expect((await readDirectStationPasses()).map((s) => s.stationName)).toEqual(["ZZ_PARENT_JACE"]);
    expect((await runPass(at(61))).alerts[0]).toMatchObject({ outcome: "quiet" });
    // Nor when its own passes are failing.
    await pass(child, at(58), "failed");
    expect((await runPass(at(70))).alerts[0]).toMatchObject({ outcome: "quiet" });
    expect(stub.requests).toHaveLength(0);

    // The parent goes silent: one email, one line - the parent's.
    const result = await runPass(at(55 + 61));
    expect(result.alerts[0]).toMatchObject({ outcome: "sent", decision: "raise" });
    const { html, subject } = sent(stub.requests[0]!);
    expect(subject).toContain("silent on 1 station");
    expect(html).toContain("ZZ_PARENT_JACE");
    expect(html).not.toContain("ZZ_CHILD_AHU");
    expect(html).toContain("A station that is read through one of these is silent with it.");
  });

  it("two stations silent: one email listing both, each with its building and its own last pass", async () => {
    const admin = await moduleAdmin();
    const office = await building("ZZTEST Office");
    const lab = await building("ZZTEST Lab");
    const a = await station(office, "ZZ_OFFICE_JACE");
    const c = await station(lab, "ZZ_LAB_JACE", { displayName: "Lab JACE" });
    await pass(a, at(0));
    await pass(c, at(-120));

    const result = await runPass(at(61));
    expect(result.alerts[0]).toMatchObject({ outcome: "sent", decision: "raise", accepted: 1 });
    expect(stub.requests).toHaveLength(1);
    const mail = sent(stub.requests[0]!);
    expect(mail.to).toEqual([admin.email]);
    expect(mail.subject).toBe("PH+B platform alert: the BAS collector is silent on 2 stations");
    expect(mail.html).toContain("ZZ_OFFICE_JACE");
    expect(mail.html).toContain("ZZTEST Office");
    // The name a person gave the station, where there is one.
    expect(mail.html).toContain("Lab JACE");
    expect(mail.html).toContain("ZZTEST Lab");
    expect(mail.html).toContain("(61 minutes ago)");
    expect(mail.html).toContain("(3 hours 1 minute ago)");
    // One audit row for the one email, naming both.
    const rows = await alertRows("alert.raised");
    expect(rows).toHaveLength(1);
    expect((rows[0]!.metadata as { open: string[] }).open.sort()).toEqual([a.toString(), c.toString()].sort());
  });

  it("a station that goes silent while another is already open gets its own email, marked new, and the day's reminder is not what announces it", async () => {
    await moduleAdmin();
    const b = await building();
    const a = await station(b, "ZZ_FIRST");
    const c = await station(b, "ZZ_SECOND");
    await pass(a, at(0));
    await pass(c, at(0));
    for (const m of [15, 30, 45, 60, 75, 90, 105, 120]) await pass(c, at(m));

    await runPass(at(61));
    expect(sent(stub.requests[0]!).subject).toContain("1 station");

    expect((await runPass(at(120))).alerts[0]).toMatchObject({ outcome: "quiet" });
    const second = await runPass(at(120 + 61));
    expect(second.alerts[0]).toMatchObject({ outcome: "sent", decision: "raise" });
    const mail = sent(stub.requests[1]!);
    expect(mail.subject).toBe("PH+B platform alert: the BAS collector is silent on 2 stations");
    expect(mail.html).toContain("<strong>ZZ_SECOND</strong> (new)");
    expect(mail.html).not.toContain("<strong>ZZ_FIRST</strong> (new)");
  });

  it("every module admin gets a message of their own, one address each, never a list", async () => {
    const one = await moduleAdmin("a.admin@phb1899.com");
    const two = await moduleAdmin("b.admin@phb1899.com");
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));

    const result = await runPass(at(61));
    expect(result.alerts[0]).toMatchObject({ outcome: "sent", accepted: 2 });
    expect(stub.requests.map((r) => sent(r).to)).toEqual([[one.email], [two.email]]);
    expect(await alertRows("alert.raised")).toHaveLength(1);
  });

  it("no module admins: nothing is sent, it is logged, and nothing is remembered - so the first person granted the right is told", async () => {
    // A platform admin and a plain BAS user exist; neither is a BAS module admin.
    await platformAdmin();
    const user = await createEmployee();
    await grantModule(user.id, "bas");
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));

    const result = await runPass(at(61));
    expect(result.alerts[0]).toMatchObject({ kind: "collector_silent", outcome: "no_recipients", decision: "raise", accepted: 0 });
    expect(result.alerts[0]!.line).toContain("NOBODY HOLDS THE RIGHT");
    expect(stub.requests).toHaveLength(0);
    expect(await alertRows()).toHaveLength(0);
    const line = logged.map((l) => safeJson(l)).find((l) => l?.event === "alerts.no_recipients");
    expect(line).toMatchObject({ level: "warn", event: "alerts.no_recipients", count: 0 });

    // The right is granted; the next pass sends the FIRST email, not a reminder a day later.
    await grantModuleAdmin(user.id, "bas");
    const next = await runPass(at(76));
    expect(next.alerts[0]).toMatchObject({ outcome: "sent", decision: "raise", accepted: 1 });
    expect(sent(stub.requests[0]!).to).toEqual([user.email]);
  });

  it("an inactive station and a station newer than the threshold are not silence", async () => {
    await moduleAdmin();
    const b = await building();
    await station(b, "ZZ_RETIRED", { isActive: false });
    await station(b, "ZZ_JUST_ADDED", { firstSeenAt: at(30) });
    expect((await runPass(at(61))).alerts[0]).toMatchObject({ outcome: "quiet" });

    // A direct station that has existed for over an hour and never had a successful pass is silent, and the email says never.
    const result = await runPass(at(30 + 61));
    expect(result.alerts[0]).toMatchObject({ outcome: "sent", decision: "raise" });
    expect(sent(stub.requests[0]!).html).toMatch(/<strong>ZZ_JUST_ADDED<\/strong>[\s\S]*?never/);
    expect(sent(stub.requests[0]!).html).not.toContain("ZZ_RETIRED");
  });

  it("the threshold is the named constant, and silence is MORE than it", () => {
    expect(COLLECTOR_SILENT_AFTER_MINUTES).toBe(60);
    const s = { stationId: "1", stationName: "x", buildingName: "y", timezone: NY, lastSuccessAt: at(0), firstSeenAt: at(-DAY) };
    expect(isSilent(s, at(COLLECTOR_SILENT_AFTER_MINUTES))).toBe(false);
    expect(isSilent(s, new Date(at(COLLECTOR_SILENT_AFTER_MINUTES).getTime() + 1))).toBe(true);
  });
});

function safeJson(line: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Alert 2: backup missing
// ---------------------------------------------------------------------------

describe("backup missing", () => {
  const backupPass = (now: Date, dumps: BackupDump[], over: Partial<AlertPassOptions> = {}) =>
    runPass(now, { env: ENV_WITH_BACKUP, backupStore: storeOf(dumps), ...over });
  const backupOf = (result: AlertPassResult) => result.alerts.find((a) => a.kind === "backup_missing")!;
  const H = 60;

  it("the newest dump 25 h 59 min old: nothing. 26 h exactly: nothing. 26 h 1 min: one email to the platform admin, with the dump's name, time and size", async () => {
    const admin = await platformAdmin("platform.admin@phb1899.com");
    // A module admin is NOT who the backup alert is for.
    await moduleAdmin();
    const dumps = [dump(at(0), 803_400_000, "phb_platform_2026-12-09_1500Z.dump"), dump(at(-DAY))];

    expect(backupOf(await backupPass(at(26 * H - 1), dumps))).toMatchObject({ outcome: "quiet" });
    expect(backupOf(await backupPass(at(26 * H), dumps))).toMatchObject({ outcome: "quiet" });
    expect(stub.requests).toHaveLength(0);

    const result = await backupPass(at(26 * H + 1), dumps);
    expect(backupOf(result)).toMatchObject({ outcome: "sent", decision: "raise", accepted: 1 });
    expect(stub.requests).toHaveLength(1);
    const mail = sent(stub.requests[0]!);
    expect(mail.to).toEqual([admin.email]);
    expect(mail.subject).toBe("PH+B platform alert: the nightly database backup is missing");
    expect(mail.header).toBe(`alert:backup_missing:raise:${at(26 * H + 1).toISOString()}`);
    expect(mail.html).toContain("Newest backup in storage: <strong>phb_platform_2026-12-09_1500Z.dump</strong>");
    expect(mail.html).toContain("Written: Wed, Dec 9, 2026, 10:00 AM EST (26 hours 1 minute ago)");
    expect(mail.html).toContain("Size: 803.4 MB");
    expect(mail.html).toContain("more than 26 hours old");
    expect(mail.html).toContain(ALERT_RUNBOOK_ENTRY.backup_missing);
    expect(mail.html).toContain("judged from the backup itself, in storage, not from whether the backup job reported success");
    expect(mail.html).toContain("Sent by the PH+B platform to every active platform admin.");
  });

  it("still missing 10 minutes later: no second email. 24 hours later: one reminder", async () => {
    await platformAdmin();
    const dumps = [dump(at(0))];
    await backupPass(at(26 * H + 1), dumps);
    expect(stub.requests).toHaveLength(1);

    expect(backupOf(await backupPass(at(26 * H + 11), dumps))).toMatchObject({ outcome: "quiet" });
    expect(backupOf(await backupPass(at(26 * H + DAY), dumps))).toMatchObject({ outcome: "quiet" });
    expect(stub.requests).toHaveLength(1);

    expect(backupOf(await backupPass(at(26 * H + 1 + DAY), dumps))).toMatchObject({ outcome: "sent", decision: "remind" });
    expect(stub.requests).toHaveLength(2);
    expect(sent(stub.requests[1]!).subject).toBe("Reminder: the nightly database backup is still missing");
    expect(backupOf(await backupPass(at(26 * H + 16 + DAY), dumps))).toMatchObject({ outcome: "quiet" });
  });

  it("a new full-sized dump arrives: one recovered email, then nothing", async () => {
    await platformAdmin();
    const old = [dump(at(0))];
    await backupPass(at(26 * H + 1), old);

    const fresh = [...old, dump(at(27 * H), 805_000_000, "phb_platform_2026-12-10_1800Z.dump")];
    const result = await backupPass(at(27 * H + 5), fresh);
    expect(backupOf(result)).toMatchObject({ outcome: "sent", decision: "recover", accepted: 1 });
    const mail = sent(stub.requests[1]!);
    expect(mail.subject).toBe("Recovered: the nightly database backup is back");
    expect(mail.html).toContain("phb_platform_2026-12-10_1800Z.dump");

    expect(backupOf(await backupPass(at(27 * H + 20), fresh))).toMatchObject({ outcome: "quiet" });
    expect(backupOf(await backupPass(at(27 * H + DAY), fresh))).toMatchObject({ outcome: "quiet" });
    expect(stub.requests).toHaveLength(2);
    expect((await alertRows()).map((r) => r.action)).toEqual(["alert.raised", "alert.recovered"]);
  });

  it("no platform admins: nothing is sent and it is logged", async () => {
    // A module admin exists - and receives nothing about the backup.
    await moduleAdmin();
    const result = await backupPass(at(26 * H + 1), [dump(at(0))]);
    expect(backupOf(result)).toMatchObject({ outcome: "no_recipients", decision: "raise" });
    expect(stub.requests).toHaveLength(0);
    expect(await alertRows()).toHaveLength(0);
    expect(logged.map(safeJson).some((l) => l?.event === "alerts.no_recipients" && typeof l.reason === "string" && l.reason.startsWith("Backup missing"))).toBe(true);
  });

  it("every platform admin gets a message of their own; a disabled admin gets nothing", async () => {
    const one = await platformAdmin("a.owner@phb1899.com");
    const two = await platformAdmin("b.owner@phb1899.com");
    await createEmployee({ isPlatformAdmin: true, status: "disabled", email: "gone.owner@phb1899.com" });
    const result = await backupPass(at(26 * H + 1), [dump(at(0))]);
    expect(backupOf(result)).toMatchObject({ outcome: "sent", accepted: 2 });
    expect(stub.requests.map((r) => sent(r).to)).toEqual([[one.email], [two.email]]);
  });

  it("the newest dump is too small: missing, however recent, and whatever full-sized dump sits beside it", async () => {
    await platformAdmin();
    const dumps = [dump(at(-DAY), 803_000_000), dump(at(0), 400_000, "phb_platform_2026-12-09_1500Z.dump")];
    const result = await backupPass(at(30), dumps);
    expect(backupOf(result)).toMatchObject({ outcome: "sent", decision: "raise" });
    const mail = sent(stub.requests[0]!);
    expect(mail.html).toContain("The newest backup is 0.4 MB, under the 10.0 MB a real backup of this database is never smaller than.");
    expect(mail.html).toContain("Size: 0.4 MB");
    expect((await alertRows("alert.raised"))[0]!.metadata).toMatchObject({ alert: "backup_missing", reason: "too_small", minBytes: 10_000_000 });
  });

  it("no dump at all is a missing backup", async () => {
    await platformAdmin();
    const result = await backupPass(at(0), []);
    expect(backupOf(result)).toMatchObject({ outcome: "sent", decision: "raise" });
    expect(sent(stub.requests[0]!).html).toContain("The backup storage holds no backup at all.");
    expect(sent(stub.requests[0]!).html).toContain("Newest backup in storage: none.");
  });

  it("the numbers are the named constants, and the verdict reads only the newest dump", () => {
    expect(BACKUP_MISSING_AFTER_HOURS).toBe(26);
    expect(DEFAULT_BACKUP_MIN_BYTES).toBe(10_000_000);
    const min = DEFAULT_BACKUP_MIN_BYTES;
    expect(judgeBackup([dump(at(0))], new Date(T0.getTime() + 26 * HOUR_MS), min)).toMatchObject({ missing: false });
    expect(judgeBackup([dump(at(0))], new Date(T0.getTime() + 26 * HOUR_MS + 1), min)).toMatchObject({ missing: true, reason: "too_old" });
    expect(judgeBackup([dump(at(0), min)], at(5), min)).toMatchObject({ missing: false });
    expect(judgeBackup([dump(at(0), min - 1)], at(5), min)).toMatchObject({ missing: true, reason: "too_small" });
    expect(judgeBackup([], at(5), min)).toEqual({ missing: true, reason: "no_dump", newest: null });
    // The newest is by date written, wherever it sits in the listing.
    expect(judgeBackup([dump(at(60)), dump(at(-DAY)), dump(at(0))], at(61), min)).toMatchObject({ missing: false, newest: { lastModified: at(60) } });
  });

  it("not configured here: the backup is not checked, says so, and the collector alert still runs", async () => {
    await moduleAdmin();
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));
    const result = await runPass(at(61), { env: ENV_NO_BACKUP, backupStore: null });
    expect(result.alerts.map((a) => [a.kind, a.outcome])).toEqual([
      ["collector_silent", "sent"],
      ["backup_missing", "skipped"],
    ]);
    expect(backupOf(result).line).toContain("not checked");
  });

  it("the container cannot be listed: caught, logged, the pass carries on with the other alert, and nothing is said about the backup", async () => {
    await moduleAdmin();
    await platformAdmin();
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));
    const broken: BackupStore = {
      listDumps: async () => {
        throw new BackupListError("The backup container could not be listed: status=403 code=AuthorizationPermissionMismatch requestId=abc.");
      },
    };
    const result = await runPass(at(61), { env: ENV_WITH_BACKUP, backupStore: broken });
    expect(result.alerts.map((a) => [a.kind, a.outcome])).toEqual([
      ["collector_silent", "sent"],
      ["backup_missing", "check_failed"],
    ]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("status=403");
    expect(logged.map(safeJson).some((l) => l?.event === "alerts.check_failed")).toBe(true);
    expect((await alertRows()).map((r) => r.action)).toEqual(["alert.raised"]);
  });
});

// ---------------------------------------------------------------------------
// Reading the backup container
// ---------------------------------------------------------------------------

describe("the backup container is listed with the identity's token, read-only", () => {
  const xml = (blobs: Array<{ name: string; modified: string; length: number }>, marker = "") =>
    `<?xml version="1.0" encoding="utf-8"?><EnumerationResults ServiceEndpoint="https://example.blob.core.windows.net/" ContainerName="dumps"><Blobs>` +
    blobs
      .map(
        (b) =>
          `<Blob><Name>${b.name}</Name><Properties><Creation-Time>${b.modified}</Creation-Time><Last-Modified>${b.modified}</Last-Modified><Etag>0x1</Etag><Content-Length>${b.length}</Content-Length><Content-Type>application/octet-stream</Content-Type><BlobType>BlockBlob</BlobType></Properties><OrMetadata /></Blob>`,
      )
      .join("") +
    `</Blobs>${marker.length > 0 ? `<NextMarker>${marker}</NextMarker>` : "<NextMarker />"}</EnumerationResults>`;

  it("one GET per page with a Bearer token and the storage version; only .dump blobs; every page read", async () => {
    const calls: Array<{ url: string; method: string; headers: Headers }> = [];
    const pages = [
      xml([{ name: "phb_platform_2026-12-08_0830Z.dump", modified: "Tue, 08 Dec 2026 08:35:10 GMT", length: 803_000_000 }, { name: "notes.txt", modified: "Tue, 08 Dec 2026 09:00:00 GMT", length: 12 }], "page2"),
      xml([{ name: "phb_platform_2026-12-09_0830Z.dump", modified: "Wed, 09 Dec 2026 08:35:44 GMT", length: 805_100_000 }]),
    ];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), method: init?.method ?? "GET", headers: new Headers(init?.headers as HeadersInit) });
      return new Response(pages[calls.length - 1], { status: 200 });
    };
    const store = createAzureBackupStore(
      { blobEndpoint: "https://example.blob.core.windows.net/", container: "dumps", managedIdentityClientId: null },
      { fetchImpl, token: async () => "storage-token" },
    );
    const dumps = await store.listDumps();
    expect(dumps).toEqual([
      { name: "phb_platform_2026-12-08_0830Z.dump", lastModified: new Date("2026-12-08T08:35:10Z"), bytes: 803_000_000 },
      { name: "phb_platform_2026-12-09_0830Z.dump", lastModified: new Date("2026-12-09T08:35:44Z"), bytes: 805_100_000 },
    ]);
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET"]);
    expect(calls[0]!.url).toBe("https://example.blob.core.windows.net/dumps?restype=container&comp=list&maxresults=5000");
    expect(calls[1]!.url).toBe("https://example.blob.core.windows.net/dumps?restype=container&comp=list&maxresults=5000&marker=page2");
    for (const c of calls) {
      expect(c.headers.get("authorization")).toBe("Bearer storage-token");
      expect(c.headers.get("x-ms-version")).toBe(STORAGE_API_VERSION);
      // No SAS, no key: nothing secret is ever in the address.
      expect(c.url).not.toMatch(/sig=|sv=|se=|storage-token/);
    }
  });

  it("a refusal is an error carrying the status, the service's code and its request id - never the token, never the body", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(`<?xml version="1.0"?><Error><Code>AuthorizationPermissionMismatch</Code><Message>This request is not authorized. secret-detail</Message></Error>`, {
        status: 403,
        headers: { "x-ms-request-id": "req-123" },
      });
    const store = createAzureBackupStore(
      { blobEndpoint: "https://example.blob.core.windows.net", container: "dumps", managedIdentityClientId: null },
      { fetchImpl, token: async () => "storage-token" },
    );
    const error = await store.listDumps().then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BackupListError);
    expect((error as Error).message).toBe("The backup container could not be listed: status=403 code=AuthorizationPermissionMismatch requestId=req-123.");
    expect((error as Error).message).not.toMatch(/storage-token|secret-detail/);
  });

  it("a blob whose date or size cannot be read is an error, not a blob left out", () => {
    expect(() => parseBlobList("<Blobs><Blob><Name>x.dump</Name><Properties><Last-Modified>not a date</Last-Modified><Content-Length>5</Content-Length></Properties></Blob></Blobs>")).toThrow(BackupListError);
    expect(parseBlobList("<Blobs></Blobs><NextMarker />")).toEqual({ blobs: [], nextMarker: null });
    expect(parseBlobList(xml([{ name: "a&amp;b.dump", modified: "Wed, 09 Dec 2026 08:35:44 GMT", length: 1 }])).blobs[0]!.name).toBe("a&b.dump");
  });

  it("the store has no method that writes, and the module makes no request but GET", () => {
    const source = readFileSync(path.join(ROOT, "lib/alerts/backup.ts"), "utf8");
    expect(source.match(/method: "([A-Z]+)"/g)).toEqual(['method: "GET"']);
    expect(source).not.toMatch(/method: "(PUT|POST|DELETE|PATCH)"/);
    expect(Object.keys(storeOf([]))).toEqual(["listDumps"]);
  });
});

// ---------------------------------------------------------------------------
// Sending: the gate, failures, and the promise never to throw
// ---------------------------------------------------------------------------

describe("sending never fails the pass, and nothing is remembered for an email that did not go", () => {
  async function silentStation() {
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));
    return s;
  }

  it("mail sending throws for every recipient: the pass completes, says so, and the next pass sends", async () => {
    await moduleAdmin();
    await silentStation();
    const throwing: AlertMailer = {
      allowSend: true,
      send: async (mail) => {
        throw new Error(`Graph is down while sending to ${mail.to}`);
      },
    };
    const result = await runPass(at(61), { mailer: throwing });
    expect(result.alerts[0]).toMatchObject({ kind: "collector_silent", outcome: "send_failed", decision: "raise", accepted: 0, failed: 1 });
    expect(result.alerts[0]!.line).toContain("the next pass tries again");
    // The recipient's address is in the mailer's error and never in the log or the line.
    expect(result.alerts[0]!.line).not.toMatch(/@phb1899\.com/);
    expect(logged.join("\n")).not.toMatch(/@phb1899\.com/);
    expect(logged.map(safeJson).some((l) => l?.event === "alerts.send_failed" && l.level === "error")).toBe(true);
    expect(await alertRows()).toHaveLength(0);

    const next = await runPass(at(76));
    expect(next.alerts[0]).toMatchObject({ outcome: "sent", decision: "raise" });
    expect(stub.requests).toHaveLength(1);
  });

  it("Graph refuses one of two recipients: the alert counts as sent, the row says one failed, and there is no second email", async () => {
    await moduleAdmin("a.admin@phb1899.com");
    await moduleAdmin("b.admin@phb1899.com");
    await silentStation();
    stub = createGraphStub((request, index) =>
      sent(request).to[0] === "b.admin@phb1899.com"
        ? new Response(JSON.stringify({ error: { code: "ErrorInvalidRecipients" } }), { status: 400, headers: { "request-id": `bad-${index}` } })
        : accepted(request, index),
    );
    const result = await runPass(at(61));
    expect(result.alerts[0]).toMatchObject({ outcome: "sent", accepted: 1, failed: 1 });
    const row = (await alertRows("alert.raised"))[0]!;
    expect(row.metadata).toMatchObject({ recipients: 1, failed: 1 });
    expect((await runPass(at(76))).alerts[0]).toMatchObject({ outcome: "quiet" });
  });

  it("sending is disabled here: the alert is logged, no request is made, nothing is remembered, and opening the gate sends the first email", async () => {
    await moduleAdmin();
    await silentStation();
    const closed = await runPass(at(61), { mailer: mailerOver(stub, { allowSend: false }) });
    expect(closed.alerts[0]).toMatchObject({ outcome: "send_disabled", decision: "raise", accepted: 0 });
    expect(closed.alerts[0]!.line).toContain("SENDING IS DISABLED here (BAS_REPORTS_ALLOW_SEND)");
    expect(closed.errors).toEqual([]);
    expect(stub.requests).toHaveLength(0);
    expect(stub.tokenCalls()).toBe(0);
    expect(await alertRows()).toHaveLength(0);
    expect(logged.map(safeJson).some((l) => l?.event === "alerts.not_sent" && l.count === 1)).toBe(true);

    // No sender at all reads the same.
    expect((await runPass(at(62), { mailer: null })).alerts[0]).toMatchObject({ outcome: "send_disabled" });

    const open = await runPass(at(76));
    expect(open.alerts[0]).toMatchObject({ outcome: "sent", decision: "raise" });
    expect(stub.requests).toHaveLength(1);
  });

  it("outside production the sender refuses an address that is not the company's, and the pass still completes", async () => {
    await moduleAdmin("someone@contractor.example");
    await silentStation();
    const result = await runPass(at(61), { mailer: mailerOver(stub, { production: false, clientSecret: "dev-only" }) });
    expect(result.alerts[0]).toMatchObject({ outcome: "send_failed", failed: 1 });
    expect(stub.requests).toHaveLength(0);
    expect(result.alerts[0]!.line).not.toContain("contractor.example");
  });

  it("the one switch: alerts off checks nothing, sends nothing and remembers nothing; back on, the pass picks up", async () => {
    await moduleAdmin();
    await silentStation();
    const off = await runPass(at(61), { env: { enabled: false, backup: null } });
    expect(off).toEqual({ enabled: false, alerts: [], tests: [], errors: [] });
    expect(stub.requests).toHaveLength(0);
    expect(await alertRows()).toHaveLength(0);
    expect((await runPass(at(76))).alerts[0]).toMatchObject({ outcome: "sent", decision: "raise" });
  });

  it("the switch is on unless it is exactly 'false', and the backup is checked only where it is configured", () => {
    expect(alertsEnabled({})).toBe(true);
    expect(alertsEnabled({ PLATFORM_ALERTS_ENABLED: "" })).toBe(true);
    expect(alertsEnabled({ PLATFORM_ALERTS_ENABLED: "true" })).toBe(true);
    expect(alertsEnabled({ PLATFORM_ALERTS_ENABLED: "False" })).toBe(true);
    expect(alertsEnabled({ PLATFORM_ALERTS_ENABLED: "false" })).toBe(false);

    expect(readAlertEnv({})).toEqual({ enabled: true, backup: null });
    expect(readAlertEnv({ BACKUP_BLOB_ENDPOINT: "", BACKUP_CONTAINER: "", BACKUP_MIN_BYTES: "10000000" }).backup).toBeNull();
    expect(readAlertEnv({ BACKUP_BLOB_ENDPOINT: " https://x.blob.core.windows.net/ ", BACKUP_CONTAINER: "dumps", BACKUP_MIN_BYTES: "25000000", GRAPH_MANAGED_IDENTITY_CLIENT_ID: "id-1" }).backup).toEqual({
      blobEndpoint: "https://x.blob.core.windows.net/",
      container: "dumps",
      minBytes: 25_000_000,
      managedIdentityClientId: "id-1",
    });
    // A blank or unreadable floor is the job's default, never zero.
    for (const bad of [undefined, "", "0", "ten", "-5"]) {
      expect(readAlertEnv({ BACKUP_BLOB_ENDPOINT: "https://x/", BACKUP_CONTAINER: "dumps", BACKUP_MIN_BYTES: bad }).backup!.minBytes).toBe(DEFAULT_BACKUP_MIN_BYTES);
    }
  });
});

// ---------------------------------------------------------------------------
// What is written down, and what is never written anywhere
// ---------------------------------------------------------------------------

describe("every alert sent is one audit row, and that row is the alert's memory", () => {
  it("the row: the platform as actor, the alert, what is open, counts and employee ids - never an address", async () => {
    const admin = await moduleAdmin("controls.admin@phb1899.com");
    const b = await building("ZZTEST Office");
    const s = await station(b, "ZZ_OFFICE_JACE");
    await pass(s, at(0));
    await runPass(at(61));

    const rows = await alertRows();
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.action).toBe("alert.raised");
    expect(row.actorEmployeeId).toBeNull();
    expect(row.moduleKey).toBe("bas");
    expect(row.occurredAt).toEqual(at(61));
    expect(row.metadata).toEqual({
      alert: "collector_silent",
      open: [s.toString()],
      started: [s.toString()],
      cleared: [],
      recipients: 1,
      failed: 0,
      recipientEmployeeIds: [admin.id],
      stations: [{ stationId: s.toString(), stationName: "ZZ_OFFICE_JACE", buildingName: "ZZTEST Office", lastSuccessAt: at(0).toISOString() }],
    });
    expect(JSON.stringify(row.metadata)).not.toContain("@");
    expect(await readAlertState("collector_silent")).toEqual({ open: [s.toString()], lastNotifiedAt: at(61) });
    // The backup alert's memory is its own.
    expect(await readAlertState("backup_missing")).toEqual(NO_ALERT_STATE);

    expect(describeAuditEvent(row).sentence).toBe("The platform sent the collector silent alert to 1 recipient: 1 station silent (ZZ_OFFICE_JACE)");
  });

  it("each kind of row has a sentence", async () => {
    await platformAdmin();
    await runPass(at(0), { env: ENV_WITH_BACKUP, backupStore: storeOf([]) });
    await runPass(at(DAY), { env: ENV_WITH_BACKUP, backupStore: storeOf([]) });
    await runPass(at(DAY + 15), { env: ENV_WITH_BACKUP, backupStore: storeOf([dump(at(DAY + 10))]) });
    const sentences = (await alertRows()).map((r) => describeAuditEvent(r).sentence);
    expect(sentences).toEqual([
      "The platform sent the backup missing alert to 1 recipient: no backup in storage",
      "The platform sent a reminder that the backup missing alert is still open to 1 recipient: no backup in storage",
      "The platform sent the backup missing recovery email to 1 recipient",
    ]);
    expect((await alertRows()).every((r) => r.moduleKey === null)).toBe(true);
  });

  it("no email and no log line carries a secret, a connection string, a storage address or a token", async () => {
    await moduleAdmin();
    await platformAdmin();
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));
    await runPass(at(26 * 60 + 1), { env: ENV_WITH_BACKUP, backupStore: storeOf([dump(at(0))]) });
    expect(stub.requests).toHaveLength(2);
    const everything = [...stub.requests.map((r) => sent(r).html + sent(r).subject), ...logged].join("\n");
    expect(everything).not.toMatch(/postgres(ql)?:\/\//i);
    expect(everything).not.toMatch(/password|secret|api[_-]?key|Bearer |test-access-token/i);
    expect(everything).not.toMatch(/blob\.core\.windows\.net|sig=|\bsv=/);
    expect(everything).not.toContain(process.env.DATABASE_URL!);
    // The only links are to the platform's own address.
    const links = stub.requests.flatMap((r) => [...sent(r).html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!));
    expect(links.every((l) => l.startsWith("https://platform.example.test/"))).toBe(true);
  });

  it("a station's name is escaped: it is typed by a person", () => {
    const { html } = buildCollectorEmail({
      mode: "raise",
      now: at(61),
      silent: [{ stationId: "1", stationName: `<script>alert("x")</script>`, buildingName: "A & B", timezone: NY, lastSuccessAt: at(0), firstSeenAt: at(-DAY) }],
      startedIds: ["1"],
      cleared: [],
      platformUrl: null,
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).toContain("A &amp; B");
    // With no platform address, the email names the screen instead of linking.
    expect(html).toContain("On the platform: Building Automation, then Collection Health.");
    expect(html).not.toContain("href=");
  });

  it("ages and sizes read the way a person says them", () => {
    expect(formatAge(at(0), at(61))).toBe("61 minutes");
    expect(formatAge(at(0), at(1))).toBe("1 minute");
    expect(formatAge(at(0), at(180))).toBe("3 hours");
    expect(formatAge(at(0), at(2856))).toBe("47 hours 36 minutes");
    expect(formatAge(at(0), at(3 * DAY + 120))).toBe("3 days 2 hours");
    expect(formatBytes(803_400_000)).toBe("803.4 MB");
    expect(formatBytes(1_250_000_000)).toBe("1.3 GB");
    expect(formatBytes(40_000)).toBe("40 kB");
    expect(buildBackupEmail({ mode: "raise", now: at(0), verdict: { missing: true, reason: "no_dump", newest: null }, minBytes: 1, platformUrl: null }).html).toContain("no backup at all");
  });
});

// ---------------------------------------------------------------------------
// Who receives
// ---------------------------------------------------------------------------

describe("recipients are read from the access model at send time", () => {
  it("collector: active BAS module admins only. Backup: active platform admins only. Neither implies the other", async () => {
    const basAdmin = await moduleAdmin("bas.admin@phb1899.com");
    const owner = await platformAdmin("owner@phb1899.com");
    const both = await createEmployee({ isPlatformAdmin: true, email: "both@phb1899.com" });
    await grantModule(both.id, "bas");
    await grantModuleAdmin(both.id, "bas");
    const plain = await createEmployee({ email: "plain.user@phb1899.com" });
    await grantModule(plain.id, "bas");
    const disabled = await createEmployee({ status: "disabled", isPlatformAdmin: true, email: "disabled@phb1899.com" });
    await grantModule(disabled.id, "bas");
    await grantModuleAdmin(disabled.id, "bas");
    // A never-signed-in bootstrap admin is still an admin.
    const bootstrap = await createEmployee({ isPlatformAdmin: true, entraOid: null, profileCompleted: false, email: "bootstrap.admin@phb1899.com" });

    expect((await alertRecipients("collector_silent")).map((r) => r.email)).toEqual([basAdmin.email, both.email]);
    expect((await alertRecipients("backup_missing")).map((r) => r.email)).toEqual([bootstrap.email, both.email, owner.email].sort());
  });

  it("a module admin of a hidden module is nobody's recipient, exactly as they can open nothing", async () => {
    await moduleAdmin();
    await testDb.module.update({ where: { key: "bas" }, data: { status: "hidden" } });
    expect(await alertRecipients("collector_silent")).toEqual([]);
  });

  it("the list is read on every pass: revoke the right between two emails and the reminder goes to whoever holds it then", async () => {
    const first = await moduleAdmin("first@phb1899.com");
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));
    await runPass(at(61));
    expect(sent(stub.requests[0]!).to).toEqual([first.email]);

    await testDb.moduleGrant.update({ where: { employeeId_moduleKey: { employeeId: first.id, moduleKey: "bas" } }, data: { isModuleAdmin: false } });
    const second = await moduleAdmin("second@phb1899.com");
    await runPass(at(61 + DAY));
    expect(sent(stub.requests[1]!).to).toEqual([second.email]);
  });

  it("no address is written in the alert code, the scheduler or the template's alert settings", () => {
    const files = [...readdirSync(path.join(ROOT, "lib/alerts")).map((f) => `lib/alerts/${f}`), "scripts/bas-reports-scheduler.ts", "app/api/admin/alerts/test/route.ts"];
    for (const file of files) {
      expect(readFileSync(path.join(ROOT, file), "utf8"), file).not.toMatch(/[A-Za-z0-9._-]+@[A-Za-z0-9-]+\.[a-z]{2,}/);
    }
  });
});

// ---------------------------------------------------------------------------
// The test alert
// ---------------------------------------------------------------------------

describe("a test alert: asked for by a platform admin, sent by the scheduler, and it changes no alert's state", () => {
  const post = (body: unknown) =>
    new Request("http://localhost/api/admin/alerts/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  it("the route is for platform admins only: a module admin is refused and nothing is written", async () => {
    const basAdmin = await moduleAdmin();
    signedInAs(basAdmin.entraOid!);
    const response = await testAlertRoute(post({ alert: "collector_silent" }));
    expect(response.status).toBe(403);
    expect(await alertRows()).toHaveLength(0);

    authMock.mockResolvedValue(null as never);
    expect((await testAlertRoute(post({ alert: "collector_silent" }))).status).toBe(401);
    expect(await alertRows()).toHaveLength(0);
  });

  it("a platform admin asks: one audit row, no email from the web app, and a second press while it waits is refused", async () => {
    const owner = await platformAdmin();
    await moduleAdmin();
    await moduleAdmin();
    signedInAs(owner.entraOid!);

    const response = await testAlertRoute(post({ alert: "collector_silent" }));
    expect(response.status).toBe(202);
    expect(((await response.json()) as { data: { alert: string; recipients: number } }).data).toMatchObject({ alert: "collector_silent", recipients: 2 });
    expect(stub.requests).toHaveLength(0);
    const rows = await alertRows();
    expect(rows.map((r) => [r.action, r.actorEmployeeId, (r.metadata as { alert: string }).alert])).toEqual([["alert.test_requested", owner.id, "collector_silent"]]);
    expect(describeAuditEvent(rows[0]!).sentence).toBe(`${owner.firstName} ${owner.lastName} asked for a test of the collector silent alert`);

    const again = await testAlertRoute(post({ alert: "collector_silent" }));
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe("test_already_waiting");
    expect(await alertRows()).toHaveLength(1);
    // The other alert's test is its own.
    expect((await testAlertRoute(post({ alert: "backup_missing" }))).status).toBe(202);

    for (const bad of [{}, { alert: "everything" }, { alert: 7 }, null]) {
      expect((await testAlertRoute(post(bad))).status).toBe(422);
    }
    expect(await alertRows()).toHaveLength(2);
  });

  it("the next pass sends it to the alert's real recipients, clearly labelled TEST, once", async () => {
    const owner = await platformAdmin("owner@phb1899.com");
    const one = await moduleAdmin("a.admin@phb1899.com");
    const two = await moduleAdmin("b.admin@phb1899.com");
    expect(await requestTestAlert("collector_silent", owner.id, at(0))).toEqual({ ok: true, requestedAt: at(0) });

    const result = await runPass(at(10));
    expect(result.tests).toHaveLength(1);
    expect(result.tests[0]).toMatchObject({ kind: "collector_silent", outcome: "sent", accepted: 2, failed: 0 });
    expect(stub.requests.map((r) => sent(r).to)).toEqual([[one.email], [two.email]]);
    const mail = sent(stub.requests[0]!);
    expect(mail.subject).toBe("TEST, nothing is wrong: PH+B platform alert (BAS collector silent)");
    expect(mail.html.indexOf("THIS IS A TEST.")).toBeGreaterThan(-1);
    expect(mail.html.indexOf("THIS IS A TEST.")).toBeLessThan(mail.html.indexOf("What to check first"));
    expect(mail.html).toContain("EXAMPLE_STATION");
    expect(mail.html).toContain(ALERT_RUNBOOK_ENTRY.collector_silent);
    expect(mail.html).toContain("This was a test. It changed nothing and no reminder follows.");
    expect(mail.header).toBe(`alert-test:collector_silent:${at(10).toISOString()}`);

    const rows = await alertRows();
    expect(rows.map((r) => r.action)).toEqual(["alert.test_requested", "alert.test_sent"]);
    expect(rows[1]!.metadata).toMatchObject({ alert: "collector_silent", requestIds: [rows[0]!.id], recipients: 2, failed: 0 });
    expect(describeAuditEvent(rows[1]!).sentence).toBe("The platform sent a TEST of the collector silent alert to 2 recipients");

    // Answered: nothing more, on this pass or any later one.
    expect((await runPass(at(25))).tests).toEqual([]);
    expect(await pendingTestRequests(at(25))).toEqual([]);
    expect(stub.requests).toHaveLength(2);
  });

  it("the backup test goes to the platform admins, with an example dump", async () => {
    const owner = await platformAdmin("owner@phb1899.com");
    await moduleAdmin();
    await requestTestAlert("backup_missing", owner.id, at(0));
    const result = await runPass(at(5));
    expect(result.tests[0]).toMatchObject({ kind: "backup_missing", outcome: "sent", accepted: 1 });
    const mail = sent(stub.requests[0]!);
    expect(mail.to).toEqual([owner.email]);
    expect(mail.subject).toBe("TEST, nothing is wrong: PH+B platform alert (nightly database backup missing)");
    expect(mail.html).toContain("THIS IS A TEST.");
    expect(mail.html).toContain("example_2026-01-01_0830Z.dump");
    expect(mail.html).toContain(ALERT_RUNBOOK_ENTRY.backup_missing);
  });

  it("a test changes no alert state: not while an alert is open, and not while none is", async () => {
    const owner = await platformAdmin();
    await moduleAdmin();
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));

    // Nothing open: a test now does not stand in for the real first email later.
    await requestTestAlert("collector_silent", owner.id, at(5));
    await runPass(at(10));
    expect(await readAlertState("collector_silent")).toEqual(NO_ALERT_STATE);
    const raised = await runPass(at(61));
    expect(raised.alerts[0]).toMatchObject({ outcome: "sent", decision: "raise" });
    const open = await readAlertState("collector_silent");
    expect(open).toEqual({ open: [s.toString()], lastNotifiedAt: at(61) });

    // Open: a test neither reminds, nor resets the day, nor closes it.
    await requestTestAlert("collector_silent", owner.id, at(100));
    const during = await runPass(at(105));
    expect(during.alerts[0]).toMatchObject({ outcome: "quiet" });
    expect(during.tests[0]).toMatchObject({ outcome: "sent" });
    expect(await readAlertState("collector_silent")).toEqual(open);
    // The reminder still comes 24 hours after the REAL email, not after the test.
    expect((await runPass(at(61 + DAY - 1))).alerts[0]).toMatchObject({ outcome: "quiet" });
    expect((await runPass(at(61 + DAY))).alerts[0]).toMatchObject({ outcome: "sent", decision: "remind" });
    expect((await alertRows()).map((r) => r.action)).toEqual([
      "alert.test_requested",
      "alert.test_sent",
      "alert.raised",
      "alert.test_requested",
      "alert.test_sent",
      "alert.reminded",
    ]);
  });

  it("a test nobody answered within the hour is dropped, and one asked for while sending is disabled waits for the gate", async () => {
    const owner = await platformAdmin();
    await moduleAdmin();
    await requestTestAlert("collector_silent", owner.id, at(0));

    const closed = await runPass(at(10), { mailer: mailerOver(stub, { allowSend: false }) });
    expect(closed.tests[0]).toMatchObject({ outcome: "send_disabled" });
    expect(stub.requests).toHaveLength(0);
    expect(await alertRows("alert.test_sent")).toHaveLength(0);

    expect(TEST_REQUEST_VALID_MINUTES).toBe(60);
    expect(await pendingTestRequests(at(59))).toHaveLength(1);
    expect(await pendingTestRequests(at(60))).toEqual([]);
    expect((await runPass(at(61))).tests).toEqual([]);
    expect(stub.requests).toHaveLength(0);
    // Dropped, so the button works again.
    expect(await requestTestAlert("collector_silent", owner.id, at(62))).toMatchObject({ ok: true });
  });

  it("with alerts switched off a test is not sent either", async () => {
    const owner = await platformAdmin();
    await moduleAdmin();
    await requestTestAlert("collector_silent", owner.id, at(0));
    expect(await runPass(at(5), { env: { enabled: false, backup: null } })).toMatchObject({ enabled: false, tests: [] });
    expect(stub.requests).toHaveLength(0);
  });

  it("the test email is the real email's wording over example figures, for both alerts", () => {
    for (const kind of ALERT_KINDS) {
      const email = buildTestEmail(kind, at(0), "https://platform.example.test");
      expect(email.subject.startsWith("TEST, nothing is wrong:")).toBe(true);
      expect(email.html).toContain("THIS IS A TEST.");
      expect(email.html).toContain("What to check first, in this order:");
      expect(email.html).toContain(ALERT_RUNBOOK_ENTRY[kind]);
      expect(email.html).not.toContain("One reminder follows");
    }
  });

  it("Admin -> Alerts draws a card per alert with its count and one button, greyed while a test waits", () => {
    const rows: AlertViewRow[] = [
      { kind: "collector_silent", label: "Collector silent", audience: "every active Building Automation module admin", recipients: 2, open: 1, last: { words: "Problem email sent", when: "Wed, Dec 9, 2026, 10:00 AM EST" }, testWaitingSince: null },
      { kind: "backup_missing", label: "Backup missing", audience: "every active platform admin", recipients: 0, open: 0, last: null, testWaitingSince: "Wed, Dec 9, 2026, 10:10 AM EST" },
    ];
    const html = renderToStaticMarkup(createElement(AlertsView, { rows }));
    expect(html).toContain("Collector silent");
    expect(html).toContain("2 people");
    expect(html).toContain("Problem email sent, Wed, Dec 9, 2026, 10:00 AM EST");
    expect(html).toContain("Nobody: no active person holds the right");
    expect(html).toContain("None yet");
    expect(html).toContain("A test asked for Wed, Dec 9, 2026, 10:10 AM EST is waiting for the scheduler.");
    expect(html.match(/Send test alert/g)).toHaveLength(2);
    const button = (kind: string) => html.match(new RegExp(`<button[^>]*data-testid="alert-test-${kind}"[^>]*>`))?.[0] ?? "";
    // The attribute, not the kit's "disabled:" style classes.
    expect(button("collector_silent")).not.toContain(' disabled=""');
    expect(button("backup_missing")).toContain(' disabled=""');
    expect(html).not.toContain("@");
  });

  it("Admin -> Alerts reads counts, the last email and a waiting test - and no address", async () => {
    const owner = await platformAdmin();
    await moduleAdmin();
    await moduleAdmin();
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));
    await runPass(at(61));
    await requestTestAlert("backup_missing", owner.id, at(70));

    const rows = await getAlertAdminRows(at(75));
    expect(rows).toEqual([
      {
        kind: "collector_silent",
        label: "Collector silent",
        audience: "every active Building Automation module admin",
        recipients: 2,
        open: 1,
        lastAction: "alert.raised",
        lastNotifiedAt: at(61).toISOString(),
        testWaitingSince: null,
      },
      {
        kind: "backup_missing",
        label: "Backup missing",
        audience: "every active platform admin",
        recipients: 1,
        open: 0,
        lastAction: null,
        lastNotifiedAt: null,
        testWaitingSince: at(70).toISOString(),
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain("@");
  });
});

// ---------------------------------------------------------------------------
// Structure: where the sender is, what the numbers are held to, what the docs name
// ---------------------------------------------------------------------------

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(path.join(ROOT, d))) {
      const rel = `${d}/${name}`;
      if (statSync(path.join(ROOT, rel)).isDirectory()) {
        if (name === "node_modules" || name === "generated") continue;
        walk(rel);
      } else if (/\.(ts|tsx)$/.test(name)) out.push(rel);
    }
  };
  if (existsSync(path.join(ROOT, dir))) walk(dir);
  return out;
}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const bicepCode = () =>
  read("infra/main.bicep")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");

describe("the alerts live in the scheduler job, and the web app never sends", () => {
  it("nothing under lib/alerts or app/ imports the mail sender: the job script builds it and hands it in", () => {
    for (const file of [...sourceFiles("lib/alerts"), ...sourceFiles("app"), ...sourceFiles("components")]) {
      const code = stripComments(read(file));
      expect(code, file).not.toMatch(/from ["'][^"']*email\/(mailer|send)["']/);
      expect(code, file).not.toMatch(/sendMail/);
    }
    const script = stripComments(read("scripts/bas-reports-scheduler.ts"));
    expect(script).toMatch(/import \{ createReportMailer \} from "\.\.\/lib\/modules\/bas\/reports\/email\/mailer";/);
    expect(script).toMatch(/mailer: createReportMailer\(mail\)/);
    // The scheduler sends alerts and never a report: the delivery drain is the worker's.
    expect(script).not.toMatch(/email\/send|drainDeliveries|reports\/worker/);
  });

  it("the alert step runs after the scheduled work whatever that work did, and cannot change the exit code", () => {
    const script = stripComments(read("scripts/bas-reports-scheduler.ts"));
    const main = script.slice(script.indexOf("async function main()"), script.indexOf("async function scheduledWork()"));
    const work = main.indexOf("await scheduledWork();");
    const caught = main.indexOf("workError = error;");
    const alerts = main.indexOf("await alertStep();");
    const rethrow = main.indexOf("if (workError !== null) throw workError;");
    expect(work).toBeGreaterThan(-1);
    expect(caught).toBeGreaterThan(work);
    expect(alerts).toBeGreaterThan(caught);
    expect(rethrow).toBeGreaterThan(alerts);
    // The step itself: everything inside one try, nothing thrown out of it, and a bound on how long it may take.
    const step = script.slice(script.indexOf("async function alertStep()"), script.indexOf("async function main()"));
    expect(step).toMatch(/^async function alertStep\(\): Promise<void> \{\s*const tag = [^\n]+\n\s*try \{/);
    expect(step).not.toMatch(/\bthrow\b|process\.exit/);
    expect(step).toMatch(/Promise\.race\(\[pass, timeout\]\)/);
  });

  it("the thresholds are named constants in one file, held to the template's own numbers", () => {
    const code = bicepCode();
    expect(code).toMatch(new RegExp(`^param basCollectorSilenceMinutes int = ${COLLECTOR_SILENT_AFTER_MINUTES}$`, "m"));
    expect(code).toMatch(new RegExp(`^param alertDbBackupSilenceHours int = ${BACKUP_MISSING_AFTER_HOURS}$`, "m"));
    expect(code).toMatch(new RegExp(`^param dbBackupMinBytes int = ${DEFAULT_BACKUP_MIN_BYTES}$`, "m"));
    // Decided in thresholds.ts and nowhere else under lib/alerts.
    const thresholds = read("lib/alerts/thresholds.ts");
    expect(thresholds).toMatch(/export const COLLECTOR_SILENT_AFTER_MINUTES = 60;/);
    expect(thresholds).toMatch(/export const BACKUP_MISSING_AFTER_HOURS = 26;/);
    expect(thresholds).toMatch(/export const REMINDER_EVERY_HOURS = 24;/);
    for (const file of sourceFiles("lib/alerts").filter((f) => !f.endsWith("thresholds.ts"))) {
      expect(stripComments(read(file)), file).not.toMatch(/\b(60|26|24) \* (60|3_?600|HOUR_MS|MINUTE_MS)/);
    }
    for (const file of ["lib/alerts/collector.ts", "lib/alerts/backup.ts", "lib/alerts/decide.ts"]) {
      expect(read(file), file).toMatch(/from "\.\/thresholds"/);
    }
  });

  it("the template gives the scheduler the alert settings as plain values: one switch, on by default; the report sender's six; where the dumps are", () => {
    const code = bicepCode();
    expect(code).toMatch(/^param platformAlertsEnabled bool = true$/m);
    const start = code.indexOf("resource basReportsSchedulerJob ");
    const scheduler = code.slice(start, code.indexOf("\nresource ", start + 1));
    expect(scheduler).toMatch(/name: 'PLATFORM_ALERTS_ENABLED'\s*\n\s*value: platformAlertsEnabled \? 'true' : 'false'\n/);
    expect(scheduler).toMatch(/name: 'BACKUP_BLOB_ENDPOINT'\s*\n\s*value: enableDbBackup \? 'https:\/\/\$\{backupStorageAccountName\}\.blob\.\$\{environment\(\)\.suffixes\.storage\}\/' : ''\n/);
    expect(scheduler).toMatch(/name: 'BACKUP_CONTAINER'\s*\n\s*value: enableDbBackup \? dbBackupContainerName : ''\n/);
    expect(scheduler).toMatch(/name: 'BACKUP_MIN_BYTES'\s*\n\s*value: string\(dbBackupMinBytes\)\n/);
    // Every alert variable is a value; DATABASE_URL stays the job's only secret.
    for (const name of SCHEDULER_ALERT_VARS) {
      expect(scheduler, name).toMatch(new RegExp(`name: '${name}'\\s*\\n\\s*value: `));
    }
    expect(scheduler.match(/secretRef:/g)).toHaveLength(1);
    expect([...SCHEDULER_ALERT_VARS]).toEqual([...WORKER_MAIL_VARS, "PLATFORM_ALERTS_ENABLED", "BACKUP_BLOB_ENDPOINT", "BACKUP_CONTAINER", "BACKUP_MIN_BYTES"]);
    const example = JSON.parse(read("infra/main.parameters.example.json")) as { parameters: Record<string, { value: unknown }> };
    expect(example.parameters.platformAlertsEnabled?.value).toBe(true);
  });

  it("no role was added or widened: the scheduler lists the container under the assignment the backup job already uploads with", () => {
    const code = bicepCode();
    // One identity for both jobs, and one data-plane assignment on the dumps container.
    for (const job of ["basReportsSchedulerJob", "dbBackupJob"]) {
      const start = code.indexOf(`resource ${job} `);
      expect(code.slice(start, code.indexOf("\nresource ", start + 1)), job).toMatch(/userAssignedIdentities: \{\s*'\$\{identity\.id\}': \{\}/);
    }
    const start = code.indexOf("resource backupBlobWrite ");
    const assignment = code.slice(start, code.indexOf("\nresource ", start + 1));
    expect(assignment).toMatch(/scope: dumpsContainer/);
    expect(assignment).toMatch(/principalId: identity\.properties\.principalId/);
    expect(assignment).toMatch(/storageBlobDataContributorRoleId/);
    expect(code.match(/storageBlobDataContributorRoleId\b/g)!.length).toBe(3);
    expect(code.match(/^resource \w+ 'Microsoft\.Authorization\/roleAssignments@/gm)!.length).toBe(
      read("infra/main.bicep").match(/^resource \w+ 'Microsoft\.Authorization\/roleAssignments@/gm)!.length,
    );
  });

  it("runbook.md carries the two entries the emails name, word for word, and the test alert's steps", () => {
    const runbook = read("runbook.md");
    for (const kind of ALERT_KINDS) {
      expect(runbook, ALERT_RUNBOOK_ENTRY[kind]).toMatch(new RegExp(`^#{2,4} ${ALERT_RUNBOOK_ENTRY[kind]}\\r?$`, "m"));
    }
    expect(runbook).toMatch(/^#{2,4} Sending a test alert\r?$/m);
    expect(runbook).toMatch(/^#{2,4} Turning the platform alerts off for maintenance\r?$/m);
  });
});

// ---------------------------------------------------------------------------
// The condition the second sender was accepted on (the owner, 2026-12-09)
// ---------------------------------------------------------------------------

describe("the scheduler can send ONLY the alert emails, ONLY to people the access model names, and never to an address a request, a row or a setting supplies", () => {
  const ATTACKER = "attacker@evil.example";
  const rawMessage = (request: RecordedRequest) =>
    (JSON.parse(request.body ?? "{}") as { message: Record<string, unknown>; saveToSentItems?: unknown }).message;

  const ALERT_SUBJECTS = [
    "PH+B platform alert: the BAS collector is silent on 1 station",
    "Reminder: the BAS collector is still silent on 1 station",
    "Recovered: the BAS collector is collecting again",
    "PH+B platform alert: the nightly database backup is missing",
    "Reminder: the nightly database backup is still missing",
    "Recovered: the nightly database backup is back",
    "TEST, nothing is wrong: PH+B platform alert (BAS collector silent)",
    "TEST, nothing is wrong: PH+B platform alert (nightly database backup missing)",
  ];

  it("a whole life of both alerts and both tests: eight messages, each one of the alert emails, each to one person who holds the right", async () => {
    const basAdmin = await moduleAdmin("bas.admin@phb1899.com");
    const owner = await platformAdmin("owner@phb1899.com");
    // People who must receive nothing: a plain BAS user, and a disabled admin of both kinds.
    const plain = await createEmployee({ email: "plain.user@phb1899.com" });
    await grantModule(plain.id, "bas");
    const gone = await createEmployee({ email: "gone.admin@phb1899.com", status: "disabled", isPlatformAdmin: true });
    await grantModule(gone.id, "bas");
    await grantModuleAdmin(gone.id, "bas");

    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));
    const stale = [dump(at(-2 * DAY))];
    const both = (now: Date, dumps: BackupDump[]) => runPass(now, { env: ENV_WITH_BACKUP, backupStore: storeOf(dumps) });

    await both(at(61), stale); // the problem: both
    await requestTestAlert("collector_silent", owner.id, at(62));
    await requestTestAlert("backup_missing", owner.id, at(62));
    await both(at(70), stale); // the tests: both
    await both(at(61 + DAY), stale); // the reminder: both
    await pass(s, at(61 + DAY + 5));
    await both(at(61 + DAY + 10), [...stale, dump(at(61 + DAY + 5))]); // the recovery: both
    await both(at(61 + DAY + 25), [...stale, dump(at(61 + DAY + 5))]); // and then nothing

    expect(stub.requests).toHaveLength(8);
    const mails = stub.requests.map((r) => ({ ...sent(r), raw: rawMessage(r) }));
    expect(mails.map((m) => m.subject).sort()).toEqual([...ALERT_SUBJECTS].sort());
    for (const mail of mails) {
      // One recipient, nobody copied, nothing attached, and the header that marks it as an alert.
      expect(mail.to, mail.subject).toHaveLength(1);
      expect(mail.raw.ccRecipients, mail.subject).toBeUndefined();
      expect(mail.raw.bccRecipients, mail.subject).toBeUndefined();
      expect(mail.attachments, mail.subject).toBe(0);
      expect(mail.header, mail.subject).toMatch(/^(alert:(collector_silent|backup_missing):(raise|remind|recover)|alert-test:(collector_silent|backup_missing)):\d{4}-/);
      // The collector's emails to the BAS module admin, the backup's to the platform admin - and to nobody else, ever.
      const collector = /collector/i.test(mail.subject);
      expect(mail.to, mail.subject).toEqual([collector ? basAdmin.email : owner.email]);
    }
  });

  it("an address planted in a test request row, an alert's own row, the pass's options or the environment reaches nobody", async () => {
    const basAdmin = await moduleAdmin("bas.admin@phb1899.com");
    const owner = await platformAdmin("owner@phb1899.com");
    const plain = await createEmployee({ email: "plain.user@phb1899.com" });
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, at(0));

    // A request row and a state row as nothing in the platform writes them: carrying addresses and other people's ids.
    await testDb.auditEvent.create({
      data: {
        action: "alert.test_requested",
        actorEmployeeId: owner.id,
        occurredAt: at(55),
        metadata: { alert: "collector_silent", to: ATTACKER, email: ATTACKER, recipients: [ATTACKER], recipientEmployeeIds: [plain.id], cc: ATTACKER },
      },
    });
    await testDb.auditEvent.create({
      data: {
        action: "alert.raised",
        moduleKey: "bas",
        occurredAt: at(-DAY),
        metadata: { alert: "collector_silent", open: [s.toString()], recipients: 1, to: ATTACKER, recipientEmails: [ATTACKER], recipientEmployeeIds: [plain.id] },
      },
    });

    // The reminder (the planted row is a day old) and the test, with options nobody declares.
    const planted = { recipients: [ATTACKER], to: ATTACKER, email: ATTACKER } as unknown as Partial<AlertPassOptions>;
    const result = await runPass(at(61), planted);
    expect(result.alerts[0]).toMatchObject({ outcome: "sent", decision: "remind", accepted: 1 });
    expect(result.tests[0]).toMatchObject({ outcome: "sent", accepted: 1 });
    expect(stub.requests).toHaveLength(2);
    for (const request of stub.requests) {
      expect(sent(request).to).toEqual([basAdmin.email]);
      expect(request.body).not.toContain(ATTACKER);
      expect(request.body).not.toContain(plain.email);
    }

    // The alert settings hold no address, whatever the environment is stuffed with.
    const env = readAlertEnv({
      PLATFORM_ALERTS_TO: ATTACKER,
      ALERT_RECIPIENTS: ATTACKER,
      PLATFORM_ALERTS_ENABLED: ATTACKER,
      BAS_MAILBOX: ATTACKER,
      BACKUP_MIN_BYTES: ATTACKER,
      BACKUP_BLOB_ENDPOINT: "https://example.blob.core.windows.net/",
      BACKUP_CONTAINER: "dumps",
    });
    expect(Object.keys(env).sort()).toEqual(["backup", "enabled"]);
    expect(Object.keys(env.backup!).sort()).toEqual(["blobEndpoint", "container", "managedIdentityClientId", "minBytes"]);
    expect(JSON.stringify(env)).not.toContain("@");
  });

  it("a request can name the alert and nothing else: any other field is refused and nothing is written", async () => {
    const owner = await platformAdmin();
    await moduleAdmin();
    signedInAs(owner.entraOid!);
    const post = (body: unknown) =>
      testAlertRoute(new Request("http://localhost/api/admin/alerts/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));

    for (const body of [
      { alert: "collector_silent", to: ATTACKER },
      { alert: "collector_silent", recipients: [ATTACKER] },
      { alert: "backup_missing", email: ATTACKER },
      { alert: "collector_silent", subject: "anything", html: "<p>anything</p>" },
      [{ alert: "collector_silent" }],
    ]) {
      const response = await post(body);
      expect(response.status, JSON.stringify(body)).toBe(422);
    }
    expect(await alertRows()).toHaveLength(0);

    expect((await post({ alert: "collector_silent" })).status).toBe(202);
    const rows = await alertRows();
    expect(rows).toHaveLength(1);
    // What the row a request leaves behind can say: which alert. Who asked is the actor column.
    expect(rows[0]!.metadata).toEqual({ alert: "collector_silent" });
  });

  it("in code: one send call in lib/alerts, fed by one recipients function, which reads the employees table and takes nothing but the alert's kind", async () => {
    const files = sourceFiles("lib/alerts");
    const code = (file: string) => stripComments(read(file));

    // ONE call to the sender, in one function.
    expect(files.filter((f) => /\.send\(/.test(code(f)))).toEqual(["lib/alerts/pass.ts"]);
    const passCode = code("lib/alerts/pass.ts");
    expect(passCode.match(/\.send\(/g)).toHaveLength(1);
    expect(passCode).toContain("await mailer.send({ to: recipient.email, subject: email.subject, html: email.html, attachment: null, deliveryId });");
    // That function is called twice - a real alert, a test - and both times with `recipients`...
    expect(passCode.match(/sendToAll\(/g)).toHaveLength(3);
    expect(passCode.match(/await sendToAll\(options\.mailer, recipients, email, /g)).toHaveLength(2);
    // ...and `recipients` is only ever what the access model said, for this alert.
    expect(passCode.match(/const recipients = [^;]+;/g)).toEqual(["const recipients = await alertRecipients(kind);", "const recipients = await alertRecipients(kind);"]);
    expect(passCode).not.toMatch(/recipients\.(push|unshift|splice|concat)\(|\[\.\.\.recipients/);

    // The pass is told no recipient: its options have no field that could carry one.
    const options = passCode.slice(passCode.indexOf("export interface AlertPassOptions"), passCode.indexOf("export type AlertOutcome"));
    expect(options).not.toMatch(/recipient|email|address|\bto\b|\bcc\b/i);

    // What is sent is built by message.ts's three builders and nothing else.
    expect(passCode).not.toMatch(/subject: [`"']|html: [`"']/);
    expect(passCode.match(/build(Collector|Backup|Test)Email\(/g)).toHaveLength(3);
    const builders = Object.keys(await import("@/lib/alerts/message")).filter((name) => name.startsWith("build"));
    expect(builders.sort()).toEqual(["buildBackupEmail", "buildCollectorEmail", "buildTestEmail"]);

    // The recipients function: the employees table, fixed rules, one argument.
    const recipients = code("lib/alerts/recipients.ts");
    expect(recipients).toMatch(/export async function alertRecipients\(kind: AlertKind\): Promise<AlertRecipient\[\]> \{/);
    expect(recipients.match(/prisma\.\w+/g)).toEqual(["prisma.employee", "prisma.employee"]);
    expect(recipients).not.toMatch(/process\.env|metadata|auditEvent|basReport|queryRaw|Recipient\b.*\bwhere\b.*\bemail\b/);
    // Nothing under lib/alerts reads a report's recipient list, a delivery row or an environment address.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/basReportRecipient|basReportDeliver|enqueueRunDeliveries|reports\/deliveries/);
    }
    const envCode = code("lib/alerts/env.ts");
    expect(envCode).not.toMatch(/RECIPIENT|_TO\b|EMAIL|ADDRESS/);
  });

  it("the job script hands the sender to the alert step and never calls it: the scheduler has no other way to send", () => {
    const script = stripComments(read("scripts/bas-reports-scheduler.ts"));
    expect(script.match(/createReportMailer\(/g)).toHaveLength(1);
    expect(script).toMatch(/runAlertPass\(\{[^}]*?mailer: createReportMailer\(mail\),/);
    expect(script).not.toMatch(/\.send\(|sendMail|const mailer\b|mailer\./);
    // Nothing else the scheduler's work calls reaches the sender: the alert step's files are its only route to it.
    for (const file of ["lib/modules/bas/reports/scheduler.ts", "lib/modules/bas/reports/queue-guards.ts", "lib/modules/bas/reports/retention.ts"]) {
      if (!existsSync(path.join(ROOT, file))) continue;
      expect(stripComments(read(file)), file).not.toMatch(/email\/(mailer|send)["']|createReportMailer|\.send\(/);
    }
  });
});

// ---------------------------------------------------------------------------
// The scheduler script itself, as a child process
// ---------------------------------------------------------------------------

describe("the scheduler script: mail sending throws and the execution still exits 0", () => {
  const TSX_CLI = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const OS_PLUMBING = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "LANG", "LC_ALL"];
  let bareDir: string;

  beforeAll(async () => {
    bareDir = await mkdtemp(path.join(os.tmpdir(), "phb-alerts-"));
  });
  afterAll(async () => {
    await rm(bareDir, { recursive: true, force: true });
  });

  function run(vars: Record<string, string>) {
    const env = {} as NodeJS.ProcessEnv;
    for (const name of OS_PLUMBING) if (process.env[name] !== undefined) env[name] = process.env[name];
    env.TSX_TSCONFIG_PATH = path.join(ROOT, "tsconfig.json");
    return spawnSync(process.execPath, [TSX_CLI, path.join(ROOT, "scripts/bas-reports-scheduler.ts")], {
      cwd: bareDir,
      env: { ...env, ...vars },
      encoding: "utf8",
      timeout: 120_000,
    });
  }

  const shown = (result: { stdout: string; stderr: string }) =>
    `${result.stderr}\n${result.stdout}`
      .split(/\r?\n/)
      .filter((line) => !/^\s+at\s/.test(line))
      .slice(0, 24)
      .join("\n");

  it("a silent station, a recipient, the gate open and a sender that cannot send: the reports step and the alert step both ran, nothing was recorded, exit 0", async () => {
    await moduleAdmin();
    // A real age against the real clock: the child reads the time itself.
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, new Date(Date.now() - 3 * HOUR_MS));

    // The gate is open and the sender app's ids are missing, so every send
    // throws inside the real mailer, before any network call.
    const result = run({ DATABASE_URL: process.env.DATABASE_URL!, NODE_ENV: "production", BAS_REPORTS_ALLOW_SEND: "true" });
    expect(result.status, shown(result)).toBe(0);
    expect(result.stdout).toMatch(/\[bas-reports-scheduler\] \d+ queued, \d+ paused, \d+ skipped/);
    expect(result.stdout).toMatch(/\[bas-reports-scheduler\] alerts: Collector silent: 1 station\(s\) connected to directly, 1 silent; a raise email is due and every one of 1 send\(s\) failed/);
    expect(result.stdout).toMatch(/\[bas-reports-scheduler\] alerts: Backup missing: not checked/);
    expect(`${result.stdout}\n${result.stderr}`).not.toMatch(/@phb1899\.com/);
    expect(await alertRows()).toHaveLength(0);
  }, 150_000);

  it("switched off: the step says so and checks nothing", async () => {
    await moduleAdmin();
    const s = await station(await building(), "ZZ_JACE");
    await pass(s, new Date(Date.now() - 3 * HOUR_MS));
    const result = run({ DATABASE_URL: process.env.DATABASE_URL!, NODE_ENV: "production", PLATFORM_ALERTS_ENABLED: "false" });
    expect(result.status, shown(result)).toBe(0);
    expect(result.stdout).toMatch(/\[bas-reports-scheduler\] alerts: switched off \(PLATFORM_ALERTS_ENABLED=false\)/);
    expect(result.stdout).not.toMatch(/alerts: Collector silent/);
  }, 150_000);
});
