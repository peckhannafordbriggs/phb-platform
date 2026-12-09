import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { writeAuditEvent } from "@/lib/audit";
import { BAS_MODULE_KEY } from "./constants";
import { BasError } from "./errors";
import { decodeNiagaraName } from "./suggestions";
import {
  NO_LONGER_REPORTED,
  RENAME_HISTORY_TAG,
  RENAME_NOT_SAME_TAG,
  findRenamePairs,
  mergedFromTags,
  notSameAsFromTags,
  planRenameGap,
  type RecordedGap,
  type RenameDismissResult,
  type RenameGapPlan,
  type RenameMergeAfter,
  type RenameMergePreview,
  type RenameMergeResult,
  type RenamePair,
  type RenamePoint,
  type RenameValueFrom,
  type RenamedPair,
  type RenamedPairList,
  type RenamedPointSide,
} from "./renamed-points";

/**
 * Renamed histories: the database half (2026-12-02).
 *
 * The rules that PROPOSE a pair are in lib/modules/bas/renamed-points.ts and
 * read no database. This file reads one station, asks them, previews a merge
 * in words, and - when a person confirms one pair on the station's row in
 * Settings - merges it. Nothing here runs on a schedule; nothing merges
 * without a click.
 *
 * THE MERGE, one transaction, for one pair the rule proposes AT THAT MOMENT
 * (re-checked under a row lock on both points, so a collector write, a second
 * click or another admin's merge cannot slip between the check and the
 * write):
 *
 *   1. readings at the same timestamp on both points: the same value, one is
 *      kept; a different value, the whole merge is refused and nothing is
 *      written (`rename_readings_conflict`);
 *   2. the new point's readings move to the OLD point's id - the old row
 *      survives, so every bookmark, report finding and audit row that names
 *      it still finds it;
 *   3. the new point's recorded gaps move too, and the stretch between the
 *      two names is recorded once (planRenameGap: extend the collector's own
 *      gap, or record one, or nothing when a gap covers it or the readings
 *      meet) with the rename in its notes;
 *   4. the new point's collector checkpoint replaces the old one, so the
 *      collector continues where it left off and fetches nothing again;
 *   5. everything else that names the new point moves to the old one:
 *      point links, duplicate-copy partners, report findings (`point:<id>`
 *      and the fingerprint hashed from it, so the next report keeps an open
 *      item open), and trend summaries - which are then CLEARED, by
 *      rewriting the signature the cache matches on, not by deleting the
 *      rows: each row is also what the call cost, and the Usage page sums
 *      them;
 *   6. the new row is deleted, and the old row takes its history name and
 *      the station's description of the history (the new row's value where
 *      it has one, the old row's where it has none - discover's own rule for
 *      a point it sees again), keeps its label, role, equipment, visibility,
 *      notes and first-seen date (taking the new row's label, role or
 *      equipment only where it has none), records the old name in `notes`
 *      and in `tags`, and becomes collected again in the same statement that
 *      clears its inactive reason;
 *   7. one audit row, `bas.point_rename_merged`.
 *
 * NOT TOUCHED: roll_horizon_s (its trigger recomputes it from capacity and
 * interval), audit rows (a record of what happened, never rewritten), the
 * stored HTML and PDF of a finished report (a document as it was sent), and
 * every point but these two.
 *
 * FOR THE COLLECTOR, nothing changes: it finds a point by (station, history
 * name) - `upsert_point` in phb-bas `collector/db.py` - and the surviving row
 * now carries the new name; `active_points` joins the checkpoint by point id,
 * and the surviving row now holds the new point's.
 */

const TRANSACTION = { timeout: 120_000, maxWait: 10_000 } as const;

type Db = Prisma.TransactionClient | typeof prisma;

// ---------------------------------------------------------------------------
// Reading the station
// ---------------------------------------------------------------------------

interface RenamePointRow {
  point_id: bigint;
  station_id: bigint;
  niagara_history_name: string;
  is_active: boolean;
  inactive_reason: string | null;
  equipment_id: bigint | null;
  point_role: string | null;
  unit: string | null;
  data_type: string;
  first_seen_at: Date;
  tags: unknown;
  last_reading_at: Date | null;
  has_readings: boolean;
}

