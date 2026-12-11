import { Prisma } from "@/lib/generated/prisma/client";
import type { Viewer } from "@/lib/authz";
import { logger } from "@/lib/logger";
import { BasError } from "./errors";
import type {
  BasDashboard,
  CollectionHealth,
  Completeness,
  DataGapRow,
  HiddenDuplicateNote,
  HorizonSource,
  IngestRunRow,
  PointExplorer,
  PointHealthRow,
  PointHorizon,
  PointOption,
  RollRisk,
  RunGap,
  RunRecordPoint,
  SiteOption,
  StationOption,
  StoppedPoint,
  TrendGap,
  TrendPoint,
  TrendRange,
  TrendSampling,
  VanishedPoint,
} from "./types";
import {
  MAX_RAW_TREND_POINTS,
  MAX_TREND_BUCKETS,
  bucketLabel,
  chooseBucketSeconds,
  compareCalendarDates,
  isCalendarBucket,
  isCalendarDate,
  yearsBetween,
} from "./range";
import {
  AT_RISK_ROLL_RISKS,
  COLLECTOR_DISCOVERY_STAGE,
  STOPPED_ROLL_RISKS,
  atRiskCount,
  historyUnknownCount,
  isAtRisk,
  stoppedAtStationCount,
  toHorizonState,
  type CapacitySource,
  type HorizonIntervalSource,
  type OutOfRange,
  type PointComparison,
  type PointHistory,
} from "./types";
import { resolveInterval } from "./coverage";
import {
  SPACING_TOLERANCE,
  breakThresholdS,
  summariseBreaks,
  type ExpectedInterval,
  type SpacingSummary,
} from "./interval";
import { physicalRangeFor } from "./reports/engine/analysis/data-health";
import {
  emptyNotChecked,
  judgePlausibility,
  type FlatPoint,
  type PlausibilityRow,
  type PlausibilitySummary,
} from "./plausibility";
import { plausibilityLateral } from "./plausibility-sql";
import { tableRowEstimate } from "./row-estimate";
import { BAS_PAGE_READ_LIMIT, timedRead } from "./timed-read";
import { orderStationTree } from "./station-tree";
import { loadSeriesStats } from "./auto-hide";
import { decodeNiagaraName } from "./suggestions";
import {
  MAX_CHART_LINES,
  assignAxes,
  describeThirdAxis,
  lineShare,
  type AxisSide,
  type LineIdentity,
} from "./chart-lines";
import { HEALTH_AS_SHOWN } from "./shown-risk";
import { EMPTY_AT_STATION, STOPPED_AT_STATION } from "./stopped-points";
import {
  booleanStates,
  valueKindFromDataType,
  valueKindOf,
  type ValueKind,
} from "./value-kind";

/**
 * "This row is at risk", for SQL, generated from the one TypeScript list so
 * the two languages cannot hold two definitions. The only SQL in the platform
 * that decides at-risk-ness; every in-scope figure is derived in TypeScript
 * from the same list (`atRiskCount`, `isAtRisk`). Never write
 * a not-equal-ok test on roll_risk - that is what said four hidden not-full points were at
 * risk over a tile that said none were (2026-09-18).
 */
function atRiskSql(rollRisk: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`${rollRisk} IN (${Prisma.join([...AT_RISK_ROLL_RISKS])})`;
}

/**
 * The only thing in the platform that reads the `bas_*` tables.
 *
 * Route handlers call functions here. They never write SQL, never name a view,
 * never see a `bigint` and never see a `Date`. Every later BAS phase adds
 * functions to this file; if a caller ever needs to know a column name to use
 * one, the boundary has leaked and the fix belongs here.
 *
 * ---------------------------------------------------------------------------
 * Every function takes the employee, from day one.
 *
 * Nothing filters on it yet - one building, and everyone holding the module
 * grant sees all of it. It is a parameter anyway because docs/08 commits to
 * per-site scoping being "a change in one place rather than in every route". A
 * signature that does not take the viewer forces every call site to change on
 * the day a `bas_site_grant` table appears, and a route that forgot to pass it
 * would silently show a building the employee is not entitled to.
 *
 * `basSiteScope` below is the one place that changes.
 *
 * ---------------------------------------------------------------------------
 * Grafana is the oracle for this screen.
 *
 * Every query here is the Grafana panel's query with `bas.v_collection_health`
 * rewritten as `bas_v_collection_health` and so on - the standalone database put
 * these in a schema called `bas`, the platform puts them in `public` behind a
 * `bas_` prefix. Where a query looks odd it is odd in Grafana too, and matching
 * it is the point: those queries have been run against real data and this screen
 * has not. See docs/08, *B3*.
 */

/**
 * ENTITLEMENT: which sites this employee may see at all.
 *
 * `null` means every site, which is the answer for everyone today. When per-site
 * scoping arrives this reads `bas_site_grant` and returns a list, `siteFilter`
 * turns it into a WHERE clause, and nothing else moves.
 *
 * Exported so the Settings service (B7.2) uses this exact function rather than
 * its own copy. Two entitlement functions is how one of them gets updated and
 * the other does not.
 *
 * Kept rigidly separate from SELECTION below. They look alike - both end up as a
 * list of site ids - and collapsing them is how a filter becomes an
 * authorization hole: a screen that asked for one building and got it would
 * work identically whether the employee was entitled to it or not.
 */
export async function basSiteScope(
  viewer: Viewer,
): Promise<{ employeeId: string; entitled: bigint[] | null }> {
  return { employeeId: viewer.id, entitled: null };
}

/**
 * SELECTION: what the employee asked to look at, narrowed by what they may see.
 *
 * The intersection is the whole job. `requested` arrives from a query string and
 * is never trusted on its own; the caller has already checked it against the
 * site list, which is itself built from the entitlement, so this is the second
 * of two independent narrowings rather than the only one.
 */
function effectiveSiteIds(
  entitled: bigint[] | null,
  requested: bigint | null,
): bigint[] | null {
  if (requested === null) return entitled;
  if (entitled === null) return [requested];
  return entitled.includes(requested) ? [requested] : [];
}

/**
 * The scope as a SQL fragment, so every query composes it the same way.
 *
 * `TRUE` rather than an empty fragment on purpose: a fragment that disappears
 * turns the surrounding `WHERE ... AND` into a syntax error, and an employee
 * entitled to no sites has to produce `FALSE` rather than the empty string that
 * would quietly show them everything.
 *
 * Every panel on the screen composes one of these into its own query. Filtering
 * in SQL rather than by fetching everything and hiding rows is not a
 * performance preference: at ten buildings the hidden rows would still be in the
 * response, and a filter that ships the data it claims to exclude is a lie.
 */
/**
 * The name a browsing screen shows for a point (B8.4), as SQL.
 *
 *   COALESCE(p.label, <view>.point_name)
 *
 * The views already hold the Niagara half of the precedence - `point_name` is
 * `COALESCE(display_name, niagara_history_name)` in every one of them - and
 * this puts the person's label in front of it. The label is NOT in the views,
 * deliberately: the six `bas_v_*` views are what Grafana, the healthcheck and
 * the AI's SQL read, and a label is a preference of THESE screens, the same
 * class of thing as `is_visible`. (The Analyze catalogue applies the same
 * COALESCE itself, in schema-context.ts, so the model knows a labelled point
 * by its label.) One fragment rather than five spellings, and a test fails
 * the build if a query selects or orders by a bare `point_name` again.
 *
 * Every real row has label NULL, so the fallback half is the normal path.
 * `view` is the alias of the view in the query; the query must also join
 * `bas_points p`, which every caller already does for `is_visible`.
 */
export function shownPointName(view: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`COALESCE(p.label, ${view}.point_name)`;
}

export function siteFilter(siteIds: bigint[] | null, column: Prisma.Sql): Prisma.Sql {
  if (siteIds === null) return Prisma.sql`TRUE`;
  if (siteIds.length === 0) return Prisma.sql`FALSE`;
  return Prisma.sql`${column} IN (${Prisma.join(siteIds)})`;
}

interface SiteRow {
  site_id: bigint;
  name: string;
  org_name: string;
}

/**
 * SELECTION, three levels deep (B7.6).
 *
 * Project -> Building -> JACE. Each narrows the next, each defaults to All, and
 * all three are intersected with the ENTITLEMENT before any query is built.
 *
 * The separation between the two is the same one `basSiteScope` documents and
 * it matters more now, not less: three controls that a person can set is three
 * more ways to ask for something they may not have. `entitled` decides what
 * exists as far as this request is concerned; the selection can only ever
 * narrow within it, never widen.
 *
 * An id that is not in its own option list is `site_not_found`, which the route
 * renders as 404 - the same answer as a building that does not exist, for the
 * same reason as the module guard. That includes a coherent-looking but stale
 * combination: `?project=1&site=5` where building 5 has since moved to another
 * project produces a building list that does not contain 5, and 5 is refused.
 * Showing the data anyway would render something the URL did not ask for.
 */
export interface BasSelectionRequest {
  projectId?: bigint | null;
  siteId?: bigint | null;
  stationId?: bigint | null;
}

interface ProjectRow {
  project_id: bigint;
  name: string;
  org_name: string;
}

interface StationRow {
  station_id: bigint;
  name: string;
  site_name: string;
  /** The station whose history import carries this one (via_parent), else null. */
  parent_station_id: bigint | null;
  connection_mode: string;
  /** This station's own most recent collector run (2026-11-20). */
  last_run_status: string | null;
  last_run_at: Date | null;
  /** Levels below its root in the picker's tree; see orderStationTree. */
  depth: number;
  /** The parent's name when the parent is in the same list. */
  parent_name: string | null;
}

export interface ResolvedSelection {
  /** Option lists, each narrowed by the level above it. */
  projects: ProjectRow[];
  sites: SiteRow[];
  stations: StationRow[];

  selectedProject: ProjectRow | null;
  selectedSite: SiteRow | null;
  selectedStation: StationRow | null;

  /**
   * The site ids every query is built from: the entitlement, narrowed by
   * whichever of project/building was chosen. `null` means "every entitled
   * site" and an empty array means "none", which `siteFilter` renders as FALSE
   * rather than as an empty IN list.
   */
  siteIds: bigint[] | null;

  /** `null` unless a JACE was chosen. Applied on top of siteIds. */
  stationId: bigint | null;

  /** Whether anything narrower than "all" was asked for. */
  filtered: boolean;
}

/**
 * Resolve all three levels inside the caller's transaction.
 *
 * `tx` rather than `prisma` so the option lists are read at the same instant as
 * the figures beside them - a dropdown listing a building that had already been
 * deleted when the tiles were counted is a screen that disagrees with itself.
 */
async function resolveSelection(
  tx: Prisma.TransactionClient,
  entitled: bigint[] | null,
  request: BasSelectionRequest,
): Promise<ResolvedSelection> {
  const requestedProject = request.projectId ?? null;
  const requestedSite = request.siteId ?? null;
  const requestedStation = request.stationId ?? null;

  // --- projects: every one the employee may see, never narrowed by the
  // selection. A dropdown that lost its other options the moment you picked
  // one could not be used to pick again.
  const projects = await tx.$queryRaw<ProjectRow[]>`
    SELECT DISTINCT pr.project_id, pr.name, o.name AS org_name
    FROM bas_projects pr
    JOIN bas_orgs o ON o.org_id = pr.org_id
    JOIN bas_sites s ON s.project_id = pr.project_id
    WHERE ${siteFilter(entitled, Prisma.sql`s.site_id`)}
    ORDER BY o.name, pr.name
  `;

  const selectedProject =
    requestedProject === null
      ? null
      : (projects.find((row) => row.project_id === requestedProject) ?? null);

  if (requestedProject !== null && selectedProject === null) {
    throw new BasError("site_not_found", "That project is not available.");
  }

  // --- buildings: narrowed by the chosen project, because that is what makes
  // the cascade honest. A building list that still offered every building
  // would let someone pick one outside the project and see an empty screen
  // with nothing saying why.
  const projectScope =
    selectedProject === null
      ? Prisma.sql`TRUE`
      : Prisma.sql`s.project_id = ${selectedProject.project_id}`;

  const sites = await tx.$queryRaw<SiteRow[]>`
    SELECT s.site_id, s.name, o.name AS org_name
    FROM bas_sites s
    JOIN bas_orgs o USING (org_id)
    WHERE ${siteFilter(entitled, Prisma.sql`s.site_id`)} AND ${projectScope}
    ORDER BY o.name, s.name
  `;

  const selectedSite =
    requestedSite === null
      ? null
      : (sites.find((row) => row.site_id === requestedSite) ?? null);

  if (requestedSite !== null && selectedSite === null) {
    throw new BasError("site_not_found", "That building is not available.");
  }

  // The site ids the rest of the request is built from. Narrowed by the
  // building if one was chosen, otherwise by the project's buildings, otherwise
  // the whole entitlement.
  const siteIds: bigint[] | null =
    selectedSite !== null
      ? effectiveSiteIds(entitled, selectedSite.site_id)
      : selectedProject !== null
        ? sites.map((row) => row.site_id)
        : entitled;

  // --- JACEs: narrowed by both levels above.
  const stationSiteScope = siteFilter(siteIds, Prisma.sql`st.site_id`);

  // Each with its parent and its own newest run (2026-11-20): a via-parent
  // station is collected through its parent and listed under it, with the
  // status of ITS pass - not the parent's - beside it. The newest run is a
  // LATERAL probe per station on the started_at index, the same shape as the
  // Settings tree's.
  const flatStations = await tx.$queryRaw<
    Array<Omit<StationRow, "depth" | "parent_name">>
  >`
    SELECT st.station_id,
           COALESCE(st.display_name, st.niagara_station_name) AS name,
           s.name AS site_name,
           st.parent_station_id,
           st.connection_mode,
           run.status AS last_run_status,
           COALESCE(run.finished_at, run.started_at) AS last_run_at
    FROM bas_stations st
    JOIN bas_sites s ON s.site_id = st.site_id
    LEFT JOIN LATERAL (
      SELECT r.status, r.started_at, r.finished_at
        FROM bas_ingest_runs r
       WHERE r.station_id = st.station_id
       ORDER BY r.started_at DESC
       LIMIT 1
    ) run ON TRUE
    WHERE ${stationSiteScope} AND st.is_active
    ORDER BY s.name, name
  `;
  const stations: StationRow[] = orderStationTree(
    flatStations.map((row) => ({
      ...row,
      stationId: row.station_id.toString(),
      parentStationId: row.parent_station_id?.toString() ?? null,
      siteName: row.site_name,
    })),
  ).map((row) => ({
    station_id: row.station_id,
    name: row.name,
    site_name: row.site_name,
    parent_station_id: row.parent_station_id,
    connection_mode: row.connection_mode,
    last_run_status: row.last_run_status,
    last_run_at: row.last_run_at,
    depth: row.depth,
    parent_name: row.parentName,
  }));

  const selectedStation =
    requestedStation === null
      ? null
      : (stations.find((row) => row.station_id === requestedStation) ?? null);

  if (requestedStation !== null && selectedStation === null) {
    throw new BasError("site_not_found", "That station is not available.");
  }

  return {
    projects,
    sites,
    stations,
    selectedProject,
    selectedSite,
    selectedStation,
    siteIds,
    stationId: selectedStation?.station_id ?? null,
    filtered:
      selectedProject !== null ||
      selectedSite !== null ||
      selectedStation !== null,
  };
}

