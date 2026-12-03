import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { auth } from "@/auth";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Viewer } from "@/lib/authz";
import { describeAuditEvent } from "@/lib/admin/audit-describe";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { resetBasAvailabilityCache } from "@/lib/modules/bas/route-helpers";
import { getPointExplorer } from "@/lib/modules/bas/service";
import { mergeRenamedPair } from "@/lib/modules/bas/point-merge";
import { fingerprintOf } from "@/lib/modules/bas/reports/engine/compare";
import { executeReportRun } from "@/lib/modules/bas/reports/engine/run";
import { createFixedNarrator } from "@/lib/modules/bas/reports/engine/narrative";
import { createReport } from "@/lib/modules/bas/reports/service";
import { seedBasReportLibrary } from "@/prisma/bas-report-library";
import {
  describeRenameMerge,
  type RenameMergePreview,
  type RenameMergeResult,
  type RenamedPairList,
} from "@/lib/modules/bas/renamed-points";
import type { BasSettingsTree } from "@/lib/modules/bas/types";
import { GET as settingsRoute } from "@/app/api/modules/bas/settings/route";
import { GET as renamedRoute } from "@/app/api/modules/bas/settings/stations/[stationId]/renamed/route";
import { GET as previewRoute } from "@/app/api/modules/bas/settings/stations/[stationId]/renamed/preview/route";
import { POST as mergeRoute } from "@/app/api/modules/bas/settings/stations/[stationId]/renamed/merge/route";
import { POST as dismissRoute } from "@/app/api/modules/bas/settings/stations/[stationId]/renamed/dismiss/route";
import { seedBasVocabularies } from "../prisma/bas-vocabularies";
import { readOfficeRenames, type OfficeRename } from "./bas-renamed-fixture";
import { expectBasTablesEmpty } from "./bas-fixture";
import {
  createEmployee,
  disconnectDb,
  grantModule,
  grantModuleAdmin,
  resetDb,
  seedBasModule,
  seedChangeOrdersModule,
  testDb,
} from "./db";

/**
 * Merging a renamed history (lib/modules/bas/point-merge.ts), on the office
 * as production held it on 2026-12-02 (docs/fixtures/office-renamed-points.txt):
 * ten VAV zone temperatures renamed on 6 November and Unit Status on 25
 * October, each an old point no longer reported - with its label, role,
 * equipment, capacity and interval, its readings up to the rename, and for
 * the VAVs the collector's own roll_overwrite gap ending twenty minutes short
 * of the new name's first reading - and a new point first seen on 19
 * November with its readings from 14 November and its own checkpoint.
 *
 * Everything goes through the routes the Points page calls, as a BAS module
 * admin; the one exception is the failure injected half-way, which calls the
 * service directly so the 500 is not the thing under test.
 */

const RENAMES = readOfficeRenames();
const NY = "America/New_York";
const STEP_MS = 15 * 60_000;
const OLD_READINGS = 96;
const NEW_READINGS = 48;
const DISCOVERED = new Date("2026-11-19T15:25:06Z");
const LABELS: Record<string, string> = { "1": "ROOM 130-132", "10": "ROOM 107" };

const authMock = vi.mocked(auth);
function signedInAs(entraOid: string) {
  authMock.mockResolvedValue({
    entraOid,
    issuedAt: Math.floor(Date.now() / 1000),
    user: {},
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  } as unknown as Session as never);
}

const vavUnit = (name: string) => /^VAV\$2d(\d+)/.exec(name)?.[1] ?? null;

interface Office {
  orgId: bigint;
  projectId: bigint;
  siteId: bigint;
  stationId: bigint;
  rvId: bigint;
  oatId: bigint;
  equipment: Map<string, bigint>;
  ids: Map<string, bigint>;
  cleanup: () => Promise<void>;
}

async function insertReadings(pointId: bigint, stamps: number[], value: (i: number) => { num?: number; str?: string }) {
  for (let i = 0; i < stamps.length; i += 500) {
    const chunk = stamps.slice(i, i + 500);
    await testDb.$executeRaw`
      INSERT INTO bas_readings (point_id, ts, value_num, value_str)
      VALUES ${Prisma.join(
        chunk.map((ms, j) => {
          const v = value(i + j);
          return Prisma.sql`(${pointId}, ${new Date(ms)}, ${v.num ?? null}, ${v.str ?? null})`;
        }),
      )}`;
  }
}

const UNIT_STATES = ["21", "23", "25", "34"];

