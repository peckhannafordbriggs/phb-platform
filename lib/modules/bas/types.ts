/**
 * The domain vocabulary of the Building Automation module.
 *
 * Route handlers and components use these types. Nothing above the service ever
 * sees a SQL row, a `bigint`, or a view name - the same boundary
 * lib/modules/change-orders/mail/types.ts draws around Graph.
 *
 * Two conversions happen at that boundary and are worth naming, because both are
 * silent corruption if they are missed:
 *
 *  - `point_id` is a PostgreSQL `bigint`, which Prisma hands back as a JS
 *    `BigInt`. `JSON.stringify` throws on one. Point ids are carried as strings.
 *  - timestamps are carried as ISO 8601 strings in UTC, formatted for display in
 *    the browser's zone. Every BAS timestamp is stored `timestamptz` (docs/08,
 *    *Four invariants*); local time is a rendering choice, never a stored one.
 */

import type { PlausibilitySummary, PointPlausibility } from "./plausibility";
import type { BreaksSummary, ExpectedInterval } from "./interval";
import type { AxisSide } from "./chart-lines";
import type { BooleanStates, ValueKind } from "./value-kind";
import type { NamePrefixGroup } from "./name-prefix";

/**
 * `roll_risk` from `bas_v_collection_health`, unchanged. The view is the only
 * thing that decides which one a point is in; nothing here re-derives it.
 *
 * `data_lost` IS EVIDENCE, NEVER A CLOCK (2026-12-09). Until then it meant
 * "the newest record we hold is older than the station keeps", which is also
 * true of a change-of-value history that has simply not changed - and
 * Unit_Status_Mode, with two hours of horizon, read "Data lost" every quiet
 * night with the collector up to date. It now means the collector's own
 * record shows an overwrite it has not collected past: the station's oldest
 * record at the last check is newer than our newest, or a `roll_overwrite`
 * gap row ends after it. `at_risk` is "the collector has been behind for more
 * than half the horizon", counted from the last check at which it held the
 * station's newest record - and it no longer turns into `data_lost` by
 * waiting. The 20261209150000 migration is the definition.
 *
 * `roll_horizon_unknown` means no horizon is known - the history's capacity is
 * not recorded, or the station reports no record count - so we do not know
 * whether records are being destroyed. **It is not `ok`.** See `basRiskTone`
 * in app/(modules)/bas/health-client.ts for where that is enforced for
 * display, and tests/bas-health-ui.test.ts for the assertion that it holds.
 *
 * `buffer_not_full` (2026-09-18) is the state that used to be folded into
 * unknown and is not unknown at all: the station reports fewer records than
 * the history's capacity, so the buffer has never been seen full and NOTHING
 * has been overwritten. Six office points sat in this state and were counted
 * at risk. It is informational - not a warning, not a risk, and there is
 * nothing to fill in. A change-of-value trend has no interval; its horizon is
 * measured once the buffer fills.
 */
export type RollRisk =
  | "ok"
  | "at_risk"
  | "data_lost"
  | "short_horizon"
  | "buffer_not_full"
  | "roll_horizon_unknown"
  | "never_collected"
  /**
   * A point the platform has hidden because its history stopped, or is empty,
   * at the station - and only while the fact still holds (2026-12-07). The
   * view's own since 2026-12-09; until then the platform's screens alone read
   * it, over a view that said `data_lost` / `never_collected`. See
   * lib/modules/bas/stopped-points.ts and STOPPED_ROLL_RISKS.
   */
  | "stopped_at_station"
  | "empty_at_station";

/**
 * THE ONE DEFINITION OF "AT RISK". Worst first.
 *
 * Every risk except `ok`, `buffer_not_full` and the two stopped states.
 * `buffer_not_full` is absent on purpose: a buffer below capacity has
 * overwritten nothing, and counting it would be the 2026-09-18 defect again.
 *
 * `stopped_at_station` and `empty_at_station` are absent on purpose too
 * (2026-12-07): the station is answering for the history and has nothing
 * newer, so nothing is being lost. Thirteen CEI points whose trends stopped in
 * January stood in this figure as `data_lost` for a loss that was not
 * happening. They are their own count, STOPPED_ROLL_RISKS, on their own line,
 * and the list they left is still the only definition of at risk. A point
 * reads as stopped only when the platform's pass has marked it AND its newest
 * record is still the one it was marked on (the view's own test since
 * 2026-12-09); the moment a reading arrives it reads as whatever else the
 * view says, at risk included.
 *
 * Everything that answers "is this point at risk" answers it from here, and
 * from nowhere else: the tile's total (`atRiskCount`), its breakdown
 * (`riskBreakdown`), the hidden-point sentence (`hiddenPointsAtRisk`), the
 * filter sentence (the service's `atRiskSql`), the headroom badge's unknown
 * share (`computeHeadroom`), the "N of M reporting" ratio (`reportingPoints`)
 * and the home card. On 2026-09-18 the live screen read "4 more points are at
 * risk but hidden" over a tile saying "0 - Nothing at risk", because the
 * sentence had its own definition - a not-equal-ok test on roll_risk in SQL - which the
 * roll-horizon change did not know to update. Two definitions disagreeing in
 * the harmless direction is luck; the sentence exists so that hiding a point
 * cannot make the screen look healthier than the system is, and a second
 * definition failing the other way is the failure that matters.
 * tests/bas-at-risk-predicate.test.ts drives every surface from one fixture
 * and fails if any of them stops agreeing with this list.
 */
export const AT_RISK_ROLL_RISKS: readonly RollRisk[] = [
  "data_lost",
  "short_horizon",
  "at_risk",
  "never_collected",
];

/**
 * `roll_horizon_unknown` is NOT in the list above (2026-11-20). It was, from
 * the start, under "unknown is not safe" - and on CEI_JCI_N2 that put "334
 * points at risk" on the Projects card for 334 histories nobody had entered a
 * capacity for, none of them at risk. Unknown is still not safe and is still
 * never green: it is its own count, "history size unknown", in the muted
 * style beside the at-risk figure, and the at-risk figure is a real roll risk
 * the horizon shows - the collector behind half of it or all of it, the
 * horizon shorter than four polls, or a point never collected at all.
 * With the assumed capacity and the measured interval (the
 * 20261120120000 migration) the unknown state is now rare: no full buffer
 * seen, no interval entered or measured, and no count from the station.
 */
export const HISTORY_UNKNOWN_RISK: RollRisk = "roll_horizon_unknown";

/**
 * A history that stopped, or is empty, at the station (2026-12-07). Never in
 * AT_RISK_ROLL_RISKS, never `ok`: its own line, "N points stopped at the
 * station". The definition is lib/modules/bas/stopped-points.ts.
 */
export const STOPPED_ROLL_RISKS: readonly RollRisk[] = ["stopped_at_station", "empty_at_station"];

/** Is this point stopped or empty at the station, as the screens read it? */
export function isStoppedAtStation(risk: RollRisk): boolean {
  return STOPPED_ROLL_RISKS.includes(risk);
}

/** The count on that line, from per-state counts. */
export function stoppedAtStationCount(counts: Record<RollRisk, number>): number {
  return STOPPED_ROLL_RISKS.reduce((sum, risk) => sum + counts[risk], 0);
}

/** Is this point at risk of data loss? The one predicate; see AT_RISK_ROLL_RISKS. */
export function isAtRisk(risk: RollRisk): boolean {
  return AT_RISK_ROLL_RISKS.includes(risk);
}

/** Is this point's history size unknown? Not a risk figure; its own muted count. */
export function isHistoryUnknown(risk: RollRisk): boolean {
  return risk === HISTORY_UNKNOWN_RISK;
}

/** The tile's total, from per-state counts, by the same list. */
export function atRiskCount(counts: Record<RollRisk, number>): number {
  return AT_RISK_ROLL_RISKS.reduce((sum, risk) => sum + counts[risk], 0);
}

/** The muted count beside it. */
export function historyUnknownCount(counts: Record<RollRisk, number>): number {
  return counts[HISTORY_UNKNOWN_RISK];
}

/**
 * `completeness` from `bas_v_collection_health`: the collector's per-pass
 * comparison of the station's own record count against what we hold inside
 * the station's span (phb-bas, `completeness_verdict`).
 *
 *   incomplete   the station holds records we do not, after asking for
 *                everything. Not lost yet; not arriving on its own. Red.
 *   backfilling  short, but the pass hit its request cap and the next one
 *                continues. Resolves itself. Amber - a backlog, like § 43.
 *   unknown      the station reported no count, or no pass has checked yet.
 *                Never green.
 *   complete     within tolerance of the station's own count.
 *
 * A point with no checkpoint row at all reads `unknown` - the service
 * COALESCEs it - because "never checked" must not render as "checked and
 * fine".
 */
export type Completeness = "unknown" | "complete" | "backfilling" | "incomplete";

/**
 * Why a point is not collected (2026-09-17). ONE closed set in two places:
 * this list and the CHECK bas_points_inactive_reason_check in the
 * add_bas_inactive_reason migration. tests/bas-schema.test.ts reads the
 * constraint back out of pg_constraint and asserts the two are identical, and
 * the collector (phb-bas, collector/reasons.py) does the same for its copy.
 *
 * alarm_history is deliberately NOT niagara_system_log: Global_Alarm is real
 * building data that needs a table of its own, excluded later rather than
 * never. no_longer_reported is what discover writes for a history the station
 * stopped reporting.
 */
export const INACTIVE_REASONS = [
  "niagara_system_log",
  "alarm_history",
  "reconfigured_cfg0",
  "manual",
  "no_longer_reported",
] as const;
export type InactiveReason = (typeof INACTIVE_REASONS)[number];

export function isInactiveReason(value: string | null): value is InactiveReason {
  return value !== null && (INACTIVE_REASONS as readonly string[]).includes(value);
}

/** Every completeness except `complete`, worst first. */
export const NOT_COMPLETE: readonly Completeness[] = [
  "incomplete",
  "backfilling",
  "unknown",
];

