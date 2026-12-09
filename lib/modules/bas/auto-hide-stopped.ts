import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { writeAuditEvents, type AuditEventInput } from "@/lib/audit";
import { BAS_MODULE_KEY } from "./constants";
import { decodeNiagaraName } from "./suggestions";
import {
  EMPTY_AT_STATION,
  EMPTY_MIN_LISTED_DAYS,
  PASS_STATUSES_THAT_COLLECTED,
  STATION_ANSWER_WINDOW_HOURS,
  STOPPED_AT_STATION,
  STOPPED_HORIZON_MULTIPLE,
  STOPPED_MIN_SILENCE_DAYS,
  STOPPED_REASONS,
  planStoppedActions,
  type StationPass,
  type StoppedAction,
  type StoppedFacts,
  type StoppedReason,
} from "./stopped-points";
import type { AutoAssignTrigger } from "./auto-assign";
import type { HiddenSource } from "./types";

/**
 * Hiding histories that stopped at the station: the database half (2026-12-07).
 *
 * The definition, with every number, is in lib/modules/bas/stopped-points.ts
 * and reads no database. This file reads the facts it names, asks it, and
 * writes - the same shape as auto-hide.ts beside duplicate-copies.ts, and the
 * same mechanism: `hidden_source = 'auto'`, a reason of its own, the audit
 * actions `bas.point_auto_hidden` / `bas.point_auto_shown`.
 *
 * WHEN IT RUNS. In the scheduler's point pass, after the duplicate step
 * (runStoppedPass, called from runAutoAssignPass), for every station at once;
 * and on "Run assignment now", for that station's points.
 *
 * CHEAP. One query for the candidates - collected, shown, undecided points
 * whose newest record is over the silence line or absent, and points this
 * step has hidden - and, only when one of them might be hidden, one for each
 * station's latest finished pass. Never a query per point, never
 * bas_readings: the checkpoint already holds the newest record. A pass with
 * nothing to change writes nothing: no transaction, no audit row.
 *
 * WHAT IT NEVER DOES, enforced in each UPDATE and not only in the plan, so a
 * person's change or a new reading between the read and the write wins:
 *
 *   - write a point whose hidden_source is 'manual';
 *   - hide a point that is not collected, is already hidden for any reason,
 *     or whose newest record is no longer over the silence line;
 *   - show a point it did not hide itself;
 *   - touch is_active, the role or the equipment.
 *
 * ENVIRONMENT-FREE, like auto-hide.ts: the scheduler job imports it, and
 * nothing a job runs may reach lib/env.ts (tests/bas-reports-jobs-env.test.ts).
 */

const TRANSACTION = { timeout: 60_000, maxWait: 10_000 } as const;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

type Db = Prisma.TransactionClient | typeof prisma;

/** One point the step hid or showed, for the log and the result. */
export interface StoppedChange {
  kind: "hidden" | "shown";
  /** Hidden: why. Shown: the reason it had been hidden for. */
  reason: StoppedReason;
  pointId: string;
  stationId: string;
  stationName: string;
  pointName: string;
  /** Hidden as stopped: its newest reading. Otherwise null. */
  since: string | null;
}

export interface StoppedPass {
  changes: StoppedChange[];
  /** The step's failure, if it failed; the scheduler exits non-zero on it. */
  error: string | null;
}

// ---------------------------------------------------------------------------
// The facts
// ---------------------------------------------------------------------------

interface FactsRow {
  point_id: bigint;
  station_id: bigint;
  station_name: string;
  niagara_history_name: string;
  label: string | null;
  point_role: string | null;
  equipment_name: string | null;
  is_active: boolean;
  is_visible: boolean;
  hidden_source: string | null;
  hidden_reason: string | null;
  stopped_since: Date | null;
  first_seen_at: Date;
  last_record_ts: Date | null;
  newer_than_marked: boolean;
  horizon_state: string | null;
  measured_horizon_s: number | null;
  last_status: string | null;
  last_run_at: Date | null;
  completeness_checked_at: Date | null;
  station_count: number | null;
  station_end: Date | null;
  station_has_nothing_newer: boolean;
}

interface Loaded {
  rows: Map<string, FactsRow>;
  facts: StoppedFacts[];
  passes: Map<string, StationPass>;
}

const toHiddenSource = (v: string | null): HiddenSource | null => (v === "auto" || v === "manual" ? v : null);

/** The moment before which a newest record is over the silence line. */
const silenceCutoff = (now: Date) => new Date(now.getTime() - STOPPED_MIN_SILENCE_DAYS * DAY_MS);