async function createOffice(): Promise<Office> {
  await expectBasTablesEmpty();
  const org = await testDb.basOrg.create({ data: { name: "ZZTEST_ORG_RENAME" } });
  const project = await testDb.basProject.create({ data: { orgId: org.orgId, name: "ZZTEST_PROJECT_RENAME" } });
  const site = await testDb.basSite.create({
    data: { orgId: org.orgId, projectId: project.projectId, name: "ZZTEST PHB Steel Place", timezone: NY },
  });
  const station = await testDb.basStation.create({
    data: { siteId: site.siteId, niagaraStationName: "PHBoffice", connectionMode: "direct", baseUrl: "https://198.51.100.60" },
  });
  const rv = await testDb.basEquipment.create({ data: { siteId: site.siteId, name: "RV", equipType: "rtu" } });
  const equipment = new Map<string, bigint>([["RV", rv.equipmentId]]);
  for (let n = 1; n <= 10; n += 1) {
    const vav = await testDb.basEquipment.create({
      data: { siteId: site.siteId, name: `VAV-${n}`, equipType: "vav", parentEquipmentId: rv.equipmentId },
    });
    equipment.set(`VAV-${n}`, vav.equipmentId);
  }
  const oat = await testDb.basPoint.create({
    data: {
      stationId: station.stationId,
      niagaraHistoryName: "Outside_Air_Temp_Analog_Input1",
      pointRole: "outside_air_temp",
      equipmentId: rv.equipmentId,
      unit: "fahrenheit",
      dataType: "real",
      firstSeenAt: new Date("2026-09-16T17:32:05Z"),
    },
  });

  const ids = new Map<string, bigint>();
  for (const r of RENAMES) {
    const unit = vavUnit(r.oldName);
    const vav = unit === null ? null : equipment.get(`VAV-${unit}`)!;
    const old = await testDb.basPoint.create({
      data: {
        stationId: station.stationId,
        niagaraHistoryName: r.oldName,
        niagaraDisplayName: r.oldName.replace(/\$20/g, " ").replace(/\$2d/g, "-"),
        label: unit === null ? null : (LABELS[unit] ?? null),
        pointRole: unit === null ? null : "zone_temp",
        equipmentId: unit === null ? rv.equipmentId : vav,
        unit: unit === null ? null : "fahrenheit",
        dataType: unit === null ? "enum" : "real",
        capacity: 500,
        collectionIntervalS: unit === null ? null : 900,
        sourceTimezone: NY,
        isActive: false,
        inactiveReason: "no_longer_reported",
        assignmentSource: "manual",
        firstSeenAt: new Date("2026-09-16T17:32:05Z"),
        lastSeenAt: new Date("2026-09-17T12:00:00Z"),
      },
    });
    const neu = await testDb.basPoint.create({
      data: {
        stationId: station.stationId,
        niagaraHistoryName: r.newName,
        niagaraDisplayName: r.newName,
        pointRole: unit === null ? null : "zone_temp",
        equipmentId: vav,
        unit: unit === null ? null : "fahrenheit",
        dataType: unit === null ? "enum" : "real",
        measuredIntervalS: unit === null ? null : 900,
        sourceTimezone: NY,
        assignmentSource: unit === null ? null : "auto",
        firstSeenAt: DISCOVERED,
        lastSeenAt: new Date("2026-11-20T21:59:23Z"),
      },
    });
    ids.set(r.oldName, old.pointId);
    ids.set(r.newName, neu.pointId);

    const oldStamps = Array.from({ length: OLD_READINGS }, (_, i) => r.oldLast.getTime() - (OLD_READINGS - 1 - i) * STEP_MS);
    const newStamps = Array.from({ length: NEW_READINGS }, (_, i) => r.newFirst.getTime() + i * STEP_MS);
    const value = (base: number) => (i: number) => (unit === null ? { str: UNIT_STATES[i % 4]! } : { num: base + (i % 20) / 10 });
    await insertReadings(old.pointId, oldStamps, value(70));
    await insertReadings(neu.pointId, newStamps, value(71));

    await testDb.basSyncCheckpoint.create({
      data: { pointId: old.pointId, lastRecordTs: r.oldLast, lastStatus: "ok", lastRunAt: DISCOVERED, shortestFullSpanS: 449_099 },
    });
    await testDb.basSyncCheckpoint.create({
      data: {
        pointId: neu.pointId,
        lastRecordTs: new Date(newStamps.at(-1)!),
        lastStatus: "ok",
        lastRunAt: new Date(newStamps.at(-1)! + 240_000),
        completeness: "complete",
        stationCount: 500,
        heldCount: 500,
      },
    });
    if (unit !== null) {
      // The collector's own gap, as production holds it: end inferred from
      // 500 x 900 s on the pass that found it, 20 minutes short of the new
      // name's first reading.
      await testDb.basDataGap.create({
        data: {
          pointId: old.pointId,
          gapStart: r.oldLast,
          gapEnd: new Date(r.newFirst.getTime() - 19 * 60_000 - 54_000),
          cause: "roll_overwrite",
          detectedAt: DISCOVERED,
          notes: "Checkpoint was 2026-11-06T13:15:00Z, but the station only retains 450000s. These records were overwritten before we collected them and cannot be recovered.",
        },
      });
    }
  }

  const cleanup = async () => {
    // Runs restrict their report's deletion; findings go with their run.
    await testDb.basReportRun.deleteMany({ where: { report: { siteId: site.siteId } } });
    await testDb.basReportDefinition.deleteMany({ where: { siteId: site.siteId } });
    await testDb.basPoint.deleteMany({ where: { stationId: station.stationId } });
    await testDb.basEquipment.updateMany({ where: { siteId: site.siteId }, data: { parentEquipmentId: null } });
    await testDb.basEquipment.deleteMany({ where: { siteId: site.siteId } });
    await testDb.basStation.deleteMany({ where: { stationId: station.stationId } });
    await testDb.basSite.deleteMany({ where: { siteId: site.siteId } });
    await testDb.basProject.deleteMany({ where: { projectId: project.projectId } });
    await testDb.basOrg.deleteMany({ where: { orgId: org.orgId } });
  };

  return {
    orgId: org.orgId,
    projectId: project.projectId,
    siteId: site.siteId,
    stationId: station.stationId,
    rvId: rv.equipmentId,
    oatId: oat.pointId,
    equipment,
    ids,
    cleanup,
  };
}

// ---------------------------------------------------------------------------

let office: Office;
let viewer: Viewer;
let employeeId: string;