/**
 * Which horizon `rollHorizonHours` is: the shortest span the station's full
 * buffer has been seen to hold (measured), capacity x interval (configured),
 * or none.
 */
export type HorizonSource = "measured" | "configured" | "estimated" | null;

/**
 * `horizon_state` from `bas_v_collection_health`: the four-way word every
 * screen that shows a horizon uses (2026-09-18).
 *
 *   measured     the buffer has been seen full. The horizon is the SHORTEST
 *                full-buffer span ever observed, never the latest - a
 *                change-of-value point's span moves with how hard the
 *                equipment cycles, and Unit_Status_Mode went from two hours
 *                to ten in a day. A point whose buffer has ever spanned two
 *                hours is a two-hour point. The current span is carried
 *                beside it for display.
 *   configured   capacity x collection_interval_s: an interval trend with
 *                both filled in from Workbench, and no full buffer measured.
 *   not_full     the station reports fewer records than capacity. Nothing
 *                overwritten, no horizon to measure yet, nothing to fill in.
 *   unknown      capacity not recorded, or the station reports no count.
 *                Amber, never green.
 */
export type HorizonState = "measured" | "configured" | "estimated" | "not_full" | "unknown";

/** The view constrains this; a row is data. An unrecognised word is unknown, never measured. */
export function toHorizonState(value: string | null): HorizonState {
  return value === "measured" || value === "configured" || value === "estimated" || value === "not_full"
    ? value
    : "unknown";
}

/**
 * Where the capacity behind a horizon came from (2026-11-20): `entered` is
 * bas_points.capacity, from Workbench; `assumed` is the station's assumed
 * capacity (Niagara's default of 500 unless changed in Settings).
 */
export type CapacitySource = "entered" | "assumed";

/** Where the interval behind a horizon came from: Workbench, or measured from the readings. */
export type HorizonIntervalSource = "entered" | "measured" | null;

/**
 * One point's horizon, as both screens render it. Built by the service from
 * the view and never re-derived on the client: the view is the only thing
 * that decides which state a point is in.
 */
export interface PointHorizon {
  state: HorizonState;
  /**
   * The horizon the guard and every risk figure use, in hours: the shortest
   * full-buffer span for `measured`, capacity x interval for `configured`,
   * null otherwise.
   */
  hours: number | null;
  /**
   * The span the station reports today, in hours, when its buffer is full
   * now. Null when it is not. Display only - the guard never reads it.
   */
  currentHours: number | null;
  /** The station's reported record count at the last check, or null. */
  stationCount: number | null;
  /**
   * The capacity the horizon was judged against: bas_points.capacity when
   * entered, else the station's assumed capacity. `capacitySource` says which.
   */
  capacity: number | null;
  capacitySource: CapacitySource;
  /** The interval an `estimated` (or `configured`) horizon multiplied by, in seconds. */
  intervalS: number | null;
  intervalSource: HorizonIntervalSource;
}

export interface CollectionHealthTotals {
  /** Active points. Inactive ones are excluded everywhere on this screen. */
  activePoints: number;
  /** Every reading row, matching the Grafana "Total readings" panel. */
  totalReadings: number;
  /** Active points with no `point_role`. A backlog, not an error. */
  unclassifiedPoints: number;
  /** Active points at risk of data loss, by AT_RISK_ROLL_RISKS. */
  pointsAtRisk: number;
  /**
   * Active points whose history size cannot be worked out
   * (`roll_horizon_unknown`). Shown beside `pointsAtRisk` in the muted style
   * and never added to it (2026-11-20).
   */
  pointsHistoryUnknown: number;
  /** The composition of `pointsAtRisk`, so a total of 3 is never ambiguous. */
  riskCounts: Record<RollRisk, number>;
  /**
   * Active points whose history stopped, or is empty, at the station
   * (STOPPED_ROLL_RISKS, 2026-12-07). NOT in `pointsAtRisk`: the station
   * answers for them and has nothing newer. `CollectionHealth.stopped` names
   * each one.
   */
  pointsStoppedAtStation: number;
  /**
   * Active points hidden from the browsing screens (B8.3). They are INSIDE
   * `activePoints`, inside `pointsAtRisk` and inside every completeness
   * count: hiding is a screen preference and changes nothing about
   * collection. This is how many rows the per-point table is not drawing.
   */
  hiddenPoints: number;
  /**
   * How many of `pointsAtRisk` are hidden. Non-zero is what the screen must
   * say out loud. Counted over the same `points` list with the same
   * `isAtRisk`, so it can never disagree with `pointsAtRisk` - it did once.
   */
  hiddenPointsAtRisk: number;
  /**
   * Points the collector turned off because the station stopped reporting
   * them (`inactive_reason = 'no_longer_reported'`). NOT in `pointsAtRisk`:
   * nothing is lagging a horizon, the history is gone from the station. And
   * not silent either - `CollectionHealth.vanished` names each one. Before
   * this existed a point vanishing REMOVED it from every figure on the
   * screen, so a deleted trend made the dashboard look better. The four
   * deliberate reasons are not counted anywhere here; we chose those.
   */
  pointsNoLongerReported: number;
  /**
   * Active points whose value has stopped changing past the threshold for
   * their kind of measurement (lib/modules/bas/plausibility.ts). "Looks
   * stuck, go and look" - never a confirmed fault. Counted over EVERY active
   * point in scope, hidden or not, and never subtracted from any other
   * figure: a flagged point is still collected, still complete, still at
   * whatever roll risk it is at.
   */
  pointsFlat: number;
  /** Active points whose last check said the station holds records we do not. */
  pointsIncomplete: number;
  /** Every completeness state's count, so the tile can say which. */
  completenessCounts: Record<Completeness, number>;
  /**
   * Minutes since the newest reading in the whole database.
   *
   * `null` when there are no readings at all. That is deliberately not `0`: zero
   * minutes ago is the healthiest possible answer and "we have never collected
   * anything" is close to the worst, and they must not render the same.
   */
  minutesSinceNewestReading: number | null;
}

/**
 * One project's health, for its Projects card. `null` on the card when the
 * project has no active point - see `DashboardProject.health`.
 *
 * The SAME shape `basFigure` (lib/home/bas-figure.ts) reads from the
 * Collection Health totals, so the card's health line is worded by the same
 * function as the Home tile: "No points at risk" or "N points at risk", over
 * the age of the newest reading. `pointsAtRisk` is `atRiskCount(riskCounts)`
 * by the one list in AT_RISK_ROLL_RISKS, scoped to the project, and
 * tests/bas-at-risk-predicate.test.ts holds it to Collection Health filtered
 * to the same project.
 */
export interface DashboardProjectHealth {
  activePoints: number;
  pointsAtRisk: number;
  /** `roll_horizon_unknown` points: the card's muted line, never in `pointsAtRisk`. */
  pointsHistoryUnknown: number;
  riskCounts: Record<RollRisk, number>;
  /** Minutes since the project's newest reading; `null` when it has none. */
  minutesSinceNewestReading: number | null;
}

export interface DashboardProject {
  projectId: string;
  name: string;
  orgName: string;
  /** Buildings in the project, counted without reference to points or readings. */
  buildings: number;
  /** JACEs registered under those buildings, active or not. */
  stations: number;
  /**
   * `null` when the project has no active point: no stations yet, or stations
   * that have not discovered a point. The card then shows its counts and no
   * health line at all, because "No points at risk" over zero points is a
   * claim about nothing dressed as a verdict.
   */
  health: DashboardProjectHealth | null;
}

export interface BasDashboard {
  observedAt: string;
  /** One per project the viewer may see, in org-then-name order. Never hardcoded. */
  projects: DashboardProject[];
  /**
   * `count(*)` of the same projects with no joins at all - the guard the
   * Points list carries (`stationsAccountedFor`). The card query joins
   * buildings and the health view to build each card; if a join ever drops or
   * doubles a project, `projects.length` and this disagree and the screen
   * says so in red rather than quietly showing fewer cards than there are
   * projects.
   */
  projectsInDatabase: number;
}

/**
 * A Projects card as a BAS user who is NOT a module admin is sent it
 * (2026-12-07). The narrower response, decided on the server.
 *
 * Collection Health became the module admins' screen that day, and a card's
 * at-risk figure is Collection Health's, scoped to the project. So a
 * non-admin's card is the project's name, its two counts and ONE fact about
 * collection: how old the newest reading is - the thing anybody looking at
 * the data needs, and can see for themselves is wrong when it says "13 d".
 *
 * NO `health` KEY, AND NOTHING THAT COUNTS A RISK STATE: no `pointsAtRisk`,
 * no `riskCounts`, no `pointsHistoryUnknown`, no `activePoints`. The page
 * cannot hide what the response does not carry, and that is the point - a
 * figure sent and not drawn is still in the browser. `narrowDashboard`
 * (service.ts) builds this field by field, never by spreading the full card.
 */
export interface NarrowDashboardProject {
  projectId: string;
  name: string;
  orgName: string;
  buildings: number;
  stations: number;
  /**
   * `null` exactly when the admin's card has no health line: the project has
   * no active point, so there is nothing whose reading could be new or old.
   * Otherwise the minutes since the project's newest reading, `null` inside
   * when it holds none yet - said as "No readings yet", never as zero.
   */
  newestReading: { minutesAgo: number | null } | null;
}

export interface NarrowBasDashboard {
  observedAt: string;
  projects: NarrowDashboardProject[];
  /** The same joinless guard as `BasDashboard.projectsInDatabase`. */
  projectsInDatabase: number;
}

/** What the Projects route answers: the full cards to a module admin, the narrow ones to everyone else. */
export type DashboardPayload = BasDashboard | NarrowBasDashboard;
export type DashboardCard = DashboardProject | NarrowDashboardProject;

