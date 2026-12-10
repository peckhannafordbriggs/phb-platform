import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Viewer } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { readAnthropicApiKey } from "@/lib/env";
import { logger } from "@/lib/logger";
import { distinctValuesTone } from "@/app/(modules)/bas/health-client";
import { QuestionRateLimiter } from "../analyze/rate-limit";
import { readSafetyCeiling } from "../reports/ceiling-read";
import { describeSafetyCeiling } from "../reports/ceiling";
import { occupiedFromSchedule } from "../reports/engine/series";
import type { Interval } from "../reports/engine/types";
import { getPointExplorer, type CustomRangeRequest } from "../service";
import { buildFacts, describeDataQuality, type TrendFacts } from "./facts";
import { loadPointSeries, loadPrimaryContext, loadRelatedCandidates, loadVocabulary, type PrimaryContext } from "./load";
import { createAnthropicTrendNarrator, TREND_SUMMARY_VERSION, type TrendNarrator } from "./narrator";
import { selectRelated, type PlantFallback, type RelatedPick } from "./related";
import { computeTrendStats, longestRuns, type OccupiedInterval } from "./stats";
import type { BasedOnPoint, TrendDiagnosis, TrendSummaryResult, TrendSummaryState } from "./types";

export type { TrendSummaryResult, TrendSummaryState } from "./types";

/**
 * "Explain this trend": on demand, for the point and range on screen. Since
 * 2026-11-30 a diagnostic read of the equipment rather than a description of
 * the chart - what the trend says about how the equipment is running,
 * whether to be concerned, what to check next.
 *
 *   1. The page's own read of the point (`getPointExplorer`), so the summary
 *      describes exactly what the chart shows and refuses the same points
 *      the page refuses, with the same words.
 *   2. The RELATED POINTS, chosen by rule (related.ts) from the point's role,
 *      its equipment and its parent equipment - no readings yet, because the
 *      set is part of the cache key.
 *   3. The CACHE: the newest row in bas_trend_summaries for this point, this
 *      range, this newest reading AND this signature - the prompt version,
 *      the point's role, whether the building has occupied hours set, and
 *      the related points by id. A new reading, a new role, a new related
 *      point or a new prompt makes it stale; Refresh writes a new one
 *      regardless. The signature rides in the row's `stats` JSON, so no
 *      column was added.
 *   4. The FACTS (facts.ts), computed in code over the point and its related
 *      points for this period and the one before it. Occupied against
 *      unoccupied only when the building has occupied hours set in Settings.
 *   5. The module's SAFETY CEILING, the Reports one (reports/ceiling.ts): a
 *      call whose estimate is over its dollars is not made, and its minutes
 *      bound the call's timeout. Then six calls a minute per person.
 *   6. One row per call - written, withheld or failed - with the tokens and
 *      the dollars, which the Usage page sums under "Trend summaries".
 *
 * Module access only, like the page. No audit row: the table row is the
 * record of who asked, and the audit screen shows account events only.
 */

export interface TrendSummaryRequest {
  pointId: bigint;
  windowDays: number;
  range: CustomRangeRequest | null;
  /** Write a new one even when the cache holds one for the same data. */
  refresh: boolean;
}

export interface TrendSummaryDeps {
  narrator?: TrendNarrator;
  /** Overrides the environment's key; `null` reads as not configured. */
  apiKey?: string | null;
  limiter?: QuestionRateLimiter;
}

/** Six model calls a minute per person, the Analyze tab's limit. Cache hits are free. */
export const trendSummaryLimiter = new QuestionRateLimiter({ limit: 6, windowMs: 60_000 });

/** The longest a call may take, whatever the ceiling allows. */
const MAX_CALL_MS = 120_000;
/** An occupancy reading holds for at most this long; past it the state is not known. */
const OCCUPANCY_MAX_HOLD_MS = 24 * 3_600_000;

export function rangeKeyOf(request: Pick<TrendSummaryRequest, "windowDays" | "range">): string {
  return request.range === null ? `days:${request.windowDays}` : `dates:${request.range.from}..${request.range.to}`;
}

