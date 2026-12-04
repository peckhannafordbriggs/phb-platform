import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { expectedInterval, gapsBetween, summariseGaps } from "../interval";
import { COV_LIKE_FACTOR, DOWNSAMPLE_ABOVE } from "../reports/engine/scope";
import { holdMsFor, known, segments, totalMs } from "../reports/engine/series";
import type { Interval, PointSeries } from "../reports/engine/types";
import type { RelatedCandidate, VocabRole } from "./related";
import { OUTDOOR_ROLES, PLANT_SUPPLY_ROLES } from "./related";

/**
 * The database reads behind the diagnostic trend summary (2026-11-30), beside
 * the page's own read (`getPointExplorer`), which has already decided the
 * viewer may see this point. Everything here stays inside that point's
 * building: the related points are on its equipment, its parent equipment,
 * or (outdoor air, and the plant supply temperatures for the plant fallback
 * in related.ts) elsewhere in the same building.
 *
 * The platform's own client, as the page uses - not the `bas_analyze` role,
 * which exists for SQL the model writes. No SQL here is written by a model.
 *
 * The series are read the way the reports engine reads them
 * (reports/engine/scope.ts): every reading up to DOWNSAMPLE_ABOVE, averaged
 * into equal buckets past it and said so; the value at the period start
 * carried in from the last reading before it; the collector's recorded gaps
 * cut out; a point that logs on change - declared, or detected by
 * COV_LIKE_FACTOR - held without bound.
 *
 * ONE DIFFERENCE FROM THE ENGINE, on purpose: the interval is the PAGE'S
 * expected interval (interval.ts `expectedInterval`) - Workbench's, else the
 * spacing measured over the readings in the range, else the scheduler's
 * stored measurement. The engine reads only the stored columns, so a point
 * nobody has entered an interval for and the scheduler has not yet measured
 * (CEI's, on a new station) reads to it as change-of-value: held across a
 * five-day hole and called 100% covered. Point Explorer measures it as a
 * 30-minute trend with a hole, and so does this card. Coverage is then the
 * share of the range where the engine's hold rule knows a value
 * (`segments` / `holdMsFor`).
 */

export interface PrimaryContext {
  pointId: bigint;
  siteId: bigint;
  stationId: bigint;
  role: string | null;
  equipmentId: bigint | null;
  equipmentName: string | null;
  equipmentType: string | null;
  equipmentTypeLabel: string | null;
  /** The type's category in the vocabulary: air_side, terminal, plant... */
  equipmentCategory: string | null;
  parentEquipmentId: bigint | null;
  parentEquipmentName: string | null;
  parentEquipmentType: string | null;
  parentEquipmentTypeLabel: string | null;
  parentEquipmentCategory: string | null;
  /** Roles on the point's equipment, for the reports' Step 1 classification (DX, hydronic). */
  equipmentRoles: string[];
  /** Roles on the parent equipment, the same way. */
  parentEquipmentRoles: string[];
  /** Whether the building has occupied hours in Settings (bas_site_occupancy). */
  scheduleConfigured: boolean;
}