const vav = (n: number) => RENAMES.find((r) => vavUnit(r.oldName) === String(n))!;
const UNIT_STATUS = RENAMES.find((r) => r.oldName === "Unit$20Status")!;
const oldId = (r: OfficeRename) => office.ids.get(r.oldName)!;
const newId = (r: OfficeRename) => office.ids.get(r.newName)!;

async function call<T>(pending: Promise<Response>): Promise<{ status: number; data?: T; error?: { code: string; message: string } }> {
  const response = await pending;
  const body = (await response.json()) as { data?: T; error?: { code: string; message: string } };
  return { status: response.status, ...body };
}
async function data<T>(pending: Promise<Response>): Promise<T> {
  const result = await call<T>(pending);
  if (result.error !== undefined) throw new Error(`${result.status} ${result.error.code}: ${result.error.message}`);
  return result.data as T;
}
const params = () => ({ params: Promise.resolve({ stationId: office.stationId.toString() }) });
const list = () => data<RenamedPairList>(renamedRoute(new Request("http://localhost"), params()));
const previewOf = (r: OfficeRename) =>
  call<RenameMergePreview>(previewRoute(new Request(`http://localhost/x?old=${oldId(r)}&new=${newId(r)}`), params()));
const post = (route: typeof mergeRoute, r: OfficeRename) =>
  route(
    new Request("http://localhost", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ oldPointId: oldId(r).toString(), newPointId: newId(r).toString() }),
    }),
    params(),
  );
const merge = (r: OfficeRename) => call<RenameMergeResult>(post(mergeRoute, r));
const dismiss = (r: OfficeRename) => call<unknown>(post(dismissRoute, r));

/** Everything a merge could touch for these points, as text, so "nothing changed" is one comparison. */
async function snapshot(ids: bigint[]): Promise<Record<string, string>> {
  // The ids are bigints this file made, written into the SQL as numbers.
  const set = `ARRAY[${ids.map((id) => id.toString()).join(",")}]::bigint[]`;
  const q = async (sql: string) => (await testDb.$queryRawUnsafe<Array<{ j: string | null }>>(sql))[0]?.j ?? "[]";
  return {
    points: await q(`SELECT json_agg(to_jsonb(p) ORDER BY point_id)::text AS j FROM bas_points p WHERE point_id = ANY(${set})`),
    readings: await q(
      `SELECT json_agg(x ORDER BY point_id)::text AS j FROM (SELECT point_id, count(*) n, min(ts) mn, max(ts) mx,
              sum(COALESCE(value_num, 0)) s, string_agg(value_str, ',' ORDER BY ts) st
         FROM bas_readings WHERE point_id = ANY(${set}) GROUP BY point_id) x`,
    ),
    gaps: await q(`SELECT json_agg(to_jsonb(g) ORDER BY gap_id)::text AS j FROM bas_data_gaps g WHERE point_id = ANY(${set})`),
    checkpoints: await q(`SELECT json_agg(to_jsonb(c) ORDER BY point_id)::text AS j FROM bas_sync_checkpoints c WHERE point_id = ANY(${set})`),
    links: await q(
      `SELECT json_agg(to_jsonb(l) ORDER BY from_point_id, to_point_id)::text AS j FROM bas_point_links l
        WHERE from_point_id = ANY(${set}) OR to_point_id = ANY(${set})`,
    ),
    trend: await q(`SELECT json_agg(to_jsonb(t) ORDER BY summary_id)::text AS j FROM bas_trend_summaries t WHERE point_id = ANY(${set})`),
    findings: await q(`SELECT json_agg(to_jsonb(f) ORDER BY finding_id)::text AS j FROM bas_report_findings f`),
  };
}

/** A trend summary, a report finding and a link on the NEW point: references the merge must carry. */
async function referencesOn(r: OfficeRename) {
  const summary = await testDb.basTrendSummary.create({
    data: {
      pointId: newId(r),
      rangeKey: "days:7",
      rangeFrom: new Date(r.newFirst.getTime()),
      rangeTo: new Date(r.newFirst.getTime() + 7 * 86_400_000),
      newestReadingAt: new Date(r.newFirst.getTime() + (NEW_READINGS - 1) * STEP_MS),
      summary: "{}",
      stats: { signature: "v3|zone_temp|", facts: {} },
      model: "claude-opus-5-5",
      costUsd: "0.0500",
    },
  });
  const report = await testDb.basReportDefinition.create({
    data: { ownerEmployeeId: employeeId, name: "ZZTEST office weekly", siteId: office.siteId, scheduleKind: "weekly", timeOfDay: "06:00" },
  });
  const run = await testDb.basReportRun.create({
    data: {
      reportId: report.reportId,
      status: "queued",
      trigger: "manual",
      periodStart: new Date("2026-11-23T05:00:00Z"),
      periodEnd: new Date("2026-11-30T05:00:00Z"),
      timezone: NY,
      budgetUsd: "10.00",
    },
  });
  const subject = `point:${newId(r)}`;
  const finding = await testDb.basReportFinding.create({
    data: {
      runId: run.runId,
      position: 0,
      questionKey: "q20",
      section: "data_health",
      subjectKey: subject,
      subjectName: r.newName,
      issueCode: "flat",
      priority: "watch",
      evidence: {},
      fingerprint: fingerprintOf("q20", subject, "flat"),
      state: "new",
    },
  });
  await testDb.basPointLink.create({ data: { fromPointId: newId(r), toPointId: office.oatId, linkType: "measures_same" } });
  return { summaryId: summary.summaryId, findingId: finding.findingId };
}