/**
 * The chosen JACE as a SQL fragment, or TRUE.
 *
 * Separate from `siteFilter` rather than folded into it, because they are
 * applied to different columns in different queries and a single helper
 * guessing which one it was given is how a filter silently stops filtering.
 */
function stationFilter(
  stationId: bigint | null,
  column: Prisma.Sql,
): Prisma.Sql {
  return stationId === null ? Prisma.sql`TRUE` : Prisma.sql`${column} = ${stationId}`;
}

/**
 * A site id from a query string.
 *
 * `bigint` and not `number`: `bas_sites.site_id` is a PostgreSQL `bigint`, and
 * parsing it through a JS number would round silently past 2^53. It never has to
 * be valid - an unparseable one is simply not a site, and is refused the same
 * way a nonexistent one is.
 */
export function parseSiteId(value: string | null | undefined): bigint | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === "all") return null;
  if (!/^[0-9]+$/.test(trimmed)) {
    throw new BasError("site_not_found", "That building is not available.");
  }
  return BigInt(trimmed);
}

/**
 * A project or station id from a query string.
 *
 * Same contract as `parseSiteId`: bigint because these are PostgreSQL bigints
 * and a JS number rounds silently past 2^53, and an unparseable value is simply
 * not a project rather than a 500. `resolveSelection` then refuses it the same
 * way it refuses one that exists but is not this employee's.
 */
export function parseProjectId(value: string | null | undefined): bigint | null {
  return parseBigIntParam(value, "That project is not available.");
}

export function parseStationId(value: string | null | undefined): bigint | null {
  return parseBigIntParam(value, "That station is not available.");
}

function parseBigIntParam(
  value: string | null | undefined,
  message: string,
): bigint | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === "all") return null;
  if (!/^[0-9]+$/.test(trimmed)) {
    throw new BasError("site_not_found", message);
  }
  return BigInt(trimmed);
}

/**
 * The active selection in words, or null when nothing is selected.
 *
 * Built here rather than in the component so the scope line, the per-tile
 * qualifiers and the "outside this filter" warning cannot describe the
 * selection three slightly different ways.
 */
function describeSelection(selection: ResolvedSelection): string | null {
  const parts = [
    selection.selectedProject?.name,
    selection.selectedSite?.name,
    selection.selectedStation?.name,
  ].filter((part): part is string => part !== undefined && part !== null);

  return parts.length === 0 ? null : parts.join(" \u2192 ");
}

/** Window bounds. The Grafana dashboard opens on `now-7d`. */
export const DEFAULT_WINDOW_DAYS = 7;
export const MIN_WINDOW_DAYS = 1;
export const MAX_WINDOW_DAYS = 90;

/** Grafana's "Recent collector runs" panel is `LIMIT 30`. */
const RECENT_RUNS_LIMIT = 30;
/** Grafana's "Recorded data gaps" panel is `LIMIT 100`. */
const DATA_GAPS_LIMIT = 100;

const RISK_VALUES: readonly RollRisk[] = [
  "ok",
  "at_risk",
  "data_lost",
  "short_horizon",
  "buffer_not_full",
  "roll_horizon_unknown",
  "never_collected",
  // A history stopped or empty at the station (lib/modules/bas/stopped-points.ts).
  "stopped_at_station",
  "empty_at_station",
];

/**
 * The view constrains this, but a row is data and data is not a type.
 *
 * An unrecognised value falls to `roll_horizon_unknown` rather than to `ok`. If
 * someone adds a sixth risk state to the view and forgets this list, the screen
 * must say "we cannot tell", never "fine".
 */
export function toRollRisk(value: string): RollRisk {
  return (RISK_VALUES as readonly string[]).includes(value)
    ? (value as RollRisk)
    : "roll_horizon_unknown";
}

const COMPLETENESS_VALUES: readonly Completeness[] = [
  "unknown",
  "complete",
  "backfilling",
  "incomplete",
];

/**
 * Same rule as toRollRisk, same direction: a value this build does not know,
 * and a NULL from a point with no checkpoint row, both fall to `unknown` and
 * never to `complete`. "Never checked" must not render as "checked and fine".
 */
function toCompleteness(value: string | null): Completeness {
  return value !== null && (COMPLETENESS_VALUES as readonly string[]).includes(value)
    ? (value as Completeness)
    : "unknown";
}

function toHorizonSource(value: string | null): HorizonSource {
  return value === "measured" || value === "configured" ? value : null;
}

const RUN_STATUSES = ["running", "ok", "partial", "failed"] as const;

/** Same rule, same direction: an unknown status is not a successful one. */
function toRunStatus(value: string): IngestRunRow["status"] {
  return (RUN_STATUSES as readonly string[]).includes(value)
    ? (value as IngestRunRow["status"])
    : "failed";
}

/**
 * The single row an aggregate query always returns.
 *
 * `count(*)` with no GROUP BY produces exactly one row on any input, including
 * an empty table, so a missing one is not an empty database - it is a query that
 * stopped being an aggregate. Failing here is the difference between finding
 * that out and rendering a screen full of zeroes.
 */
function firstRow<T>(rows: T[], what: string): T {
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`Expected exactly one ${what} row and got none.`);
  }
  return row;
}

/** timestamptz out, ISO 8601 UTC in. Display timezone is the browser's. */
function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

interface TotalsRow {
  active_points: number;
  unclassified_points: number;
  risk_ok: number;
  risk_at_risk: number;
  risk_data_lost: number;
  risk_short_horizon: number;
  risk_buffer_not_full: number;
  risk_roll_horizon_unknown: number;
  risk_never_collected: number;
  risk_stopped_at_station: number;
  risk_empty_at_station: number;
  comp_complete: number;
  comp_backfilling: number;
  comp_incomplete: number;
  comp_unknown: number;
  min_roll_horizon_s: number | null;
  hidden_points: number;
  points_no_longer_reported: number;
}

interface ReadingTotalsRow {
  /** tableRowEstimate's answer, or NULL: a filtered read, or statistics that cannot say. */
  estimated_readings: number | null;
  minutes_since: number | null;
}

interface PointRow {
  point_id: bigint;
  point_name: string;
  site_name: string;
  point_role: string | null;
  unit: string | null;
  shown_risk: string;
  last_record_ts: Date | null;
  minutes_ago: number | null;
  minutes_behind: number | null;
  roll_horizon_hours: number | null;
  horizon_source: string | null;
  horizon_state: string | null;
  current_horizon_hours: number | null;
  capacity: number | null;
  completeness: string | null;
  station_count: number | null;
  held_count: number | null;
  visible: boolean;
  capacity_source: string | null;
  effective_interval_s: number | null;
  interval_source: string | null;
}

interface VanishedRow {
  point_id: bigint;
  point_name: string;
  site_name: string;
  station_name: string;
  last_record_ts: Date | null;
}

interface StoppedRow {
  point_id: bigint;
  point_name: string;
  site_name: string;
  station_name: string;
  shown_risk: string;
  last_record_ts: Date | null;
}

function toStoppedPoint(row: StoppedRow): StoppedPoint {
  const empty = row.shown_risk === "empty_at_station";
  return {
    pointId: row.point_id.toString(),
    pointName: row.point_name,
    siteName: row.site_name,
    stationName: row.station_name,
    kind: empty ? "empty" : "stopped",
    since: empty ? null : iso(row.last_record_ts),
  };
}

/** One active point with everything the plausibility judge needs, plus its names for the card. */
interface PlausibilityQueryRow extends PlausibilityRow {
  point_id: bigint;
  point_name: string;
  site_name: string;
  station_name: string;
  unit: string | null;
  visible: boolean;
}

interface RunRow {
  run_id: bigint;
  started_at: Date;
  finished_at: Date | null;
  status: string;
  points_succeeded: number;
  points_attempted: number;
  records_written: number;
  collector_host: string | null;
  error_count: number;
  note_count: number;
  /** Which station the run was for; null for a refused pass that reached none. */
  station_name: string | null;
}

interface RunRecordRow {
  started_at: Date;
  records_written: number;
}

interface RunGapRow {
  from_at: Date;
  to_at: Date;
  gap_hours: number;
}

interface GapRow {
  gap_id: bigint;
  point_name: string;
  site_name: string;
  gap_start: Date;
  gap_end: Date;
  detected_at: Date;
  hours_lost: number;
  cause: string;
  notes: string | null;
}

export interface CollectionHealthOptions extends BasSelectionRequest {
  /** Days of run history. Clamped here as well as parsed at the route. */
  windowDays?: number;
  /**
   * What the `bas.route_timing` line calls this read (2026-12-10): the route's
   * path. Written to the log and read by nothing else - it changes no query
   * and no figure. (Home no longer calls this read: lib/modules/bas/home-reads.ts.)
   */
  route?: string;
}

/** The timing line's `route` for a caller that names none (a script, a test). */
export const INTERNAL_READ_ROUTE = "internal:collection-health";
export const INTERNAL_DASHBOARD_ROUTE = "internal:dashboard";
export const INTERNAL_EXPLORER_ROUTE = "internal:point-explorer";

/**
 * Everything the Collection Health screen shows, in one round trip.
 *
 * All of it runs inside one transaction, and that is a correctness requirement
 * rather than a performance one. `now()` is the transaction's start time in
 * PostgreSQL, so the "minutes since the newest reading" tile, the per-point
 * "minutes ago" column and the `roll_risk` the view computes are all measured
 * from the same instant. Run as separate statements they drift apart, and a
 * screen whose tiles disagree with its own table is one nobody trusts the rest
 * of.
 *
 * WHAT THE TRANSACTION IS AND IS NOT (2026-12-10). It is one `now()`. It is
 * not one snapshot: the isolation level is the default, READ COMMITTED, so
 * each statement sees the rows committed when IT started, and a collector pass
 * that commits between two of them is in the later one only. It sets no role.
 * Its one SET LOCAL is the statement timeout timed-read.ts puts before each
 * section. The limit is a page's, 20 seconds, chosen there; until this date
 * it was Prisma's default of 5, which a first load in production overran
 * twice.
 *
 * Read-only. Nothing in this module writes to `bas_*` - the collector owns those
 * rows, and `bas_readings` cannot be re-fetched from anywhere once the station
 * has rolled past it (runbook.md, *BAS irreplaceability*).
 */
