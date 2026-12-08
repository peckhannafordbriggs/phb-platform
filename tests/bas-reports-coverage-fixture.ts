import { Prisma } from "@/lib/generated/prisma/client";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import type { ReportDocument, ScheduleResult, ZoneResult } from "@/lib/modules/bas/reports/engine/types";
import { createReport } from "@/lib/modules/bas/reports/service";
import { seedBasReportLibrary } from "@/prisma/bas-report-library";
import { BAS_EQUIPMENT_TYPES, BAS_POINT_ROLES } from "@/prisma/bas-vocabularies";
import { createEmployee, grantModule, resetDb, seedBasModule, seedChangeOrdersModule, testDb } from "./db";

/**
 * A building made to show what a hole in the trend data does to a report
 * (2026-12-04), shared by tests/bas-reports-coverage.test.ts and by the
 * before/after capture in its pull request. One station, one rooftop unit,
 * six zones, occupied 08:00-18:00 on weekdays from the building's hours:
 *
 *   VAV-HOLE-1D   temperature and setpoint every 30 min with NO interval
 *                 entered or stored, and one day missing mid-week (Wed 07:30
 *                 to Thu 08:00). The last reading before the hole is 78 °F.
 *   VAV-STOPPED   the same kind of point, stopped on Tuesday at 15:00: five
 *                 days with nothing, to the end of the period.
 *   VAV-GAP-2D    a 15-minute interval entered in Workbench, two days
 *                 missing mid-week (Wed 00:00 to Fri 00:00).
 *   VAV-QUIET     a setpoint that logs on change: fourteen uneven readings
 *                 on Monday morning, then nothing all week. No recorded gap.
 *   VAV-LOST      the same kind of setpoint, with twelve hours the collector
 *                 RECORDED as lost (bas_data_gaps, Thu 00:00 to 12:00).
 *   VAV-NORMAL    15-minute points, complete, warm every weekday afternoon.
 *   RV            the fan status every 30 min with no interval, missing
 *                 Wed 17:30 to Thu 08:00; the last reading before it is ON.
 */

export const NY = "America/New_York";
export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const MIN = 60_000;
/** Monday 2 November 2026 00:00 EST, a week with no clock change. */
export const START = Date.UTC(2026, 10, 2, 5);
export const END = START + 7 * DAY;
export const PERIOD_END = new Date(END);

/** Local wall time in the week: day 0 is Monday. */
export const at = (day: number, hour: number, minute = 0): number => START + day * DAY + hour * HOUR + minute * MIN;

const hourNY = (t: number) => Number(new Intl.DateTimeFormat("en-US", { timeZone: NY, hour: "numeric", hourCycle: "h23" }).format(new Date(t)));
const weekdayNY = (t: number) =>
  ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(new Intl.DateTimeFormat("en-US", { timeZone: NY, weekday: "short" }).format(new Date(t))) + 1;

const ROLES = ["zone_temp", "zone_temp_sp", "outside_air_temp", "supply_fan_status"];
const TYPES = ["rtu", "vav"];

type Row = [number, number | null, boolean | null];

async function insertReadings(pointId: bigint, rows: Row[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    const values = rows.slice(i, i + 500).map(([t, num, bool]) => Prisma.sql`(${pointId}, ${new Date(t)}, ${num}::float8, ${bool}::boolean)`);
    await testDb.$executeRaw`INSERT INTO bas_readings (point_id, ts, value_num, value_bool) VALUES ${Prisma.join(values)}`;
  }
}

/** One reading every `stepMin` minutes over the week, less the instants `skip` rejects. */
function every(stepMin: number, value: (t: number) => number, skip: (t: number) => boolean = () => false): Row[] {
  const out: Row[] = [];
  for (let t = START; t < END; t += stepMin * MIN) if (!skip(t)) out.push([t, value(t), null]);
  return out;
}

/** A room that wanders a little around 72 °F, the way a real one does. */
const room = (t: number) => 72 + 0.3 * Math.sin(t / HOUR);