/**
 * What else, beside the point, range and newest reading, decides whether a
 * stored summary still answers: the prompt version, the point's role, whether
 * occupied hours are set, the related points in the order chosen, and - where
 * the plant fallback ran - how many plant supply points the building held,
 * since none and several read alike in the related set but not in the facts.
 */
export function cacheSignature(
  role: string | null,
  related: ReadonlyArray<Pick<RelatedPick, "pointId">>,
  scheduleConfigured: boolean,
  plantFallback: ReadonlyArray<Pick<PlantFallback, "role" | "inBuilding">> = [],
): string {
  const plant = plantFallback.length === 0 ? "" : `|plant:${plantFallback.map((f) => `${f.role}=${f.inBuilding}`).join(",")}`;
  return `v${TREND_SUMMARY_VERSION}|role:${role ?? "none"}|sched:${scheduleConfigured ? 1 : 0}|rel:${related.map((r) => r.pointId).join(",")}${plant}`;
}

/** A stored diagnosis, read back; a row that does not fit is treated as a miss. */
const StoredDiagnosis = z.object({
  assessment: z.enum(["normal", "worth_a_look", "concerning", "inconclusive"]),
  headline: z.string(),
  findings: z.array(
    z.object({
      seen: z.string(),
      meaning: z.string(),
      mattersFor: z.enum(["comfort", "energy", "reliability", "control", "data"]),
      couldBeNormal: z.enum(["yes", "possibly", "no"]),
      normalIf: z.string().nullable(),
    }),
  ),
  causes: z.array(z.object({ cause: z.string(), evidence: z.enum(["observed", "likely", "possible", "cannot_tell"]) })),
  checks: z.array(z.object({ check: z.string(), point: z.string().nullable() })),
  limitations: z.array(z.string()),
  evidence: z.array(z.object({ label: z.string(), value: z.string() })),
});

function readStored(summary: string | null, stats: unknown): { diagnosis: TrendDiagnosis; facts: TrendFacts } | null {
  if (summary === null) return null;
  try {
    const diagnosis = StoredDiagnosis.parse(JSON.parse(summary));
    const facts = (stats as { facts?: TrendFacts } | null)?.facts;
    return facts === undefined ? null : { diagnosis, facts };
  } catch {
    return null;
  }
}

function label(name: string | null, type: string | null): string | null {
  if (name === null) return null;
  return type === null ? name : `${name} (${type})`;
}