export async function getCollectionHealth(
  viewer: Viewer,
  options: CollectionHealthOptions = {},
): Promise<CollectionHealth> {
  const windowDays = clampWindowDays(options.windowDays);
  const scope = await basSiteScope(viewer);
  const entitled = scope.entitled;

  // EVERY STATEMENT BELOW RUNS INSIDE A NAMED `section` (2026-12-10). That is
  // what gives the read its limit, has PostgreSQL stop it before the limit,
  // and writes the `bas.route_timing` line - see timed-read.ts. A statement
  // added outside a section is one production cannot time, and
  // tests/bas-health-read-timing.test.ts fails on it.
  const result = await timedRead(
    { route: options.route ?? INTERNAL_READ_ROUTE, limit: BAS_PAGE_READ_LIMIT },
    async (tx, section) => {
    const observedAt = firstRow(
      await section("now", () => tx.$queryRaw<Array<{ now: Date }>>`SELECT now() AS now`),
      "now()",
    ).now;

    // --- the building filter, before anything reads a row ------------------

    // Project -> Building -> JACE, each narrowed by the one above and all three
    // intersected with the entitlement. See resolveSelection. Three statements.
    const selection = await section("selection", () => resolveSelection(tx, entitled, options));
    const { siteIds, stationId } = selection;

    // bas_v_collection_health exposes site_id AND station_id directly;
    // bas_readings and bas_ingest_runs reach both through bas_stations, exactly
    // as Grafana does. The view is always aliased `h` here: every statement
    // reads it through HEALTH_AS_SHOWN or joins bas_points (B8.3), and both
    // carry a station_id, so the bare column name would be ambiguous. (Until
    // 2026-12-07 the tiles read the view unaliased, through a second copy of
    // this filter.)
    const healthSitesH = Prisma.sql`${siteFilter(siteIds, Prisma.sql`h.site_id`)}
      AND ${stationFilter(stationId, Prisma.sql`h.station_id`)}`;
    const stationSites = Prisma.sql`${siteFilter(siteIds, Prisma.sql`st.site_id`)}
      AND ${stationFilter(stationId, Prisma.sql`st.station_id`)}`;

    // --- the five tiles -----------------------------------------------------

    // One pass over the view for four of them. Grafana runs four separate stat
    // panels; FILTER produces the same numbers and also the breakdown, so a
    // "points at risk" of 3 can say which three states it is made of.
    const totals = firstRow(
      await section("totals", () => tx.$queryRaw<TotalsRow[]>`
        SELECT
          count(*) FILTER (WHERE h.is_active)::int AS active_points,
          count(*) FILTER (WHERE h.is_active AND h.point_role IS NULL)::int
            AS unclassified_points,
          -- THE RISK RULE (B8.3): every FILTER below is on is_active alone.
          -- is_visible does not appear in any of them, on purpose. A hidden
          -- point is still collected, so it can still fall behind its horizon
          -- or lose data, and it counts here exactly like a shown one. Only
          -- the per-point table leaves it out, and the screen says so.
          --
          -- shown_risk (lib/modules/bas/shown-risk.ts): a history the pass
          -- found stopped or empty at the station is counted under its own two
          -- states, and data_lost is evidence of an overwrite, never a clock.
          -- Both are the view's own since 2026-12-09.
          count(*) FILTER (WHERE h.is_active AND h.shown_risk = 'ok')::int
            AS risk_ok,
          count(*) FILTER (WHERE h.is_active AND h.shown_risk = 'at_risk')::int
            AS risk_at_risk,
          count(*) FILTER (WHERE h.is_active AND h.shown_risk = 'data_lost')::int
            AS risk_data_lost,
          -- The horizon itself is under four collector polls (2026-11-20).
          count(*) FILTER (WHERE h.is_active AND h.shown_risk = 'short_horizon')::int
            AS risk_short_horizon,
          -- Counted so the screen can name it; NOT added to pointsAtRisk below.
          -- A buffer below capacity has overwritten nothing.
          count(*) FILTER (WHERE h.is_active AND h.shown_risk = 'buffer_not_full')::int
            AS risk_buffer_not_full,
          count(*) FILTER (WHERE h.is_active AND h.shown_risk = 'roll_horizon_unknown')::int
            AS risk_roll_horizon_unknown,
          count(*) FILTER (WHERE h.is_active AND h.shown_risk = 'never_collected')::int
            AS risk_never_collected,
          -- Counted so the screen can name them; NOT added to pointsAtRisk.
          count(*) FILTER (WHERE h.is_active AND h.shown_risk = 'stopped_at_station')::int
            AS risk_stopped_at_station,
          count(*) FILTER (WHERE h.is_active AND h.shown_risk = 'empty_at_station')::int
            AS risk_empty_at_station,
          -- The completeness check (phb-bas), by state. A point with no
          -- checkpoint row has a NULL here and is counted as unknown: never
          -- checked is not the same as checked and fine.
          count(*) FILTER (WHERE h.is_active AND h.completeness = 'complete')::int
            AS comp_complete,
          count(*) FILTER (WHERE h.is_active AND h.completeness = 'backfilling')::int
            AS comp_backfilling,
          count(*) FILTER (WHERE h.is_active AND h.completeness = 'incomplete')::int
            AS comp_incomplete,
          count(*) FILTER (WHERE h.is_active
                             AND COALESCE(h.completeness, 'unknown') = 'unknown')::int
            AS comp_unknown,
          -- The shortest horizon among the active points we can compute one for.
          -- A silence longer than this destroyed records on the station.
          -- horizon_s is the SHORTEST full-buffer span ever observed where the
          -- station has reported one, else capacity x interval - see the view.
          min(h.horizon_s) FILTER (WHERE h.is_active)::int AS min_roll_horizon_s,
          -- How many of the active points above are hidden. The table is not
          -- drawing these rows, and a screen that counts 1 at risk over a table
          -- with no at-risk row has to be able to say why - see
          -- describeHiddenRisk. How many of THOSE are at risk is not counted
          -- here: it is derived below from the per-point list with isAtRisk,
          -- the same predicate as the tile. A second SQL definition
          -- (a not-equal-ok test on roll_risk) lived here and disagreed with the tile by
          -- four on the live screen on 2026-09-18.
          count(*) FILTER (WHERE h.is_active AND NOT p.is_visible)::int
            AS hidden_points,
          -- Points the collector turned off because the station stopped
          -- reporting them. Inactive, so outside every count above - and that
          -- was the hole: a deleted trend, a dropped device or a renamed
          -- history made the at-risk figure go DOWN (verified 2026-09-18 on
          -- the live database, inside a rolled-back transaction). Counted on
          -- their own and listed by name in vanished. The other four reasons
          -- are deliberate exclusions and stay out of every figure.
          count(*) FILTER (WHERE NOT h.is_active
                             AND p.inactive_reason = 'no_longer_reported')::int
            AS points_no_longer_reported
        FROM ${HEALTH_AS_SHOWN} h
        -- For is_visible and inactive_reason, which the view does not carry
        -- and should not: the six views are what Grafana and the AI read, and
        -- hiding is a preference of these screens alone.
        JOIN bas_points p USING (point_id)
        WHERE ${healthSitesH}
      `),
      "collection health totals",
    );

    // "Total readings" and "Since newest reading". One statement, as before,
    // under the same section name, so the timing line reads across the change.
    //
    // NEITHER HALF READS THE TABLE ANY MORE (2026-12-11). Until this date the
    // statement was count(*) and max(ts) over bas_readings joined to its
    // points - every reading in scope, on every load: 2.9 s warm and 6.0 s
    // cold in production, 70 to 80 percent of the page.
    //
    //   THE AGE IS THE SAME FIGURE, FOUND ANOTHER WAY. Each point in scope is
    //   asked for its newest reading through the primary key (point_id, ts) -
    //   one backward index probe - and the tile is now() less the newest of
    //   those: the lookup Projects and Home use (getDashboard, home-reads.ts).
    //   Every point of the stations in scope, collected or not, hidden or
    //   not, exactly as the join had it; no reading at all is still NULL.
    //   tests/bas-health-reading-totals.test.ts holds it to the old
    //   statement's answer with no filter and under each one.
    //
    //   THE TOTAL IS AN ESTIMATE, AND ONLY FOR THE WHOLE TABLE. Nothing
    //   maintained anywhere gives the stored count exactly (held_count is the
    //   count inside the station's own buffer span; records_written is per
    //   run and misses rows), so with no filter the tile is PostgreSQL's own
    //   statistics for bas_readings - row-estimate.ts - and says "about".
    //   Those statistics are the table's: they know nothing about a building
    //   or a JACE, so under any narrowing the column is NULL and the screen
    //   leaves the tile out. Never a whole-table figure beside a filter.
    const wholeTable = siteIds === null && stationId === null;
    const estimatedReadings = wholeTable ? tableRowEstimate("bas_readings") : Prisma.sql`NULL::float8`;
    const readingTotals = firstRow(
      await section("reading_totals", () => tx.$queryRaw<ReadingTotalsRow[]>`
        SELECT
          ${estimatedReadings} AS estimated_readings,
          (EXTRACT(EPOCH FROM (now() - max(newest.ts))) / 60.0)::float8 AS minutes_since
        FROM bas_points p
        JOIN bas_stations st USING (station_id)
        CROSS JOIN LATERAL (
          SELECT max(r.ts) AS ts FROM bas_readings r WHERE r.point_id = p.point_id
        ) newest
        WHERE ${stationSites}
      `),
      "reading totals",
    );

    // --- per-point table ----------------------------------------------------

    // Every ACTIVE point, hidden ones included, each carrying `visible`. The
    // screen leaves hidden rows out of its table; the payload does not, so the
    // completeness card and the headroom badge - computed from this list -
    // still see every collected point. Dropping a row here would be dropping
    // it from a total, which is the one thing hiding must never do.
    const points = await section("points", () => tx.$queryRaw<PointRow[]>`
      SELECT
        h.point_id,
        ${shownPointName(Prisma.sql`h`)} AS point_name,
        h.site_name,
        h.point_role,
        h.unit,
        h.shown_risk,
        h.last_record_ts,
        round(h.seconds_since_last_record / 60.0)::int AS minutes_ago,
        -- How long the collector has been behind, which is not the age of
        -- the newest record: a quiet change-of-value history is hours old
        -- and minutes behind (2026-12-09; the view's seconds_behind).
        round(h.seconds_behind / 60.0)::int AS minutes_behind,
        (h.horizon_s / 3600.0)::float8 AS roll_horizon_hours,
        h.horizon_source,
        h.horizon_state,
        (h.current_full_span_s / 3600.0)::float8 AS current_horizon_hours,
        h.effective_capacity AS capacity,
        h.capacity_source,
        h.effective_interval_s,
        h.interval_source,
        h.completeness,
        h.station_count,
        h.held_count,
        p.is_visible AS visible
      FROM ${HEALTH_AS_SHOWN} h
      JOIN bas_points p USING (point_id)
      WHERE h.is_active AND ${healthSitesH}
      -- Grafana's ordering, and it is the right one: NULLS FIRST puts a point
      -- that has never been collected above one that is merely stale.
      --
      -- The tie-break is NOT Grafana's, and it is a fix rather than a
      -- divergence. seconds_since_last_record is whole seconds, and a collector
      -- that writes every point in the same poll gives them all the same value -
      -- four points collected 9 ms apart tie exactly. PostgreSQL returns tied
      -- rows in whatever order it likes, and it does not pick the same one
      -- twice, so the table reshuffled itself on every one-minute refresh.
      -- Caught by scripts/bas-health-oracle.ts, which compared two runs of the
      -- same query and got two orders.
      ORDER BY h.seconds_since_last_record DESC NULLS FIRST,
               ${shownPointName(Prisma.sql`h`)}, h.point_id
    `);

    // --- points the station stopped reporting (B8.3) ------------------------

    // By name, with when a record last arrived. Always fetched: an empty list
    // is a claim the card makes out loud, and a card that appears only when
    // something is wrong cannot be told from a check that stopped running.
    const vanished = await section("vanished", () => tx.$queryRaw<VanishedRow[]>`
      SELECT
        h.point_id,
        ${shownPointName(Prisma.sql`h`)} AS point_name,
        h.site_name,
        COALESCE(st.display_name, st.niagara_station_name) AS station_name,
        h.last_record_ts
      FROM bas_v_collection_health h
      JOIN bas_points p USING (point_id)
      JOIN bas_stations st ON st.station_id = h.station_id
      WHERE NOT h.is_active
        AND p.inactive_reason = 'no_longer_reported'
        AND ${healthSitesH}
      ORDER BY h.last_record_ts DESC NULLS LAST, ${shownPointName(Prisma.sql`h`)}, h.point_id
    `);

    // --- histories stopped or empty at the station (2026-12-07) -------------

    // By name, with the date the readings ended. These points are hidden by
    // the pass that found them, so the per-point table does not draw them;
    // this list is where they are named. Same relation, same column, as the
    // count on the line above it - the two cannot disagree.
    const stopped = await section("stopped", () => tx.$queryRaw<StoppedRow[]>`
      SELECT
        h.point_id,
        ${shownPointName(Prisma.sql`h`)} AS point_name,
        h.site_name,
        COALESCE(st.display_name, st.niagara_station_name) AS station_name,
        h.shown_risk,
        h.last_record_ts
      FROM ${HEALTH_AS_SHOWN} h
      JOIN bas_points p USING (point_id)
      JOIN bas_stations st ON st.station_id = h.station_id
      WHERE h.is_active
        AND h.shown_risk IN (${Prisma.join([...STOPPED_ROLL_RISKS])})
        AND ${healthSitesH}
      ORDER BY station_name, ${shownPointName(Prisma.sql`h`)}, h.point_id
    `);

    // --- values that have stopped changing (2026-09-28) ---------------------

    // Every active point in scope, hidden or not, with the flat facts computed
    // for the ones the role says to check. Judged in TypeScript below; see
    // lib/modules/bas/plausibility.ts for the rules and the measured cost.
    const plausibilityRows = await section("plausibility", () =>
      loadPlausibilityRows(tx, healthSitesH),
    );

    // --- collector runs -----------------------------------------------------

    // The LEFT JOIN and the `IS NULL` arm are Grafana's, and they matter: a run
    // that failed before it identified a station has a NULL station_id, so an
    // inner join hides exactly the runs worth seeing.
    const runs = await section("runs", () => tx.$queryRaw<RunRow[]>`
      SELECT
        ir.run_id,
        ir.started_at,
        ir.finished_at,
        ir.status,
        ir.points_succeeded,
        ir.points_attempted,
        ir.records_written,
        ir.collector_host,
        COALESCE(st.display_name, st.niagara_station_name) AS station_name,
        -- A NOTE IS NOT AN ERROR (2026-12-09). The collector's discovery step
        -- writes what it did on a pass into this column as one entry with
        -- stage 'discovery', and gives it an 'error' key only when something
        -- went wrong (phb-bas collector/sync.py, discovery_entry). Counting
        -- every entry put "1 error" in red beside a healthy run that had
        -- registered a renamed history. Everything that is not such a note
        -- is still an error, whatever its shape.
        (jsonb_array_length(en.entries) - en.notes)::int AS error_count,
        en.notes::int AS note_count
      FROM bas_ingest_runs ir
      CROSS JOIN LATERAL (
        SELECT e.entries,
               (SELECT count(*)
                  FROM jsonb_array_elements(e.entries) AS x(entry)
                 WHERE jsonb_typeof(x.entry) = 'object'
                   AND x.entry ->> 'stage' = ${COLLECTOR_DISCOVERY_STAGE}
                   AND x.entry ->> 'error' IS NULL) AS notes
          FROM (SELECT CASE WHEN jsonb_typeof(ir.errors) = 'array'
                            THEN ir.errors ELSE '[]'::jsonb END AS entries) e
      ) en
      LEFT JOIN bas_stations st USING (station_id)
      WHERE ir.started_at >= now() - make_interval(days => ${windowDays}::int)
        AND (${stationSites} OR st.site_id IS NULL)
      ORDER BY ir.started_at DESC
      LIMIT ${RECENT_RUNS_LIMIT}
    `);

    // Deliberately NOT windowed and NOT limited. It exists for the case where
    // `runs` above came back empty: a short window over a collector that stopped
    // days ago produces an empty list, and an empty list reads as "nothing to
    // report" when it means the opposite. This lets the empty state say when it
    // last ran instead of saying nothing.
    //
    // Under a filter it counts only runs attributed to a station in the
    // selection (2026-11-19). A run with no station is estate-wide - listed
    // under every filter above, rightly - but it is nobody's "most recent
    // run": counting it made a project whose station had never been
    // collected say its most recent run was a refused pass from 18 September.
    const newestRun = firstRow(
      await section("newest_run", () => tx.$queryRaw<Array<{ newest_run_at: Date | null }>>`
        SELECT max(ir.started_at) AS newest_run_at
        FROM bas_ingest_runs ir
        LEFT JOIN bas_stations st USING (station_id)
        WHERE ${
          selection.filtered
            ? Prisma.sql`${stationSites} AND st.station_id IS NOT NULL`
            : Prisma.sql`(${stationSites} OR st.site_id IS NULL)`
        }
      `),
      "newest run",
    ).newest_run_at;

    // --- is the collector completing passes at all? (2026-11-19) -----------

    // The entitlement only - NEVER the filter. See CollectorPass in types.ts.
    // A completed pass is a run row the collector closed as ok or partial:
    // `running` is a pass that never finished (the 6-19 November rows) and
    // `failed` collected nothing. Both go through bas_stations because every
    // completed run belongs to a station; only refused passes have none.
    const collectorPass = firstRow(
      await section("collector_pass", () => tx.$queryRaw<
        Array<{
          last_completed_at: Date | null;
          minutes_since: number | null;
          collectable_stations: number;
        }>
      >`
        WITH last AS (
          SELECT max(ir.finished_at) AS at
          FROM bas_ingest_runs ir
          JOIN bas_stations st USING (station_id)
          WHERE ir.finished_at IS NOT NULL
            AND ir.status IN ('ok', 'partial')
            AND ${siteFilter(entitled, Prisma.sql`st.site_id`)}
        )
        SELECT
          last.at AS last_completed_at,
          (EXTRACT(EPOCH FROM (now() - last.at)) / 60.0)::float8 AS minutes_since,
          (SELECT count(*)::int
             FROM bas_stations st
            WHERE st.is_active
              -- Direct, or read through a parent (2026-11-20). A via-parent
              -- row with no parent is not collected - the collector reports
              -- it as MISCONFIGURED - and is not counted.
              AND (st.connection_mode = 'direct' OR st.parent_station_id IS NOT NULL)
              AND ${siteFilter(entitled, Prisma.sql`st.site_id`)}) AS collectable_stations
        FROM last
      `),
      "collector pass",
    );

    const runRecords = await section("run_records", () => tx.$queryRaw<RunRecordRow[]>`
      SELECT ir.started_at, ir.records_written
      FROM bas_ingest_runs ir
      LEFT JOIN bas_stations st USING (station_id)
      WHERE ir.started_at >= now() - make_interval(days => ${windowDays}::int)
        AND (${stationSites} OR st.site_id IS NULL)
      ORDER BY ir.started_at
    `);

    // The longest silence between two consecutive runs in the window. Not a
    // Grafana panel - Grafana shows it as a hole in a chart, which is only
    // visible to someone already looking for one.
    // `undefined` here is legitimate and common: fewer than two runs in the
    // window means there is no interval between runs to measure.
    const runGap: RunGapRow | undefined = (
      await section("run_gap", () => tx.$queryRaw<RunGapRow[]>`
        SELECT
          prev_started_at AS from_at,
          started_at      AS to_at,
          (EXTRACT(EPOCH FROM (started_at - prev_started_at)) / 3600.0)::float8
            AS gap_hours
        FROM (
          SELECT
            ir.started_at,
            lag(ir.started_at) OVER (ORDER BY ir.started_at) AS prev_started_at
          FROM bas_ingest_runs ir
          LEFT JOIN bas_stations st USING (station_id)
          WHERE ir.started_at >= now() - make_interval(days => ${windowDays}::int)
            AND (${stationSites} OR st.site_id IS NULL)
        ) windowed
        WHERE prev_started_at IS NOT NULL
        ORDER BY started_at - prev_started_at DESC
        LIMIT 1
      `)
    )[0];

    // --- recorded gaps ------------------------------------------------------

    const dataGaps = await section("data_gaps", () => tx.$queryRaw<GapRow[]>`
      SELECT
        g.gap_id,
        ${shownPointName(Prisma.sql`h`)} AS point_name,
        h.site_name,
        g.gap_start,
        g.gap_end,
        g.detected_at,
        round((EXTRACT(EPOCH FROM (g.gap_end - g.gap_start)) / 3600.0)::numeric, 1)::float8
          AS hours_lost,
        g.cause,
        g.notes
      FROM bas_data_gaps g
      JOIN bas_v_collection_health h USING (point_id)
      -- For the label (B8.4). Both h and p carry station_id, so the filter
      -- is the aliased one - the bare form was ambiguous under a JACE filter.
      JOIN bas_points p USING (point_id)
      WHERE ${healthSitesH}
      ORDER BY g.gap_start DESC
      LIMIT ${DATA_GAPS_LIMIT}
    `);

    /**
     * THE SAME TILES, WITHOUT THE FILTER.
     *
     * Every tile on this screen counts only what the filter selected, which is
     * correct and is also how somebody reads "0 points at risk" in one building
     * and concludes nothing anywhere is at risk. This project has lost about
     * 117 hours per point across three outages and one of them sat unnoticed in
     * the database for eight days; a reassuring number that is only true of a
     * subset is exactly that failure.
     *
     * So when a filter is active the screen is also told what the answer would
     * have been without it, and says so when the unfiltered answer is worse.
     *
     * Scoped to the ENTITLEMENT, not to the whole table - "outside your filter"
     * must never mean "outside your permissions".
     *
     * Skipped entirely when nothing is filtered, where it would be the same
     * scan for the same numbers.
     */
    const unfiltered = selection.filtered
      ? firstRow(
          await section("unfiltered_totals", () => tx.$queryRaw<
            Array<{
              active_points: number;
              points_at_risk: number;
              points_no_longer_reported: number;
            }>
          >`
            SELECT
              count(*) FILTER (WHERE h.is_active)::int AS active_points,
              count(*) FILTER (WHERE h.is_active AND ${atRiskSql(Prisma.sql`h.shown_risk`)})::int
                AS points_at_risk,
              count(*) FILTER (WHERE NOT h.is_active
                                 AND p.inactive_reason = 'no_longer_reported')::int
                AS points_no_longer_reported
            FROM ${HEALTH_AS_SHOWN} h
            JOIN bas_points p USING (point_id)
            WHERE ${siteFilter(entitled, Prisma.sql`h.site_id`)}
          `),
          "unfiltered totals",
        )
      : null;

    // The stuck-value count without the filter, by the same rule: the rows
    // are judged by the same function as the in-scope list. Skipped, like
    // the totals above, when nothing is filtered.
    const unfilteredFlat = selection.filtered
      ? summarisePlausibility(
          await section("unfiltered_plausibility", () =>
            loadPlausibilityRows(tx, siteFilter(entitled, Prisma.sql`h.site_id`)),
          ),
        ).flat.length
      : null;

    return {
      observedAt,
      selection,
      unfiltered,
      unfilteredFlat,
      totals,
      readingTotals,
      points,
      vanished,
      stopped,
      plausibilityRows,
      runs,
      newestRun,
      collectorPass,
      runRecords,
      runGap,
      dataGaps,
    };
  });

  const riskCounts: Record<RollRisk, number> = {
    ok: result.totals.risk_ok,
    at_risk: result.totals.risk_at_risk,
    data_lost: result.totals.risk_data_lost,
    short_horizon: result.totals.risk_short_horizon,
    buffer_not_full: result.totals.risk_buffer_not_full,
    roll_horizon_unknown: result.totals.risk_roll_horizon_unknown,
    never_collected: result.totals.risk_never_collected,
    stopped_at_station: result.totals.risk_stopped_at_station,
    empty_at_station: result.totals.risk_empty_at_station,
  };

  // By the one list. buffer_not_full is not in it: a buffer below capacity has
  // overwritten nothing; "we have not measured the horizon" and "we may be
  // losing data" are different statements (2026-09-18).
  const pointsAtRisk = atRiskCount(riskCounts);

  // Every active point in scope, hidden ones included, in screen shape. The
  // hidden-at-risk count is taken from THIS list with the same predicate the
  // tile uses, so the sentence under the tile cannot contradict it.
  const points = result.points.map(toPointHealthRow);
  const hiddenPointsAtRisk = points.filter(
    (point) => !point.visible && isAtRisk(point.risk),
  ).length;

  const completenessCounts: Record<Completeness, number> = {
    complete: result.totals.comp_complete,
    backfilling: result.totals.comp_backfilling,
    incomplete: result.totals.comp_incomplete,
    unknown: result.totals.comp_unknown,
  };

  const rollHorizonHours =
    result.totals.min_roll_horizon_s === null
      ? null
      : result.totals.min_roll_horizon_s / 3600;

  const longestRunGap: RunGap | null =
    result.runGap === undefined
      ? null
      : {
          fromAt: result.runGap.from_at.toISOString(),
          toAt: result.runGap.to_at.toISOString(),
          hours: result.runGap.gap_hours,
          rollHorizonHours,
          // An unknown horizon is not "safe" here either. With no horizon we
          // cannot claim the silence destroyed data - and we must not claim it
          // did not, which is why this is only ever `true` on a proven overrun
          // and the unknown itself is carried by the risk tile.
          exceedsRollHorizon:
            rollHorizonHours !== null &&
            result.runGap.gap_hours > rollHorizonHours,
        };

  const { selection } = result;

  const plausibility = summarisePlausibility(result.plausibilityRows);

  const health: CollectionHealth = {
    windowDays,

    projects: selection.projects.map((row) => ({
      projectId: row.project_id.toString(),
      name: row.name,
      orgName: row.org_name,
    })),
    sites: selection.sites.map(toSiteOption),
    stations: selection.stations.map(toStationOption),

    selectedProjectId: selection.selectedProject?.project_id.toString() ?? null,
    selectedProjectName: selection.selectedProject?.name ?? null,
    selectedSiteId: selection.selectedSite?.site_id.toString() ?? null,
    selectedSiteName: selection.selectedSite?.name ?? null,
    selectedStationId: selection.selectedStation?.station_id.toString() ?? null,
    selectedStationName: selection.selectedStation?.name ?? null,

    scope: {
      filtered: selection.filtered,
      label: describeSelection(selection),
    },
    unfiltered:
      result.unfiltered === null
        ? null
        : {
            activePoints: result.unfiltered.active_points,
            pointsAtRisk: result.unfiltered.points_at_risk,
            pointsNoLongerReported: result.unfiltered.points_no_longer_reported,
            pointsFlat: result.unfilteredFlat ?? 0,
          },

    observedAt: result.observedAt.toISOString(),
    totals: {
      activePoints: result.totals.active_points,
      readingsEstimate:
        result.readingTotals.estimated_readings === null
          ? null
          : Math.round(result.readingTotals.estimated_readings),
      unclassifiedPoints: result.totals.unclassified_points,
      pointsAtRisk,
      pointsHistoryUnknown: historyUnknownCount(riskCounts),
      riskCounts,
      pointsStoppedAtStation: stoppedAtStationCount(riskCounts),
      hiddenPoints: result.totals.hidden_points,
      hiddenPointsAtRisk,
      pointsNoLongerReported: result.totals.points_no_longer_reported,
      pointsFlat: plausibility.flat.length,
      pointsIncomplete: completenessCounts.incomplete,
      completenessCounts,
      minutesSinceNewestReading: result.readingTotals.minutes_since,
    },
    points,
    vanished: result.vanished.map(toVanishedPoint),
    stopped: result.stopped.map(toStoppedPoint),
    plausibility,
    runs: result.runs.map(toIngestRunRow),
    newestRunAt: iso(result.newestRun),
    collectorPass: {
      lastCompletedAt: iso(result.collectorPass.last_completed_at),
      minutesSinceCompleted: result.collectorPass.minutes_since,
      collectableStations: result.collectorPass.collectable_stations,
    },
    runRecords: result.runRecords.map(toRunRecordPoint),
    longestRunGap,
    dataGaps: result.dataGaps.map(toDataGapRow),
  };

  logger.info("bas.collection_health", {
    employeeId: scope.employeeId,
    moduleKey: "bas",
    count: health.totals.activePoints,
    outcome: health.totals.pointsAtRisk > 0 ? "at_risk" : "ok",
    // Which window and which building this answer was for. Without it a support
    // question about a wrong number cannot be reproduced from the log.
    reason: `window=${windowDays}d site=${health.selectedSiteId ?? "all"}`,
  });

  return health;
}