async function load(db: Db, stationId: bigint | null, now: Date): Promise<Loaded> {
  const station = stationId === null ? Prisma.sql`TRUE` : Prisma.sql`p.station_id = ${stationId}`;
  const rows = await db.$queryRaw<FactsRow[]>`
    SELECT p.point_id, p.station_id,
           COALESCE(st.display_name, st.niagara_station_name) AS station_name,
           p.niagara_history_name, p.label, p.point_role, e.name AS equipment_name,
           p.is_active, p.is_visible, p.hidden_source, p.hidden_reason, p.stopped_since,
           p.first_seen_at,
           c.last_record_ts,
           -- Both sides are microseconds here; a JavaScript Date is not.
           COALESCE(c.last_record_ts > p.stopped_since, false)        AS newer_than_marked,
           h.horizon_state, h.measured_horizon_s,
           c.last_status, c.last_run_at, c.completeness_checked_at, c.station_count, c.station_end,
           COALESCE(c.station_end <= c.last_record_ts, false)         AS station_has_nothing_newer
      FROM bas_points p
      JOIN bas_stations st ON st.station_id = p.station_id
      LEFT JOIN bas_equipment e ON e.equipment_id = p.equipment_id
      LEFT JOIN bas_sync_checkpoints c ON c.point_id = p.point_id
      -- The horizon in the view's own states: "measured" is decided there and
      -- nowhere else. Reads checkpoints, never bas_readings.
      LEFT JOIN bas_v_collection_health h ON h.point_id = p.point_id
     WHERE ${station}
       AND (
             -- May be hidden: collected, shown, no person's decision, and
             -- either never read or silent past the line.
             (p.is_active AND p.is_visible AND p.hidden_source IS DISTINCT FROM 'manual'
               AND (c.last_record_ts IS NULL OR c.last_record_ts < ${silenceCutoff(now)}))
             -- May be shown again: this step hid it.
          OR (NOT p.is_visible AND p.hidden_source = 'auto'
               AND p.hidden_reason IN (${Prisma.join([...STOPPED_REASONS])}))
           )
     ORDER BY p.point_id`;

  // The station's latest finished pass - needed only to hide, so skipped when
  // every row is one this step already hid.
  const passes = new Map<string, StationPass>();
  if (rows.some((r) => r.is_visible)) {
    const since = new Date(now.getTime() - STATION_ANSWER_WINDOW_HOURS * HOUR_MS);
    const stationIds = [...new Set(rows.filter((r) => r.is_visible).map((r) => r.station_id))];
    const passRows = await db.$queryRaw<Array<{ station_id: bigint; finished_at: Date; status: string }>>`
      SELECT DISTINCT ON (r.station_id) r.station_id, r.finished_at, r.status
        FROM bas_ingest_runs r
       WHERE r.station_id IN (${Prisma.join(stationIds)})
         AND r.started_at > ${since}
         AND r.finished_at IS NOT NULL
       ORDER BY r.station_id, r.finished_at DESC`;
    for (const r of passRows) passes.set(r.station_id.toString(), { finishedAt: r.finished_at, status: r.status });
  }

  const facts = rows.map(
    (r): StoppedFacts => ({
      pointId: r.point_id.toString(),
      collected: r.is_active,
      visible: r.is_visible,
      hiddenSource: toHiddenSource(r.hidden_source),
      hiddenReason: r.hidden_reason,
      newestReadingAt: r.last_record_ts,
      newerThanMarked: r.newer_than_marked,
      firstSeenAt: r.first_seen_at,
      horizonState: r.horizon_state,
      measuredHorizonS: r.measured_horizon_s,
      lastStatus: r.last_status,
      lastRunAt: r.last_run_at,
      checkedAt: r.completeness_checked_at,
      stationCount: r.station_count,
      stationHasNothingNewer: r.station_has_nothing_newer,
      stationPass: passes.get(r.station_id.toString()) ?? null,
    }),
  );
  return { rows: new Map(rows.map((r) => [r.point_id.toString(), r])), facts, passes };
}

// ---------------------------------------------------------------------------
// The write
// ---------------------------------------------------------------------------

const round1 = (n: number) => Math.round(n * 10) / 10;
const isoOrNull = (d: Date | null) => (d === null ? null : d.toISOString());