export interface PointHealthRow {
  pointId: string;
  pointName: string;
  siteName: string;
  /** `null` for an unclassified point. */
  pointRole: string | null;
  unit: string | null;
  risk: RollRisk;
  /** ISO 8601 UTC, or `null` when the point has never been collected. */
  lastReadingAt: string | null;
  /** The age of the newest record, in minutes. How long ago the point last recorded. */
  minutesAgo: number | null;
  /**
   * How long the collector has been behind for this point, in minutes
   * (2026-12-09; the view's `seconds_behind`). NOT `minutesAgo`: when the last
   * check found the station's newest record already held, the collector was
   * up to date at that check and this counts from it - so a change-of-value
   * history that has not changed for five hours is 300 minutes ago and about
   * 15 minutes behind. The headroom badge counts down from this, as the
   * view's `at_risk` does. `null` when the point has never been collected.
   */
  minutesBehind: number | null;
  /**
   * Hours, or `null` when no horizon is known - i.e. the risk state. Measured
   * from the station's own span when its buffer is full, else configured from
   * capacity x interval; `horizonSource` says which.
   */
  rollHorizonHours: number | null;
  horizonSource: HorizonSource;
  /**
   * The same horizon with its state and the numbers the screen shows beside
   * it. `horizon.hours` equals `rollHorizonHours`; the two older fields stay
   * because the headroom badge and the oracle script read them.
   */
  horizon: PointHorizon;
  completeness: Completeness;
  /** The station's reported record count at the last check, or `null`. */
  stationCount: number | null;
  /** Rows we hold inside the station's span at the last check, or `null`. */
  heldCount: number | null;
  /**
   * bas_points.is_visible (B8.3). The service returns every active point and
   * the SCREEN leaves hidden ones out of its table, so that the tiles, the
   * completeness card and the headroom badge - all computed over this list
   * or over the same rows - cannot lose a point a person hid.
   */
  visible: boolean;
}

/**
 * A point the collector turned off because the station stopped reporting its
 * history. Listed by name with when a record last arrived, because "1 point
 * vanished" sends somebody to a query and "Occupied, last record 12 Aug"
 * sends them to Workbench.
 */
export interface VanishedPoint {
  pointId: string;
  pointName: string;
  siteName: string;
  stationName: string;
  /** ISO 8601 UTC, or `null` when no record was ever collected from it. */
  lastReadingAt: string | null;
}

/**
 * A collected point whose history stopped, or is empty, at the station
 * (2026-12-07). Listed by name under "N points stopped at the station",
 * because the fix - restart the trend, or delete the history - is on the
 * station and needs the name.
 */
export interface StoppedPoint {
  pointId: string;
  pointName: string;
  siteName: string;
  stationName: string;
  /** `stopped`: it has readings and they ended. `empty`: it never had one. */
  kind: "stopped" | "empty";
  /** ISO 8601 UTC of its newest reading; `null` for an empty history. */
  since: string | null;
}

/**
 * The `stage` of the entry the collector's discovery step leaves in
 * `bas_ingest_runs.errors` (phb-bas collector/sync.py, DISCOVERY_STAGE). With
 * no `error` key beside it, the entry is a note of what the pass did.
 */
export const COLLECTOR_DISCOVERY_STAGE = "discovery";

export interface IngestRunRow {
  runId: string;
  startedAt: string;
  finishedAt: string | null;
  status: "running" | "ok" | "partial" | "failed";
  pointsSucceeded: number;
  pointsAttempted: number;
  recordsWritten: number;
  collectorHost: string | null;
  /**
   * How many errors the run recorded. The payloads themselves stay in the row.
   * A discovery note (noteCount) is not one of them.
   */
  errorCount: number;
  /**
   * How many NOTES the run carries (2026-12-09): entries of
   * `bas_ingest_runs.errors` that say what the collector did, not what went
   * wrong. Since the collector update of 2026-12-04 a pass that registers a
   * new history, re-activates one or marks one no longer reported writes one
   * entry with `"stage": "discovery"` into that column - the column is the
   * only place a pass can leave itself a memory without a schema change. The
   * collector gives such an entry an `error` key only when something did go
   * wrong (the listing was refused, the step stopped partway), and that is
   * the test here too: stage `discovery` with no `error` is a note. Counted
   * apart so a healthy run does not read "1 error" in red.
   */
  noteCount: number;
  /**
   * The station the run was for (2026-11-20: a via-parent station has runs of
   * its own), or null for a pass refused before it reached any station.
   */
  stationName: string | null;
}

/** One bar of the "records written per collector run" chart. */
export interface RunRecordPoint {
  /** Epoch milliseconds. The chart's x axis is real time, not run number. */
  startedAtMs: number;
  recordsWritten: number;
}

/**
 * The longest interval between two consecutive collector runs in the window.
 *
 * This exists because a bar chart and a list of runs both make an outage look
 * like fewer rows rather than like damage. Compared against `rollHorizonHours`,
 * a gap longer than the horizon means the station overwrote records while nobody
 * was reading, and they are gone - which is the single condition this screen is
 * for.
 */
export interface RunGap {
  fromAt: string;
  toAt: string;
  hours: number;
  /** Shortest horizon among active points, in hours. `null` if none is known. */
  rollHorizonHours: number | null;
  /** `true` only when the horizon is known AND the gap is longer than it. */
  exceedsRollHorizon: boolean;
}

export interface DataGapRow {
  gapId: string;
  pointName: string;
  siteName: string;
  gapStart: string;
  gapEnd: string;
  /**
   * When the gap was RECORDED, which is not when it happened.
   *
   * A gap is discovered after the fact - `gap_start` can be weeks before anyone
   * noticed - so this is the only field that can answer "is this new to me
   * since I last looked". Home dates its "since you last signed in" list from
   * here; dating it from `gapStart` would hide a gap recorded this morning
   * about a silence last month, which is exactly the one worth surfacing.
   */
  detectedAt: string;
  hoursLost: number;
  cause: string;
  notes: string | null;
}

/** One entry in the building filter. */
export interface SiteOption {
  siteId: string;
  name: string;
  orgName: string;
}

export interface ProjectOption {
  projectId: string;
  name: string;
  orgName: string;
}

export interface StationOption {
  stationId: string;
  /** display_name falling back to the Niagara name, as the pickers show it. */
  name: string;
  siteName: string;
  /**
   * Tree order (2026-11-20). The list arrives ordered by orderStationTree:
   * each station, then the stations whose history it imports. `depth` is the
   * indent; `parentName` the station above it in this list, or null.
   */
  parentStationId: string | null;
  /** connection_mode = 'via_parent': read through its parent, never connected to. */
  viaParent: boolean;
  depth: number;
  parentName: string | null;
  /**
   * This station's OWN newest collector run - a via-parent station has run
   * rows of its own since the collector reads it through its parent. Null
   * when the collector has never recorded one for it.
   */
  lastPass: { status: string; at: string } | null;
}

/**
 * What the four controls currently select, and what that means (B7.6).
 *
 * `label` is the selection in words - "Liberty Center -> North Building" - and
 * it is on the payload rather than composed in the component so the scope line,
 * the per-tile qualifiers and the outside-this-filter warning cannot describe
 * the same selection three slightly different ways.
 */
export interface BasScope {
  filtered: boolean;
  label: string | null;
}

/**
 * The same figures WITHOUT the filter, and the reason this exists.
 *
 * With a filter active every tile counts only the filtered set. That is right,
 * and it is also how somebody reads "0 points at risk" in one building and
 * concludes nothing anywhere is at risk. Three outages have already destroyed
 * about 117 hours per point and one of them went unnoticed for eight days.
 *
 * `null` when nothing is filtered, because then it would be the same numbers
 * twice. Scoped to the employee's entitlement, so "outside this filter" never
 * means "outside your permissions".
 */
export interface UnfilteredTotals {
  activePoints: number;
  pointsAtRisk: number;
  /** Same rule as `pointsAtRisk`: a vanished point outside the filter is still said. */
  pointsNoLongerReported: number;
  /** Same rule again: a stuck value outside the filter is still said. */
  pointsFlat: number;
}

export interface CollectionHealth {
  /**
   * Days of history the run list, the run chart and the run-gap calculation
   * cover. The tiles, the per-point table and the recorded gaps are statements
   * about the present and are not windowed - see `getCollectionHealth`.
   */
  windowDays: number;

  /**
   * Every site this employee may look at, whatever they are currently looking
   * at. It is the building filter's option list, so it must never be narrowed
   * by the current selection - a dropdown that dropped its other options once
   * you picked one could not be used to pick again.
   */
  sites: SiteOption[];

  /**
   * The other two levels of the cascade (B7.6). Each list is narrowed by the
   * level above it - buildings by the chosen project, JACEs by both - which is
   * what stops somebody selecting a building that is not in the project they
   * picked and getting a blank screen with nothing saying why.
   */
  projects: ProjectOption[];
  stations: StationOption[];

  /** `null` is "All", which is the default at every level. */
  selectedSiteId: string | null;
  /** Resolved here so the screen never has to look it up in `sites`. */
  selectedSiteName: string | null;
  selectedProjectId: string | null;
  selectedProjectName: string | null;
  selectedStationId: string | null;
  selectedStationName: string | null;

  scope: BasScope;
  unfiltered: UnfilteredTotals | null;
  /** The server's `now()`, shared by every figure in this payload. */
  observedAt: string;
  totals: CollectionHealthTotals;
  points: PointHealthRow[];
  /**
   * Every point in scope the station no longer reports. Always present, and
   * an empty list is a claim the screen makes out loud - see VanishedCard.
   */
  vanished: VanishedPoint[];
  /**
   * Every collected point in scope whose history stopped, or is empty, at
   * the station (2026-12-07). Hidden automatically, so absent from the
   * per-point table; named here.
   */
  stopped: StoppedPoint[];
  /**
   * The value-plausibility check (2026-09-28): which points in scope were
   * judged, which were not and why, and every point whose value has stopped
   * changing, by name. Always present; an empty `flat` list is a claim the
   * card makes out loud, like `vanished`.
   */
  plausibility: PlausibilitySummary;
  runs: IngestRunRow[];