/** The uneven minutes after Monday 00:00 a logs-on-change setpoint was written at, ending on 72. */
const CHANGE_MINUTES = [0, 7, 19, 26, 48, 55, 83, 90, 131, 139, 180, 201, 260, 300];

export interface CoverageFixture {
  owner: Awaited<ReturnType<typeof createEmployee>>;
  siteId: bigint;
  stationId: bigint;
  reportId: string;
  pointIds: Record<string, bigint>;
  createdRoles: string[];
  createdTypes: string[];
}

export async function buildCoverageFixture(): Promise<CoverageFixture> {
  await resetDb();
  await seedChangeOrdersModule();
  await seedBasModule();
  await seedBasReportLibrary(testDb);

  const owner = await createEmployee({ email: "zztest.coverage.owner@phb1899.com" });
  await grantModule(owner.id, BAS_MODULE_KEY);

  const createdRoles: string[] = [];
  const createdTypes: string[] = [];
  for (const key of ROLES) {
    const seed = BAS_POINT_ROLES.find((r) => r.pointRole === key)!;
    if ((await testDb.basPointRole.findUnique({ where: { pointRole: key } })) === null) {
      await testDb.basPointRole.create({
        data: { pointRole: key, displayName: seed.displayName, description: seed.description, measurement: seed.measurement, typicalUnit: seed.typicalUnit, isSetpoint: seed.isSetpoint ?? false, isStatus: seed.isStatus ?? false, isCommand: seed.isCommand ?? false },
      });
      createdRoles.push(key);
    }
  }
  for (const key of TYPES) {
    const seed = BAS_EQUIPMENT_TYPES.find((t) => t.equipType === key)!;
    if ((await testDb.basEquipmentType.findUnique({ where: { equipType: key } })) === null) {
      await testDb.basEquipmentType.create({ data: { equipType: key, displayName: seed.displayName, description: seed.description, category: seed.category } });
      createdTypes.push(key);
    }
  }

  const org = await testDb.basOrg.create({ data: { name: "ZZTEST_COVERAGE_ORG" } });
  const project = await testDb.basProject.create({ data: { orgId: org.orgId, name: "ZZTEST_COVERAGE_PROJECT" } });
  const site = await testDb.basSite.create({ data: { orgId: org.orgId, projectId: project.projectId, name: "ZZTEST_COVERAGE_SITE", timezone: NY } });
  const siteId = site.siteId;
  const station = await testDb.basStation.create({ data: { siteId, niagaraStationName: "ZZTestCoverageStation", connectionMode: "direct", baseUrl: "https://198.51.100.22" } });
  const stationId = station.stationId;
  // The building's occupied hours: weekdays 08:00 to 18:00.
  await testDb.basSiteOccupancy.createMany({ data: [1, 2, 3, 4, 5].map((weekday) => ({ siteId, weekday, startMinute: 8 * 60, endMinute: 18 * 60 })) });

  const rv = await testDb.basEquipment.create({ data: { siteId, name: "RV", equipType: "rtu" } });
  const pointIds: Record<string, bigint> = {};
  const point = async (name: string, role: string, equipmentId: bigint, over: { intervalS: number | null; dataType?: string; unit?: string }) => {
    const row = await testDb.basPoint.create({
      data: {
        stationId,
        equipmentId,
        niagaraHistoryName: name,
        pointRole: role,
        unit: over.unit ?? "fahrenheit",
        dataType: over.dataType ?? "real",
        // Entered in Workbench, or not at all; the scheduler's measurement is
        // never stored here, which is the state of a newly added station.
        collectionIntervalS: over.intervalS,
        capacity: 500,
        fullPolicy: "roll",
      },
    });
    pointIds[name] = row.pointId;
    return row.pointId;
  };
  const zone = async (name: string) => (await testDb.basEquipment.create({ data: { siteId, name, equipType: "vav", parentEquipmentId: rv.equipmentId } })).equipmentId;

  // RV: outdoor air complete; the fan status with no interval and a hole.
  await insertReadings(await point("Outside_Air_Temp", "outside_air_temp", rv.equipmentId, { intervalS: 900 }), every(15, (t) => 50 + 10 * Math.sin(t / (6 * HOUR))));
  const fanOn = (t: number) => weekdayNY(t) <= 5 && hourNY(t) >= 5 && hourNY(t) < 18;
  const fanHole = (t: number) => t > at(2, 17, 30) && t < at(3, 8);
  await insertReadings(
    await point("Supply_Fan_Status", "supply_fan_status", rv.equipmentId, { intervalS: null, dataType: "bool", unit: "" }),
    every(30, () => 0, fanHole).map(([t]) => [t, null, fanOn(t)] as Row),
  );

  // VAV-HOLE-1D: nothing entered, one day missing, 78 °F on the last reading before it.
  const hole1 = await zone("VAV-HOLE-1D");
  const dayHole = (t: number) => t > at(2, 7, 30) && t < at(3, 8);
  await insertReadings(await point("VAV-HOLE-1D_ZoneTemperature", "zone_temp", hole1, { intervalS: null }), every(30, (t) => (t === at(2, 7, 30) ? 78 : room(t)), dayHole));
  await insertReadings(await point("VAV-HOLE-1D_Setpoint", "zone_temp_sp", hole1, { intervalS: null }), every(30, () => 72, dayHole));

  // VAV-STOPPED: nothing entered, stopped Tuesday 15:00.
  const stopped = await zone("VAV-STOPPED");
  const afterStop = (t: number) => t > at(1, 15);
  await insertReadings(await point("VAV-STOPPED_ZoneTemperature", "zone_temp", stopped, { intervalS: null }), every(30, room, afterStop));
  await insertReadings(await point("VAV-STOPPED_Setpoint", "zone_temp_sp", stopped, { intervalS: null }), every(30, () => 72, afterStop));

  // VAV-GAP-2D: 15 minutes entered, Wednesday and Thursday missing.
  const gap2 = await zone("VAV-GAP-2D");
  const twoDays = (t: number) => t >= at(2, 0) && t < at(4, 0);
  await insertReadings(await point("VAV-GAP-2D_ZoneTemperature", "zone_temp", gap2, { intervalS: 900 }), every(15, room, twoDays));
  await insertReadings(await point("VAV-GAP-2D_Setpoint", "zone_temp_sp", gap2, { intervalS: 900 }), every(15, () => 72, twoDays));

  // VAV-QUIET and VAV-LOST: a complete temperature, and a setpoint that logs on change.
  const changes: Row[] = CHANGE_MINUTES.map((m, i) => [START + m * MIN, i === CHANGE_MINUTES.length - 1 ? 72 : 71 + (i % 2), null]);
  const quiet = await zone("VAV-QUIET");
  await insertReadings(await point("VAV-QUIET_ZoneTemperature", "zone_temp", quiet, { intervalS: 900 }), every(15, room));
  await insertReadings(await point("VAV-QUIET_Setpoint", "zone_temp_sp", quiet, { intervalS: null }), changes);
  const lost = await zone("VAV-LOST");
  await insertReadings(await point("VAV-LOST_ZoneTemperature", "zone_temp", lost, { intervalS: 900 }), every(15, room));
  const lostSp = await point("VAV-LOST_Setpoint", "zone_temp_sp", lost, { intervalS: null });
  await insertReadings(lostSp, changes);
  await testDb.basDataGap.create({ data: { pointId: lostSp, gapStart: new Date(at(3, 0)), gapEnd: new Date(at(3, 12)), cause: "roll_overwrite" } });

  // VAV-NORMAL: complete, and 4 °F over setpoint every weekday afternoon.
  const normal = await zone("VAV-NORMAL");
  await insertReadings(
    await point("VAV-NORMAL_ZoneTemperature", "zone_temp", normal, { intervalS: 900 }),
    every(15, (t) => (weekdayNY(t) <= 5 && hourNY(t) >= 14 && hourNY(t) < 18 ? 76 : room(t))),
  );
  await insertReadings(await point("VAV-NORMAL_Setpoint", "zone_temp_sp", normal, { intervalS: 900 }), every(15, () => 72));

  const library = await testDb.basLibraryQuestion.findMany({ select: { libraryQuestionId: true }, orderBy: { position: "asc" } });
  const created = await createReport(
    { ...owner, profileCompleted: true },
    {
      name: "ZZTEST coverage weekly",
      siteId: siteId.toString(),
      presetKey: "health_weekly",
      analysisWindow: "7d",
      schedule: { kind: "weekly", weekdays: [1] },
      timeOfDay: "06:00",
      questions: library.map((q) => ({ kind: "library" as const, libraryQuestionId: q.libraryQuestionId.toString() })),
    },
  );
  return { owner, siteId, stationId, reportId: created.reportId, pointIds, createdRoles, createdTypes };
}