export async function loadPrimaryContext(pointId: bigint): Promise<PrimaryContext> {
  const row = (
    await prisma.$queryRaw<
      Array<{
        site_id: bigint;
        station_id: bigint;
        point_role: string | null;
        equipment_id: bigint | null;
        equipment_name: string | null;
        equip_type: string | null;
        equip_type_label: string | null;
        equip_category: string | null;
        parent_equipment_id: bigint | null;
        parent_name: string | null;
        parent_type: string | null;
        parent_type_label: string | null;
        parent_category: string | null;
        schedule_rows: number;
      }>
    >`
      SELECT st.site_id, p.station_id, p.point_role, p.equipment_id,
             e.name AS equipment_name, e.equip_type,
             COALESCE(et.display_name, e.equip_type) AS equip_type_label,
             et.category AS equip_category,
             e.parent_equipment_id, pe.name AS parent_name, pe.equip_type AS parent_type,
             COALESCE(pet.display_name, pe.equip_type) AS parent_type_label,
             pet.category AS parent_category,
             (SELECT count(*) FROM bas_site_occupancy o WHERE o.site_id = st.site_id)::int AS schedule_rows
        FROM bas_points p
        JOIN bas_stations st ON st.station_id = p.station_id
        LEFT JOIN bas_equipment e ON e.equipment_id = p.equipment_id
        LEFT JOIN bas_equipment_types et ON et.equip_type = e.equip_type
        LEFT JOIN bas_equipment pe ON pe.equipment_id = e.parent_equipment_id
        LEFT JOIN bas_equipment_types pet ON pet.equip_type = pe.equip_type
       WHERE p.point_id = ${pointId}
    `
  )[0];
  if (row === undefined) throw new Error(`trend summary: point ${pointId} not found`);

  const rolesOn = async (equipmentId: bigint | null): Promise<string[]> =>
    equipmentId === null
      ? []
      : (
          await prisma.$queryRaw<Array<{ point_role: string }>>`
            SELECT DISTINCT point_role FROM bas_points
             WHERE equipment_id = ${equipmentId} AND is_active AND point_role IS NOT NULL
             ORDER BY point_role`
        ).map((r) => r.point_role);
  const [equipmentRoles, parentEquipmentRoles] = await Promise.all([rolesOn(row.equipment_id), rolesOn(row.parent_equipment_id)]);

  return {
    pointId,
    siteId: row.site_id,
    stationId: row.station_id,
    role: row.point_role,
    equipmentId: row.equipment_id,
    equipmentName: row.equipment_name,
    equipmentType: row.equip_type,
    equipmentTypeLabel: row.equip_type_label,
    equipmentCategory: row.equip_category,
    parentEquipmentId: row.parent_equipment_id,
    parentEquipmentName: row.parent_name,
    parentEquipmentType: row.parent_type,
    parentEquipmentTypeLabel: row.parent_type_label,
    parentEquipmentCategory: row.parent_category,
    equipmentRoles,
    parentEquipmentRoles,
    scheduleConfigured: row.schedule_rows > 0,
  };
}

export async function loadVocabulary(): Promise<Map<string, VocabRole>> {
  const rows = await prisma.basPointRole.findMany({
    select: {
      pointRole: true,
      displayName: true,
      measurement: true,
      isSetpoint: true,
      isCommand: true,
      isStatus: true,
      setpointFor: true,
      statusOf: true,
    },
  });
  return new Map(rows.map((r) => [r.pointRole, r]));
}

/**
 * The points the rules may choose from: shown and collected, with a role, on
 * the point's equipment or its parent, or outdoor air or a plant supply
 * temperature anywhere in the building - and how many readings each has in
 * the range. Every plant supply point in the building is offered, so the
 * fallback can count them: it reads one only when there is exactly one.
 * Named the way the picker names them (label, then Niagara's display name,
 * then the history name).
 */
export async function loadRelatedCandidates(ctx: PrimaryContext, from: Date, to: Date): Promise<RelatedCandidate[]> {
  const equipment = [ctx.equipmentId, ctx.parentEquipmentId].filter((id): id is bigint => id !== null);
  const onEquipment = equipment.length === 0 ? Prisma.sql`FALSE` : Prisma.sql`p.equipment_id IN (${Prisma.join(equipment)})`;
  const rows = await prisma.$queryRaw<
    Array<{ point_id: bigint; name: string; point_role: string; equipment_id: bigint | null; equipment_name: string | null; readings: number }>
  >`
    SELECT p.point_id,
           COALESCE(p.label, p.display_name, p.niagara_history_name) AS name,
           p.point_role, p.equipment_id, e.name AS equipment_name,
           (SELECT count(*) FROM bas_readings r
             WHERE r.point_id = p.point_id AND r.ts >= ${from} AND r.ts < ${to})::int AS readings
      FROM bas_points p
      JOIN bas_stations st ON st.station_id = p.station_id
      LEFT JOIN bas_equipment e ON e.equipment_id = p.equipment_id
     WHERE st.site_id = ${ctx.siteId}
       AND p.is_active AND p.is_visible
       AND p.point_role IS NOT NULL
       AND p.point_id <> ${ctx.pointId}
       AND (${onEquipment} OR p.point_role IN (${Prisma.join([...OUTDOOR_ROLES, ...PLANT_SUPPLY_ROLES])}))
     ORDER BY p.point_id`;
  return rows.map((r) => ({
    pointId: r.point_id.toString(),
    name: r.name,
    role: r.point_role,
    equipmentId: r.equipment_id?.toString() ?? null,
    equipmentName: r.equipment_name,
    readings: r.readings,
  }));
}