  /**
   * When the newest collector run started, ignoring the window entirely.
   *
   * The whole point of it is the case where `runs` is empty. A short window over
   * a collector that stopped three days ago produces an empty run list, and an
   * empty list reads as "nothing to report" when it means the opposite. This is
   * what lets the empty state say *when* it last ran instead.
   *
   * `null` means it has genuinely never run against this database.
   *
   * Scoped like the run list, with one difference (2026-11-19): under a
   * filter it counts only runs attributed to a station in the selection.
   * A run with no station - a pass refused before it reached any - is
   * estate-wide and is listed under every filter, but it is not "the most
   * recent run" of any one building. Counting it as one made a project whose
   * station had never been collected read "The most recent one was 18
   * September": a refused pass from the office PC's first weeks, copied into
   * Azure by the migration, standing in for a run that did not exist.
   */
  newestRunAt: string | null;

  /**
   * Is the collector completing passes at all? NEVER narrowed by the filter.
   * See CollectorPass and the banner it drives.
   */
  collectorPass: CollectorPass;

  runRecords: RunRecordPoint[];
  longestRunGap: RunGap | null;
  dataGaps: DataGapRow[];
}

/**
 * How often the collector runs a pass: POLL_INTERVAL_S=900 in the collector
 * host's .env (phb-bas). Not configurable from here, so not read from
 * anywhere - if the collector's cadence changes, this changes with it.
 */
export const COLLECTOR_POLL_INTERVAL_MINUTES = 15;

/**
 * Missed passes before Collection Health says the collector has stopped
 * completing them. Two: one late pass is a slow station or a reboot; two is a
 * pattern, and at 30 minutes it is still far inside the shortest roll horizon
 * a station has shown, so the banner arrives while nothing is lost yet.
 */
export const COLLECTOR_SILENCE_POLLS = 2;

/**
 * The collector's ROLL_SAFETY_FACTOR (phb-bas, collector/config.py, default
 * 4): the history a point must hold, in polls, before one missed run can
 * lose records. A horizon under this many polls is `short_horizon` in
 * bas_v_collection_health (2026-11-20), whose SQL carries the product as a
 * literal; tests/bas-views.test.ts holds the two to each other.
 */
export const ROLL_SAFETY_FACTOR = 4;
/** Four 15-minute polls: 3,600 s. Below it a horizon is short. */
export const SHORT_HORIZON_S = COLLECTOR_POLL_INTERVAL_MINUTES * 60 * ROLL_SAFETY_FACTOR;

/**
 * The facts behind the collector-silence banner (2026-11-19).
 *
 * From 6 to 19 November 2026 every collector pass died partway through on a
 * refused database write. Readings kept arriving for the points ahead of the
 * failing one, so "minutes since newest reading" stayed green, the run rows
 * the passes opened sat at `running`, and nothing on this screen said the
 * collector had not finished a pass in thirteen days. A finished pass is the
 * one thing a dying collector cannot fake.
 *
 * Read across everything the viewer is entitled to and NEVER narrowed by the
 * project, building or JACE filter: the collector is one process for every
 * building, and a banner that vanished when somebody filtered to a building
 * whose last run happened to be recent would be the filter-hides-the-outage
 * trap in a new place.
 */
export interface CollectorPass {
  /** finished_at of the newest run whose status is ok or partial. */
  lastCompletedAt: string | null;
  /** Minutes from that to observedAt, by the database's clock. */
  minutesSinceCompleted: number | null;
  /**
   * Active stations the collector collects: those it connects to directly,
   * and since 2026-11-20 those it reads through a parent (via_parent with a
   * parent chosen). Zero means there is nothing for it to collect, and the
   * banner says nothing.
   */
  collectableStations: number;
}

// ---------------------------------------------------------------- B4

/** One entry in the point picker. */
export interface PointOption {
  pointId: string;
  /**
   * The person's label when there is one (B8.4), else `display_name` falling
   * back to the Niagara history name as the view does. See pointDisplayName.
   */
  pointName: string;
  pointRole: string | null;
  unit: string | null;
  siteName: string;
  /**
   * Which value column this point's readings live in, and so which axis the
   * chart draws. From `bas_points.data_type`; for the selected point refined
   * from the readings when the type is `unknown`. See lib/modules/bas/value-kind.ts.
   */
  valueKind: ValueKind;
  /**
   * A boolean point's two state words - what `true` and `false` are shown as
   * on the axis, in the tooltip and on the Latest tile. `null` for every other
   * kind.
   */
  states: BooleanStates | null;
  /**
   * The station and the equipment the point is on (2026-11-20). The picker
   * groups the Point list by equipment and offers the equipment as a
   * multi-select with its type; a line's legend names the station when the
   * chart's lines come from more than one.
   */
  stationId: string;
  stationName: string;
  equipmentId: string | null;
  equipmentName: string | null;
  /** The equipment's type as the vocabulary names it ("VAV Box"), or its key; null with no type or no equipment. */
  equipmentType: string | null;
}

/**
 * One sample on the trend chart.
 *
 * `value` is `null` for two different reasons and the chart treats them the
 * same way on purpose - it cannot draw a line through either:
 *
 *  1. A row exists with no populated value column. The station logged an entry
 *     and had nothing to put in it: a sensor fault. It is a RECORD.
 *  2. A synthetic break inserted where consecutive rows are further apart than
 *     the point's collection interval allows. There is NO record.
 *
 * `isBreak` says which. The distinction is the whole of docs/08's *A null
 * reading is not a missing reading*, and it is carried in the payload rather
 * than re-derived in the browser so that the tiles and the chart cannot drift
 * apart about it.
 */
export interface TrendPoint {
  tsMs: number;
  /**
   * The reading itself when the trend is raw; the bucket's AVERAGE when it has
   * been downsampled (see `TrendSampling`).
   *
   * A BOOLEAN point's reading travels as 1 (true) or 0 (false), so one series
   * shape serves every kind and the break and bucket logic need no second
   * copy. A bucketed boolean's `value` is then the share of readings that were
   * true, and its `min`/`max` are 0 and 1 when the state changed inside the
   * bucket. The chart turns the number back into the state word
   * (`PointOption.states`); nothing else reads it as a quantity.
   */
  value: number | null;
  /** `true` only for a synthetic break. A real null-valued row is `false`. */
  isBreak: boolean;
  /**
   * Downsampled buckets only: the lowest and highest reading inside the bucket,
   * and how many readings it holds. These are what keep a spike visible when
   * the average is flat - a zone that hit -40 for fifteen minutes inside a
   * six-hour bucket moves the average by a degree and the minimum by a hundred.
   * Absent on a raw sample.
   */
  min?: number | null;
  max?: number | null;
  readings?: number;
}

/**
 * How the trend was thinned, if it was. Rendered on the chart, never hidden.
 *
 * `raw` is every reading in the range. `bucketed` is one point per bucket,
 * carrying average, min and max, because the range held more readings than the
 * chart can carry without hanging - see `MAX_RAW_TREND_POINTS` in
 * lib/modules/bas/range.ts for the measurement that set the line.
 */
export type TrendSampling =
  | { kind: "raw"; readings: number }
  | {
      kind: "bucketed";
      /** Bucket width in seconds. */
      bucketSeconds: number;
      /** "hour", "6 hours", "day" - for the notice on the chart. */
      bucketLabel: string;
      /** How many buckets held at least one reading. */
      buckets: number;
      /** The readings that went into them. */
      readings: number;
      /** The raw cap that was exceeded, so the notice can say why. */
      maxRaw: number;
    };

/**
 * The time range the trend and the tiles were measured over.
 *
 * `from` is inclusive and `to` exclusive, both ISO instants. For a custom
 * range they are midnight at the start of `fromDate` and midnight at the end
 * of `toDate` IN THE BUILDING'S TIME ZONE, resolved by PostgreSQL against
 * `bas_sites.timezone`, so a day that changes the clocks is 23 or 25 hours
 * long here rather than 24. For a preset they are `now() - days` and `now()`.
 */
export interface TrendRange {
  kind: "preset" | "custom";
  /** Preset only. */
  days: number | null;
  from: string;
  to: string;
  /** Custom only: the calendar dates exactly as asked for, `YYYY-MM-DD`. */
  fromDate: string | null;
  toDate: string | null;
  /** The IANA zone the dates were resolved in. `null` when no point is selected. */
  timezone: string | null;
}

/**
 * What the calendar picker is allowed to offer, derived from the readings the
 * viewer may see rather than from a constant. `years` is every calendar year,
 * in the building's zone, between the earliest and latest reading held -
 * there is no 2023 button when nothing was recorded in 2023.
 */
export interface TrendCalendar {
  timezone: string;
  /** Today's date in `timezone`. The latest date the picker accepts. */
  today: string;
  earliestDate: string | null;
  latestDate: string | null;
  years: number[];
}

/**
 * The first and last reading held for the selected point, over ALL time.
 *
 * Not limited to the range - that is the point of it. A range that starts
 * before `earliestAt` is drawn from `earliestAt` with a notice saying data
 * begins there, so a flat start is not read as the equipment being off; a
 * range with no readings at all names these two instants instead of drawing
 * an empty chart.
 */
export interface PointExtent {
  earliestAt: string | null;
  latestAt: string | null;
}

/**
 * A stretch of time with no readings at all, derived from the readings
 * themselves rather than from `bas_data_gaps`.
 *
 * Both are shown, and they answer different questions. This one is "the chart
 * has nothing to draw here". `DataGapRow` is "somebody recorded that we know we
 * missed this, and why". A gap can appear here without being recorded, which is
 * exactly the case worth seeing.
 */
export interface TrendGap {
  fromMs: number;
  toMs: number;
  hours: number;
  /** Nothing has arrived since `fromMs`: the break runs to the end of the range and is still open. */
  ongoing?: boolean;
}

export interface PointStats {
  /** Rows in the window, including any with no populated value column. */
  readings: number;
  /** Of those rows, how many carried no value. NOT the same as a missing row. */
  nullRecords: number;
  /**
   * Distinct non-null numeric values in the window.
   *
   * The stuck-sensor signal, and deliberately NOT standard deviation. A
   * threshold on sigma is unit-dependent and untunable across buildings - it
   * missed a sensor frozen at 64.5 with sigma 0.08. A live sensor sampling the
   * physical world produces many distinct values; a dead one produces a handful,
   * and that holds whatever the units are. docs/08, *Point Explorer*.
   */
  distinctValues: number;
  /** Most recent non-null value in the window, and when. */
  latest: number | null;
  latestAt: string | null;
  average: number | null;
  minimum: number | null;
  maximum: number | null;
}