export async function removeCoverageFixture(f: CoverageFixture): Promise<void> {
  await resetDb();
  await testDb.basPoint.deleteMany({ where: { stationId: f.stationId } });
  await testDb.basEquipment.deleteMany({ where: { siteId: f.siteId } });
  await testDb.basStation.deleteMany({ where: { siteId: f.siteId } });
  await testDb.basSiteOccupancy.deleteMany({ where: { siteId: f.siteId } });
  await testDb.basSite.deleteMany({ where: { name: "ZZTEST_COVERAGE_SITE" } });
  await testDb.basProject.deleteMany({ where: { name: "ZZTEST_COVERAGE_PROJECT" } });
  await testDb.basOrg.deleteMany({ where: { name: "ZZTEST_COVERAGE_ORG" } });
  await testDb.basPointRole.deleteMany({ where: { pointRole: { in: f.createdRoles } } });
  await testDb.basEquipmentType.deleteMany({ where: { equipType: { in: f.createdTypes } } });
}

/**
 * What a run of the fixture says, reduced to the figures a hole can move:
 * the same shape before and after the coverage rule changed, so the two can
 * be laid side by side.
 */
export function coverageDigest(doc: ReportDocument) {
  const questions = doc.sections.flatMap((s) => s.questions);
  const q = (key: string) => questions.find((x) => x.key === key);
  const section = (key: string) => doc.sections.find((s) => s.key === key);
  const comfort = q("q03_zone_comfort");
  const schedules = q("q19_run_outside_schedule");
  const health = section("data_health");
  return {
    buildingStatus: doc.summary.status,
    dataHealth: {
      status: health?.status ?? null,
      findings: (health?.findings ?? []).filter((f) => f.state !== "cleared").map((f) => `${f.subjectName}: ${f.issue} (${f.evidence.actual})`),
      metrics: q("q20_data_health")?.metrics ?? null,
    },
    lowCoverage: doc.inventory.lowCoverage.map((p) => `${p.name} ${Math.round(p.coverage * 100)}%`),
    comfort: {
      outcome: comfort?.outcome ?? null,
      zones: ((comfort?.metrics.zones as ZoneResult[] | undefined) ?? []).map((z) => ({
        name: z.name,
        occupiedHoursJudged: Math.round(z.judgedMinutes / 6) / 10,
        percentInBand: z.percentInBand,
        maxDeviationF: z.maxDeviationF,
      })),
      skipped: comfort?.skipped ?? [],
      findings: (section("space_comfort")?.findings ?? [])
        .filter((f) => f.state !== "cleared" && f.questionKey === "q03_zone_comfort")
        .map((f) => `${f.subjectName}: ${f.priority}: ${f.evidence.actual}`),
      periodJudged: comfort?.metrics.periodJudged ?? null,
    },
    schedules: {
      outcome: schedules?.outcome ?? null,
      rows: ((schedules?.metrics.schedules as ScheduleResult[] | undefined) ?? []).map((r) => ({ name: r.name, hoursOutside: r.hoursOutside, days: r.days })),
      skipped: schedules?.skipped ?? [],
      findings: (section("schedules")?.findings ?? []).filter((f) => f.state !== "cleared").map((f) => `${f.subjectName}: ${f.priority}: ${f.evidence.actual}`),
      periodJudged: schedules?.metrics.periodJudged ?? null,
    },
  };
}