/**
 * The points the rule reads, on every station that has a point no longer
 * reported (all stations when `stationIds` is null). Two index probes per
 * point and only on such a station; a station with nothing no longer
 * reported costs one indexed scan of its inactive points and nothing else.
 */
export async function loadRenamePoints(db: Db, stationIds: readonly bigint[] | null): Promise<RenamePoint[]> {
  if (stationIds !== null && stationIds.length === 0) return [];
  const scope =
    stationIds === null ? Prisma.sql`TRUE` : Prisma.sql`o.station_id IN (${Prisma.join(stationIds as bigint[])})`;
  const rows = await db.$queryRaw<RenamePointRow[]>`
    SELECT p.point_id, p.station_id, p.niagara_history_name, p.is_active, p.inactive_reason,
           p.equipment_id, p.point_role, p.unit, p.data_type, p.first_seen_at, p.tags,
           CASE WHEN NOT p.is_active AND p.inactive_reason = ${NO_LONGER_REPORTED}
                THEN (SELECT max(r.ts) FROM bas_readings r WHERE r.point_id = p.point_id) END AS last_reading_at,
           EXISTS (SELECT 1 FROM bas_readings r WHERE r.point_id = p.point_id) AS has_readings
      FROM bas_points p
     WHERE p.station_id IN (SELECT DISTINCT o.station_id FROM bas_points o
                             WHERE NOT o.is_active AND o.inactive_reason = ${NO_LONGER_REPORTED}
                               AND ${scope})
       AND (p.is_active OR p.inactive_reason = ${NO_LONGER_REPORTED})
     ORDER BY p.point_id`;
  return rows.map((r) => ({
    pointId: r.point_id.toString(),
    stationId: r.station_id.toString(),
    niagaraHistoryName: r.niagara_history_name,
    isActive: r.is_active,
    inactiveReason: r.inactive_reason,
    equipmentId: r.equipment_id?.toString() ?? null,
    role: r.point_role,
    unit: r.unit,
    dataType: r.data_type,
    firstSeenAt: r.first_seen_at,
    lastReadingAt: r.last_reading_at,
    hasReadings: r.has_readings,
    notSameAs: notSameAsFromTags(r.tags),
  }));
}

/** The proposed pairs on each station, counted: the tree's "N points look renamed". */
export async function countRenamedPairsByStation(stationIds: readonly bigint[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const pair of findRenamePairs(await loadRenamePoints(prisma, stationIds))) {
    counts.set(pair.stationId, (counts.get(pair.stationId) ?? 0) + 1);
  }
  return counts;
}

interface FullRow {
  point_id: bigint;
  station_id: bigint;
  niagara_history_name: string;
  niagara_history_ord: string | null;
  display_name: string | null;
  label: string | null;
  is_active: boolean;
  inactive_reason: string | null;
  is_visible: boolean;
  point_role: string | null;
  role_name: string | null;
  equipment_id: bigint | null;
  equipment_name: string | null;
  unit: string | null;
  data_type: string;
  source_timezone: string | null;
  collection_interval_s: number | null;
  measured_interval_s: number | null;
  capacity: number | null;
  full_policy: string | null;
  tags: unknown;
  notes: string | null;
  assignment_source: string | null;
  hidden_source: string | null;
  hidden_reason: string | null;
  duplicate_of: bigint | null;
  first_seen_at: Date;
  last_seen_at: Date | null;
  readings: bigint;
  first_reading_at: Date | null;
  last_reading_at: Date | null;
  checkpoint_ts: Date | null;
  has_checkpoint: boolean;
}