export interface PointExplorer {
  /**
   * The preset window in days. Kept for the preset buttons and for callers
   * that predate custom ranges; `range` is the authority on what the figures
   * cover, and for a custom range this is the default rather than a fact.
   */
  windowDays: number;
  range: TrendRange;
  calendar: TrendCalendar | null;
  observedAt: string;

  sites: SiteOption[];
  /** The other two levels of the cascade (B7.6). They narrow the POINT list. */
  projects: ProjectOption[];
  stations: StationOption[];
  selectedProjectId: string | null;
  selectedProjectName: string | null;
  selectedStationId: string | null;
  selectedStationName: string | null;
  scope: BasScope;
  selectedSiteId: string | null;
  selectedSiteName: string | null;

  /** Every point the picker offers, scoped by the building filter. */
  points: PointOption[];
  /** `null` when there is no point to show - an empty database, or none active. */
  selectedPoint: PointOption | null;

  /**
   * The point's configured seconds between records, from `bas_points`.
   * `null` when capacity has not been filled in from Workbench. Used to decide
   * what counts as a break in the trend.
   */
  collectionIntervalS: number | null;

  /**
   * The selected station's clock offset from the collector host, seconds, as
   * last measured, and when. Positive means the station is ahead. Shown
   * beside a custom range because every reading from that station is stamped
   * that far off, so a range boundary will not line up exactly with it. Not
   * compensated for anywhere - see runbook.md, *A BAS station's clock is wrong*.
   */
  stationClockOffsetS: number | null;
  stationClockMeasuredAt: string | null;

  stats: PointStats;
  pointExtent: PointExtent;
  trend: TrendPoint[];
  /**
   * The breaks drawn as bands on the chart: `breaks.breaks`, by the
   * definition in interval.ts. Kept under its old name because the chart
   * and its tests read it.
   */
  trendGaps: TrendGap[];
  /**
   * Whether `trend` is every reading or one point per bucket. Said out loud on
   * the chart: a silently thinned chart is a chart that lies about spikes.
   */
  sampling: TrendSampling;
  dataGaps: DataGapRow[];

  /**
   * How often this point is expected to report, and where that came from
   * (2026-11-20): Workbench's interval, else the spacing measured over the
   * range, else the scheduler's stored measurement, else none. Decides what a
   * break is. lib/modules/bas/interval.ts.
   */
  expectedInterval: ExpectedInterval;
  /** Every break in the range by that rule: the count, the longest, the share missing, the list. */
  breaks: BreaksSummary;
  /**
   * The point's history horizon from bas_v_collection_health - the same row
   * Collection Health shows - for the Data health tile. Null when no point is
   * selected.
   */
  history: PointHistory | null;
  /**
   * The lowest or highest reading in the range is outside what the point's
   * kind of quantity can physically read (the reports' Data Health table).
   * Null when it is inside, or when the role and unit have no range.
   */
  outOfRange: OutOfRange | null;
  /**
   * The other lines on the chart (2026-11-20, multi-line), in the order asked
   * for: up to five beside the point, from any building the viewer may see.
   * The point itself is the first line and is everything above.
   */
  comparisons: PointComparison[];
  /** Why a line asked for is not drawn - unavailable, or needing a third axis. One sentence each. */
  comparisonNotes: string[];
  /**
   * The point asked for is a dead copy the platform hid (2026-11-23): no
   * point is loaded, and the screen says what it reads and links to the
   * live one. Null otherwise - a point a person hid is still refused with
   * HIDDEN_POINT_MESSAGE.
   */
  hiddenDuplicate: HiddenDuplicateNote | null;
}

/** "Hidden automatically: reads a constant 0; the live reading is <link>." */
export interface HiddenDuplicateNote {
  pointId: string;
  pointName: string;
  stationName: string;
  unit: string | null;
  /** The value it reads, as stored text (`0`, `70.5`, `false`); null if it has no readings in the window. */
  value: string | null;
  /** True when every reading in the window is that value; false when 99% or more is. */
  constant: boolean;
  /** Share of its readings that are `value`, 0-1. */
  share: number | null;
  live: DuplicateOfPoint & { siteId: string };
}

/** One point's history horizon, as the Data health tile shows it. */
export interface PointHistory {
  risk: RollRisk;
  horizon: PointHorizon;
}

export interface OutOfRange {
  /** "a room or return air temperature" */
  label: string;
  min: number;
  max: number;
  lowest: number | null;
  highest: number | null;
}

/**
 * Another line on the chart (2026-11-20): a point over the same range, loaded
 * through the same function as the first. It shares the left axis only with
 * the same quantity - the same recorded unit, or the same two state words -
 * and is on the right axis otherwise; a line that would need a third axis is
 * not drawn (lib/modules/bas/chart-lines.ts).
 */
export interface PointComparison {
  point: PointOption;
  trend: TrendPoint[];
  sampling: TrendSampling;
  stats: Pick<PointStats, "readings" | "average" | "minimum" | "maximum" | "latest" | "latestAt">;
  expectedInterval: ExpectedInterval;
  /** Which axis it is drawn against. `left` is the first point's. */
  axis: AxisSide;
}

// ------------------------------------------------- the readings table (B4)

/**
 * One stored reading, as stored.
 *
 * All three value columns travel, not the one the point's kind says it uses,
 * because the table exists to show what the database holds: a `real` point
 * with a stray `value_bool` row is a collector defect, and a payload that had
 * already chosen a column would hide it. `ts` is text rather than a Date so
 * the six fractional digits PostgreSQL stores survive the trip - a JavaScript
 * Date keeps three - and the CSV and the table print the same instant.
 */
export interface ReadingRow {
  /** ISO 8601, UTC, microseconds: `2026-09-11T14:05:03.412000Z`. */
  ts: string;
  valueNum: number | null;
  valueBool: boolean | null;
  valueStr: string | null;
  /** Always null on the current extraction path. See `BasReading.status`. */
  status: string | null;
}

/**
 * One page of a point's readings over the chart's range, newest first.
 *
 * RAW, always. Nothing here passes through `MAX_RAW_TREND_POINTS` or the
 * bucket ladder; `total` is `count(*)` over the range and `rows` is a LIMIT /
 * OFFSET slice of it in SQL. A table that showed the chart's averaged series
 * would be a second drawing of the same guess, and the table exists to check
 * the drawing.
 */
export interface PointReadingsPage {
  point: PointOption;
  /** The station the point is read from, for the CSV's identifiers. */
  stationId: string;
  stationName: string;
  niagaraHistoryName: string;
  /** The IANA zone timestamps are shown in - the building's, as on the chart. */
  timezone: string;
  /** The instants asked for, `from` inclusive and `to` exclusive, as given. */
  from: string;
  to: string;
  /** Readings in the range, over every page. */
  total: number;
  /** The page served. The one asked for, clamped to the last page. */
  page: number;
  pageSize: number;
  pages: number;
  rows: ReadingRow[];
}

// ---------------------------------------------------------------------------
// Settings (B7.2) - the read-only hierarchy.
// ---------------------------------------------------------------------------

/**
 * How a station's history reaches us, as the Settings tree reports it.
 *
 * `unconfigured` is not a value in the database. It is the pair
 * `connection_mode = 'via_parent'` with no `parent_station_id` - a station that
 * says its history arrives through another station, and does not say which. The
 * add_bas_projects migration deliberately allows that row rather than
 * CHECK-ing it away, because it is what a JACE linked in Workbench and not yet
 * labelled here actually looks like.
 */
export type StationReach = "direct" | "via_parent" | "unconfigured";

/**
 * What is known about a stored Niagara login - and it is deliberately not much.
 *
 * The username, that a password exists, and when it was last set. NEVER the
 * password and never the ciphertext: no API returns either, and
 * tests/bas-credentials.test.ts walks every settings route to prove it.
 *
 * `passwordSet` is always true when this object is present. It is a literal
 * rather than a boolean because the alternative - a credential row with no
 * password - is not a state that can exist, and a `false` here would invite a
 * caller to handle one.
 */
export interface SettingsCredential {
  username: string;
  passwordSet: true;
  passwordUpdatedAt: string;
}

/**
 * Whether the station is actually collecting, derived from what the collector
 * already wrote.
 *
 * THIS IS WHY THERE IS NO "TEST CONNECTION" BUTTON. Such a button would open a
 * socket from wherever the platform is running, which works on a laptop on the
 * building network and breaks permanently the moment this moves to Azure -
 * Azure cannot reach the building network, and Tridium's own guidance is that a
 * station is never internet-exposed. Only the collector can talk to a JACE.
 *
 * These three facts come from bas_ingest_runs and bas_sync_checkpoints, so they
 * are true from anywhere, including from Azure, and they answer the question
 * the button was for: is data arriving.
 */
export interface StationActivity {
  /** When a collector run last touched this station, whatever the outcome. */
  lastRunAt: string | null;
  /** That run's status: ok, partial, failed, running. */
  lastRunStatus: string | null;
  /** Newest record timestamp across this station's points. The real answer. */
  newestRecordAt: string | null;
  /**
   * Whether ANY collector run against this station has ever succeeded.
   *
   * The one fact that separates two stations that both have no login stored.
   * One was registered this afternoon and is waiting for somebody to find the
   * password - a backlog item, amber, the same category as an unclassified
   * point. The other was collecting last week and cannot be today - a fault,
   * red. Whether a credential row ever existed is not recorded anywhere and
   * does not need to be; the ingest history answers the question that
   * matters. See `describeLogin` in app/(modules)/bas/health-client.ts.
   */
  everCollected: boolean;
}