beforeAll(async () => {
  await seedBasVocabularies(testDb);
});

afterAll(async () => {
  await testDb.$executeRaw`UPDATE bas_point_roles SET setpoint_for = NULL, status_of = NULL`;
  await testDb.basPointRole.deleteMany();
  await testDb.basEquipmentType.deleteMany();
  await disconnectDb();
});

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetBasAvailabilityCache();
  await resetDb();
  await seedChangeOrdersModule();
  await seedBasModule();
  office = await createOffice();
  const employee = await createEmployee({ entraOid: "oid-rename" });
  employeeId = employee.id;
  await grantModule(employee.id, BAS_MODULE_KEY);
  await grantModuleAdmin(employee.id, BAS_MODULE_KEY);
  signedInAs("oid-rename");
  viewer = {
    id: employee.id,
    email: employee.email,
    firstName: employee.firstName,
    lastName: employee.lastName,
    profileCompleted: true,
    isPlatformAdmin: false,
  };
});

afterEach(async () => {
  await office.cleanup();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------

describe("the proposals, on the office", () => {
  it("proposes the office pairs from the fixture, and the station row counts them", async () => {
    const pairs = (await list()).pairs;
    expect(pairs.map((p) => [p.old.niagaraHistoryName, p.new.niagaraHistoryName])).toEqual(
      [...RENAMES].sort((a, b) => Number(oldId(a) - oldId(b))).map((r) => [r.oldName, r.newName]),
    );
    const one = pairs.find((p) => p.old.niagaraHistoryName === vav(1).oldName)!;
    expect(one).toMatchObject({
      match: "equipment_role",
      old: { label: "ROOM 130-132", equipmentName: "VAV-1", readings: OLD_READINGS, lastReadingAt: vav(1).oldLast.toISOString() },
      new: { readings: NEW_READINGS, firstReadingAt: vav(1).newFirst.toISOString() },
    });
    expect(pairs.find((p) => p.old.niagaraHistoryName === "Unit$20Status")!.match).toBe("name");

    const tree = await data<BasSettingsTree>(settingsRoute(new Request("http://localhost/api/modules/bas/settings")));
    const station = tree.projects.flatMap((p) => p.buildings).flatMap((b) => b.stations).find((s) => s.niagaraStationName === "PHBoffice")!;
    expect(station.renamedPairs).toBe(11);
  });

  it("does not propose two unrelated points on the same equipment", async () => {
    const vav1 = office.equipment.get("VAV-1")!;
    const damper = await testDb.basPoint.create({
      data: {
        stationId: office.stationId, niagaraHistoryName: "VAV$2d1_DamperPosition", pointRole: "vav_damper_cmd", equipmentId: vav1,
        unit: "percent", isActive: false, inactiveReason: "no_longer_reported", firstSeenAt: new Date("2026-09-16T17:32:05Z"),
      },
    });
    await insertReadings(damper.pointId, [vav(1).oldLast.getTime() - STEP_MS], () => ({ num: 40 }));
    const discharge = await testDb.basPoint.create({
      data: { stationId: office.stationId, niagaraHistoryName: "VAV_1_DischargeAirTemp", pointRole: "discharge_air_temp", equipmentId: vav1, unit: "fahrenheit", firstSeenAt: DISCOVERED },
    });
    await insertReadings(discharge.pointId, [vav(1).newFirst.getTime()], () => ({ num: 55 }));

    const pairs = (await list()).pairs;
    expect(pairs).toHaveLength(11);
    expect(pairs.some((p) => p.old.pointId === damper.pointId.toString() || p.new.pointId === discharge.pointId.toString())).toBe(false);
  });
});

describe("a clean pair merges", () => {
  it("one point, every reading, the checkpoint carried, references repointed, the gap recorded once, the old name kept", async () => {
    const r = vav(1);
    const refs = await referencesOn(r);
    const newCheckpoint = await testDb.basSyncCheckpoint.findUniqueOrThrow({ where: { pointId: newId(r) } });

    const preview = await previewOf(r);
    expect(preview.status).toBe(200);
    const sentences = describeRenameMerge(preview.data!, "en-US");
    expect(sentences[0]).toContain(`the 48 readings of ${r.newName}`);
    expect(sentences[1]).toContain("is extended to Nov 14, 2026, 05:45, the new name's first reading");
    expect(sentences[2]).toContain("shows as ROOM 130-132");
    expect(sentences).toContain("Also moved to this point: 1 report finding, 1 point link.");
    // The preview wrote nothing.
    expect(await testDb.basPoint.count({ where: { pointId: newId(r) } })).toBe(1);

    const merged = await merge(r);
    expect(merged.status).toBe(200);
    expect(merged.data!.pointId).toBe(oldId(r).toString());

    // One point: the old id survives under the new name, collected again.
    expect(await testDb.basPoint.count({ where: { pointId: newId(r) } })).toBe(0);
    const point = await testDb.basPoint.findUniqueOrThrow({ where: { pointId: oldId(r) } });
    expect(point).toMatchObject({
      niagaraHistoryName: r.newName,
      niagaraDisplayName: r.newName,
      label: "ROOM 130-132",
      pointRole: "zone_temp",
      equipmentId: office.equipment.get("VAV-1"),
      assignmentSource: "manual",
      isVisible: true,
      isActive: true,
      inactiveReason: null,
      capacity: 500,
      collectionIntervalS: 900,
      measuredIntervalS: 900,
      rollHorizonS: 450_000,
      firstSeenAt: new Date("2026-09-16T17:32:05Z"),
    });

    // Every reading, from both names.
    const readings = await testDb.basReading.findMany({ where: { pointId: oldId(r) }, orderBy: { ts: "asc" }, select: { ts: true } });
    expect(readings).toHaveLength(OLD_READINGS + NEW_READINGS);
    expect(readings[0]!.ts.getTime()).toBe(r.oldLast.getTime() - (OLD_READINGS - 1) * STEP_MS);
    expect(readings.at(-1)!.ts.getTime()).toBe(r.newFirst.getTime() + (NEW_READINGS - 1) * STEP_MS);

    // The new point's checkpoint, under the old id; the old one gone.
    const checkpoint = await testDb.basSyncCheckpoint.findUniqueOrThrow({ where: { pointId: oldId(r) } });
    expect(checkpoint).toMatchObject({
      lastRecordTs: newCheckpoint.lastRecordTs,
      completeness: "complete",
      stationCount: 500,
      shortestFullSpanS: null,
    });

    // References repointed.
    expect(await testDb.basPointLink.findMany({ where: { OR: [{ fromPointId: oldId(r) }, { toPointId: oldId(r) }] } })).toMatchObject([
      { fromPointId: oldId(r), toPointId: office.oatId, linkType: "measures_same" },
    ]);
    const finding = await testDb.basReportFinding.findUniqueOrThrow({ where: { findingId: refs.findingId } });
    expect(finding.subjectKey).toBe(`point:${oldId(r)}`);
    expect(finding.fingerprint).toBe(fingerprintOf("q20", `point:${oldId(r)}`, "flat"));
    const summary = await testDb.basTrendSummary.findUniqueOrThrow({ where: { summaryId: refs.summaryId } });
    expect(summary.pointId).toBe(oldId(r));
    // Cleared for the cache - the signature can never match again - and kept for the Usage page.
    expect((summary.stats as { signature: string }).signature).toMatch(/^cleared: point \d+ merged into point \d+ on /);
    expect((summary.stats as { signatureBeforeMerge: string }).signatureBeforeMerge).toBe("v3|zone_temp|");
    expect(summary.costUsd.toString()).toBe("0.05");

    // The gap, recorded once: the collector's row, extended to the new first reading.
    const gaps = await testDb.basDataGap.findMany({ where: { pointId: oldId(r) } });
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ gapStart: r.oldLast, gapEnd: r.newFirst, cause: "roll_overwrite", detectedAt: DISCOVERED });
    expect(gaps[0]!.notes).toContain("These records were overwritten before we collected them");
    expect(gaps[0]!.notes).toContain(`History renamed on the station: ${r.oldName} (last reading 2026-11-06 13:15 UTC) is now ${r.newName}`);

    // The old name, recorded.
    expect(point.notes).toContain(`History renamed on the station: ${r.oldName}`);
    expect((point.tags as { renamedFrom: unknown[] }).renamedFrom).toEqual([
      expect.objectContaining({ previousName: r.oldName, newName: r.newName, newPointId: newId(r).toString(), lastReadingAt: r.oldLast.toISOString() }),
    ]);

    // The audit row, in words.
    const audit = await testDb.auditEvent.findFirstOrThrow({ where: { action: "bas.point_rename_merged" } });
    expect(audit.actorEmployeeId).toBe(employeeId);
    expect(
      describeAuditEvent({ action: audit.action, moduleKey: audit.moduleKey, metadata: audit.metadata as never, actor: null, target: null }).sentence,
    ).toContain(`merged ${r.newName} into ${r.oldName} on PHBoffice: the station had renamed the history. 48 readings moved; the recorded gap was extended`);

    // The other ten pairs are untouched and still proposed.
    expect((await list()).pairs).toHaveLength(10);
  });

  it("after a merge, a collector-style lookup by station and new history name finds the surviving row", async () => {
    const r = vav(4);
    await merge(r);
    // phb-bas collector/db.py upsert_point and active_points, as they query.
    const found = await testDb.$queryRaw<Array<{ point_id: bigint; is_active: boolean; last_record_ts: Date | null }>>`
      SELECT p.point_id, p.is_active, c.last_record_ts
        FROM bas_points p LEFT JOIN bas_sync_checkpoints c ON c.point_id = p.point_id
       WHERE p.station_id = ${office.stationId} AND p.niagara_history_name = ${r.newName}`;
    expect(found).toEqual([
      { point_id: oldId(r), is_active: true, last_record_ts: new Date(r.newFirst.getTime() + (NEW_READINGS - 1) * STEP_MS) },
    ]);
    // The old name finds nothing: a rediscovery would not resurrect it as a second row.
    expect(await testDb.basPoint.count({ where: { stationId: office.stationId, niagaraHistoryName: r.oldName } })).toBe(0);
  });

  it("the point page shows one trend across both names, with the gap marked", async () => {
    const r = vav(2);
    await merge(r);
    const explorer = await getPointExplorer(viewer, { pointId: oldId(r), range: { from: "2026-11-05", to: "2026-11-15" } });
    expect(explorer.selectedPoint?.pointId).toBe(oldId(r).toString());
    const stamps = explorer.trend.map((t) => t.tsMs);
    expect(stamps.some((t) => t <= r.oldLast.getTime())).toBe(true);
    expect(stamps.some((t) => t >= r.newFirst.getTime())).toBe(true);
    expect(explorer.dataGaps.map((g) => [g.gapStart, g.gapEnd])).toEqual([[r.oldLast.toISOString(), r.newFirst.toISOString()]]);
  });
});