export async function summariseTrend(
  viewer: Viewer,
  request: TrendSummaryRequest,
  deps: TrendSummaryDeps = {},
): Promise<TrendSummaryResult> {
  const explorer = await getPointExplorer(viewer, {
    // The label on the read's timing line (bas.route_timing).
    route: "trend-summary:point-explorer",
    pointId: request.pointId,
    windowDays: request.windowDays,
    range: request.range,
  });
  const point = explorer.selectedPoint;
  // getPointExplorer refuses a point it cannot show; reaching here without
  // one is a range that resolved nothing, which it also refuses.
  if (point === null) throw new Error("trend summary: no point selected");

  const from = new Date(explorer.range.from);
  const to = new Date(explorer.range.to);
  const zone = explorer.range.timezone;
  const rangeKey = rangeKeyOf(request);
  const base = {
    rangeFrom: explorer.range.from,
    rangeTo: explorer.range.to,
    timezone: zone,
  };
  const none = (state: TrendSummaryState, message: string, extra: Partial<TrendSummaryResult> = {}): TrendSummaryResult => ({
    state,
    diagnosis: null,
    message,
    dataQuality: null,
    limitations: [],
    basedOn: [],
    ...base,
    newestReadingAt: null,
    generatedAt: null,
    cached: false,
    costUsd: 0,
    model: null,
    facts: null,
    ...extra,
  });

  if (point.valueKind === "string") {
    return none("not_summarisable", "A text point has no trend to summarise.");
  }

  const newest = (
    await prisma.$queryRaw<Array<{ newest: Date | null }>>`
      SELECT max(ts) AS newest FROM bas_readings
      WHERE point_id = ${request.pointId} AND ts >= ${from} AND ts < ${to}
    `
  )[0]?.newest ?? null;
  if (newest === null || explorer.stats.readings === 0) {
    return none("no_data", "There are no readings in this range to summarise.");
  }

  // --- the related points, by rule: no readings yet ------------------------
  const ctx = await loadPrimaryContext(request.pointId);
  const vocab = await loadVocabulary();
  const candidates = await loadRelatedCandidates(ctx, from, to);
  const selection = selectRelated(
    {
      pointId: request.pointId.toString(),
      role: ctx.role,
      equipmentId: ctx.equipmentId?.toString() ?? null,
      equipmentName: ctx.equipmentName,
      parentEquipmentId: ctx.parentEquipmentId?.toString() ?? null,
      parentEquipmentName: ctx.parentEquipmentName,
      unit: { type: ctx.equipmentType, category: ctx.equipmentCategory, roles: ctx.equipmentRoles },
      servingUnit: { type: ctx.parentEquipmentType, category: ctx.parentEquipmentCategory, roles: ctx.parentEquipmentRoles },
    },
    candidates,
    vocab,
  );
  const signature = cacheSignature(ctx.role, selection.selected, ctx.scheduleConfigured, selection.plantFallback);
  const basedOn: BasedOnPoint[] = selection.selected.map((p) => ({
    pointId: p.pointId,
    name: p.name,
    role: vocab.get(p.role)?.displayName ?? p.role,
    relationship: p.relationship,
    ...(p.relationship === "building-wide plant" ? { buildingWide: { equipment: p.equipmentName, notLinkedTo: ctx.equipmentName } } : {}),
  }));

  // --- the cache --------------------------------------------------------
  if (!request.refresh) {
    const cached = await prisma.basTrendSummary.findFirst({
      where: {
        pointId: request.pointId,
        rangeKey,
        newestReadingAt: newest,
        summary: { not: null },
        stats: { path: ["signature"], equals: signature },
      },
      orderBy: { createdAt: "desc" },
    });
    const stored = cached === null ? null : readStored(cached.summary, cached.stats);
    if (cached !== null && stored !== null) {
      return {
        state: "written",
        diagnosis: stored.diagnosis,
        message: null,
        dataQuality: describeDataQuality(stored.facts),
        limitations: stored.facts.limitations,
        basedOn,
        rangeFrom: cached.rangeFrom.toISOString(),
        rangeTo: cached.rangeTo.toISOString(),
        timezone: zone,
        newestReadingAt: newest.toISOString(),
        generatedAt: cached.createdAt.toISOString(),
        cached: true,
        costUsd: 0,
        model: cached.model,
        facts: stored.facts,
      };
    }
  }

  // --- the facts --------------------------------------------------------
  const current: Interval = { start: from.getTime(), end: to.getTime() };
  const previous: Interval = { start: current.start - (current.end - current.start), end: current.start };
  const occupancy =
    ctx.scheduleConfigured && zone !== null ? await loadOccupancy(ctx, new Date(previous.start), to, zone) : null;
  const samples = explorer.trend.filter((s) => !s.isBreak);
  const timezone = zone ?? "UTC";
  const stats = computeTrendStats({
    pointName: point.pointName,
    unit: point.unit,
    valueKind: point.valueKind,
    states: point.states,
    timezone,
    range: { fromMs: current.start, toMs: current.end },
    samples,
    bucketLabel: explorer.sampling.kind === "bucketed" ? explorer.sampling.bucketLabel : null,
    stats: {
      readings: explorer.stats.readings,
      nullRecords: explorer.stats.nullRecords,
      distinctValues: explorer.stats.distinctValues,
      average: explorer.stats.average,
      minimum: explorer.stats.minimum,
      maximum: explorer.stats.maximum,
    },
    stuck: distinctValuesTone(explorer.stats.distinctValues, explorer.stats.readings, point.valueKind) === "bad",
    expected: explorer.expectedInterval,
    breaks: explorer.breaks,
    outOfRange: explorer.outOfRange,
    occupancy,
  });
  const runs =
    point.valueKind === "boolean" ? null : longestRuns(samples, { fromMs: current.start, toMs: current.end }, timezone);

  const ids = [request.pointId, ...selection.selected.map((p) => BigInt(p.pointId))];
  const [seriesNow, seriesBefore] = await Promise.all([loadPointSeries(ids, current), loadPointSeries(ids, previous)]);
  const primarySeries = seriesNow.get(request.pointId.toString());
  if (primarySeries === undefined) throw new Error("trend summary: the point's readings could not be read");

  const facts = buildFacts({
    version: TREND_SUMMARY_VERSION,
    timezone,
    current,
    previous,
    primary: {
      series: primarySeries,
      previous: seriesBefore.get(request.pointId.toString()) ?? null,
      name: point.pointName,
      role: ctx.role,
      roleLabel: ctx.role === null ? null : (vocab.get(ctx.role)?.displayName ?? ctx.role),
      kind: point.valueKind === "boolean" ? "boolean" : "numeric",
      states: point.valueKind === "boolean" && point.states !== null ? { on: point.states.on, off: point.states.off } : null,
      equipmentLabel: label(ctx.equipmentName, ctx.equipmentTypeLabel),
      servingUnitLabel: label(ctx.parentEquipmentName, ctx.parentEquipmentTypeLabel),
    },
    stats,
    primaryExpectedS: explorer.expectedInterval.seconds,
    runWindows: { rise: runs?.riseWindow ?? null, fall: runs?.fallWindow ?? null },
    related: selection.selected.map((pick) => ({
      pick,
      roleLabel: vocab.get(pick.role)?.displayName ?? pick.role,
      series: seriesNow.get(pick.pointId) ?? null,
      previous: seriesBefore.get(pick.pointId) ?? null,
    })),
    selection,
    vocab,
    equipment: { roles: ctx.equipmentRoles, type: ctx.equipmentType },
    occupied: occupancy === null ? null : occupancy.intervals.map((i) => ({ start: i.start, end: i.end })),
    scheduleSource: occupancy?.source ?? null,
  });
  const dataQuality = describeDataQuality(facts);
  const withFacts = { newestReadingAt: newest.toISOString(), facts, dataQuality, limitations: facts.limitations, basedOn };

  // --- the gates, before any token is spent -------------------------------
  const apiKey = deps.apiKey !== undefined ? deps.apiKey : readAnthropicApiKey();
  if (deps.narrator === undefined && apiKey === null) {
    return none(
      "not_configured",
      "Trend summaries are not configured: the BAS module's Anthropic key is not set. runbook.md -> Trend summaries.",
      withFacts,
    );
  }
  const narrator = deps.narrator ?? createAnthropicTrendNarrator(apiKey!);

  const ceiling = await readSafetyCeiling(prisma);
  const estimate = narrator.estimate(facts);
  if (estimate > ceiling.usd) {
    return none(
      "over_ceiling",
      `Not written: it could cost about $${estimate.toFixed(2)}, over the module's safety ceiling of ${describeSafetyCeiling(ceiling)}.`,
      withFacts,
    );
  }

  const limiter = deps.limiter ?? trendSummaryLimiter;
  const verdict = limiter.check(viewer.id);
  if (!verdict.allowed) {
    return none("rate_limited", `Six summaries a minute is the limit. Try again in ${Math.ceil(verdict.retryAfterMs / 1000)} seconds.`, withFacts);
  }

  // --- the call, metered whatever it returns --------------------------------
  const narration = await narrator.narrate(facts, { timeoutMs: Math.min(ceiling.minutes * 60_000, MAX_CALL_MS) });

  const row = await prisma.basTrendSummary.create({
    data: {
      pointId: request.pointId,
      rangeKey,
      rangeFrom: from,
      rangeTo: to,
      newestReadingAt: newest,
      summary: narration.diagnosis === null ? null : JSON.stringify(narration.diagnosis),
      declined: narration.diagnosis === null ? (narration.declined ?? "No summary was written.") : null,
      stats: { signature, facts } as unknown as Prisma.InputJsonValue,
      model: narrator.model,
      inputTokens: narration.usage.inputTokens,
      outputTokens: narration.usage.outputTokens,
      cacheReadTokens: narration.usage.cacheReadTokens,
      cacheWriteTokens: narration.usage.cacheWriteTokens,
      costUsd: new Prisma.Decimal(narration.costUsd.toFixed(4)),
      requestedById: viewer.id,
    },
    select: { summaryId: true, createdAt: true },
  });

  logger.info("bas.trend_summary", {
    employeeId: viewer.id,
    moduleKey: "bas",
    outcome: narration.diagnosis === null ? "withheld" : "written",
    count: narration.usage.inputTokens + narration.usage.outputTokens,
    reason:
      `summary=${row.summaryId} point=${request.pointId} range=${rangeKey} ${signature} ` +
      `in=${narration.usage.inputTokens} out=${narration.usage.outputTokens} ` +
      `cost=${narration.costUsd.toFixed(4)} refresh=${request.refresh}` +
      (narration.declined === null ? "" : ` declined=${JSON.stringify(narration.declined)}`),
  });

  return {
    state: narration.diagnosis === null ? "withheld" : "written",
    diagnosis: narration.diagnosis,
    message: narration.diagnosis === null ? narration.declined : null,
    ...base,
    ...withFacts,
    generatedAt: row.createdAt.toISOString(),
    cached: false,
    costUsd: narration.costUsd,
    model: narrator.model,
  };
}