// ============================================================== dashboard

interface DashboardRow {
  project_id: bigint;
  name: string;
  org_name: string;
  buildings: number;
  stations: number;
  has_active_point: boolean;
  minutes_since: number | null;
}

/**
 * Which projects this employee may see, as SQL over `bas_projects pr`.
 *
 * The entitlement is per SITE (`basSiteScope`), so once it is a list a project
 * is visible when any of its buildings is. `null` - everyone, today - is every
 * project, INCLUDING one with no buildings yet: a project somebody has just
 * created in Settings has to get a card, or the Projects tab would read "no
 * projects" over a Settings screen that lists one.
 */
function projectScope(entitled: bigint[] | null): Prisma.Sql {
  if (entitled === null) return Prisma.sql`TRUE`;
  if (entitled.length === 0) return Prisma.sql`FALSE`;
  return Prisma.sql`EXISTS (
    SELECT 1 FROM bas_sites es
    WHERE es.project_id = pr.project_id AND es.site_id IN (${Prisma.join(entitled)})
  )`;
}

/**
 * The Projects tab: one card per project. (`dashboard` in code, *Projects* on screen.)
 *
 * A card is the project's name, its building and JACE counts, and the age of
 * its newest reading. NOTHING HERE COUNTS A RISK STATE (2026-12-10): until
 * that day the query joined the health view and returned nine per-state
 * counts for an at-risk figure on the card. The figure was taken off the
 * Projects page by the owner's decision - it is Collection Health's, and is
 * shown there alone - and the join and the counts went with it. The one
 * answer for everyone: there is no narrower card for a non-admin any more,
 * because there is nothing left on the full one to narrow.
 *
 * The newest-reading age is `now()` less the newest reading the project's
 * points hold - the figure Collection Health's "Since newest reading" tile
 * shows, project-scoped. HOW IT IS FOUND CHANGED ON 2026-12-10, the figure
 * did not: until then it was `max(ts)` over the join to `bas_readings`, which
 * walks every reading of every point of the project on every load (measured
 * at 4.57 s in production that day). Now each point is asked for its newest
 * reading through the primary key (point_id, ts) - one backward index probe -
 * and the project takes the newest of those: the same maximum, by the lookup
 * Home's card uses (home-reads.ts). A collected point, an uncollected one
 * and a hidden one all still count, exactly as before; a project whose
 * points hold no reading is still NULL. tests/bas-read-limits.test.ts holds
 * each project's age to the old statement's answer.
 *
 * `has_active_point` is whether there is anything whose reading could be new
 * or old: one collected point under the project's buildings. It reads
 * `bas_points.is_active` directly, the column the health view's own
 * `is_active` is, so the cards that show an age are the cards that showed a
 * health line before.
 *
 * Building and JACE counts are correlated subqueries with no reference to
 * points or readings, and `projectsInDatabase` is a joinless `count(*)` over
 * the same scope: if the card query ever drops or doubles a project, the
 * screen can tell. One transaction, one `now()`, like every other read here.
 */