export interface SettingsStation {
  stationId: string;
  /** An active point with an occupancy role is trended on this station (Reports, Phase 2). */
  hasOccupancyPoint: boolean;
  /** Exactly as Niagara spells it. Never normalised - it is in every oBIX URL. */
  niagaraStationName: string;
  /** What a person calls it. Null means nobody has, and the UI shows the Niagara name. */
  displayName: string | null;
  reach: StationReach;
  /** Only meaningful when reach is 'direct'. Stored verbatim, trailing slash and all. */
  baseUrl: string | null;
  /** The station importing this one's history, when reach is 'via_parent'. */
  parentStationName: string | null;
  parentStationId: string | null;
  /**
   * SHA-256 of the station's TLS certificate, or null.
   *
   * Returned in full, unlike anything to do with the credential. A certificate
   * fingerprint is public by construction - anyone who can reach the station
   * can compute it - and its whole purpose is to be compared against.
   */
  tlsSha256: string | null;
  isActive: boolean;
  activePoints: number;
  totalPoints: number;
  /**
   * Collected points whose role and equipment the automatic assignment pass
   * wrote (assignment_source 'auto', 2026-11-19).
   */
  autoAssigned: number;
  /** Collected points with no role: pointNeedsDecision, counted in SQL. */
  needDecision: number;
  /**
   * Collected points the platform hid as dead copies of a live point on
   * another station of the building (hidden_reason 'duplicate_copy',
   * 2026-11-23). Not the points a person hid.
   */
  hiddenDuplicates: number;
  /**
   * Collected points the platform hid because their history stopped, or is
   * empty, at the station (hidden_reason 'stopped_at_station' /
   * 'empty_at_station', 2026-12-07). Not the points a person hid.
   */
  hiddenStopped: number;
  /**
   * Pairs of points the renamed-history rule proposes on this station
   * (2026-12-02, lib/modules/bas/renamed-points.ts): one no longer reported,
   * one first seen after it with the same name or the same equipment and
   * role. "N points look renamed" opens the list; nothing merges without a
   * person.
   */
  renamedPairs: number;
  /**
   * The history capacity assumed for this station's points whose own
   * capacity is not entered (2026-11-20). 500, Niagara's default, unless a
   * person changed it here.
   */
  assumedCapacity: number;
  /** Collected points whose history size cannot be worked out (roll_horizon_unknown). */
  historyUnknown: number;
  lastSeenAt: string | null;
  /** True when this station has a credential row. Never the credential itself. */
  hasCredential: boolean;
  credential: SettingsCredential | null;
  activity: StationActivity;
}

/** Who decided a point's role and equipment (bas_points.assignment_source). Null: nobody yet. */
export type AssignmentSource = "auto" | "manual";

export function isAssignmentSource(value: string | null): value is AssignmentSource {
  return value === "auto" || value === "manual";
}

/**
 * Who last decided a point's visibility (2026-11-23): 'auto' the duplicate
 * step, 'manual' a person, null nobody (shown by default). Same two words as
 * AssignmentSource, a separate column: a person who set a role has not
 * thereby decided whether the point is shown.
 */
export type HiddenSource = AssignmentSource;

/** The live point a hidden copy reads (2026-11-23). */
export interface DuplicateOfPoint {
  pointId: string;
  /** Its decoded Niagara name: what the station calls it. */
  name: string;
  stationId: string;
  stationName: string;
}

/**
 * A point waiting for a person (2026-11-19): collected, and no role -
 * whoever touched it last. The automatic pass has done what the names allow,
 * and a role-less point is judged by nothing but whether it reports. A
 * deliberate "no role" is the vocabulary's own `unclassified` ("reviewed, not
 * mappable"), which is a role; clearing a role means "nobody has looked".
 * The SQL counts on Settings -> General and in the report's Point Inventory
 * use the same predicate: `is_active AND point_role IS NULL`.
 */
export function pointNeedsDecision(point: { collected: boolean; pointRole: string | null }): boolean {
  return point.collected && point.pointRole === null;
}

/** What one station's automatic assignment did (lib/modules/bas/auto-assign.ts). */
export type StationAssignmentOutcome =
  /** No collected point that a person has not classified is missing a half. */
  | "nothing_to_assign"
  /** There were candidates, and nothing high-confidence to write for them. */
  | "no_change"
  | "assigned";

export interface StationAssignment {
  stationId: string;
  stationName: string;
  outcome: StationAssignmentOutcome;
  /** Collected points not set by a person and missing a half, before the pass. */
  candidates: number;
  /** Points with at least one half written. */
  pointsAssigned: number;
  roleAssigned: number;
  equipmentAttached: number;
  /** Names of the equipment created, as written. */
  equipmentCreated: string[];
  /** Collected points on the station with no role, after the pass. */
  needDecision: number;
  /**
   * The duplicate-copy step (2026-11-23): dead copies it hid, and former
   * copies it showed again because they vary. From the scheduler, the points
   * ON this station; from "Run assignment now", everything the press changed,
   * which for a via-parent station is its parent's copies of its points.
   */
  duplicatesHidden: number;
  duplicatesShown: number;
  /**
   * The stopped-at-the-station step (2026-12-07): points on this station it
   * hid because their history stopped or is empty at the station, and points
   * it showed again because a new reading arrived.
   */
  stoppedHidden: number;
  stoppedShown: number;
}

/** One weekday's occupied hours, HH:MM in the building's zone (Reports, Phase 2). */
export interface OccupancyDay {
  weekday: number;
  start: string;
  end: string;
}

export interface SettingsBuilding {
  siteId: string;
  name: string;
  timezone: string;
  address: string | null;
  /** The manual occupied hours, the report engine's fallback when no occupancy point is trended. */
  occupancy: OccupancyDay[];
  stations: SettingsStation[];
}

export interface SettingsProject {
  projectId: string;
  name: string;
  orgName: string;
  buildings: SettingsBuilding[];
}

export interface SettingsOrg {
  orgId: string;
  name: string;
}

export interface BasSettingsTree {
  /**
   * Organisations a project can be created under. One row today.
   *
   * Carried in the tree so the create-project form has something to bind to
   * without a second round trip. Orgs are NOT managed on this screen - there is
   * no form for them, and a deployment with none disables project creation
   * rather than inventing one.
   */
  orgs: SettingsOrg[];

  projects: SettingsProject[];

  /**
   * Stations the hierarchy does not account for.
   *
   * Empty today and structurally so: `bas_stations.site_id` and
   * `bas_sites.project_id` are both NOT NULL, so every station has a building
   * and every building has a project. The bucket exists anyway because the
   * requirement is that a station collecting data is never invisible here, and
   * that has to be a property of the code rather than of a constraint someone
   * may relax later. `stationsAccountedFor` is what proves it.
   */
  unassignedStations: SettingsStation[];

  /**
   * Every station row in the database, counted independently of the tree.
   *
   * The screen compares this with what it rendered. If they ever disagree the
   * banner says so, because a tree that quietly drops a station is exactly the
   * silent gap this module keeps finding weeks late.
   */
  /**
   * Station accounting, and the reason it has three numbers instead of two.
   *
   * B7.2 shipped `{ rendered, inDatabase }` and turned the screen red when they
   * disagreed, to catch a bad join silently dropping stations. B7.6 adds
   * filtering, which hides stations ON PURPOSE - so a naive version of that
   * check fires every time somebody types in the search box, and a false alarm
   * is how people learn to ignore a real one.
   *
   *   rendered   - stations the assembled tree actually contains
   *   matched    - stations matching the active filters, counted by a SEPARATE
   *                query that does not go through the tree's joins or its
   *                assembly in TypeScript
   *   inDatabase - every station in scope, ignoring filters entirely
   *
   * RED is `rendered !== matched`, and only that. It still means what it always
   * meant: the tree produced fewer stations than the database says match, which
   * nobody asked for.
   *
   * `matched < inDatabase` is ordinary text - "showing 4 of 37" - because that
   * is a filter doing its job.
   *
   * `matched` is a separate query on purpose. Deriving it from the same rows
   * the tree was built from would make the check tautological, and the whole
   * point is an independent second opinion.
   */
  stationsAccountedFor: {
    rendered: number;
    matched: number;
    inDatabase: number;
    /** Whether any filter narrowed the result. Drives text, never colour. */
    filtered: boolean;
  };

  /**
   * Whether BAS_CREDENTIAL_KEY is configured on this server.
   *
   * Read lazily. A missing key disables credential management and NOTHING else
   * - the tree, the projects, the buildings and the station forms all still
   * work. The screen says so rather than failing a save with an error nobody
   * can act on from a browser.
   */
  credentialStorage: { available: boolean; message: string | null };

  /**
   * Every station, flat, for the parent picker. Includes stations in other
   * buildings: a central station commonly imports history for JACEs across a
   * whole property, which is the arrangement D12 assumes.
   */
  allStations: Array<{
    stationId: string;
    niagaraStationName: string;
    siteName: string;
  }>;
}


/**
 * How a station's collection state is bucketed for filtering (B7.6).
 *
 * The thresholds are the same ones `describeActivity` colours by, and they are
 * shared rather than restated: a filter that disagreed with the badge beside it
 * would be worse than no filter.
 *
 *   collecting - a record within COLLECTING_WITHIN_HOURS
 *   stale      - has records, but older than that
 *   never      - no record has ever arrived for any of its points
 */
export type StationState = "collecting" | "stale" | "never";

/**
 * How a station is reached, as the Settings filter offers it.
 *
 * `unconfigured` is split out of `via_parent` deliberately (B7.6). In the data
 * it IS via_parent - the pair is connection_mode = 'via_parent' with no
 * parent_station_id - but as a filter the two mean completely different things.
 * "Via parent" is a category; "discovered, unassigned" is a WORK QUEUE, the
 * stations nobody has finished configuring, and at scale that is the one people
 * reach for. Burying it inside a category nobody needs to filter by would hide
 * the only actionable list of the three.
 */
export type StationModeFilter = "direct" | "via_parent" | "unconfigured";
export type CredentialFilter = "set" | "unset";

/** Newest record inside this many hours counts as collecting. */
export const COLLECTING_WITHIN_HOURS = 2;