function describePoint(row: FactsRow) {
  return {
    pointId: row.point_id.toString(),
    stationId: row.station_id.toString(),
    stationName: row.station_name,
    niagaraHistoryName: row.niagara_history_name,
    pointName: decodeNiagaraName(row.niagara_history_name),
    label: row.label,
    role: row.point_role,
    equipmentName: row.equipment_name,
  };
}

/** What the collector had recorded when the step decided: the evidence for (c). */
function stationEvidence(row: FactsRow, pass: StationPass | null) {
  return {
    lastStatus: row.last_status,
    lastRunAt: isoOrNull(row.last_run_at),
    checkedAt: isoOrNull(row.completeness_checked_at),
    stationCount: row.station_count,
    stationNewestRecordAt: isoOrNull(row.station_end),
    passFinishedAt: isoOrNull(pass?.finishedAt ?? null),
    passStatus: pass?.status ?? null,
  };
}

async function write(
  tx: Prisma.TransactionClient,
  loaded: Loaded,
  actions: StoppedAction[],
  trigger: AutoAssignTrigger,
  now: Date,
): Promise<StoppedChange[]> {
  const actorEmployeeId = trigger.kind === "run_now" ? trigger.actorEmployeeId : null;
  const changes: StoppedChange[] = [];
  const audits: AuditEventInput[] = [];

  for (const action of actions) {
    const row = loaded.rows.get(action.pointId)!;
    const point = describePoint(row);
    const id = BigInt(action.pointId);

    if (action.kind === "show") {
      // Only a point this step hid, and - for a stopped one - only while the
      // checkpoint really is past the date it was hidden on.
      const done =
        action.previousReason === STOPPED_AT_STATION
          ? await tx.$queryRaw<Array<{ point_id: bigint }>>`
              UPDATE bas_points p
                 SET is_visible = true, hidden_source = 'auto', hidden_reason = NULL, stopped_since = NULL
                FROM bas_sync_checkpoints c
               WHERE p.point_id = ${id} AND c.point_id = p.point_id
                 AND NOT p.is_visible AND p.hidden_source = 'auto'
                 AND p.hidden_reason = ${STOPPED_AT_STATION}
                 AND c.last_record_ts > p.stopped_since
              RETURNING p.point_id`
          : await tx.$queryRaw<Array<{ point_id: bigint }>>`
              UPDATE bas_points p
                 SET is_visible = true, hidden_source = 'auto', hidden_reason = NULL
                FROM bas_sync_checkpoints c
               WHERE p.point_id = ${id} AND c.point_id = p.point_id
                 AND NOT p.is_visible AND p.hidden_source = 'auto'
                 AND p.hidden_reason = ${EMPTY_AT_STATION}
                 AND c.last_record_ts IS NOT NULL
              RETURNING p.point_id`;
      if (done.length === 0) continue;
      changes.push({
        kind: "shown",
        reason: action.previousReason,
        pointId: point.pointId,
        stationId: point.stationId,
        stationName: point.stationName,
        pointName: point.pointName,
        since: null,
      });
      audits.push({
        action: "bas.point_auto_shown",
        actorEmployeeId,
        moduleKey: BAS_MODULE_KEY,
        metadata: {
          ...point,
          trigger: trigger.kind,
          reason: "new_reading",
          previousReason: action.previousReason,
          stoppedSince: isoOrNull(row.stopped_since),
          newestReadingAt: isoOrNull(row.last_record_ts),
        },
      });
      continue;
    }

    const evidence = stationEvidence(row, loaded.passes.get(point.stationId) ?? null);
    if (action.verdict.kind === "stopped") {
      // stopped_since is copied from the checkpoint inside the statement, so
      // it is the stored microsecond value and the status's equality holds.
      const done = await tx.$queryRaw<Array<{ point_id: bigint; stopped_since: Date }>>`
        UPDATE bas_points p
           SET is_visible = false, hidden_source = 'auto', hidden_reason = ${STOPPED_AT_STATION},
               stopped_since = c.last_record_ts
          FROM bas_sync_checkpoints c
         WHERE p.point_id = ${id} AND c.point_id = p.point_id
           AND p.is_active AND p.is_visible
           AND p.hidden_source IS DISTINCT FROM 'manual'
           AND c.last_record_ts < ${silenceCutoff(now)}
        RETURNING p.point_id, p.stopped_since`;
      if (done.length === 0) continue;
      const since = done[0]!.stopped_since.toISOString();
      changes.push({
        kind: "hidden",
        reason: STOPPED_AT_STATION,
        pointId: point.pointId,
        stationId: point.stationId,
        stationName: point.stationName,
        pointName: point.pointName,
        since,
      });
      audits.push({
        action: "bas.point_auto_hidden",
        actorEmployeeId,
        moduleKey: BAS_MODULE_KEY,
        metadata: {
          ...point,
          trigger: trigger.kind,
          reason: STOPPED_AT_STATION,
          newestReadingAt: since,
          silentDays: round1(action.verdict.silentDays),
          measuredHorizonHours: round1((row.measured_horizon_s ?? 0) / 3600),
          horizonMultiple: round1(action.verdict.horizonMultiple),
          thresholds: {
            minSilenceDays: STOPPED_MIN_SILENCE_DAYS,
            horizonMultiple: STOPPED_HORIZON_MULTIPLE,
            answerWindowHours: STATION_ANSWER_WINDOW_HOURS,
            passStatuses: [...PASS_STATUSES_THAT_COLLECTED],
          },
          station: evidence,
          // So the row can never be read as "and stopped collecting it".
          collected: true,
        },
      });
      continue;
    }

    const done = await tx.$queryRaw<Array<{ point_id: bigint }>>`
      UPDATE bas_points p
         SET is_visible = false, hidden_source = 'auto', hidden_reason = ${EMPTY_AT_STATION}
       WHERE p.point_id = ${id}
         AND p.is_active AND p.is_visible
         AND p.hidden_source IS DISTINCT FROM 'manual'
         AND NOT EXISTS (SELECT 1 FROM bas_sync_checkpoints c
                          WHERE c.point_id = p.point_id AND c.last_record_ts IS NOT NULL)
      RETURNING p.point_id`;
    if (done.length === 0) continue;
    changes.push({
      kind: "hidden",
      reason: EMPTY_AT_STATION,
      pointId: point.pointId,
      stationId: point.stationId,
      stationName: point.stationName,
      pointName: point.pointName,
      since: null,
    });
    audits.push({
      action: "bas.point_auto_hidden",
      actorEmployeeId,
      moduleKey: BAS_MODULE_KEY,
      metadata: {
        ...point,
        trigger: trigger.kind,
        reason: EMPTY_AT_STATION,
        firstSeenAt: row.first_seen_at.toISOString(),
        listedDays: round1(action.verdict.listedDays),
        thresholds: {
          minListedDays: EMPTY_MIN_LISTED_DAYS,
          answerWindowHours: STATION_ANSWER_WINDOW_HOURS,
          passStatuses: [...PASS_STATUSES_THAT_COLLECTED],
        },
        station: evidence,
        collected: true,
      },
    });
  }
  await writeAuditEvents(tx, audits);
  return changes;
}