async function loadFullRows(db: Db, ids: readonly bigint[]): Promise<Map<string, FullRow>> {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw<FullRow[]>`
    SELECT p.point_id, p.station_id, p.niagara_history_name, p.niagara_history_ord, p.display_name,
           p.label, p.is_active, p.inactive_reason, p.is_visible, p.point_role, ro.display_name AS role_name,
           p.equipment_id, e.name AS equipment_name, p.unit, p.data_type, p.source_timezone,
           p.collection_interval_s, p.measured_interval_s, p.capacity, p.full_policy, p.tags, p.notes,
           p.assignment_source, p.hidden_source, p.hidden_reason, p.duplicate_of,
           p.first_seen_at, p.last_seen_at,
           agg.readings, agg.first_reading_at, agg.last_reading_at,
           ck.last_record_ts AS checkpoint_ts, ck.point_id IS NOT NULL AS has_checkpoint
      FROM bas_points p
      LEFT JOIN bas_point_roles ro ON ro.point_role = p.point_role
      LEFT JOIN bas_equipment e ON e.equipment_id = p.equipment_id
      LEFT JOIN bas_sync_checkpoints ck ON ck.point_id = p.point_id
      CROSS JOIN LATERAL (
        SELECT count(*) AS readings, min(r.ts) AS first_reading_at, max(r.ts) AS last_reading_at
          FROM bas_readings r WHERE r.point_id = p.point_id
      ) agg
     WHERE p.point_id IN (${Prisma.join(ids as bigint[])})`;
  return new Map(rows.map((r) => [r.point_id.toString(), r]));
}

interface StationContext {
  stationName: string;
  timeZone: string | null;
}

async function loadStationContext(db: Db, stationId: bigint): Promise<StationContext> {
  const rows = await db.$queryRaw<Array<{ station_name: string; timezone: string | null }>>`
    SELECT COALESCE(st.display_name, st.niagara_station_name) AS station_name, s.timezone
      FROM bas_stations st LEFT JOIN bas_sites s ON s.site_id = st.site_id
     WHERE st.station_id = ${stationId}`;
  const row = rows[0];
  if (row === undefined) throw new BasError("station_not_found", "That station does not exist.");
  return { stationName: row.station_name, timeZone: row.timezone };
}

const iso = (d: Date | null) => d?.toISOString() ?? null;

function toSide(row: FullRow): RenamedPointSide {
  return {
    pointId: row.point_id.toString(),
    niagaraHistoryName: row.niagara_history_name,
    name: decodeNiagaraName(row.niagara_history_name),
    label: row.label,
    equipmentName: row.equipment_name,
    role: row.point_role,
    roleName: row.role_name,
    unit: row.unit,
    readings: Number(row.readings),
    firstReadingAt: iso(row.first_reading_at),
    lastReadingAt: iso(row.last_reading_at),
    firstSeenAt: row.first_seen_at.toISOString(),
  };
}

function toPair(pair: RenamePair, rows: Map<string, FullRow>): RenamedPair {
  return {
    stationId: pair.stationId,
    match: pair.match,
    old: toSide(rows.get(pair.oldPointId)!),
    new: toSide(rows.get(pair.newPointId)!),
  };
}

/** The proposed pairs on one station, each with both halves' names, dates and counts. */
export async function listRenamedPairs(stationId: bigint): Promise<RenamedPairList> {
  const [context, points] = await Promise.all([loadStationContext(prisma, stationId), loadRenamePoints(prisma, [stationId])]);
  const pairs = findRenamePairs(points);
  const rows = await loadFullRows(
    prisma,
    pairs.flatMap((p) => [BigInt(p.oldPointId), BigInt(p.newPointId)]),
  );
  return {
    stationId: stationId.toString(),
    stationName: context.stationName,
    timeZone: context.timeZone,
    pairs: pairs.map((p) => toPair(p, rows)),
  };
}

// ---------------------------------------------------------------------------
// The pair, checked
// ---------------------------------------------------------------------------

function parseId(text: string): bigint {
  if (!/^\d{1,18}$/.test(text)) throw new BasError("point_not_found", "That point does not exist.");
  return BigInt(text);
}

/**
 * The pair, if the rule proposes it on this station right now. A point that
 * is not on this station is not found; a second Merge after the first says
 * so; anything else the rule does not propose is `rename_not_proposed`.
 */