export interface BasSettingsFilters {
  /**
   * Free text over project name, building name, station display name, Niagara
   * station name and base URL.
   *
   * base_url is in there because somebody will paste "196.1.1" to find a
   * station by its address, which is how the one station anybody can name is
   * actually identified in conversation.
   */
  q: string;
  mode: StationModeFilter | null;
  state: StationState | null;
  credential: CredentialFilter | null;
}

export const NO_SETTINGS_FILTERS: BasSettingsFilters = {
  q: "",
  mode: null,
  state: null,
  credential: null,
};

export function settingsFiltersActive(f: BasSettingsFilters): boolean {
  return (
    f.q.trim().length > 0 ||
    f.mode !== null ||
    f.state !== null ||
    f.credential !== null
  );
}


/**
 * Whether the station count is a genuine problem, or a filter doing its job.
 *
 * A pure function, and separate from the component, because it is the rule
 * B7.6 most needed to get right and a rule that can only be checked by
 * rendering a screen is a rule nobody checks.
 *
 * `alarm` is `rendered !== matched` and NOTHING else. Both numbers are counted
 * after the same filter, one by assembling the tree and one by a separate
 * query, so a disagreement means the assembly lost stations nobody asked it to
 * lose. Comparing against `inDatabase` instead is the bug this exists to
 * prevent: it would fire on every keystroke in the search box.
 *
 * At the current schema a genuine mismatch is unreachable - every join the tree
 * walks is backed by a NOT NULL foreign key - so this is defence against a
 * future change that relaxes one, and it is checked at this level because it
 * cannot be provoked through the database.
 */
export interface StationCounts {
  rendered: number;
  matched: number;
  inDatabase: number;
  filtered: boolean;
}

export function settingsCountState(counts: StationCounts): {
  alarm: boolean;
  hiding: boolean;
} {
  return {
    alarm: counts.rendered !== counts.matched,
    hiding: counts.filtered && counts.matched !== counts.inDatabase,
  };
}

// ---------------------------------------------------------------------------
// Points (B8.2) - the level below Station in the Settings tree. Read-only.
// ---------------------------------------------------------------------------

/**
 * One point as the Settings Points list shows it.
 *
 * THE TRAP, named here because this is where a reader meets both columns:
 * `niagaraDisplayName` is bas_points.display_name, which is what NIAGARA calls
 * the history. bas_stations.display_name means the opposite - a person's name
 * for the station - and SettingsStation.displayName is that one. A person's
 * name for a POINT is `label`. Read the column comments the B8.1 migration
 * added before touching either.
 */
export interface SettingsPoint {
  pointId: string;
  /**
   * What a person typed (B8.4). Null on every real row until somebody types
   * one, so the fallback in `pointDisplayName` is the normal path. Wins on
   * the browsing screens when present; edited on the Points list; never
   * written by the collector.
   */
  label: string | null;
  /** The oBIX key, verbatim, $-hex escapes and all. Never editable, by anyone. */
  niagaraHistoryName: string;
  /** What the STATION calls it - bas_points.display_name. Refreshed by every discover. */
  niagaraDisplayName: string | null;
  /**
   * bas_points.point_role. Editable since B8.5, through the role picker or a
   * bulk assignment. NOT cosmetic: the setpoint and command/status pairings,
   * the unclassified count and the Analyze catalogue all read it, so a wrong
   * role is judged by the wrong rule. NULL means nobody has looked.
   */
  pointRole: string | null;
  /** The vocabulary's wording for the role, when the point has one. */
  roleName: string | null;
  /** bas_points.equipment_id, for the picker. Editable since B8.5. */
  equipmentId: string | null;
  equipmentName: string | null;
  unit: string | null;
  /**
   * What a name pattern would classify this point as (B8.5), or null when no
   * pattern is confident. Never applied by READING it. Since 2026-11-19 the
   * automatic assignment pass (lib/modules/bas/auto-assign.ts) applies a HIGH
   * one to a point no person has set; a medium one is a sentence on the row
   * until a person clicks it. `Temp1`-`Temp3` on the lab station carry null
   * here, so nothing ever applies anything to them. Only the missing half is
   * suggested - a point that already has a role gets no role suggestion. See
   * lib/modules/bas/suggestions.ts.
   */
  suggestion: PointSuggestion | null;
  /**
   * is_active: whether the collector FETCHES this point. Off is permanent in
   * effect. Why it is off is `inactiveReason`, when somebody recorded one.
   */
  collected: boolean;
  /**
   * Why, when `collected` is false. Null means not recorded, and the screen
   * says exactly that rather than guessing. Always null when collected is
   * true - the database refuses otherwise.
   */
  inactiveReason: InactiveReason | null;
  /** From bas_sync_checkpoints. Null when the collector has never passed this point. */
  completeness: Completeness | null;
  /**
   * The roll horizon as bas_v_collection_health states it, in the same three
   * distinct states Collection Health shows. A point on a station attached to
   * no building has no view row and reads unknown.
   */
  horizon: PointHorizon;
  /**
   * roll_risk from the same view row (2026-11-20), null with no row. The
   * Projects card's "history size unknown" link lands on this list filtered
   * to `roll_horizon_unknown`, the card's own predicate.
   */
  rollRisk: RollRisk | null;
  lastRecordAt: string | null;
  /** is_visible. Editable since B8.3, and NEVER filtered on here. */
  visible: boolean;
  /**
   * Whether the value is still changing, judged the same way Collection
   * Health judges it (lib/modules/bas/plausibility.ts). A point that is not
   * checked says why - "role not set", "setpoint" - rather than reading as
   * fine.
   */
  plausibility: PointPlausibility;
  /**
   * Who decided the role and equipment (2026-11-19): 'auto' the assignment
   * pass, 'manual' a person, null nobody yet. The pass never writes a
   * 'manual' point.
   */
  assignmentSource: AssignmentSource | null;
  /** pointNeedsDecision: collected and no role. */
  needsDecision: boolean;
  /**
   * Who last decided `visible` (2026-11-23): 'auto' the duplicate step,
   * 'manual' a person, null nobody. Unhide on the list makes it 'manual'.
   */
  hiddenSource: HiddenSource | null;
  /**
   * Why the platform has it hidden, while it does: a dead copy, or a history
   * that stopped or is empty at the station (2026-12-07). Else null.
   */
  hiddenReason: "duplicate_copy" | "stopped_at_station" | "empty_at_station" | null;
  /** ISO 8601 UTC of the newest reading a stopped point was hidden on; else null. */
  stoppedSince: string | null;
  /** The live point it is a copy of, while hiddenReason says so. */
  duplicateOf: DuplicateOfPoint | null;
}

/**
 * Point accounting, two numbers.
 *
 *   rendered    - rows the list query returned
 *   inDatabase  - bas_points WHERE station_id = ?, counted with no joins at all
 *
 * The list walks LEFT JOINs to equipment, role and checkpoint. If one of them
 * is ever made inner, or a future join drops a row, the two disagree and the
 * screen says so. Two numbers rather than the stations' three because the
 * SERVICE never filters this list - B8.3 made `visible` editable here and
 * deliberately kept hidden points ON this list, so there is no `matched` to
 * carry. B8.4's search narrows the rows in the browser, after the service
 * has returned all of them, and the table says "N of M match" beside these
 * two numbers rather than inside them. The day the service itself filters,
 * add `matched` the way B7.6 did, or the alarm fires on every search.
 */
export interface PointCounts {
  rendered: number;
  inDatabase: number;
}

export interface StationPointsList {
  stationId: string;
  /**
   * The station's building, or null for a discovered-but-unassigned station.
   * Equipment lives on a building (B8.5), so a null here means the equipment
   * picker has nothing to offer and says why.
   */
  siteId: string | null;
  points: SettingsPoint[];
  pointsAccountedFor: PointCounts;
  /**
   * The units the station's point names imply, for "Create N pieces of
   * equipment from name prefixes" (2026-11-19). Each row holds only points
   * that are collected and have no equipment; a station attached to no
   * building gets none, because equipment lives on a building. Computed on
   * the read, written by nothing until a person confirms the preview.
   * Optional in the type so a list built by hand in a test can leave it out;
   * the service always sends it.
   */
  equipmentFromNames?: NamePrefixGroup[];
}

// ---------------------------------------------------------------------------
// Roles and equipment (B8.5)
// ---------------------------------------------------------------------------

/** One row of bas_point_roles, as the picker needs it. */
export interface PointRoleOption {
  pointRole: string;
  displayName: string;
  description: string;
  measurement: string | null;
  typicalUnit: string | null;
  isSetpoint: boolean;
  isCommand: boolean;
  isStatus: boolean;
  setpointFor: string | null;
  statusOf: string | null;
}

export interface EquipmentTypeOption {
  equipType: string;
  displayName: string;
  category: string;
}

/** The two static vocabularies, fetched once per Points list. */
export interface BasVocabularies {
  roles: PointRoleOption[];
  equipmentTypes: EquipmentTypeOption[];
}

export type RoleGroupKey = "measurement" | "setpoint" | "command" | "status" | "reviewed";

export interface RoleGroup {
  key: RoleGroupKey;
  label: string;
  roles: PointRoleOption[];
}

/**
 * The vocabulary's own escape hatch: a role that MEANS "a person looked and
 * could not map it". Distinct from NULL, which means nobody has looked. It is
 * offered in the picker, in its own group, because that is what the vocabulary
 * says it is for - but it is a role like any other to the database, so a point
 * carrying it leaves the "unclassified" count (which is `point_role IS NULL`).
 */
export const REVIEWED_UNMAPPABLE_ROLE = "unclassified";

/**
 * The 91 roles in four groups a person can scan, from the flags the
 * vocabulary already carries. Measurements are what is left when a role is
 * not a setpoint, a command or a status. Within a group, by display name.
 *
 * A role that is both a command and a status (none today) would land in the
 * first group that claims it, in the order below; the test asserts every role
 * lands in exactly one group.
 */