export async function getDashboard(
  viewer: Viewer,
  read: { route?: string } = {},
): Promise<BasDashboard> {
  const scope = await basSiteScope(viewer);
  const entitled = scope.entitled;

  // A PAGE'S LIMIT, 20 SECONDS (2026-12-10, the owner's): Projects is the tab
  // a person opens Building Automation on and waits for, not a card on a
  // landing page. Only Home's two reads have the card's limit. Every
  // statement in a named section, as in getCollectionHealth - see
  // timed-read.ts for the rule, the database-side stop and the timing line.
  const result = await timedRead(
    { route: read.route ?? INTERNAL_DASHBOARD_ROUTE, limit: BAS_PAGE_READ_LIMIT },
    async (tx, section) => {
    const observedAt = firstRow(
      await section("now", () => tx.$queryRaw<Array<{ now: Date }>>`SELECT now() AS now`),
      "now()",
    ).now;

    const rows = await section("cards", () => tx.$queryRaw<DashboardRow[]>`
      SELECT
        pr.project_id,
        pr.name,
        o.name AS org_name,
        -- Counted on their own, so a project with buildings and no points
        -- still says how many buildings it has.
        (SELECT count(*) FROM bas_sites s
          WHERE s.project_id = pr.project_id
            AND ${siteFilter(entitled, Prisma.sql`s.site_id`)})::int AS buildings,
        (SELECT count(*) FROM bas_stations st
          JOIN bas_sites s ON s.site_id = st.site_id
          WHERE s.project_id = pr.project_id
            AND ${siteFilter(entitled, Prisma.sql`s.site_id`)})::int AS stations,
        -- Is anything collected here at all? is_active alone: a hidden point
        -- is still collected, so it still makes the card show an age.
        EXISTS (SELECT 1 FROM bas_points ap
          JOIN bas_stations ast USING (station_id)
          JOIN bas_sites asi ON asi.site_id = ast.site_id
          WHERE asi.project_id = pr.project_id
            AND ap.is_active
            AND ${siteFilter(entitled, Prisma.sql`asi.site_id`)}) AS has_active_point,
        -- Collection Health's "Since newest reading", scoped to the project.
        -- One backward probe of the primary key per point, then the newest of
        -- those: max() over a single point_id is an index scan with LIMIT 1,
        -- where max() over the join read every reading the project holds.
        (SELECT (EXTRACT(EPOCH FROM (now() - max(newest.ts))) / 60.0)::float8
           FROM bas_points rp
           JOIN bas_stations rst USING (station_id)
           JOIN bas_sites rs ON rs.site_id = rst.site_id
           CROSS JOIN LATERAL (
             SELECT max(r.ts) AS ts FROM bas_readings r WHERE r.point_id = rp.point_id
           ) newest
          WHERE rs.project_id = pr.project_id
            AND ${siteFilter(entitled, Prisma.sql`rs.site_id`)}) AS minutes_since
      FROM bas_projects pr
      JOIN bas_orgs o ON o.org_id = pr.org_id
      WHERE ${projectScope(entitled)}
      ORDER BY o.name, pr.name
    `);

    // No joins. The guard against the query above.
    const inDatabase = firstRow(
      await section("project_count", () => tx.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM bas_projects pr WHERE ${projectScope(entitled)}
      `),
      "project count",
    ).n;

    return { observedAt, rows, inDatabase };
    },
  );

  const dashboard: BasDashboard = {
    observedAt: result.observedAt.toISOString(),
    projects: result.rows.map((row) => ({
      projectId: row.project_id.toString(),
      name: row.name,
      orgName: row.org_name,
      buildings: row.buildings,
      stations: row.stations,
      newestReading: row.has_active_point ? { minutesAgo: row.minutes_since } : null,
    })),
    projectsInDatabase: result.inDatabase,
  };

  logger.info("bas.dashboard", {
    employeeId: scope.employeeId,
    moduleKey: "bas",
    count: dashboard.projects.length,
    outcome: "ok",
  });

  return dashboard;
}

export function clampWindowDays(requested: number | undefined): number {
  if (requested === undefined || !Number.isFinite(requested)) {
    return DEFAULT_WINDOW_DAYS;
  }
  const whole = Math.trunc(requested);
  if (whole < MIN_WINDOW_DAYS) return MIN_WINDOW_DAYS;
  if (whole > MAX_WINDOW_DAYS) return MAX_WINDOW_DAYS;
  return whole;
}

/**
 * One JACE in a picker, in tree order (2026-11-20): its depth under the
 * station whose import carries it, that station's name, and its own newest
 * run - so a via-parent station reads as itself, under its parent, with its
 * own pass status.
 */
function toStationOption(row: StationRow): StationOption {
  return {
    stationId: row.station_id.toString(),
    name: row.name,
    siteName: row.site_name,
    parentStationId: row.parent_station_id?.toString() ?? null,
    viaParent: row.connection_mode === "via_parent",
    depth: row.depth,
    parentName: row.parent_name,
    lastPass:
      row.last_run_status === null || row.last_run_at === null
        ? null
        : { status: row.last_run_status, at: row.last_run_at.toISOString() },
  };
}

function toSiteOption(row: SiteRow): SiteOption {
  return {
    siteId: row.site_id.toString(),
    name: row.name,
    orgName: row.org_name,
  };
}

function toPointHealthRow(row: PointRow): PointHealthRow {
  const horizon: PointHorizon = {
    state: toHorizonState(row.horizon_state),
    hours: row.roll_horizon_hours,
    currentHours: row.current_horizon_hours,
    stationCount: row.station_count,
    capacity: row.capacity,
    capacitySource: toCapacitySource(row.capacity_source),
    intervalS: row.effective_interval_s,
    intervalSource: toIntervalSource(row.interval_source),
  };
  return {
    pointId: row.point_id.toString(),
    pointName: row.point_name,
    siteName: row.site_name,
    pointRole: row.point_role,
    unit: row.unit,
    risk: toRollRisk(row.shown_risk),
    lastReadingAt: iso(row.last_record_ts),
    minutesAgo: row.minutes_ago,
    minutesBehind: row.minutes_behind,
    rollHorizonHours: row.roll_horizon_hours,
    horizonSource: toHorizonSource(row.horizon_source),
    horizon,
    completeness: toCompleteness(row.completeness),
    stationCount: row.station_count,
    heldCount: row.held_count,
    visible: row.visible,
  };
}

/**
 * Every ACTIVE point matching `where` (a filter over the view aliased `h`),
 * with the plausibility facts computed for the ones the role says to check.
 * A hidden point is returned and judged `hidden` - not checked, and counted
 * as such (2026-11-20).
 */
async function loadPlausibilityRows(
  tx: Prisma.TransactionClient,
  where: Prisma.Sql,
): Promise<PlausibilityQueryRow[]> {
  return tx.$queryRaw<PlausibilityQueryRow[]>`
    SELECT
      h.point_id,
      ${shownPointName(Prisma.sql`h`)} AS point_name,
      h.site_name,
      COALESCE(st.display_name, st.niagara_station_name) AS station_name,
      h.unit,
      p.is_visible AS visible,
      p.is_visible,
      p.is_active,
      p.data_type,
      p.point_role,
      pr.is_setpoint  AS role_is_setpoint,
      pr.measurement  AS role_measurement,
      p.collection_interval_s,
      c.last_run_at,
      c.last_status,
      pl.*
    FROM bas_v_collection_health h
    JOIN bas_points p USING (point_id)
    JOIN bas_stations st ON st.station_id = h.station_id
    -- LEFT: a point with no role has no role row, and "no role" is one of the
    -- answers this list exists to give.
    LEFT JOIN bas_point_roles pr ON pr.point_role = p.point_role
    LEFT JOIN bas_sync_checkpoints c ON c.point_id = p.point_id
    ${plausibilityLateral(Prisma.sql`p`, Prisma.sql`pr`)}
    WHERE h.is_active AND ${where}
    ORDER BY ${shownPointName(Prisma.sql`h`)}, h.point_id
  `;
}

/**
 * Judges every row and counts the outcomes. The flagged list is worst first -
 * longest flat - then by name, so the card reads top-down in order of how
 * long nobody has looked.
 */
function summarisePlausibility(rows: PlausibilityQueryRow[]): PlausibilitySummary {
  const summary: PlausibilitySummary = {
    checked: 0,
    moving: 0,
    tooFewReadings: 0,
    notChecked: emptyNotChecked(),
    flat: [],
  };

  for (const row of rows) {
    const plausibility = judgePlausibility(row);
    switch (plausibility.state) {
      case "not_checked":
        // The judge always sets a reason on this state; the `?? "no_threshold"`
        // is for the type, not the data.
        summary.notChecked[plausibility.notCheckedReason ?? "no_threshold"] += 1;
        break;
      case "too_few_readings":
        summary.checked += 1;
        summary.tooFewReadings += 1;
        break;
      case "moving":
        summary.checked += 1;
        summary.moving += 1;
        break;
      case "flat": {
        summary.checked += 1;
        const point: FlatPoint = {
          pointId: row.point_id.toString(),
          pointName: row.point_name,
          siteName: row.site_name,
          stationName: row.station_name,
          unit: row.unit,
          visible: row.visible,
          plausibility,
        };
        summary.flat.push(point);
        break;
      }
    }
  }

  summary.flat.sort(
    (a, b) =>
      (b.plausibility.flatHours ?? 0) - (a.plausibility.flatHours ?? 0) ||
      a.pointName.localeCompare(b.pointName) ||
      a.pointId.localeCompare(b.pointId),
  );

  return summary;
}

function toVanishedPoint(row: VanishedRow): VanishedPoint {
  return {
    pointId: row.point_id.toString(),
    pointName: row.point_name,
    siteName: row.site_name,
    stationName: row.station_name,
    lastReadingAt: iso(row.last_record_ts),
  };
}

function toIngestRunRow(row: RunRow): IngestRunRow {
  return {
    runId: row.run_id.toString(),
    startedAt: row.started_at.toISOString(),
    finishedAt: iso(row.finished_at),
    status: toRunStatus(row.status),
    pointsSucceeded: row.points_succeeded,
    pointsAttempted: row.points_attempted,
    recordsWritten: row.records_written,
    collectorHost: row.collector_host,
    errorCount: row.error_count,
    noteCount: row.note_count,
    stationName: row.station_name,
  };
}

function toRunRecordPoint(row: RunRecordRow): RunRecordPoint {
  return {
    startedAtMs: row.started_at.getTime(),
    recordsWritten: row.records_written,
  };
}

function toDataGapRow(row: GapRow): DataGapRow {
  return {
    gapId: row.gap_id.toString(),
    pointName: row.point_name,
    siteName: row.site_name,
    gapStart: row.gap_start.toISOString(),
    gapEnd: row.gap_end.toISOString(),
    detectedAt: row.detected_at.toISOString(),
    hoursLost: row.hours_lost,
    cause: row.cause,
    notes: row.notes,
  };
}

// ---------------------------------------------------------------------------
// B4 - Point Explorer
// ---------------------------------------------------------------------------

/**
 * The two refusals a point request can get, worded once. The readings table
 * (readings.ts) refuses the same point with the same sentence as the chart, so
 * a hidden point reads as hidden on both and nowhere as missing.
 */
export const POINT_NOT_AVAILABLE_MESSAGE = "That point is not available.";
interface HiddenPointRow {
  point_id: bigint;
  niagara_history_name: string;
  unit: string | null;
  hidden_source: string | null;
  hidden_reason: string | null;
  duplicate_of: bigint | null;
  stopped_since: Date | null;
  station_name: string;
}

/**
 * The note for a dead copy the platform hid (2026-11-23): what it reads over
 * the duplicate test's window - the same aggregate the pass judged it by -
 * and the live point it copies, when that point is collected, shown and in a
 * building the viewer may see. Null for anything else, which the caller then
 * refuses as a hidden point, as before.
 */
async function loadHiddenDuplicate(
  tx: Prisma.TransactionClient,
  copy: HiddenPointRow,
  siteIds: bigint[] | null,
  observedAt: Date,
): Promise<HiddenDuplicateNote | null> {
  if (copy.hidden_source !== "auto" || copy.hidden_reason !== "duplicate_copy" || copy.duplicate_of === null) {
    return null;
  }
  const live = await tx.$queryRaw<
    Array<{ point_id: bigint; niagara_history_name: string; station_id: bigint; station_name: string; site_id: bigint }>
  >`
    SELECT lp.point_id, lp.niagara_history_name, lp.station_id,
           COALESCE(ls.display_name, ls.niagara_station_name) AS station_name, ls.site_id
      FROM bas_points lp
      JOIN bas_stations ls ON ls.station_id = lp.station_id
     WHERE lp.point_id = ${copy.duplicate_of}
       AND lp.is_active AND lp.is_visible
       AND ls.site_id IS NOT NULL
       AND ${siteFilter(siteIds, Prisma.sql`ls.site_id`)}`;
  const target = live[0];
  if (target === undefined) return null;
  const stats = (await loadSeriesStats(tx, [copy.point_id], observedAt)).get(copy.point_id.toString());
  return {
    pointId: copy.point_id.toString(),
    pointName: decodeNiagaraName(copy.niagara_history_name),
    stationName: copy.station_name,
    unit: copy.unit,
    value: stats?.modeValue ?? null,
    constant: stats !== undefined && stats.distinct === 1,
    share: stats === undefined || stats.readings === 0 ? null : stats.modeCount / stats.readings,
    live: {
      pointId: target.point_id.toString(),
      name: decodeNiagaraName(target.niagara_history_name),
      stationId: target.station_id.toString(),
      stationName: target.station_name,
      siteId: target.site_id.toString(),
    },
  };
}

export const HIDDEN_POINT_MESSAGE =
  "That point is hidden from Point Explorer. Show it again under Settings → Points.";

/**
 * The refusal for a point the PLATFORM hid because its history stopped, or
 * is empty, at the station (2026-12-07). Still a refusal - there is nothing
 * recent to draw - and it says why the point is hidden and that nobody hid
 * it, so a bookmark does not read as somebody's decision. Null for any other
 * hidden point, which gets HIDDEN_POINT_MESSAGE.
 */
export function stoppedPointMessage(point: {
  hidden_source: string | null;
  hidden_reason: string | null;
  stopped_since: Date | null;
}): string | null {
  if (point.hidden_source !== "auto") return null;
  if (point.hidden_reason === STOPPED_AT_STATION && point.stopped_since !== null) {
    const since = point.stopped_since.toISOString().slice(0, 10);
    return `That point was hidden automatically: its history stopped at the station, and its newest reading is from ${since}. It is shown again when a new reading arrives, or under Settings → Points.`;
  }
  if (point.hidden_reason === EMPTY_AT_STATION) {
    return "That point was hidden automatically: its history is empty at the station. It is shown again when a reading arrives, or under Settings → Points.";
  }
  return null;
}

/** Grafana's point picker is single-select, and so is this. See `getPointExplorer`. */
export function parsePointId(value: string | null | undefined): bigint | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (!/^[0-9]+$/.test(trimmed)) {
    throw new BasError("point_not_found", "That point is not available.");
  }
  return BigInt(trimmed);
}

/**
 * Which value column a point's readings live in, over `[from, to)`.
 *
 * `data_type` is the collector's declaration from the record prototype and
 * decides it outright. Only an undeclared type (`unknown`, the column's
 * default) costs a query: a count of which columns the window populates, so
 * the screen reads what is there rather than the numeric column it always
 * read. On live every point is declared, so that branch runs for none of
 * them. See value-kind.ts. Shared by the Point Explorer and the readings
 * table (readings.ts), so the two cannot disagree about a point's kind.
 */
export async function resolveValueKind(
  db: Prisma.TransactionClient,
  dataType: string,
  pointId: bigint,
  from: Date,
  to: Date,
): Promise<ValueKind> {
  const declared = dataType !== "unknown" && dataType !== "abstime";
  if (declared) return valueKindOf(dataType, { num: 0, bool: 0, str: 0 });
  const row = firstRow(
    await db.$queryRaw<PopulatedRow[]>`
      SELECT
        count(value_num)::int AS num_rows,
        count(value_bool)::int AS bool_rows,
        count(value_str)::int AS str_rows
      FROM bas_readings
      WHERE point_id = ${pointId} AND ts >= ${from} AND ts < ${to}
    `,
    "populated columns",
  );
  return valueKindOf(dataType, { num: row.num_rows, bool: row.bool_rows, str: row.str_rows });
}

/**
 * What a break is moved to lib/modules/bas/interval.ts (2026-11-20): a gap
 * longer than twice the EXPECTED interval - Workbench's, else the spacing
 * measured over the range, else the scheduler's stored measurement - and four
 * hours when there is none. It used to be three times the entered interval
 * with a 15-minute floor, so a point reporting every 30 minutes with nothing
 * entered broke its line at every reading.
 */

/** One of the chart's other lines, loaded: its row, its readings, its axis, its expected interval. */
interface LoadedLine {
  row: PointOptionRow;
  series: SeriesLoad;
  axis: AxisSide;
  expected: ExpectedInterval;
}

/** One point's readings over a range, loaded the same way for every line on the chart. */
interface SeriesLoad {
  valueKind: ValueKind;
  stats: PointStatsRow;
  latest: LatestRow | null;
  trend: TrendRow[];
  buckets: BucketRow[] | null;
  bucketSeconds: number | null;
  /** The gaps between the readings in the range, summarised. interval.ts classifies them. */
  spacing: SpacingSummary;
}

/**
 * The gaps between one point's consecutive readings over `[from, to)`: how
 * many, the median (lower, as percentile_disc), and how many sit within the
 * collector's tolerance of it. interval.ts decides what that means.
 */
async function spacingOver(
  tx: Prisma.TransactionClient,
  pointId: bigint,
  from: Date,
  to: Date,
): Promise<SpacingSummary> {
  const row = firstRow(
    await tx.$queryRaw<Array<{ gaps: number; median_s: number | null; within: number }>>`
      WITH d AS (
        SELECT EXTRACT(EPOCH FROM (ts - lag(ts) OVER (ORDER BY ts)))::float8 AS gap
        FROM bas_readings
        WHERE point_id = ${pointId} AND ts >= ${from} AND ts < ${to}
      ), g AS (
        SELECT gap FROM d WHERE gap > 0
      ), m AS (
        SELECT count(*)::int AS n,
               percentile_disc(0.5) WITHIN GROUP (ORDER BY gap)::float8 AS median
        FROM g
      )
      SELECT m.n AS gaps,
             m.median AS median_s,
             (SELECT count(*)::int FROM g
               WHERE abs(g.gap - m.median) <= ${SPACING_TOLERANCE}::float8 * m.median) AS within
      FROM m
    `,
    "spacing",
  );
  return { gaps: row.gaps, medianS: row.median_s, withinTolerance: row.within };
}

/**
 * Every break that touches `[from, to)`: consecutive readings further apart
 * than `thresholdS`. The last reading before the range and the first after it
 * are included, so a hole that straddles either end is found and not cut in
 * two; the screen clips it to the range. A trailing hole with nothing after
 * it at all is the caller's (it is ongoing, and has no second reading).
 */
async function breaksOver(
  tx: Prisma.TransactionClient,
  pointId: bigint,
  from: Date,
  to: Date,
  thresholdS: number,
): Promise<Array<{ from_ts: Date; to_ts: Date }>> {
  return tx.$queryRaw<Array<{ from_ts: Date; to_ts: Date }>>`
    WITH seq AS (
      (SELECT ts FROM bas_readings WHERE point_id = ${pointId} AND ts < ${from} ORDER BY ts DESC LIMIT 1)
      UNION ALL
      (SELECT ts FROM bas_readings WHERE point_id = ${pointId} AND ts >= ${from} AND ts < ${to})
      UNION ALL
      (SELECT ts FROM bas_readings WHERE point_id = ${pointId} AND ts >= ${to} ORDER BY ts LIMIT 1)
    ), l AS (
      SELECT lag(ts) OVER (ORDER BY ts) AS prev, ts FROM seq
    )
    SELECT prev AS from_ts, ts AS to_ts
    FROM l
    WHERE prev IS NOT NULL
      AND EXTRACT(EPOCH FROM (ts - prev)) > ${thresholdS}::float8
      AND prev < ${to} AND ts > ${from}
    ORDER BY prev
  `;
}

/**
 * Stats, the newest value, the trend (raw or bucketed) and the spacing for
 * one point over one range. The selected point and the compared one go
 * through this same function, so the two lines on a compare chart cannot be
 * drawn by two different rules.
 */
async function loadSeries(
  tx: Prisma.TransactionClient,
  args: {
    pointId: bigint;
    dataType: string;
    zone: string;
    from: Date;
    to: Date;
    maxRaw: number;
    maxBuckets: number;
    /** Already resolved by the caller, which needed it for the axis rule first. */
    valueKind?: ValueKind;
  },
): Promise<SeriesLoad> {
  const { pointId, zone, from, to } = args;

  // --- which value column this point's readings live in -------------------
  //
  // `data_type` is the collector's declaration from the record prototype and
  // decides it outright. Only an undeclared type (`unknown`, the column's
  // default) costs a query: a count of which columns the window populates,
  // so the chart draws what is there rather than the numeric column it has
  // always read. On live every point is declared, so this branch runs for
  // none of them. See value-kind.ts.
  const valueKind = args.valueKind ?? (await resolveValueKind(tx, args.dataType, pointId, from, to));

  // The reading, as a number, whatever column it lives in. A boolean travels
  // as 1 or 0 - NULL stays NULL through the cast - so the break logic, the
  // bucketing and the series shape are the same for every kind, and the
  // chart alone turns it back into a state word. A string point reads the
  // numeric column as it always has: nothing is built for it yet, by
  // decision, and its readings stay null on the chart.
  const valueExpr =
    valueKind === "boolean"
      ? Prisma.sql`(value_bool::int)::float8`
      : Prisma.sql`value_num`;

  // Grafana runs panels 2, 3, 4 and 5 as four queries over the same rows.
  // One pass, the same five numbers - and the count decides below whether
  // the trend is drawn raw or bucketed.
  const stats = firstRow(
    await tx.$queryRaw<PointStatsRow[]>`
      SELECT
        count(*)::int AS readings,
        count(*) FILTER (
          WHERE value_num IS NULL AND value_bool IS NULL AND value_str IS NULL
        )::int AS null_records,
        count(DISTINCT ${valueExpr})::int AS distinct_values,
        round(avg(${valueExpr})::numeric, 2)::float8 AS average,
        round(min(${valueExpr})::numeric, 2)::float8 AS minimum,
        round(max(${valueExpr})::numeric, 2)::float8 AS maximum
      FROM bas_readings
      WHERE point_id = ${pointId} AND ts >= ${from} AND ts < ${to}
    `,
    "point stats",
  );

  // Grafana's panel 1. Deliberately NOT windowed and deliberately NOT null:
  // "latest" answers "what is it reading now", and a window with no data in it
  // does not make the last known value untrue.
  const latest =
    (
      await tx.$queryRaw<LatestRow[]>`
        SELECT ${valueExpr} AS value_num, ts
        FROM bas_readings
        WHERE point_id = ${pointId} AND ${valueExpr} IS NOT NULL
        ORDER BY ts DESC
        LIMIT 1
      `
    )[0] ?? null;

  // --- the trend: raw, or bucketed and SAID SO --------------------------------
  //
  // Raw up to the measured cap. Past it, one row per bucket carrying the
  // average AND the minimum and maximum, because an average alone erases the
  // one thing an investigator is looking for. The width comes from the
  // ladder in range.ts; the notice on the chart is written from it.
  let trend: TrendRow[] = [];
  let buckets: BucketRow[] | null = null;
  let bucketSeconds: number | null = null;

  if (stats.readings <= args.maxRaw) {
    trend = await tx.$queryRaw<TrendRow[]>`
      SELECT ts, ${valueExpr} AS value_num
      FROM bas_readings
      WHERE point_id = ${pointId} AND ts >= ${from} AND ts < ${to}
      ORDER BY ts
    `;
  } else {
    bucketSeconds = chooseBucketSeconds(to.getTime() - from.getTime(), args.maxBuckets);

    // Two ways to cut a bucket, and the difference is the clock change.
    // Sub-day widths are fixed intervals counted from the range start with
    // date_bin - a 6-hour bucket is six hours long on every day of the year.
    // A day bucket is a LOCAL calendar day: date_trunc on the local time,
    // converted back, so the bucket for 8 March 2026 in New York starts at
    // 05:00Z and the one for 9 March starts at 04:00Z, 23 hours later.
    // date_bin(86400 s) would put the first hour of every day after the
    // change into the day before, and never notice.
    const bucketExpr = isCalendarBucket(bucketSeconds)
      ? Prisma.sql`(date_trunc('day', ts AT TIME ZONE ${zone}) AT TIME ZONE ${zone})`
      : Prisma.sql`date_bin(make_interval(secs => ${bucketSeconds}::int), ts, ${from})`;

    buckets = await tx.$queryRaw<BucketRow[]>`
      SELECT
        ${bucketExpr} AS ts,
        avg(${valueExpr})::float8 AS average,
        min(${valueExpr})::float8 AS minimum,
        max(${valueExpr})::float8 AS maximum,
        count(*)::int AS readings
      FROM bas_readings
      WHERE point_id = ${pointId} AND ts >= ${from} AND ts < ${to}
      GROUP BY 1
      ORDER BY 1
    `;
  }

  const spacing = await spacingOver(tx, pointId, from, to);

  return { valueKind, stats, latest, trend, buckets, bucketSeconds, spacing };
}

/** One point's row in bas_v_collection_health, for the Data health tile. */
interface HistoryRow {
  shown_risk: string;
  horizon_state: string | null;
  roll_horizon_hours: number | null;
  current_horizon_hours: number | null;
  station_count: number | null;
  effective_capacity: number | null;
  capacity_source: string | null;
  effective_interval_s: number | null;
  interval_source: string | null;
}

function toCapacitySource(value: string | null): CapacitySource {
  return value === "entered" ? "entered" : "assumed";
}

function toIntervalSource(value: string | null): HorizonIntervalSource {
  return value === "entered" || value === "measured" ? value : null;
}

/** The view row as the tile reads it. Shared with Collection Health's per-point horizon. */
function toPointHistory(row: HistoryRow): PointHistory {
  return {
    risk: toRollRisk(row.shown_risk),
    horizon: {
      state: toHorizonState(row.horizon_state),
      hours: row.roll_horizon_hours,
      currentHours: row.current_horizon_hours,
      stationCount: row.station_count,
      capacity: row.effective_capacity,
      capacitySource: toCapacitySource(row.capacity_source),
      intervalS: row.effective_interval_s,
      intervalSource: toIntervalSource(row.interval_source),
    },
  };
}

/**
 * The note when the chart is asked for lines it cannot draw because the points
 * are not there to be drawn. Never names them: a point the viewer may not see
 * must read exactly like one that does not exist.
 */
export function describeUnavailableLines(count: number): string {
  return count === 1
    ? "One of the lines asked for is not drawn: the point is hidden, no longer collected, or not in a building you can see."
    : `${count} of the lines asked for are not drawn: the points are hidden, no longer collected, or not in a building you can see.`;
}

/** The note when a link asks for more lines than one chart holds. */
export const TOO_MANY_LINES_MESSAGE = `One chart holds ${MAX_CHART_LINES} lines; the rest of the link's points were left off.`;

/**
 * The picker's columns for one point, over `bas_v_point v` joined to
 * `bas_points p`, `bas_stations st`, `bas_sites s`, and LEFT joined to
 * `bas_equipment e` and `bas_equipment_types et` - see POINT_OPTION_JOINS.
 * One list for the picker, the chart's other lines and the readings table, so
 * a point arrives as the same PointOption from every one of them.
 */
export function pointOptionColumns(): Prisma.Sql {
  return Prisma.sql`v.point_id,
         ${shownPointName(Prisma.sql`v`)} AS point_name,
         v.point_role, v.unit, v.site_name,
         v.collection_interval_s,
         s.timezone AS site_timezone,
         st.clock_offset_s, st.clock_measured_at,
         v.data_type, v.is_status, v.is_command, v.niagara_history_name,
         p.station_id,
         COALESCE(st.display_name, st.niagara_station_name) AS station_name,
         p.equipment_id, e.name AS equipment_name,
         COALESCE(et.display_name, e.equip_type) AS equipment_type,
         p.measured_interval_s`;
}

export const POINT_OPTION_JOINS = Prisma.sql`JOIN bas_points p USING (point_id)
      JOIN bas_stations st ON st.station_id = p.station_id
      JOIN bas_sites s ON s.site_id = st.site_id
      LEFT JOIN bas_equipment e ON e.equipment_id = p.equipment_id
      LEFT JOIN bas_equipment_types et ON et.equip_type = e.equip_type`;

export interface PointOptionRow {
  point_id: bigint;
  point_name: string;
  point_role: string | null;
  unit: string | null;
  site_name: string;
  collection_interval_s: number | null;
  /** The building's IANA zone - what a calendar date is resolved in. */
  site_timezone: string;
  clock_offset_s: number | null;
  clock_measured_at: Date | null;
  /**
   * Which value column the readings live in, as the collector declared it
   * from the oBIX record prototype. Decides the chart's axis - see
   * value-kind.ts - and the two role flags and the raw history name are what
   * a boolean point's state words are chosen from.
   */
  data_type: string;
  is_status: boolean;
  is_command: boolean;
  niagara_history_name: string;
  /** For the picker: the station and the equipment the point is on, and the equipment's type. */
  station_id: bigint;
  station_name: string;
  equipment_id: bigint | null;
  equipment_name: string | null;
  equipment_type: string | null;
  /** The scheduler's measured interval (2026-11-20); interval.ts decides when it is used. */
  measured_interval_s: number | null;
}

/** How many rows in the window populate each value column. */
interface PopulatedRow {
  num_rows: number;
  bool_rows: number;
  str_rows: number;
}

interface PointStatsRow {
  readings: number;
  null_records: number;
  distinct_values: number;
  average: number | null;
  minimum: number | null;
  maximum: number | null;
}

interface LatestRow {
  value_num: number | null;
  ts: Date | null;
}

interface TrendRow {
  ts: Date;
  value_num: number | null;
}

/** One downsampled bucket. `ts` is the bucket's START. */
interface BucketRow {
  ts: Date;
  average: number | null;
  minimum: number | null;
  maximum: number | null;
  readings: number;
}

interface RangeRow {
  from_ts: Date;
  to_ts: Date;
  today: string;
}

interface ExtentRow {
  earliest: Date | null;
  latest: Date | null;
}

interface CalendarRow {
  earliest: Date | null;
  latest: Date | null;
  earliest_date: string | null;
  latest_date: string | null;
  first_year: number | null;
  last_year: number | null;
  today: string;
}

/** A custom range as the route hands it over: two calendar dates, already shaped. */
export interface CustomRangeRequest {
  from: string;
  to: string;
}

export interface PointExplorerOptions extends BasSelectionRequest {
  windowDays?: number;
  /** What the `bas.route_timing` line calls this read. Changes no query. */
  route?: string;
  /** Absent means "the first point the picker would offer". */
  pointId?: bigint | null;
  /**
   * `false`: load NO point. The cascade is resolved and the picker's lists
   * come back, `selectedPoint` is null, and no point query runs. This is how
   * a Projects card arrives (`?point=none`): with the project set and the
   * person still to choose, rather than with whichever point sorts first
   * drawn as if they had asked for it. `pointId` is ignored when this is
   * false. Default true, so every existing caller is unchanged.
   */
  selectPoint?: boolean;
  /**
   * A custom calendar range. When present it wins over `windowDays`, which
   * then only says which preset button would be pressed if the person went
   * back to one.
   */
  range?: CustomRangeRequest | null;
  /**
   * Test seams. The defaults are the measured constants in range.ts; a test
   * lowers them so the real SQL downsampler runs over a few thousand real
   * readings rather than needing seventy thousand. Nothing in the application
   * passes either.
   */
  maxRawTrendPoints?: number;
  maxTrendBuckets?: number;
  /**
   * The chart's other lines (2026-11-20, multi-line): up to five more points,
   * drawn over the same range on the same chart, in this order. Each must be
   * a shown, collected point in a building the viewer may see - on any JACE.
   * Anything else, and a line that would need a third axis, comes back as a
   * sentence in `comparisonNotes` rather than failing the page.
   */
  comparePointIds?: readonly bigint[] | null;
}

/**
 * Everything the Point Explorer screen shows, for ONE point.
 *
 * One point at a time, which is the same choice Grafana's dashboard makes
 * (`$point` is `multi: false`) and it is load-bearing rather than incidental.
 * `points_RoomT` is in fahrenheit and `Temp1`..`Temp3` carry no unit at all, so
 * plotting two of them on one axis would put 55 degF and 12.8 degC on the same
 * line with nothing on screen saying they are different quantities. A
 * single-point chart cannot express that mistake. The chart's other lines
 * (2026-11-20; up to five, from any building the viewer may see) keep it:
 * a line shares the left axis only with the same quantity - the same recorded
 * unit, or the same two state words - takes the right axis otherwise, and is
 * not drawn when it would need a third (lib/modules/bas/chart-lines.ts). Every
 * line goes through the same loader, over the same two instants, on a share
 * of the one chart's draw budget. runbook.md -> *A line asked for is not
 * drawn on Point Explorer's chart*.
 *
 * Same transaction discipline as `getCollectionHealth`: one `now()` for the
 * window, the stats and the trend, so the tiles cannot disagree with the chart
 * they sit above.
 *
 * THE RANGE IS RESOLVED BY POSTGRESQL, IN THE BUILDING'S ZONE. A custom range
 * arrives as two calendar dates. `'2026-08-14'::date::timestamp AT TIME ZONE
 * 'America/New_York'` is midnight at the start of that day in Cincinnati,
 * whatever the server's or the browser's clock is set to, and the end is the
 * same expression for the day after, exclusive - so a single day is the whole
 * day, and the day the clocks change is 23 or 25 hours long, because the
 * database knows the zone's rules and this code does not pretend to.
 */
export async function getPointExplorer(
  viewer: Viewer,
  options: PointExplorerOptions = {},
): Promise<PointExplorer> {
  const windowDays = clampWindowDays(options.windowDays);
  const selectPoint = options.selectPoint !== false;
  const requestedPointId = selectPoint ? (options.pointId ?? null) : null;
  const customRange = options.range ?? null;
  const maxRaw = options.maxRawTrendPoints ?? MAX_RAW_TREND_POINTS;
  const maxBuckets = options.maxTrendBuckets ?? MAX_TREND_BUCKETS;
  const scope = await basSiteScope(viewer);
  const entitled = scope.entitled;

  // Shape first, before any query. A date that is not a date is refused with
  // the date in the message, not with whatever PostgreSQL says about a cast.
  if (customRange !== null) {
    for (const [label, value] of [["start", customRange.from], ["end", customRange.to]] as const) {
      if (!isCalendarDate(value)) {
        throw new BasError(
          "invalid_range",
          `The ${label} date "${value}" is not a calendar date. Use YYYY-MM-DD.`,
        );
      }
    }
    if (compareCalendarDates(customRange.to, customRange.from) < 0) {
      throw new BasError(
        "invalid_range",
        `The end date (${customRange.to}) is before the start date (${customRange.from}).`,
      );
    }
  }

  // Set inside the transaction when the point asked for is a dead copy the
  // platform hid (2026-11-23); the screen then shows the note, not a chart.
  let hiddenDuplicate: HiddenDuplicateNote | null = null;

  // A PAGE'S LIMIT, 20 SECONDS (2026-12-10): Point Explorer is opened on
  // purpose and waited for. Every statement in a named section, as in
  // getCollectionHealth - see timed-read.ts for the rule, the database-side
  // stop and the timing line. A section named twice (a line's value kind, a
  // compared line's readings) is summed on the line.
  const result = await timedRead(
    { route: options.route ?? INTERNAL_EXPLORER_ROUTE, limit: BAS_PAGE_READ_LIMIT },
    async (tx, section) => {
    const observedAt = firstRow(
      await section("now", () => tx.$queryRaw<Array<{ now: Date }>>`SELECT now() AS now`),
      "now()",
    ).now;

    // The same three-level cascade as Collection Health, and it narrows WHICH
    // POINTS ARE SELECTABLE - the picker below is built from healthSitesV, so a
    // JACE filter reduces the list rather than merely greying out the chart.
    const selection = await section("selection", () => resolveSelection(tx, entitled, options));
    const { siteIds, stationId } = selection;

    // Grafana's $point variable query, plus the columns the screen needs that a
    // dropdown does not: the unit, the interval the break threshold is derived
    // from, the building's zone the range is resolved in, and the station's
    // clock offset the range notice mentions.
    //
    // ORDER BY carries point_id as a tie-break. Two points in one building can
    // share a display name - display_name is not unique, only
    // (station_id, niagara_history_name) is - and without it the picker would
    // reorder between refreshes.
    // Aliased, because bas_points is joined below and both carry station_id.
    const healthSitesV = Prisma.sql`${siteFilter(siteIds, Prisma.sql`v.site_id`)}
      AND ${stationFilter(stationId, Prisma.sql`v.station_id`)}`;
    const pointRows = await section("point_options", () => tx.$queryRaw<PointOptionRow[]>`
      SELECT ${pointOptionColumns()}
      FROM bas_v_point v
      -- B8.3: a hidden point leaves this picker. It is still collected and
      -- still in every data-loss figure - is_visible lives on bas_points and
      -- not in bas_v_point. B8.4: the same join supplies the label the picker
      -- shows in front of the view's point_name, for the same reason.
      ${POINT_OPTION_JOINS}
      WHERE v.is_active AND p.is_visible AND ${healthSitesV}
      -- By the name on screen, so the picker reads alphabetically to the
      -- person using it; point_id breaks ties, as before.
      ORDER BY v.site_name, ${shownPointName(Prisma.sql`v`)}, v.point_id
    `);

    // No point at all when the caller said so; otherwise the requested point,
    // or the first the picker offers.
    const selectedPoint = !selectPoint
      ? null
      : requestedPointId === null
        ? (pointRows[0] ?? null)
        : (pointRows.find((row) => row.point_id === requestedPointId) ?? null);

    // A point outside the picker's list is refused rather than silently swapped
    // for the first one. Silently swapping would show one point's data under
    // another point's name in the URL, which is the worst of both.
    if (requestedPointId !== null && selectedPoint === null) {
      // Hidden rather than gone? Say which. A bookmark to a point somebody hid
      // yesterday must not read as the point having ceased to exist - and the
      // fix is a checkbox, not a query. Scoped exactly as the picker is, so
      // this can only ever describe a point the viewer could see if shown.
      const hidden = await section("hidden_point", () => tx.$queryRaw<HiddenPointRow[]>`
        SELECT v.point_id, p.niagara_history_name, p.unit, p.hidden_source, p.hidden_reason,
               p.duplicate_of, p.stopped_since,
               COALESCE(st.display_name, st.niagara_station_name) AS station_name
        FROM bas_v_point v
        JOIN bas_points p USING (point_id)
        JOIN bas_stations st ON st.station_id = p.station_id
        WHERE v.point_id = ${requestedPointId}
          AND v.is_active AND NOT p.is_visible AND ${healthSitesV}
      `);
      // A dead copy the PLATFORM hid (2026-11-23) is not an error: the screen
      // says what it reads and links to the live point. One a person hid is
      // refused as before.
      const copy = hidden[0];
      if (copy !== undefined) {
        hiddenDuplicate = await section("hidden_duplicate", () =>
          loadHiddenDuplicate(tx, copy, siteIds, observedAt),
        );
      }
      if (hiddenDuplicate === null) {
        throw new BasError(
          "point_not_found",
          copy !== undefined ? (stoppedPointMessage(copy) ?? HIDDEN_POINT_MESSAGE) : POINT_NOT_AVAILABLE_MESSAGE,
        );
      }
    }

    if (selectedPoint === null) {
      return {
        observedAt,
        selection,
        pointRows,
        selectedPoint: null,
        valueKind: null as ValueKind | null,
        range: null as RangeRow | null,
        calendar: null as CalendarRow | null,
        stats: null,
        latest: null,
        extent: null as ExtentRow | null,
        trend: [] as TrendRow[],
        buckets: null as BucketRow[] | null,
        bucketSeconds: null as number | null,
        dataGaps: [] as GapRow[],
        expected: null as ExpectedInterval | null,
        breakRows: [] as Array<{ from_ts: Date; to_ts: Date }>,
        history: null as HistoryRow | null,
        comparisons: [] as LoadedLine[],
        comparisonNotes: [] as string[],
        lineMaxRaw: null as number | null,
      };
    }

    const pointId = selectedPoint.point_id;
    const zone = selectedPoint.site_timezone;

    // --- the range, as two instants -----------------------------------------
    //
    // Custom: local midnights in the building's zone, end exclusive. Preset:
    // the trailing window from this transaction's now(). Both come back from
    // the database so that "today" and the bounds are read off one clock.
    const range = firstRow(
      customRange !== null
        ? await section("range", () => tx.$queryRaw<RangeRow[]>`
            SELECT
              (${customRange.from}::date::timestamp AT TIME ZONE ${zone}) AS from_ts,
              ((${customRange.to}::date + 1)::timestamp AT TIME ZONE ${zone}) AS to_ts,
              to_char((now() AT TIME ZONE ${zone})::date, 'YYYY-MM-DD') AS today
          `)
        : await section("range", () => tx.$queryRaw<RangeRow[]>`
            SELECT
              now() - make_interval(days => ${windowDays}::int) AS from_ts,
              now() AS to_ts,
              to_char((now() AT TIME ZONE ${zone})::date, 'YYYY-MM-DD') AS today
          `),
      "range",
    );

    // An end in the future is refused HERE, with the zone's own today, because
    // "today" depends on the zone: at 11 PM in Cincinnati it is already
    // tomorrow in UTC, and a check against the server's date would refuse a
    // range ending today for the last hour of every day.
    if (customRange !== null && compareCalendarDates(customRange.to, range.today) > 0) {
      throw new BasError(
        "invalid_range",
        `The end date (${customRange.to}) is in the future. Today in ${zone} is ${range.today}.`,
      );
    }

    const from = range.from_ts;
    const to = range.to_ts;

    // --- what the calendar may offer ----------------------------------------
    //
    // Derived from the readings the viewer may see, never from a constant.
    // Per point through the primary key (point_id, ts), so this is two index
    // probes per entitled point rather than a scan of the whole table on every
    // poll; the whole-table min/max would be a sequential scan, because a
    // BRIN index cannot answer min or max.
    const calendar = firstRow(
      await section("calendar", () => tx.$queryRaw<CalendarRow[]>`
        WITH per_point AS (
          SELECT
            (SELECT min(r.ts) FROM bas_readings r WHERE r.point_id = p.point_id) AS earliest,
            (SELECT max(r.ts) FROM bas_readings r WHERE r.point_id = p.point_id) AS latest
          FROM bas_points p
          JOIN bas_stations st ON st.station_id = p.station_id
          WHERE ${siteFilter(entitled, Prisma.sql`st.site_id`)}
        )
        SELECT
          min(earliest) AS earliest,
          max(latest) AS latest,
          to_char((min(earliest) AT TIME ZONE ${zone})::date, 'YYYY-MM-DD') AS earliest_date,
          to_char((max(latest) AT TIME ZONE ${zone})::date, 'YYYY-MM-DD') AS latest_date,
          extract(year FROM (min(earliest) AT TIME ZONE ${zone}))::int AS first_year,
          extract(year FROM (max(latest) AT TIME ZONE ${zone}))::int AS last_year,
          to_char((now() AT TIME ZONE ${zone})::date, 'YYYY-MM-DD') AS today
        FROM per_point
      `),
      "calendar",
    );

    // --- the chart's other lines -------------------------------------------
    //
    // Settled BEFORE any series loads, because how many lines are drawn
    // decides each line's share of the draw budget. Shown, collected points
    // in a building the viewer may see, on any JACE; each one's kind is
    // resolved over the range, then the axis rule runs over all of them in
    // order and a line that would need a third axis is left off, named.
    const primaryKind = await section("value_kind", () =>
      resolveValueKind(tx, selectedPoint.data_type, pointId, from, to),
    );
    const asked = [...new Set((options.comparePointIds ?? []).map(String))]
      .filter((id) => id !== pointId.toString())
      .map((id) => BigInt(id));
    const comparisonNotes: string[] = [];
    if (asked.length > MAX_CHART_LINES - 1) comparisonNotes.push(TOO_MANY_LINES_MESSAGE);
    const wanted = asked.slice(0, MAX_CHART_LINES - 1);
    const found =
      wanted.length === 0
        ? []
        : await section("compare_points", () => tx.$queryRaw<PointOptionRow[]>`
            SELECT ${pointOptionColumns()}
            FROM bas_v_point v
            ${POINT_OPTION_JOINS}
            WHERE v.point_id IN (${Prisma.join(wanted)})
              AND v.is_active AND p.is_visible
              AND ${siteFilter(entitled, Prisma.sql`st.site_id`)}
          `);
    const byId = new Map(found.map((row) => [row.point_id, row]));
    const unavailable = wanted.filter((id) => !byId.has(id)).length;
    if (unavailable > 0) comparisonNotes.push(describeUnavailableLines(unavailable));

    const others: Array<{ row: PointOptionRow; valueKind: ValueKind }> = [];
    for (const id of wanted) {
      const row = byId.get(id);
      if (row === undefined) continue;
      others.push({
        row,
        valueKind: await section("value_kind", () =>
          resolveValueKind(tx, row.data_type, row.point_id, from, to),
        ),
      });
    }
    const identity = (row: PointOptionRow, kind: ValueKind): LineIdentity => {
      const option = toPointOption(row, kind);
      return { pointId: option.pointId, valueKind: kind, unit: option.unit, states: option.states };
    };
    const identities = [identity(selectedPoint, primaryKind), ...others.map((o) => identity(o.row, o.valueKind))];
    const sides = assignAxes(identities);
    const drawnIdentities = identities.filter((_, i) => sides[i] !== null);
    const placed: Array<{ row: PointOptionRow; valueKind: ValueKind; axis: AxisSide }> = [];
    others.forEach((other, i) => {
      const side = sides[i + 1] ?? null;
      if (side === null) {
        comparisonNotes.push(describeThirdAxis(other.row.point_name, identities[i + 1]!, drawnIdentities));
      } else {
        placed.push({ ...other, axis: side });
      }
    });
    const lineCount = 1 + placed.length;
    const lineMaxRaw = lineShare(maxRaw, lineCount);
    const lineMaxBuckets = lineShare(maxBuckets, lineCount);

    const series = await section("series", () =>
      loadSeries(tx, {
        pointId,
        dataType: selectedPoint.data_type,
        zone,
        from,
        to,
        maxRaw: lineMaxRaw,
        maxBuckets: lineMaxBuckets,
        valueKind: primaryKind,
      }),
    );
    const { valueKind, stats, latest, trend, buckets, bucketSeconds } = series;

    // The first and last reading held for this point, ever. What the screen
    // says when the range starts before the data does, or holds none of it.
    const extent = firstRow(
      await section("extent", () => tx.$queryRaw<ExtentRow[]>`
        SELECT min(ts) AS earliest, max(ts) AS latest
        FROM bas_readings
        WHERE point_id = ${pointId}
      `),
      "point extent",
    );

    // --- what this point is expected to do, and where it did not ----------
    //
    // coverage.ts, the one rule this page shares with the reports and the
    // trend summary: Workbench's interval, else the range's own even
    // spacing, else the scheduler's stored measurement, else none - and none
    // too for a point that logs on change whatever interval is declared for
    // it. A break is a gap over twice the interval; with no interval the
    // rows below are quiet spells over four hours, listed and never counted
    // as missing.
    const periodS = (to.getTime() - from.getTime()) / 1000;
    const expected = resolveInterval({
      enteredS: selectedPoint.collection_interval_s,
      storedMeasuredS: selectedPoint.measured_interval_s,
      spacing: series.spacing,
      readings: stats.readings,
      periodS,
    });
    const breakRows = await section("breaks", () =>
      breaksOver(tx, pointId, from, to, expected.breakThresholdS),
    );
    // What the collector recorded as lost inside the range: holes for every
    // point, and the only holes a point with no interval can have.
    const recordedGaps = await section("recorded_gaps", () => tx.$queryRaw<Array<{ gap_start: Date; gap_end: Date }>>`
      SELECT gap_start, gap_end
      FROM bas_data_gaps
      WHERE point_id = ${pointId} AND gap_end > ${from} AND gap_start < ${to}
    `);

    // The same row Collection Health shows for this point: its horizon, with
    // where the capacity and the interval behind it came from.
    const history =
      (
        await section("history", () => tx.$queryRaw<HistoryRow[]>`
          SELECT h.shown_risk, h.horizon_state,
                 (h.horizon_s / 3600.0)::float8 AS roll_horizon_hours,
                 (h.current_full_span_s / 3600.0)::float8 AS current_horizon_hours,
                 h.station_count, h.effective_capacity, h.capacity_source,
                 h.effective_interval_s, h.interval_source
          FROM ${HEALTH_AS_SHOWN} h
          WHERE h.point_id = ${pointId}
        `)
      )[0] ?? null;

    const dataGaps = await section("data_gaps", () => tx.$queryRaw<GapRow[]>`
      SELECT
        g.gap_id,
        ${shownPointName(Prisma.sql`h`)} AS point_name,
        h.site_name,
        g.gap_start,
        g.gap_end,
        g.detected_at,
        round((EXTRACT(EPOCH FROM (g.gap_end - g.gap_start)) / 3600.0)::numeric, 1)::float8
          AS hours_lost,
        g.cause,
        g.notes
      FROM bas_data_gaps g
      JOIN bas_v_collection_health h USING (point_id)
      JOIN bas_points p USING (point_id)
      WHERE g.point_id = ${pointId}
      ORDER BY g.gap_start DESC, g.gap_id DESC
      LIMIT ${DATA_GAPS_LIMIT}
    `);

    // --- the other lines' readings ---------------------------------------
    //
    // Over the same two instants, through the same loader, on the same share
    // of the budget, so no two lines on one chart are drawn by two rules. A
    // line that could not be drawn is already a sentence in comparisonNotes;
    // a dead line must not cost the person the chart they came for.
    const comparisons: LoadedLine[] = [];
    for (const line of placed) {
      const loaded = await section("compare_series", () =>
        loadSeries(tx, {
          pointId: line.row.point_id,
          dataType: line.row.data_type,
          zone,
          from,
          to,
          maxRaw: lineMaxRaw,
          maxBuckets: lineMaxBuckets,
          valueKind: line.valueKind,
        }),
      );
      comparisons.push({
        row: line.row,
        series: loaded,
        axis: line.axis,
        expected: resolveInterval({
          enteredS: line.row.collection_interval_s,
          storedMeasuredS: line.row.measured_interval_s,
          spacing: loaded.spacing,
          readings: loaded.stats.readings,
          periodS,
        }),
      });
    }

    return {
      observedAt,
      selection,
      pointRows,
      selectedPoint,
      valueKind: valueKind as ValueKind | null,
      range,
      calendar,
      stats,
      latest,
      extent,
      trend,
      buckets,
      bucketSeconds,
      dataGaps,
      expected: expected as ExpectedInterval | null,
      breakRows,
      recordedGaps,
      history: history as HistoryRow | null,
      comparisons,
      comparisonNotes,
      lineMaxRaw,
    };
    },
  );

  const intervalS = result.selectedPoint?.collection_interval_s ?? null;
  const expected: ExpectedInterval = result.expected ?? {
    seconds: null,
    source: null,
    spacing: "insufficient",
    breakThresholdS: breakThresholdS(null),
  };
  // The line breaks: raw, by the expected interval's rule, so a band and a
  // break in the line are the same hole; bucketed, at an empty bucket, which
  // at the density that forces bucketing is always wider than the rule.
  const { trend } =
    result.buckets !== null && result.bucketSeconds !== null
      ? buildBucketedTrend(result.buckets, result.bucketSeconds)
      : buildTrend(result.trend, expected.seconds);

  // Every break that touches the range, plus the open one at its end when
  // nothing has arrived since: the band on the chart, the count, the share.
  const rangeFromMs = result.range?.from_ts.getTime() ?? 0;
  const rangeToMs = result.range?.to_ts.getTime() ?? 0;
  const lastEverMs = result.extent?.latest?.getTime() ?? null;
  const breakList: Array<{ fromMs: number; toMs: number; ongoing?: boolean }> = result.breakRows.map((b) => ({
    fromMs: b.from_ts.getTime(),
    toMs: b.to_ts.getTime(),
  }));
  if (
    lastEverMs !== null &&
    lastEverMs < rangeToMs &&
    rangeToMs - lastEverMs > expected.breakThresholdS * 1000
  ) {
    breakList.push({ fromMs: lastEverMs, toMs: rangeToMs, ongoing: true });
  }
  const breaks = summariseBreaks({
    breaks: breakList,
    rangeFromMs,
    rangeToMs,
    earliestMs: result.extent?.earliest?.getTime() ?? null,
    expectedS: expected.seconds,
    recordedGaps: (result.recordedGaps ?? []).map((g) => ({ start: g.gap_start.getTime(), end: g.gap_end.getTime() })),
  });

  // Out of what the quantity can physically read: the reports' own table
  // (data-health.ts), judged on the range's lowest and highest reading.
  const physical =
    result.selectedPoint === null || result.valueKind !== "numeric"
      ? null
      : physicalRangeFor(result.selectedPoint.point_role, result.selectedPoint.unit);
  const lowest = result.stats?.minimum ?? null;
  const highest = result.stats?.maximum ?? null;
  const outOfRange: OutOfRange | null =
    physical !== null &&
    ((lowest !== null && lowest < physical.min) || (highest !== null && highest > physical.max))
      ? { label: physical.label, min: physical.min, max: physical.max, lowest, highest }
      : null;

  // The raw cap each line was held to: the chart's, shared between its lines.
  // The sampling notice says this number, so it must be the one that applied.
  const lineMaxRaw = result.lineMaxRaw ?? maxRaw;
  const comparisons: PointComparison[] = result.comparisons.map((c) => {
    const drawn =
      c.series.buckets !== null && c.series.bucketSeconds !== null
        ? buildBucketedTrend(c.series.buckets, c.series.bucketSeconds)
        : buildTrend(c.series.trend, c.expected.seconds);
    return {
      point: toPointOption(c.row, c.series.valueKind),
      trend: drawn.trend,
      sampling:
        c.series.buckets !== null && c.series.bucketSeconds !== null
          ? {
              kind: "bucketed" as const,
              bucketSeconds: c.series.bucketSeconds,
              bucketLabel: bucketLabel(c.series.bucketSeconds),
              buckets: c.series.buckets.length,
              readings: c.series.stats.readings,
              maxRaw: lineMaxRaw,
            }
          : { kind: "raw" as const, readings: c.series.stats.readings },
      stats: {
        readings: c.series.stats.readings,
        average: c.series.stats.average,
        minimum: c.series.stats.minimum,
        maximum: c.series.stats.maximum,
        latest: c.series.latest?.value_num ?? null,
        latestAt: iso(c.series.latest?.ts ?? null),
      },
      expectedInterval: c.expected,
      axis: c.axis,
    };
  });

  const sampling: TrendSampling =
    result.buckets !== null && result.bucketSeconds !== null
      ? {
          kind: "bucketed",
          bucketSeconds: result.bucketSeconds,
          bucketLabel: bucketLabel(result.bucketSeconds),
          buckets: result.buckets.length,
          readings: result.stats?.readings ?? 0,
          maxRaw: lineMaxRaw,
        }
      : { kind: "raw", readings: result.stats?.readings ?? 0 };

  const zone = result.selectedPoint?.site_timezone ?? null;
  const range: TrendRange =
    result.range === null
      ? {
          kind: customRange === null ? "preset" : "custom",
          days: customRange === null ? windowDays : null,
          from: new Date(
            result.observedAt.getTime() - windowDays * 86_400_000,
          ).toISOString(),
          to: result.observedAt.toISOString(),
          fromDate: customRange?.from ?? null,
          toDate: customRange?.to ?? null,
          timezone: null,
        }
      : {
          kind: customRange === null ? "preset" : "custom",
          days: customRange === null ? windowDays : null,
          from: result.range.from_ts.toISOString(),
          to: result.range.to_ts.toISOString(),
          fromDate: customRange?.from ?? null,
          toDate: customRange?.to ?? null,
          timezone: zone,
        };

  const explorer: PointExplorer = {
    windowDays,
    range,
    calendar:
      result.calendar === null || zone === null
        ? null
        : {
            timezone: zone,
            today: result.calendar.today,
            earliestDate: result.calendar.earliest_date,
            latestDate: result.calendar.latest_date,
            years: yearsBetween(result.calendar.first_year, result.calendar.last_year),
          },
    observedAt: result.observedAt.toISOString(),
    projects: result.selection.projects.map((row) => ({
      projectId: row.project_id.toString(),
      name: row.name,
      orgName: row.org_name,
    })),
    sites: result.selection.sites.map(toSiteOption),
    stations: result.selection.stations.map(toStationOption),
    selectedProjectId:
      result.selection.selectedProject?.project_id.toString() ?? null,
    selectedProjectName: result.selection.selectedProject?.name ?? null,
    selectedSiteId: result.selection.selectedSite?.site_id.toString() ?? null,
    selectedSiteName: result.selection.selectedSite?.name ?? null,
    selectedStationId:
      result.selection.selectedStation?.station_id.toString() ?? null,
    selectedStationName: result.selection.selectedStation?.name ?? null,
    scope: {
      filtered: result.selection.filtered,
      label: describeSelection(result.selection),
    },
    points: result.pointRows.map((row) => toPointOption(row)),
    selectedPoint:
      result.selectedPoint === null
        ? null
        : toPointOption(result.selectedPoint, result.valueKind ?? undefined),
    collectionIntervalS: intervalS,
    stationClockOffsetS: result.selectedPoint?.clock_offset_s ?? null,
    stationClockMeasuredAt: iso(result.selectedPoint?.clock_measured_at ?? null),
    stats: {
      readings: result.stats?.readings ?? 0,
      nullRecords: result.stats?.null_records ?? 0,
      distinctValues: result.stats?.distinct_values ?? 0,
      latest: result.latest?.value_num ?? null,
      latestAt: iso(result.latest?.ts ?? null),
      average: result.stats?.average ?? null,
      minimum: result.stats?.minimum ?? null,
      maximum: result.stats?.maximum ?? null,
    },
    pointExtent: {
      earliestAt: iso(result.extent?.earliest ?? null),
      latestAt: iso(result.extent?.latest ?? null),
    },
    trend,
    trendGaps: breaks.breaks,
    sampling,
    dataGaps: result.dataGaps.map(toDataGapRow),
    expectedInterval: expected,
    breaks,
    history: result.history === null ? null : toPointHistory(result.history),
    outOfRange,
    comparisons,
    comparisonNotes: result.comparisonNotes,
    hiddenDuplicate,
  };

  logger.info("bas.point_explorer", {
    employeeId: scope.employeeId,
    moduleKey: "bas",
    count: explorer.stats.readings,
    reason:
      (customRange === null
        ? `window=${windowDays}d `
        : `range=${customRange.from}..${customRange.to} zone=${zone ?? "none"} `) +
      `site=${explorer.selectedSiteId ?? "all"} ` +
      `point=${explorer.selectedPoint?.pointId ?? "none"} ` +
      `sampling=${sampling.kind === "raw" ? "raw" : `${sampling.bucketSeconds}s`} ` +
      `interval=${expected.seconds ?? "none"}${expected.source === null ? "" : `/${expected.source}`} ` +
      `breaks=${breaks.count}` +
      (comparisons.length === 0 ? "" : ` lines=${comparisons.map((c) => c.point.pointId).join(",")}`),
  });

  return explorer;
}

/**
 * Turns ordered readings into a series the chart can draw, inserting an explicit
 * break wherever there is no data rather than letting the line cross the hole.
 *
 * A straight segment across a gap asserts values that were never recorded, and
 * in this database that is not hypothetical: the station destroyed 22.7 hours of
 * every point on 21-22 August 2026 and a line drawn across it reads as a steady
 * temperature. See runbook.md, *The trend chart must break across gaps*.
 *
 * Exported so a test can drive it with a synthetic series and so the rule is
 * checkable without a database.
 */
export function buildTrend(
  rows: Array<{ ts: Date; value_num: number | null }>,
  /** The EXPECTED interval (interval.ts), not necessarily the entered one; null for none. */
  expectedIntervalS: number | null,
): { trend: TrendPoint[]; gaps: TrendGap[] } {
  const threshold = breakThresholdS(expectedIntervalS) * 1000;
  const trend: TrendPoint[] = [];
  const gaps: TrendGap[] = [];

  let previousMs: number | null = null;

  for (const row of rows) {
    const tsMs = row.ts.getTime();

    if (previousMs !== null && tsMs - previousMs > threshold) {
      // One synthetic null between the two real samples. Recharts breaks a line
      // at a null y-value, so this is what stops the segment being drawn - and
      // it sits at the midpoint so neither real reading is displaced.
      trend.push({
        tsMs: previousMs + Math.floor((tsMs - previousMs) / 2),
        value: null,
        isBreak: true,
      });
      gaps.push({
        fromMs: previousMs,
        toMs: tsMs,
        hours: (tsMs - previousMs) / 3_600_000,
      });
    }

    // A row whose value columns are all null is a RECORD with no value. It is
    // pushed with value null - the line cannot cross it either - but isBreak is
    // false, because something was collected here and the tiles count it.
    trend.push({ tsMs, value: row.value_num, isBreak: false });
    previousMs = tsMs;
  }

  return { trend, gaps };
}

/**
 * The same series, from buckets. One sample per bucket at the bucket's start,
 * carrying the average as `value` and the minimum, maximum and count beside
 * it, so the chart can draw the band that keeps a spike visible.
 *
 * A break is an EMPTY BUCKET: consecutive populated buckets whose starts are
 * further apart than one bucket width. The gap runs from the end of the last
 * populated bucket to the start of the next, which is where the readings
 * actually stop. Half a bucket of slack, because a calendar-day bucket after
 * a clock change starts 23 or 25 hours after the one before and is not a gap.
 *
 * Exported for the same reason as `buildTrend`, and mutation-checked by
 * tests/bas-custom-range.test.ts: drop `min` and `max` from the sample and the
 * spike test fails.
 */
export function buildBucketedTrend(
  rows: Array<{
    ts: Date;
    average: number | null;
    minimum: number | null;
    maximum: number | null;
    readings: number;
  }>,
  bucketSeconds: number,
): { trend: TrendPoint[]; gaps: TrendGap[] } {
  const bucketMs = bucketSeconds * 1000;
  const threshold = bucketMs * 1.5;
  const trend: TrendPoint[] = [];
  const gaps: TrendGap[] = [];

  let previousMs: number | null = null;

  for (const row of rows) {
    const tsMs = row.ts.getTime();

    if (previousMs !== null && tsMs - previousMs > threshold) {
      const gapFrom = previousMs + bucketMs;
      trend.push({
        tsMs: gapFrom + Math.floor((tsMs - gapFrom) / 2),
        value: null,
        isBreak: true,
      });
      gaps.push({
        fromMs: gapFrom,
        toMs: tsMs,
        hours: (tsMs - gapFrom) / 3_600_000,
      });
    }

    trend.push({
      tsMs,
      value: row.average,
      isBreak: false,
      min: row.minimum,
      max: row.maximum,
      readings: row.readings,
    });
    previousMs = tsMs;
  }

  return { trend, gaps };
}

/**
 * A picker row as the screen sees it. The kind is the declared type unless
 * the caller has refined it from the readings (the selected point); a boolean
 * point carries its two state words, chosen from role, flags and names.
 */
export function toPointOption(
  row: PointOptionRow,
  valueKind: ValueKind = valueKindFromDataType(row.data_type),
): PointOption {
  return {
    pointId: row.point_id.toString(),
    pointName: row.point_name,
    pointRole: row.point_role,
    unit: row.unit,
    siteName: row.site_name,
    valueKind,
    states:
      valueKind === "boolean"
        ? booleanStates({
            role: row.point_role,
            isStatus: row.is_status,
            isCommand: row.is_command,
            names: [row.point_name, row.niagara_history_name],
          })
        : null,
    stationId: row.station_id.toString(),
    stationName: row.station_name,
    equipmentId: row.equipment_id?.toString() ?? null,
    equipmentName: row.equipment_name,
    equipmentType: row.equipment_type,
  };
}