async function requireProposedPair(db: Db, stationId: bigint, oldText: string, newText: string): Promise<RenamePair> {
  const oldId = parseId(oldText);
  const newId = parseId(newText);
  const rows = await db.$queryRaw<Array<{ point_id: bigint; station_id: bigint; niagara_history_name: string; tags: unknown }>>`
    SELECT point_id, station_id, niagara_history_name, tags FROM bas_points WHERE point_id IN (${oldId}, ${newId})`;
  const old = rows.find((r) => r.point_id === oldId);
  const neu = rows.find((r) => r.point_id === newId);
  if (old === undefined || old.station_id !== stationId) {
    throw new BasError("point_not_found", "That point does not exist.");
  }
  if (neu === undefined) {
    if (mergedFromTags(old.tags).includes(newId.toString())) {
      throw new BasError(
        "rename_already_merged",
        `That pair was already merged: ${old.niagara_history_name} is one point now. Nothing was changed.`,
      );
    }
    throw new BasError("point_not_found", "That point does not exist.");
  }
  if (neu.station_id !== stationId) throw new BasError("point_not_found", "That point does not exist.");

  const pair = findRenamePairs(await loadRenamePoints(db, [stationId])).find(
    (p) => p.oldPointId === oldId.toString() && p.newPointId === newId.toString(),
  );
  if (pair === undefined) {
    throw new BasError(
      "rename_not_proposed",
      `${old.niagara_history_name} and ${neu.niagara_history_name} are not proposed as one renamed point any more - ` +
        `one of them changed, or someone said they are not the same point. Nothing was changed; reload the list.`,
    );
  }
  return pair;
}

// ---------------------------------------------------------------------------
// The plan: what a merge of this pair would do, measured
// ---------------------------------------------------------------------------

interface ReadingOverlap {
  identical: number;
  conflicting: number;
  examples: string[];
}

async function readingOverlap(db: Db, oldId: bigint, newId: bigint): Promise<ReadingOverlap> {
  const rows = await db.$queryRaw<Array<{ identical: bigint; conflicting: bigint; examples: string[] | null }>>`
    SELECT count(*) FILTER (WHERE x.same)     AS identical,
           count(*) FILTER (WHERE NOT x.same) AS conflicting,
           (array_agg(to_json(x.ts) #>> '{}' ORDER BY x.ts) FILTER (WHERE NOT x.same))[1:3] AS examples
      FROM (
        SELECT n.ts,
               (n.value_num IS NOT DISTINCT FROM o.value_num
                AND n.value_bool IS NOT DISTINCT FROM o.value_bool
                AND n.value_str IS NOT DISTINCT FROM o.value_str) AS same
          FROM bas_readings n
          JOIN bas_readings o ON o.point_id = ${oldId} AND o.ts = n.ts
         WHERE n.point_id = ${newId}
      ) x`;
  const row = rows[0]!;
  return {
    identical: Number(row.identical),
    conflicting: Number(row.conflicting),
    examples: (row.examples ?? []).map((t) => new Date(t).toISOString()),
  };
}

async function recordedGaps(db: Db, pointIds: readonly bigint[]): Promise<RecordedGap[]> {
  const rows = await db.$queryRaw<Array<{ gap_id: bigint; gap_start: Date; gap_end: Date; cause: string }>>`
    SELECT gap_id, gap_start, gap_end, cause FROM bas_data_gaps
     WHERE point_id IN (${Prisma.join(pointIds as bigint[])}) ORDER BY gap_start, gap_id`;
  return rows.map((g) => ({ gapId: g.gap_id.toString(), from: g.gap_start, to: g.gap_end, cause: g.cause }));
}

async function referenceCounts(db: Db, oldId: bigint, newId: bigint) {
  const rows = await db.$queryRaw<
    Array<{ gaps: bigint; links: bigint; trend: bigint; findings: bigint; copies: bigint }>
  >`
    SELECT (SELECT count(*) FROM bas_data_gaps WHERE point_id = ${newId}) AS gaps,
           (SELECT count(*) FROM bas_point_links WHERE from_point_id = ${newId} OR to_point_id = ${newId}) AS links,
           (SELECT count(*) FROM bas_trend_summaries WHERE point_id IN (${oldId}, ${newId})) AS trend,
           (SELECT count(*) FROM bas_report_findings WHERE subject_key = ${`point:${newId}`}) AS findings,
           (SELECT count(*) FROM bas_points WHERE duplicate_of = ${newId} AND point_id <> ${oldId}) AS copies`;
  const r = rows[0]!;
  return {
    gaps: Number(r.gaps),
    links: Number(r.links),
    trendSummaries: Number(r.trend),
    reportFindings: Number(r.findings),
    duplicateOf: Number(r.copies),
  };
}

const from = (kept: unknown, taken: unknown): RenameValueFrom => (kept !== null ? "kept" : taken !== null ? "new" : "none");