function numeric(num: number | null, bool: boolean | null): number | null {
  if (num !== null) return num;
  if (bool !== null) return bool ? 1 : 0;
  return null;
}

/**
 * The points as the reports engine's PointSeries over one range, keyed by
 * point id. Points with no row (deleted between reads) are left out.
 */
export async function loadPointSeries(ids: bigint[], range: Interval): Promise<Map<string, PointSeries>> {
  const out = new Map<string, PointSeries>();
  if (ids.length === 0) return out;
  const start = new Date(range.start);
  const end = new Date(range.end);

  const meta = await prisma.$queryRaw<
    Array<{
      point_id: bigint;
      name: string;
      point_role: string | null;
      unit: string | null;
      data_type: string;
      equipment_id: bigint | null;
      equipment_name: string | null;
      station_id: bigint;
      collection_interval_s: number | null;
      measured_interval_s: number | null;
      measurement: string | null;
      is_setpoint: boolean | null;
      is_status: boolean | null;
      is_command: boolean | null;
    }>
  >`
    SELECT p.point_id, COALESCE(p.label, p.display_name, p.niagara_history_name) AS name,
           p.point_role, p.unit, p.data_type, p.equipment_id, e.name AS equipment_name, p.station_id,
           p.collection_interval_s, p.measured_interval_s,
           r.measurement, r.is_setpoint, r.is_status, r.is_command
      FROM bas_points p
      LEFT JOIN bas_equipment e ON e.equipment_id = p.equipment_id
      LEFT JOIN bas_point_roles r ON r.point_role = p.point_role
     WHERE p.point_id IN (${Prisma.join(ids)})`;

  const counts = await prisma.$queryRaw<Array<{ point_id: bigint; n: number }>>`
    SELECT point_id, count(*)::int AS n FROM bas_readings
     WHERE point_id IN (${Prisma.join(ids)}) AND ts >= ${start} AND ts < ${end}
     GROUP BY point_id`;
  const countOf = new Map(counts.map((c) => [c.point_id.toString(), c.n]));

  const carry = await prisma.$queryRaw<Array<{ point_id: bigint; ts: Date; value_num: number | null; value_bool: boolean | null }>>`
    SELECT DISTINCT ON (point_id) point_id, ts, value_num, value_bool FROM bas_readings
     WHERE point_id IN (${Prisma.join(ids)}) AND ts < ${start}
     ORDER BY point_id, ts DESC`;
  const carryOf = new Map(carry.map((c) => [c.point_id.toString(), c]));

  const raw = ids.filter((id) => (countOf.get(id.toString()) ?? 0) <= DOWNSAMPLE_ABOVE);
  const bucketed = ids.filter((id) => (countOf.get(id.toString()) ?? 0) > DOWNSAMPLE_ABOVE);
  const samplesOf = new Map<string, Array<{ t: number; v: number }>>();
  const push = (key: string, t: number, v: number) => {
    const list = samplesOf.get(key) ?? [];
    list.push({ t, v });
    samplesOf.set(key, list);
  };
  if (raw.length > 0) {
    const rows = await prisma.$queryRaw<Array<{ point_id: bigint; ts: Date; value_num: number | null; value_bool: boolean | null }>>`
      SELECT point_id, ts, value_num, value_bool FROM bas_readings
       WHERE point_id IN (${Prisma.join(raw)}) AND ts >= ${start} AND ts < ${end}
       ORDER BY point_id, ts`;
    for (const r of rows) {
      const v = numeric(r.value_num, r.value_bool);
      if (v !== null) push(r.point_id.toString(), r.ts.getTime(), v);
    }
  }
  const bucketS = Math.ceil((range.end - range.start) / 1000 / DOWNSAMPLE_ABOVE);
  if (bucketed.length > 0) {
    const rows = await prisma.$queryRaw<Array<{ point_id: bigint; b: Date; v: number | null }>>`
      SELECT point_id,
             date_bin(make_interval(secs => ${bucketS}), ts, ${start}) AS b,
             avg(COALESCE(value_num, CASE WHEN value_bool THEN 1 WHEN value_bool = false THEN 0 END))::float8 AS v
        FROM bas_readings
       WHERE point_id IN (${Prisma.join(bucketed)}) AND ts >= ${start} AND ts < ${end}
       GROUP BY point_id, b ORDER BY point_id, b`;
    for (const r of rows) if (r.v !== null) push(r.point_id.toString(), r.b.getTime(), r.v);
  }

  const gapRows = await prisma.basDataGap.findMany({
    where: { pointId: { in: ids }, gapEnd: { gt: start }, gapStart: { lt: end } },
    select: { pointId: true, gapStart: true, gapEnd: true },
  });
  const gapsOf = new Map<string, Interval[]>();
  for (const g of gapRows) {
    const key = g.pointId.toString();
    const list = gapsOf.get(key) ?? [];
    list.push({ start: g.gapStart.getTime(), end: g.gapEnd.getTime() });
    gapsOf.set(key, list);
  }

  const periodS = (range.end - range.start) / 1000;
  /** The page's expected interval; null is change-of-value, declared or detected. */
  const intervalOf = (m: (typeof meta)[number]): number | null => {
    const key = m.point_id.toString();
    const n = countOf.get(key) ?? 0;
    let seconds: number | null;
    if (bucketed.some((id) => id.toString() === key)) {
      seconds = m.collection_interval_s ?? m.measured_interval_s;
    } else {
      const times = (samplesOf.get(key) ?? []).map((x) => x.t);
      seconds = expectedInterval({
        enteredS: m.collection_interval_s,
        range: summariseGaps(gapsBetween(times)),
        storedMeasuredS: m.measured_interval_s,
      }).seconds;
    }
    if (seconds === null || seconds <= 0) return null;
    return n > COV_LIKE_FACTOR * (periodS / seconds) ? null : seconds;
  };

  for (const m of meta) {
    const key = m.point_id.toString();
    const c = carryOf.get(key);
    const carryValue = c === undefined ? null : numeric(c.value_num, c.value_bool);
    const series: PointSeries = {
      pointId: key,
      name: m.name,
      role: m.point_role,
      measurement: m.measurement,
      isSetpoint: m.is_setpoint === true,
      isStatus: m.is_status === true,
      isCommand: m.is_command === true,
      unit: m.unit,
      dataType: m.data_type,
      equipmentId: m.equipment_id?.toString() ?? null,
      equipmentName: m.equipment_name,
      stationId: m.station_id.toString(),
      intervalS: intervalOf(m),
      coverage: 0,
      carryIn: carryValue,
      carryInAt: c === undefined || carryValue === null ? null : c.ts.getTime(),
      samples: samplesOf.get(key) ?? [],
      readingCount: countOf.get(key) ?? 0,
      gaps: gapsOf.get(key) ?? [],
      bucketMs: bucketed.some((id) => id.toString() === key) ? bucketS * 1000 : null,
    };
    series.coverage = periodS <= 0 ? 0 : Math.min(1, totalMs(known(segments(series, range, holdMsFor(series)))) / (periodS * 1000));
    out.set(key, series);
  }
  return out;
}