/**
 * Occupied intervals over the range - asked for only when the building HAS
 * occupied hours set in Settings (bas_site_occupancy); without them the
 * schedule is "not configured" and nothing is said about nights or weekends.
 * With them, taken the way the reports take occupancy: the station's trended
 * occupancy point (status first, then the command), held from each reading
 * to the next for at most a day; else those hours. The point being
 * summarised is never its own occupancy source - occupied against
 * unoccupied would be the point against itself - so it falls to the hours.
 */
async function loadOccupancy(
  ctx: PrimaryContext,
  from: Date,
  to: Date,
  zone: string,
): Promise<{ source: string; intervals: OccupiedInterval[] } | null> {
  const occupancyPoint = (
    await prisma.$queryRaw<Array<{ point_id: bigint; name: string; point_role: string }>>`
      SELECT op.point_id,
             COALESCE(op.label, op.display_name, op.niagara_history_name) AS name,
             op.point_role
        FROM bas_points op
       WHERE op.station_id = ${ctx.stationId}
         AND op.is_active
         AND op.point_role IN ('occupancy_status', 'occupancy_cmd')
         AND op.point_id <> ${ctx.pointId}
       ORDER BY (op.point_role = 'occupancy_status') DESC, op.point_id
       LIMIT 1
    `
  )[0];

  if (occupancyPoint !== undefined) {
    const readings = await prisma.$queryRaw<Array<{ ts: Date; v: number | null }>>`
      (SELECT ts, COALESCE(value_bool::int::float8, value_num) AS v
         FROM bas_readings WHERE point_id = ${occupancyPoint.point_id} AND ts < ${from}
        ORDER BY ts DESC LIMIT 1)
      UNION ALL
      (SELECT ts, COALESCE(value_bool::int::float8, value_num) AS v
         FROM bas_readings WHERE point_id = ${occupancyPoint.point_id} AND ts >= ${from} AND ts < ${to}
        ORDER BY ts)
    `;
    if (readings.length > 0) {
      const intervals: OccupiedInterval[] = [];
      for (let i = 0; i < readings.length; i++) {
        const r = readings[i]!;
        if (r.v === null || r.v < 0.5) continue;
        const start = Math.max(r.ts.getTime(), from.getTime());
        const next = readings[i + 1]?.ts.getTime() ?? to.getTime();
        const end = Math.min(next, r.ts.getTime() + OCCUPANCY_MAX_HOLD_MS, to.getTime());
        if (end > start) intervals.push({ start, end });
      }
      return {
        source: `${occupancyPoint.name} (${occupancyPoint.point_role === "occupancy_status" ? "occupancy status" : "occupancy command"} point)`,
        intervals,
      };
    }
  }

  const schedule = await prisma.basSiteOccupancy.findMany({
    where: { siteId: ctx.siteId },
    orderBy: { weekday: "asc" },
  });
  if (schedule.length === 0) return null;
  return {
    source: "the building's occupied hours in Settings",
    intervals: occupiedFromSchedule(
      schedule.map((r) => ({ weekday: r.weekday, startMinute: r.startMinute, endMinute: r.endMinute })),
      { start: from.getTime(), end: to.getTime() },
      zone,
    ).map((i) => ({ start: i.start, end: i.end })),
  };
}