function afterOf(old: FullRow, neu: FullRow): RenameMergeAfter {
  const label = old.label ?? neu.label;
  const displayName = neu.display_name ?? old.display_name;
  const name = decodeNiagaraName(neu.niagara_history_name);
  return {
    niagaraHistoryName: neu.niagara_history_name,
    name,
    // The browsing screens' precedence (shownPointName): label, Niagara's
    // display name, the history name.
    shownName: label ?? displayName ?? name,
    label,
    labelFrom: from(old.label, neu.label),
    roleName: old.point_role !== null ? (old.role_name ?? old.point_role) : (neu.role_name ?? neu.point_role),
    roleFrom: from(old.point_role, neu.point_role),
    equipmentName: old.equipment_id !== null ? old.equipment_name : neu.equipment_name,
    equipmentFrom: from(old.equipment_id, neu.equipment_id),
  };
}

interface MergePlan {
  pair: RenamePair;
  context: StationContext;
  old: FullRow;
  neu: FullRow;
  preview: RenameMergePreview;
}

async function planMerge(db: Db, stationId: bigint, pair: RenamePair): Promise<MergePlan> {
  const oldId = BigInt(pair.oldPointId);
  const newId = BigInt(pair.newPointId);
  const [context, rows, overlap, gaps, moved] = await Promise.all([
    loadStationContext(db, stationId),
    loadFullRows(db, [oldId, newId]),
    readingOverlap(db, oldId, newId),
    recordedGaps(db, [oldId, newId]),
    referenceCounts(db, oldId, newId),
  ]);
  const old = rows.get(pair.oldPointId)!;
  const neu = rows.get(pair.newPointId)!;
  const gap: RenameGapPlan = planRenameGap(gaps, old.last_reading_at!, neu.first_reading_at!);
  const preview: RenameMergePreview = {
    pair: toPair(pair, rows),
    timeZone: context.timeZone,
    readingsMoved: Number(neu.readings) - overlap.identical,
    duplicatesDropped: overlap.identical,
    conflicts: overlap.conflicting,
    conflictExamples: overlap.examples,
    gap,
    after: afterOf(old, neu),
    checkpoint: { carried: neu.has_checkpoint, lastRecordAt: iso(neu.checkpoint_ts) },
    moved,
  };
  return { pair, context, old, neu, preview };
}

/** What Merge would do to this pair, measured, writing nothing. */
export async function previewRenameMerge(stationId: bigint, oldText: string, newText: string): Promise<RenameMergePreview> {
  const pair = await requireProposedPair(prisma, stationId, oldText, newText);
  return (await planMerge(prisma, stationId, pair)).preview;
}

// ---------------------------------------------------------------------------
// The merge
// ---------------------------------------------------------------------------

/** An instant as the notes write it: UTC to the minute, zone-free and durable. */
const utcMinute = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

function tagsObject(tags: unknown): Record<string, unknown> {
  return tags !== null && typeof tags === "object" && !Array.isArray(tags) ? { ...(tags as Record<string, unknown>) } : {};
}

/**
 * Merge one proposed pair: the new point into the old one. One transaction;
 * on any failure nothing is written. `actorEmployeeId` is the person who
 * confirmed it.
 */