describe("readings at the same instant", () => {
  it("identical readings at the same timestamp are de-duplicated", async () => {
    const r = vav(5);
    // The new history's first three records are the old one's last three, value for value.
    const last = await testDb.basReading.findMany({ where: { pointId: oldId(r) }, orderBy: { ts: "desc" }, take: 3 });
    await testDb.basReading.createMany({ data: last.map((x) => ({ pointId: newId(r), ts: x.ts, valueNum: x.valueNum })) });

    const preview = await previewOf(r);
    expect(preview.data).toMatchObject({ duplicatesDropped: 3, readingsMoved: NEW_READINGS, conflicts: 0, gap: { kind: "none" } });

    const merged = await merge(r);
    expect(merged.data!.merged).toMatchObject({ duplicatesDropped: 3, readingsMoved: NEW_READINGS });
    expect(await testDb.basReading.count({ where: { pointId: oldId(r) } })).toBe(OLD_READINGS + NEW_READINGS);
    // The readings meet: no gap is added, and the collector's own stays as it was.
    expect(await testDb.basDataGap.count({ where: { pointId: oldId(r) } })).toBe(1);
  });

  it("different values at the same timestamp abort the merge and change nothing", async () => {
    const r = vav(6);
    await referencesOn(r);
    await testDb.basReading.create({ data: { pointId: newId(r), ts: r.oldLast, valueNum: 99.5 } });
    const before = await snapshot([oldId(r), newId(r)]);

    const preview = await previewOf(r);
    expect(preview.data).toMatchObject({ conflicts: 1, conflictExamples: [r.oldLast.toISOString()] });
    expect(describeRenameMerge(preview.data!, "en-US")[0]).toContain("The merge is refused");

    const refused = await merge(r);
    expect(refused.status).toBe(409);
    expect(refused.error?.code).toBe("rename_readings_conflict");
    expect(refused.error?.message).toContain("1 reading at the same instant with different values");
    expect(await snapshot([oldId(r), newId(r)])).toEqual(before);
    expect(await testDb.auditEvent.count({ where: { action: "bas.point_rename_merged" } })).toBe(0);
  });
});