// ---------------------------------------------------------------------------
// The entry points
// ---------------------------------------------------------------------------

/**
 * Every station, or one. Plans outside any transaction; only when there is
 * something to change does it open one, read again, plan again from what it
 * read and write. Each UPDATE carries its own guards, so two passes at once -
 * the scheduler and a press of the button - change each point once and audit
 * it once: the second finds the row already written and skips it.
 */
export async function hideStoppedPoints(
  scope: { stationId?: bigint },
  trigger: AutoAssignTrigger,
  now: Date = new Date(),
): Promise<StoppedChange[]> {
  const stationId = scope.stationId ?? null;
  const first = await load(prisma, stationId, now);
  if (planStoppedActions(first.facts, now).length === 0) return [];

  return prisma.$transaction(async (tx) => {
    const fresh = await load(tx, stationId, now);
    const actions = planStoppedActions(fresh.facts, now);
    if (actions.length === 0) return [];
    return write(tx, fresh, actions, trigger, now);
  }, TRANSACTION);
}

/** The scheduler's step: every station, once. A failure is reported, not thrown. */
export async function runStoppedPass(now: Date = new Date()): Promise<StoppedPass> {
  try {
    return { changes: await hideStoppedPoints({}, { kind: "scheduler" }, now), error: null };
  } catch (error) {
    return { changes: [], error: error instanceof Error ? error.message : String(error) };
  }
}

/** Per station: how many it hid and showed, for the assignment result. */
export function countStoppedByStation(changes: readonly StoppedChange[]): Map<string, { hidden: number; shown: number }> {
  const counts = new Map<string, { hidden: number; shown: number }>();
  for (const change of changes) {
    const entry = counts.get(change.stationId) ?? { hidden: 0, shown: 0 };
    if (change.kind === "hidden") entry.hidden += 1;
    else entry.shown += 1;
    counts.set(change.stationId, entry);
  }
  return counts;
}