export function groupRoles(roles: readonly PointRoleOption[]): RoleGroup[] {
  const groups: RoleGroup[] = [
    { key: "measurement", label: "Measurements", roles: [] },
    { key: "setpoint", label: "Setpoints", roles: [] },
    { key: "command", label: "Commands", roles: [] },
    { key: "status", label: "Statuses and modes", roles: [] },
    { key: "reviewed", label: "Reviewed, not mappable", roles: [] },
  ];
  const by = (key: RoleGroupKey) => groups.find((g) => g.key === key)!;
  for (const role of roles) {
    if (role.pointRole === REVIEWED_UNMAPPABLE_ROLE) by("reviewed").roles.push(role);
    else if (role.isSetpoint) by("setpoint").roles.push(role);
    else if (role.isCommand) by("command").roles.push(role);
    else if (role.isStatus) by("status").roles.push(role);
    else by("measurement").roles.push(role);
  }
  for (const group of groups) {
    group.roles.sort((a, b) => a.displayName.localeCompare(b.displayName));
  }
  return groups.filter((g) => g.roles.length > 0);
}

/** One row of bas_equipment, with its type and parent named. */
export interface SettingsEquipment {
  equipmentId: string;
  siteId: string;
  name: string;
  equipType: string | null;
  equipTypeName: string | null;
  parentEquipmentId: string | null;
  parentName: string | null;
  notes: string | null;
  /** Points attached, over every station. What a delete is refused on. */
  pointCount: number;
}

export interface BuildingEquipmentList {
  siteId: string;
  equipment: SettingsEquipment[];
  /** Same guard as the Points list: a joinless count against the joined rows. */
  equipmentAccountedFor: PointCounts;
}

/**
 * What a bulk classification did. All-or-nothing: if any point in the
 * selection could not be changed, nothing was and the request failed, so
 * these numbers only ever describe a selection that was applied in full.
 * `unchanged` is points that already held every value sent - not a failure,
 * not an audit row.
 */
export interface BulkClassifyResult {
  points: number;
  roleChanged: number;
  equipmentChanged: number;
  unchanged: number;
}

/**
 * What "Create N pieces of equipment from name prefixes" did (2026-11-19).
 * `pointsUnchanged`: points that had equipment by the time the transaction
 * ran, and were left as they were.
 */
export interface EquipmentFromNamesResult {
  created: number;
  matched: number;
  pointsAttached: number;
  pointsUnchanged: number;
}

/** What "Apply all high-confidence suggestions" did (2026-11-19). */
export interface ApplySuggestionsResult extends BulkClassifyResult {
  equipmentCreated: number;
}

/**
 * What a name pattern proposes for one point (B8.5). Either half may be null
 * when the point already has that half, or the pattern only speaks to one.
 * `equipmentId` is set when equipment of that name already exists on the
 * building; null with a name means accepting it creates the equipment first.
 */
/**
 * How sure a suggestion is (2026-11-19). `high`: eligible for "Apply all
 * high-confidence suggestions". `medium`: shown on its row, applied by that
 * row's button only. There is no `low` - a guess is no suggestion at all.
 */
export type SuggestionLevel = "high" | "medium";

export interface PointSuggestion {
  role: string | null;
  roleName: string | null;
  equipmentName: string | null;
  equipmentId: string | null;
  /** The type the equipment would be created with. */
  equipType: string | null;
  /** The pattern that fired, for the tooltip and the audit row. */
  pattern: string;
  /** What "confident" means for this pattern, in one sentence. */
  confidence: string;
  level: SuggestionLevel;
}

/** RED is the list holding fewer points than the database says the station has. */
export function pointsCountState(counts: PointCounts): { alarm: boolean } {
  return { alarm: counts.rendered !== counts.inDatabase };
}

/** The three names a point has, in the order a screen prefers them. */
export interface PointNames {
  /** What a person typed. NULL until somebody does - which today is every row. */
  label: string | null;
  /** What Niagara reports (bas_points.display_name). NULL when the station sent none. */
  niagaraDisplayName: string | null;
  /** The oBIX key. Never NULL, never editable. */
  niagaraHistoryName: string;
}

/**
 * The name a person sees for a point (B8.4), in ONE place.
 *
 *   1. label                 - what a person typed
 *   2. niagaraDisplayName    - what Niagara reports, refreshed by discover
 *   3. niagaraHistoryName    - the oBIX key, which always exists
 *
 * The SQL twin is `COALESCE(p.label, <view>.point_name)` in
 * lib/modules/bas/service.ts, where the views already hold steps 2 and 3
 * as `point_name`; this function is for anything that has the row in hand
 * (the Points list's checkbox label, the audit sentence's fallback). The two
 * must agree, and tests/bas-point-label.test.ts drives both from one fixture.
 *
 * THE FALLBACK IS THE NORMAL PATH. Every real point has label NULL today, so
 * a mistake in step 2 or 3 blanks every name on every screen while a test
 * that seeds a label passes. Test it with label NULL first.
 */
export function pointDisplayName(point: PointNames): string {
  return point.label ?? point.niagaraDisplayName ?? point.niagaraHistoryName;
}

/**
 * Whether a point matches a search term, by ANY of its three names (B8.4).
 *
 * Somebody will paste a history name straight out of Workbench, or type
 * `VAV$2d8`, and it has to find the point even though the screen says "Zone
 * Temp 104-105". Case-insensitive substring on each name; `$` is a literal
 * because it is in every escaped history name. A blank term matches
 * everything, so an empty search box is not a filter.
 */
export function pointMatchesSearch(point: PointNames, term: string): boolean {
  const needle = term.trim().toLowerCase();
  if (needle.length === 0) return true;
  return [point.label, point.niagaraDisplayName, point.niagaraHistoryName].some(
    (name) => name !== null && name.toLowerCase().includes(needle),
  );
}


/**
 * What the screen must say when a filter is hiding a problem (B7.6).
 *
 * A pure function, and separate from the component for the same reason
 * `settingsCountState` is: this is the rule the phase most needed to get right,
 * and a rule that can only be checked by rendering a screen is a rule nobody
 * checks.
 *
 * The danger is not that the tiles are wrong. They are right - they count the
 * filtered set, which is what was asked for. The danger is somebody filtering
 * to one building, reading "0 at risk", and concluding nothing anywhere is at
 * risk. One of this project's three outages sat unnoticed in the database for
 * eight days.
 *
 * So: whenever the unfiltered estate has more at-risk points than the filtered
 * view does, the screen says so. Including - especially - when the filtered
 * number is zero, which is the case that reads as all-clear.
 */
export function describeHiddenRisk(health: {
  totals: { pointsAtRisk: number; hiddenPointsAtRisk: number };
  unfiltered: UnfilteredTotals | null;
  scope: BasScope;
}): string | null {
  // Two ways a problem leaves the screen, one sentence each, same shape. A
  // filter (B7.6) removes it from the tiles AND the table; hiding (B8.3)
  // removes it from the table only. Both can be true at once.
  const sentences = [describeFilteredRisk(health), describeHiddenPointRisk(health)].filter(
    (sentence): sentence is string => sentence !== null,
  );
  return sentences.length === 0 ? null : sentences.join(" ");
}

function describeFilteredRisk(health: {
  totals: { pointsAtRisk: number };
  unfiltered: UnfilteredTotals | null;
  scope: BasScope;
}): string | null {
  const { unfiltered, scope } = health;
  if (unfiltered === null || !scope.filtered) return null;

  const hidden = unfiltered.pointsAtRisk - health.totals.pointsAtRisk;
  if (hidden <= 0) return null;

  const where = scope.label === null ? "this filter" : scope.label;

  return health.totals.pointsAtRisk === 0
    ? `No points are at risk in ${where}, but ${hidden} ${
        hidden === 1 ? "is" : "are"
      } at risk elsewhere. Clear the filter to see ${
        hidden === 1 ? "it" : "them"
      }.`
    : `${hidden} more ${
        hidden === 1 ? "point is" : "points are"
      } at risk outside ${where}.`;
}

/**
 * The same rule for a point somebody HID (B8.3). The tiles still count it -
 * hiding changes nothing about collection - but the table under them does not
 * draw it, so "1 at risk" over a table with no at-risk row reads as a screen
 * that has lost count, and "0 at risk listed" would read as all-clear. The
 * zero case is spelled out for the same reason it is in the filter sentence.
 */
function describeHiddenPointRisk(health: {
  totals: { pointsAtRisk: number; hiddenPointsAtRisk: number };
}): string | null {
  const hidden = health.totals.hiddenPointsAtRisk;
  // Nothing at all when the hidden points are not at risk - not "0 hidden
  // points are at risk". Hidden points that are fine are not a warning.
  if (hidden <= 0) return null;

  // The service counts both from one list with one predicate, so the hidden
  // share can never exceed the total. If it ever does, the two have grown a
  // second definition again, and a sentence built on a negative "listed"
  // would read as prose over a broken number - say so instead.
  if (hidden > health.totals.pointsAtRisk) {
    return (
      `The at-risk figures disagree: ${hidden} hidden ${hidden === 1 ? "point is" : "points are"} ` +
      `counted at risk but the total is ${health.totals.pointsAtRisk}. This is a defect in the ` +
      `screen, not in collection - report it.`
    );
  }

  const listed = health.totals.pointsAtRisk - hidden;

  return listed === 0
    ? `No points at risk are listed in the table below, but ${hidden} hidden ${
        hidden === 1 ? "point is" : "points are"
      } at risk. Hidden points are still collected and still counted above; show ${
        hidden === 1 ? "it" : "them"
      } again under Settings → Points.`
    : `${hidden} more ${
        hidden === 1 ? "point is" : "points are"
      } at risk but hidden from the table below.`;
}

/**
 * The suffix every tile carries while a filter is active.
 *
 * "0 at risk" and "0 at risk in Liberty Center" are different claims, and only
 * one of them is true. Empty string when nothing is filtered, so the unfiltered
 * screen reads exactly as it did before.
 */
export function scopeSuffix(scope: BasScope): string {
  return scope.filtered && scope.label !== null ? ` in ${scope.label}` : "";
}