describe("a merge that fails part-way", () => {
  it("leaves both rows, and everything that names them, exactly as they were", async () => {
    const r = vav(7);
    await referencesOn(r);
    const before = await snapshot([oldId(r), newId(r)]);
    // Fail at step 6, after readings, gaps, checkpoint, links, findings and
    // summaries have all been moved inside the transaction.
    await testDb.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION zztest_refuse_point_delete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'zztest: refused'; END $$`);
    await testDb.$executeRawUnsafe(`
      CREATE TRIGGER zztest_refuse_point_delete BEFORE DELETE ON bas_points
      FOR EACH ROW WHEN (OLD.point_id = ${newId(r)}) EXECUTE FUNCTION zztest_refuse_point_delete()`);
    try {
      await expect(mergeRenamedPair(office.stationId, oldId(r).toString(), newId(r).toString(), employeeId)).rejects.toThrow(/zztest: refused/);
    } finally {
      await testDb.$executeRawUnsafe(`DROP TRIGGER IF EXISTS zztest_refuse_point_delete ON bas_points`);
      await testDb.$executeRawUnsafe(`DROP FUNCTION IF EXISTS zztest_refuse_point_delete()`);
    }
    expect(await snapshot([oldId(r), newId(r)])).toEqual(before);
    expect(await testDb.auditEvent.count({ where: { action: "bas.point_rename_merged" } })).toBe(0);
    // And the pair is still proposed: nothing moved.
    expect((await list()).pairs).toHaveLength(11);
  });
});

describe("role and equipment", () => {
  it("are kept from the old row when it has them, and the new row's are ignored", async () => {
    const r = UNIT_STATUS;
    // Unit Status: the old row on RV with no role; give the new one a different unit and a role.
    await testDb.basPoint.update({ where: { pointId: newId(r) }, data: { equipmentId: office.equipment.get("VAV-3"), pointRole: "fault_status" } });
    const preview = await previewOf(r);
    expect(preview.data!.after).toMatchObject({ equipmentName: "RV", equipmentFrom: "kept", roleName: "Fault Status", roleFrom: "new" });
    await merge(r);
    const point = await testDb.basPoint.findUniqueOrThrow({ where: { pointId: oldId(r) } });
    // Equipment: the old row had RV, kept. Role: the old row had none, so the new row's.
    expect(point).toMatchObject({ equipmentId: office.rvId, pointRole: "fault_status", niagaraHistoryName: "UnitStatus", dataType: "enum" });
    // The station's description comes from the new row where it has one, the old row's where it has none.
    expect(point).toMatchObject({ capacity: 500, collectionIntervalS: null, niagaraDisplayName: "UnitStatus" });
    // Unit Status had no recorded gap: one is written, roll_overwrite, dated when the new name was first seen.
    const gaps = await testDb.basDataGap.findMany({ where: { pointId: oldId(r) } });
    expect(gaps).toMatchObject([{ gapStart: r.oldLast, gapEnd: r.newFirst, cause: "roll_overwrite", detectedAt: DISCOVERED }]);
    expect(gaps[0]!.notes).toContain("Unit$20Status (last reading 2026-10-25 14:44 UTC) is now UnitStatus (first reading 2026-11-08 22:14 UTC)");
  });

  it("are taken from the new row only when the old row has none", async () => {
    const r = vav(8);
    // An old point nobody classified. With no equipment and role it can only
    // pair by name, so give it a name the new one shares once decoded:
    // `VAV$2d8$5fZoneTemperature` is `VAV-8_ZoneTemperature`.
    await testDb.basPoint.update({
      where: { pointId: oldId(r) },
      data: { pointRole: null, equipmentId: null, assignmentSource: null, niagaraHistoryName: "VAV$2d8$5fZoneTemperature" },
    });
    const pair = (await list()).pairs.find((p) => p.old.pointId === oldId(r).toString())!;
    expect(pair).toMatchObject({ match: "name", new: { niagaraHistoryName: "VAV_8_ZoneTemperature" } });
    const result = await merge(r);
    expect(result.status).toBe(200);
    expect(result.data!.merged.after).toMatchObject({ roleFrom: "new", equipmentFrom: "new", equipmentName: "VAV-8" });
    const point = await testDb.basPoint.findUniqueOrThrow({ where: { pointId: oldId(r) } });
    expect(point).toMatchObject({ pointRole: "zone_temp", equipmentId: office.equipment.get("VAV-8"), assignmentSource: "auto" });
  });
});

describe("once, and only when asked", () => {
  it("merging twice is impossible", async () => {
    const r = vav(9);
    expect((await merge(r)).status).toBe(200);
    const after = await snapshot([oldId(r)]);
    const again = await merge(r);
    expect(again.status).toBe(409);
    expect(again.error?.code).toBe("rename_already_merged");
    expect(await snapshot([oldId(r)])).toEqual(after);
    expect(await testDb.auditEvent.count({ where: { action: "bas.point_rename_merged" } })).toBe(1);
    // The surviving point is not proposed again either: it is collected now.
    expect((await list()).pairs.some((p) => p.old.pointId === oldId(r).toString())).toBe(false);
  });

  it("\"Not the same point\" stops the pair being proposed again, and changes nothing else", async () => {
    const r = vav(3);
    const before = await snapshot([oldId(r), newId(r)]);
    const dismissed = await dismiss(r);
    expect(dismissed.status).toBe(200);

    const pairs = (await list()).pairs;
    expect(pairs).toHaveLength(10);
    expect(pairs.some((p) => p.old.pointId === oldId(r).toString())).toBe(false);
    const tree = await data<BasSettingsTree>(settingsRoute(new Request("http://localhost/api/modules/bas/settings")));
    expect(tree.projects.flatMap((p) => p.buildings).flatMap((b) => b.stations)[0]!.renamedPairs).toBe(10);

    // Preview and Merge of that pair are refused now.
    expect((await previewOf(r)).error?.code).toBe("rename_not_proposed");
    expect((await merge(r)).error?.code).toBe("rename_not_proposed");
    expect((await dismiss(r)).error?.code).toBe("rename_not_proposed");

    // Only the old point's tags moved.
    const after = await snapshot([oldId(r), newId(r)]);
    expect({ ...after, points: undefined }).toEqual({ ...before, points: undefined });
    const old = await testDb.basPoint.findUniqueOrThrow({ where: { pointId: oldId(r) } });
    expect((old.tags as { renameNotSameAs: unknown[] }).renameNotSameAs).toEqual([
      expect.objectContaining({ pointId: newId(r).toString(), name: r.newName }),
    ]);
    expect(old.isActive).toBe(false);
    const audit = await testDb.auditEvent.findFirstOrThrow({ where: { action: "bas.point_rename_dismissed" } });
    expect(
      describeAuditEvent({ action: audit.action, moduleKey: audit.moduleKey, metadata: audit.metadata as never, actor: null, target: null }).sentence,
    ).toContain(`said ${r.newName} is not ${r.oldName} under a new name on PHBoffice`);
  });

  it("a pair that is not proposed, or a point on another station, is refused", async () => {
    // Two points that are not a pair: VAV-1's old and VAV-2's new.
    const res = await call<unknown>(
      previewRoute(new Request(`http://localhost/x?old=${oldId(vav(1))}&new=${newId(vav(2))}`), params()),
    );
    expect(res.status).toBe(409);
    expect(res.error?.code).toBe("rename_not_proposed");
    const missing = await call<unknown>(previewRoute(new Request(`http://localhost/x?old=${oldId(vav(1))}&new=999999`), params()));
    expect(missing.status).toBe(404);
    const malformed = await call<unknown>(previewRoute(new Request(`http://localhost/x?old=abc&new=1`), params()));
    expect(malformed.status).toBe(422);
  });

  it("only BAS module admins can see or merge renamed points", async () => {
    const plain = await createEmployee({ entraOid: "oid-rename-plain" });
    await grantModule(plain.id, BAS_MODULE_KEY);
    signedInAs("oid-rename-plain");
    expect((await call<unknown>(renamedRoute(new Request("http://localhost"), params()))).status).toBe(404);
    expect((await merge(vav(10))).status).toBe(404);
    expect((await dismiss(vav(10))).status).toBe(404);
    expect(await testDb.basPoint.count({ where: { pointId: newId(vav(10)) } })).toBe(1);
  });
});