export async function mergeRenamedPair(
  stationId: bigint,
  oldText: string,
  newText: string,
  actorEmployeeId: string,
): Promise<RenameMergeResult> {
  return prisma.$transaction(async (tx) => {
    // Both rows, locked, in id order. The collector's reading insert takes a
    // key-share lock on its point's row through the foreign key, so it waits
    // here rather than writing to a row this transaction is about to remove.
    const ids = [parseId(oldText), parseId(newText)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    await tx.$queryRaw`SELECT point_id FROM bas_points WHERE point_id IN (${Prisma.join(ids)}) ORDER BY point_id FOR UPDATE`;

    const pair = await requireProposedPair(tx, stationId, oldText, newText);
    const plan = await planMerge(tx, stationId, pair);
    const { old, neu, preview } = plan;
    const oldId = old.point_id;
    const newId = neu.point_id;
    if (preview.conflicts > 0) {
      throw new BasError(
        "rename_readings_conflict",
        `${neu.niagara_history_name} and ${old.niagara_history_name} hold ${preview.conflicts} reading` +
          `${preview.conflicts === 1 ? "" : "s"} at the same instant with different values (the first at ` +
          `${utcMinute(new Date(preview.conflictExamples[0]!))}). Two values for one instant mean these may not be ` +
          `one sensor. Nothing was changed; look at both points before merging.`,
      );
    }
    const now = new Date();
    const oldLast = old.last_reading_at!;
    const newFirst = neu.first_reading_at!;
    const renamed =
      `History renamed on the station: ${old.niagara_history_name} (last reading ${utcMinute(oldLast)}) ` +
      `is now ${neu.niagara_history_name} (first reading ${utcMinute(newFirst)}).`;

    // 1-2. Readings: identical duplicates dropped, the rest moved.
    const duplicatesDropped = await tx.$executeRaw`
      DELETE FROM bas_readings n USING bas_readings o
       WHERE n.point_id = ${newId} AND o.point_id = ${oldId} AND o.ts = n.ts`;
    const readingsMoved = await tx.$executeRaw`UPDATE bas_readings SET point_id = ${oldId} WHERE point_id = ${newId}`;

    // 3. Gaps: the new point's move (a collision on point, start and cause
    // keeps the longer end - the collector's rule), then the stretch.
    await tx.$executeRaw`
      UPDATE bas_data_gaps o SET gap_end = GREATEST(o.gap_end, n.gap_end)
        FROM bas_data_gaps n
       WHERE o.point_id = ${oldId} AND n.point_id = ${newId} AND n.gap_start = o.gap_start AND n.cause = o.cause`;
    const gapsCollapsed = await tx.$executeRaw`
      DELETE FROM bas_data_gaps n USING bas_data_gaps o
       WHERE n.point_id = ${newId} AND o.point_id = ${oldId} AND n.gap_start = o.gap_start AND n.cause = o.cause`;
    const gapsMoved = await tx.$executeRaw`UPDATE bas_data_gaps SET point_id = ${oldId} WHERE point_id = ${newId}`;
    const gap = planRenameGap(await recordedGaps(tx, [oldId]), oldLast, newFirst);
    const byMerge = `by the merge of ${utcMinute(now)}`;
    if (gap.kind === "extend") {
      await tx.$executeRaw`
        UPDATE bas_data_gaps
           SET gap_end = GREATEST(gap_end, ${newFirst}),
               notes = concat_ws(E'\n', notes, ${`${renamed} Extended to the new name's first reading ${byMerge}.`}::text)
         WHERE gap_id = ${BigInt(gap.gapId)}`;
    } else if (gap.kind === "record") {
      // detected_at is when the loss became knowable - the new name was
      // first seen - not now: a merge is not a fresh loss, and the health
      // check alarms on gaps detected in the last day.
      await tx.$executeRaw`
        INSERT INTO bas_data_gaps (point_id, gap_start, gap_end, cause, notes, detected_at)
        VALUES (${oldId}, ${oldLast}, ${newFirst}, ${gap.cause},
                ${`${renamed} Nothing between was collected, and the station no longer holds it. Recorded ${byMerge}.`},
                ${neu.first_seen_at})`;
    }

    // 4. The collector's checkpoint: the new point's, under the old id.
    await tx.$executeRaw`DELETE FROM bas_sync_checkpoints WHERE point_id = ${oldId}`;
    if (neu.has_checkpoint) {
      await tx.$executeRaw`UPDATE bas_sync_checkpoints SET point_id = ${oldId} WHERE point_id = ${newId}`;
    }

    // 5. Everything else that names the new point.
    await tx.$executeRaw`
      DELETE FROM bas_point_links
       WHERE (from_point_id = ${newId} AND to_point_id = ${oldId}) OR (from_point_id = ${oldId} AND to_point_id = ${newId})`;
    await tx.$executeRaw`
      DELETE FROM bas_point_links l
       WHERE l.from_point_id = ${newId}
         AND EXISTS (SELECT 1 FROM bas_point_links k
                      WHERE k.from_point_id = ${oldId} AND k.to_point_id = l.to_point_id AND k.link_type = l.link_type)`;
    const linksFrom = await tx.$executeRaw`UPDATE bas_point_links SET from_point_id = ${oldId} WHERE from_point_id = ${newId}`;
    await tx.$executeRaw`
      DELETE FROM bas_point_links l
       WHERE l.to_point_id = ${newId}
         AND EXISTS (SELECT 1 FROM bas_point_links k
                      WHERE k.to_point_id = ${oldId} AND k.from_point_id = l.from_point_id AND k.link_type = l.link_type)`;
    const linksTo = await tx.$executeRaw`UPDATE bas_point_links SET to_point_id = ${oldId} WHERE to_point_id = ${newId}`;
    const copies = await tx.$executeRaw`
      UPDATE bas_points SET duplicate_of = ${oldId} WHERE duplicate_of = ${newId} AND point_id <> ${oldId}`;
    const subject = `point:${oldId}`;
    const findings = await tx.$executeRaw`
      UPDATE bas_report_findings
         SET subject_key = ${subject},
             fingerprint = encode(sha256(convert_to(question_key || '|' || ${subject}::text || '|' || issue_code, 'UTF8')), 'hex')
       WHERE subject_key = ${`point:${newId}`}`;
    await tx.$executeRaw`UPDATE bas_trend_summaries SET point_id = ${oldId} WHERE point_id = ${newId}`;
    const cleared = `cleared: point ${newId} merged into point ${oldId} on ${now.toISOString()}`;
    const trendSummaries = await tx.$executeRaw`
      UPDATE bas_trend_summaries
         SET stats = stats || jsonb_build_object('signature', ${cleared}::text, 'signatureBeforeMerge', stats -> 'signature')
       WHERE point_id = ${oldId}`;

    // 6. The new row goes; the old row takes its name.
    await tx.$executeRaw`DELETE FROM bas_points WHERE point_id = ${newId}`;

    const tags = tagsObject(old.tags);
    const history = Array.isArray(tags[RENAME_HISTORY_TAG]) ? [...(tags[RENAME_HISTORY_TAG] as unknown[])] : [];
    history.push({
      previousName: old.niagara_history_name,
      lastReadingAt: oldLast.toISOString(),
      newName: neu.niagara_history_name,
      newPointId: newId.toString(),
      firstReadingAt: newFirst.toISOString(),
      mergedAt: now.toISOString(),
    });
    tags[RENAME_HISTORY_TAG] = history;
    const notes = [
      old.notes,
      neu.notes === null ? null : `From ${neu.niagara_history_name}: ${neu.notes}`,
      `${renamed} Merged into one point on ${utcMinute(now)}.`,
    ]
      .filter((n): n is string => n !== null && n.trim() !== "")
      .join("\n");

    const takesRole = old.point_role === null && neu.point_role !== null;
    const takesEquipment = old.equipment_id === null && neu.equipment_id !== null;
    const assignmentSource =
      takesRole || takesEquipment ? (old.assignment_source ?? neu.assignment_source) : old.assignment_source;
    // A point hidden as a dead copy of the very point it is merging with is
    // shown again: the "copy" was the same sensor under its other name.
    const unhide = old.hidden_reason === "duplicate_copy" && old.duplicate_of === newId;
    const lastSeen =
      old.last_seen_at === null
        ? neu.last_seen_at
        : neu.last_seen_at === null || old.last_seen_at > neu.last_seen_at
          ? old.last_seen_at
          : neu.last_seen_at;

    // roll_horizon_s is not in this list and must never be: its trigger
    // recomputes it from capacity and collection_interval_s.
    await tx.$executeRaw`
      UPDATE bas_points SET
        niagara_history_name  = ${neu.niagara_history_name},
        niagara_history_ord   = ${neu.niagara_history_ord ?? old.niagara_history_ord},
        display_name          = ${neu.display_name ?? old.display_name},
        unit                  = ${neu.unit ?? old.unit},
        data_type             = ${neu.data_type !== "unknown" ? neu.data_type : old.data_type},
        source_timezone       = ${neu.source_timezone ?? old.source_timezone},
        capacity              = ${neu.capacity ?? old.capacity},
        collection_interval_s = ${neu.collection_interval_s ?? old.collection_interval_s},
        measured_interval_s   = ${neu.measured_interval_s ?? old.measured_interval_s},
        full_policy           = ${neu.full_policy ?? old.full_policy},
        label                 = ${old.label ?? neu.label},
        point_role            = ${old.point_role ?? neu.point_role},
        equipment_id          = ${old.equipment_id ?? neu.equipment_id},
        assignment_source     = ${assignmentSource},
        is_visible            = ${unhide ? true : old.is_visible},
        hidden_source         = ${unhide ? null : old.hidden_source},
        hidden_reason         = ${unhide ? null : old.hidden_reason},
        duplicate_of          = ${unhide ? null : old.duplicate_of},
        is_active             = true,
        inactive_reason       = NULL,
        last_seen_at          = ${lastSeen},
        notes                 = ${notes},
        tags                  = ${JSON.stringify(tags)}::jsonb
      WHERE point_id = ${oldId}`;

    const merged: RenameMergePreview = {
      ...preview,
      readingsMoved,
      duplicatesDropped,
      gap,
      moved: {
        gaps: gapsMoved + gapsCollapsed,
        links: linksFrom + linksTo,
        trendSummaries,
        reportFindings: findings,
        duplicateOf: copies,
      },
    };

    // 7. The record.
    await writeAuditEvent(tx, {
      action: "bas.point_rename_merged",
      actorEmployeeId,
      moduleKey: BAS_MODULE_KEY,
      metadata: {
        stationId: stationId.toString(),
        stationName: plan.context.stationName,
        pointId: oldId.toString(),
        niagaraHistoryName: neu.niagara_history_name,
        previousName: old.niagara_history_name,
        label: merged.after.label,
        mergedPointId: newId.toString(),
        match: pair.match,
        lastReadingAt: oldLast.toISOString(),
        firstReadingAt: newFirst.toISOString(),
        readingsMoved,
        duplicatesDropped,
        gap: gap.kind === "none" ? { kind: "none" } : { kind: gap.kind, from: gap.from, to: gap.kind === "extend" ? gap.newTo : gap.to },
        roleFrom: merged.after.roleFrom,
        equipmentFrom: merged.after.equipmentFrom,
        checkpointCarried: neu.has_checkpoint,
        moved: merged.moved,
      },
    });

    return { pointId: oldId.toString(), merged };
  }, TRANSACTION);
}

/**
 * "Not the same point": the pair is never proposed again. Remembered in the
 * OLD point's tags (RENAME_NOT_SAME_TAG), which the collector never writes,
 * so it costs no migration. Only a pair the rule proposes right now.
 */
export async function dismissRenamedPair(
  stationId: bigint,
  oldText: string,
  newText: string,
  actorEmployeeId: string,
): Promise<RenameDismissResult> {
  return prisma.$transaction(async (tx) => {
    const ids = [parseId(oldText), parseId(newText)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    await tx.$queryRaw`SELECT point_id FROM bas_points WHERE point_id IN (${Prisma.join(ids)}) ORDER BY point_id FOR UPDATE`;
    const pair = await requireProposedPair(tx, stationId, oldText, newText);
    const [context, rows] = await Promise.all([
      loadStationContext(tx, stationId),
      loadFullRows(tx, [BigInt(pair.oldPointId), BigInt(pair.newPointId)]),
    ]);
    const old = rows.get(pair.oldPointId)!;
    const neu = rows.get(pair.newPointId)!;
    const now = new Date();

    const tags = tagsObject(old.tags);
    const list = Array.isArray(tags[RENAME_NOT_SAME_TAG]) ? [...(tags[RENAME_NOT_SAME_TAG] as unknown[])] : [];
    list.push({ pointId: pair.newPointId, name: neu.niagara_history_name, at: now.toISOString() });
    tags[RENAME_NOT_SAME_TAG] = list;
    await tx.$executeRaw`UPDATE bas_points SET tags = ${JSON.stringify(tags)}::jsonb WHERE point_id = ${old.point_id}`;

    await writeAuditEvent(tx, {
      action: "bas.point_rename_dismissed",
      actorEmployeeId,
      moduleKey: BAS_MODULE_KEY,
      metadata: {
        stationId: stationId.toString(),
        stationName: context.stationName,
        pointId: pair.oldPointId,
        niagaraHistoryName: old.niagara_history_name,
        label: old.label,
        notPointId: pair.newPointId,
        notName: neu.niagara_history_name,
        match: pair.match,
      },
    });
    return { oldPointId: pair.oldPointId, newPointId: pair.newPointId };
  }, TRANSACTION);
}