/**
 * Report findings across a merge (2026-12-03). The merge repoints a finding
 * on the new point to the surviving one and recomputes its fingerprint; it
 * keeps every row, never deletes or deduplicates one. What the NEXT report
 * makes of that is decided by the real engine here: two runs of a Data
 * Health report on the office, with VAV-1's new zone temperature held flat
 * so the engine flags it.
 */
describe("report findings across a merge", () => {
  /** A report on the office carrying the Data Health question alone. */
  async function dataHealthReport(): Promise<string> {
    await seedBasReportLibrary(testDb);
    const question = await testDb.basLibraryQuestion.findFirstOrThrow({
      where: { section: "data_health" },
      select: { libraryQuestionId: true },
    });
    const created = await createReport(viewer, {
      name: "ZZTEST office data health",
      siteId: office.siteId.toString(),
      schedule: { kind: "weekly", weekdays: [1] },
      timeOfDay: "06:00",
      questions: [{ kind: "library", libraryQuestionId: question.libraryQuestionId.toString() }],
    });
    return created.reportId;
  }

  const runReport = async (reportId: string, periodEnd: Date) => {
    const outcome = await executeReportRun(reportId, {
      periodEnd,
      trigger: "manual",
      startedById: employeeId,
      narrator: createFixedNarrator(),
    });
    expect(["succeeded", "partial"]).toContain(outcome.status);
    return BigInt(outcome.runId);
  };

  const findingsOf = (runId: bigint, subjectKey: string) =>
    testDb.basReportFinding.findMany({ where: { runId, subjectKey }, orderBy: { findingId: "asc" } });

  /** VAV-1's new name held at one value for its twelve hours, and a period that ends just after them. */
  async function flatVav1(): Promise<Date> {
    const r = vav(1);
    await testDb.$executeRaw`UPDATE bas_readings SET value_num = 70.5 WHERE point_id = ${newId(r)}`;
    return new Date(r.newFirst.getTime() + NEW_READINGS * STEP_MS);
  }

  it("different runs: after a merge, the next report treats the item as still open, not new", async () => {
    const r = vav(1);
    const reportId = await dataHealthReport();
    const periodEnd = await flatVav1();

    // The first report sees the new point (the old one is not collected) and flags it.
    const first = await runReport(reportId, periodEnd);
    const flagged = await findingsOf(first, `point:${newId(r)}`);
    expect(flagged.length).toBeGreaterThan(0);
    expect(flagged.every((f) => f.state === "new")).toBe(true);

    expect((await merge(r)).status).toBe(200);
    // Repointed, fingerprint recomputed, nothing deleted.
    expect(await findingsOf(first, `point:${newId(r)}`)).toEqual([]);
    const repointed = await findingsOf(first, `point:${oldId(r)}`);
    expect(repointed.map((f) => f.findingId)).toEqual(flagged.map((f) => f.findingId));
    for (const f of repointed) expect(f.fingerprint).toBe(fingerprintOf(f.questionKey, `point:${oldId(r)}`, f.issueCode));

    // The next report: the same items on the surviving point are still open,
    // dated from the first report - not new, and nothing cleared.
    const second = await runReport(reportId, periodEnd);
    const next = await findingsOf(second, `point:${oldId(r)}`);
    for (const before of repointed) {
      const rows = next.filter((f) => f.fingerprint === before.fingerprint);
      expect(rows, `${before.questionKey}/${before.issueCode}`).toHaveLength(1);
      expect(rows[0]).toMatchObject({ state: "still_open", firstSeenRunId: first });
    }
    expect(await testDb.basReportFinding.count({ where: { runId: second, subjectKey: `point:${newId(r)}` } })).toBe(0);
  });

  it("the same run: both finding rows are kept, and the next report counts one open item dated from the earliest", async () => {
    const r = vav(1);
    const reportId = await dataHealthReport();
    const periodEnd = await flatVav1();

    const first = await runReport(reportId, periodEnd);
    const engineRow = (await findingsOf(first, `point:${newId(r)}`))[0]!;
    expect(engineRow.firstSeenRunId).toBe(first);

    // The rare window: a discover registered the new name and failed before
    // marking the old one, and a report ran in between - so the same run
    // holds the same item on BOTH halves. The old half's row is the earlier
    // one. Positions are set so that neither table order nor index order
    // puts the earliest row last: only the ORDER BY on the load can.
    const earliest = new Date("2026-11-10T12:00:00Z");
    await testDb.basReportFinding.update({ where: { findingId: engineRow.findingId }, data: { position: 1000 } });
    await testDb.basReportFinding.create({
      data: {
        runId: first,
        position: 0,
        questionKey: engineRow.questionKey,
        section: engineRow.section,
        subjectKey: `point:${oldId(r)}`,
        subjectName: r.oldName,
        issueCode: engineRow.issueCode,
        priority: engineRow.priority,
        evidence: engineRow.evidence ?? {},
        fingerprint: fingerprintOf(engineRow.questionKey, `point:${oldId(r)}`, engineRow.issueCode),
        state: "new",
        firstSeenAt: earliest,
      },
    });

    expect((await merge(r)).status).toBe(200);

    // Both rows kept: one subject, one fingerprint, two rows.
    const both = (await findingsOf(first, `point:${oldId(r)}`)).filter((f) => f.issueCode === engineRow.issueCode);
    expect(both).toHaveLength(2);
    expect(new Set(both.map((f) => f.fingerprint)).size).toBe(1);
    const fingerprint = both[0]!.fingerprint;

    // The next report: ONE open item for that fingerprint, still open, dated
    // from the earliest row; no second row, nothing cleared.
    const second = await runReport(reportId, periodEnd);
    const rows = await testDb.basReportFinding.findMany({ where: { runId: second, fingerprint } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: "still_open", firstSeenRunId: null, firstSeenAt: earliest });
  });
});
