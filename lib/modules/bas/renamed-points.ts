import { EQUIPMENT_ROLE_EXCLUDED, unitsAgree } from "./duplicate-copies";
import { decodeNiagaraName } from "./suggestions";
import { COLLECTOR_POLL_INTERVAL_MINUTES } from "./types";

/**
 * Renamed histories: the rules, and only the rules (2026-12-02).
 *
 * WHAT HAPPENS ON THE STATION. Renaming a history in Workbench gives it a new
 * history name, and the collector keys a point by (station, history name)
 * (phb-bas `collector/db.py`, `upsert_point`). So the next `discover` registers
 * the new name as a NEW point, marks the old one `no_longer_reported`, and one
 * sensor is two point rows with a split trend. The office's ten VAV zone
 * temperatures went that way on 6 November 2026 (`VAV$2d1$20130$2d132_
 * ZoneTemperature` became `VAV_1_ZoneTemperature`, and nine more), and Unit
 * Status on or about 25 October (docs/fixtures/office-renamed-points.txt).
 *
 * THIS FILE PROPOSES PAIRS. It never merges anything: a person confirms every
 * merge from the station's row in Settings (lib/modules/bas/point-merge.ts does the
 * merge), and nothing proposes on a schedule. It reads no database.
 *
 * A PAIR is two points on ONE station:
 *
 *   - the OLD half is no longer reported - `is_active = false` with
 *     `inactive_reason = 'no_longer_reported'`, the collector's own word for a
 *     name the station stopped reporting - and holds at least one reading;
 *   - the NEW half is collected (`is_active`), holds at least one reading
 *     (until the collector has read it once, where its readings start - and
 *     so the gap - is not known), and was FIRST SEEN after the old half's
 *     last reading: it came into existence after the old one stopped. A
 *     point that was on the station all along is not a rename of one that
 *     stopped beside it. "After" allows for the station's clock
 *     (RENAME_CLOCK_TOLERANCE_MS, below): the two times are read off
 *     different clocks;
 *   - their data types do not disagree (the same, or one side `unknown`),
 *     and their units do not disagree (`unitsAgree`, the duplicate-copy rule);
 *   - and they MATCH, one of two ways:
 *       name            - the same name once Niagara's escapes are decoded,
 *                         case and every separator ignored and a leading zero
 *                         in a number dropped: `Unit$20Status` and
 *                         `UnitStatus`, `AHU_07_Oa_Temp` and `AHU_7_Oa_Temp`;
 *       equipment_role  - the same equipment and the same role, both set,
 *                         and not a role a unit legitimately carries more
 *                         than once (EQUIPMENT_ROLE_EXCLUDED, shared with the
 *                         dead-copy rule). The office VAVs pair this way: the
 *                         new names say `VAV_1` where the old said
 *                         `VAV-1 130-132`, and both points sit on VAV-1 as
 *                         zone_temp.
 *     A pair matched both ways is the strongest.
 *   - and nobody has said they are not the same point ("Not the same point"
 *     on the list, remembered in the OLD point's `tags`, RENAME_NOT_SAME_TAG).
 *
 * ONE PARTNER PER POINT, never a guess. An old point takes its candidates of
 * the strongest kind; if that is more than one, it is ambiguous and proposes
 * nothing. A new point claimed by several old points goes to the strongest
 * claim, then to the old point that stopped last (the immediate predecessor
 * of a history renamed twice); a tie proposes nothing. Two unrelated points
 * on one VAV are never a pair - different roles, different names.
 *
 * WHAT IS NOT A RENAME. CEI_AHU_7 holds `AHU_07_Oa_Temp`, 500 readings that
 * stop on 5 January 2026, beside a live `AHU_7_Oa_Temp`. Same name by the key
 * below - but the station still reports both, so neither is
 * no_longer_reported, and nothing is proposed: that is a full history that
 * stopped recording (Niagara's `stop` full policy), not a rename.
 */

/** The collector's reason for a name the station stopped reporting (phb-bas `collector/reasons.py`). */
export const NO_LONGER_REPORTED = "no_longer_reported";

/**
 * The key in an OLD point's `tags` that lists the new points a person said it
 * is not ("Not the same point"): `[{ pointId, name, at }]`. In `tags` because
 * the column exists, is JSON and is written by nothing else - the collector's
 * discover never touches it - so remembering a decision costs no migration.
 */
export const RENAME_NOT_SAME_TAG = "renameNotSameAs";

/**
 * The key in the SURVIVING point's `tags` that records each merge, oldest
 * first: `[{ previousName, lastReadingAt, newName, newPointId,
 * firstReadingAt, mergedAt }]` - the name it had, its last reading under
 * that name, the name it took, the id of the point merged into it, that
 * point's first reading, and when. The person-readable sentence is in
 * `notes`; this is the same fact in a shape code can read, and what tells a
 * second Merge of the same pair that it already happened.
 */
export const RENAME_HISTORY_TAG = "renamedFrom";

export type RenameMatch = "name_and_equipment_role" | "name" | "equipment_role";

const MATCH_RANK: Readonly<Record<RenameMatch, number>> = {
  name_and_equipment_role: 0,
  name: 1,
  equipment_role: 2,
};

/** One point as the rule reads it. */
export interface RenamePoint {
  pointId: string;
  stationId: string;
  /** bas_points.niagara_history_name, as stored (oBIX-escaped). */
  niagaraHistoryName: string;
  isActive: boolean;
  inactiveReason: string | null;
  equipmentId: string | null;
  role: string | null;
  unit: string | null;
  dataType: string;
  /** bas_points.first_seen_at: when the collector registered the point. */
  firstSeenAt: Date;
  /** The newest reading held. Needed for an old half only; null when it holds none. */
  lastReadingAt: Date | null;
  /** Whether it holds any reading at all. Needed for a new half. */
  hasReadings: boolean;
  /** Point ids a person said this point is not, from its tags (RENAME_NOT_SAME_TAG). */
  notSameAs: readonly string[];
}

/** A proposed pair. */
export interface RenamePair {
  stationId: string;
  oldPointId: string;
  newPointId: string;
  match: RenameMatch;
}

/**
 * The name key: Niagara's escapes decoded (`$20` a space, `$2d` a hyphen),
 * split on anything that is not a letter or a digit, a leading zero dropped
 * from every number, upper case, joined. `VAV$2d1$20130$2d132_ZoneTemperature`
 * is `VAV1130132ZONETEMPERATURE`; `AHU_07_Oa_Temp` and `AHU_7_Oa_Temp` are both
 * `AHU7OATEMP`. Only a LEADING zero goes, per token and before joining, so
 * a zero inside a number stays: `AHU_007` is `AHU_7`, and `AHU_70` is not.
 */
export function renameKey(historyName: string): string {
  return decodeNiagaraName(historyName)
    .split(/[^A-Za-z0-9]+/)
    .filter((token) => token.length > 0)
    .map((token) => token.toUpperCase().replace(/(^|[^0-9])0+(?=[0-9])/g, "$1"))
    .join("");
}

/** The same declared type, or one side not declared. A boolean is never a rename of a number. */
export function dataTypesAgree(a: string, b: string): boolean {
  return a === b || a === "unknown" || b === "unknown";
}

/** The old half of a pair: no longer reported by the station, and holding readings. */
export function isRenameOld(p: RenamePoint): boolean {
  return !p.isActive && p.inactiveReason === NO_LONGER_REPORTED && p.lastReadingAt !== null;
}

/** How two points match, or null. Says nothing about which is old or when. */
export function matchOf(oldPoint: RenamePoint, newPoint: RenamePoint): RenameMatch | null {
  const oldKey = renameKey(oldPoint.niagaraHistoryName);
  const byName = oldKey.length > 0 && oldKey === renameKey(newPoint.niagaraHistoryName);
  const byEquipmentRole =
    oldPoint.equipmentId !== null &&
    oldPoint.role !== null &&
    oldPoint.equipmentId === newPoint.equipmentId &&
    oldPoint.role === newPoint.role &&
    !EQUIPMENT_ROLE_EXCLUDED.includes(oldPoint.role);
  if (byName && byEquipmentRole) return "name_and_equipment_role";
  if (byName) return "name";
  if (byEquipmentRole) return "equipment_role";
  return null;
}

/**
 * How far BEFORE the old point's last reading the new point may have been
 * first seen and still count as "after it": two collector passes, 30 minutes
 * (2026-12-09).
 *
 * WHY ANY. The two times are not on one clock. `first_seen_at` is stamped by
 * the DATABASE when a collector pass registers the name; a reading's time is
 * stamped by the STATION. Until 2026-12-04 nobody could tell: a renamed
 * history waited days for a hand-run `discover`, so the new point was first
 * seen days after the old one's last record. Since then every pass lists the
 * station, and the new name is registered within one pass of the rename -
 * minutes. On a station whose clock runs ahead of true time by more than
 * those minutes, the old point's last reading is stamped LATER than the
 * moment the new point was first seen, and the strict comparison this
 * replaced refused the pair for good. The office JACE measured 22 minutes
 * ahead in September 2026 (runbook.md, *A BAS station's clock is wrong*).
 *
 * WHY TWO PASSES. The collection interval is the only unit the rule can
 * reason in: in true time the new name is first seen between zero and one
 * pass after the rename, so the gap between the two stamps is "up to one
 * pass, minus the station's clock lead". Two passes:
 *   - covers a clock up to half an hour ahead, the office's measured 22
 *     minutes included, wherever in the pass the rename fell;
 *   - and still refuses what the rule exists to refuse. A point the
 *     collector first saw MORE than two passes before the old one's last
 *     reading was collected beside it, pass after pass, while both recorded:
 *     that is a point that was on the station all along, not a rename.
 * It is also the time the collector itself takes to be sure: it marks the
 * old name no longer reported on the third listing without it, two passes
 * after the first, so no pair can be proposed sooner than this anyway.
 *
 * A station whose clock is more than 30 minutes ahead still hides the pair;
 * the runbook says to fix the clock. A clock that runs BEHIND only makes the
 * new point look later, which the rule always allowed.
 */
export const RENAME_CLOCK_TOLERANCE_MS = 2 * COLLECTOR_POLL_INTERVAL_MINUTES * 60_000;

/** Whether `newPoint` could be `oldPoint` under a new name: everything but the one-partner rule. */
export function couldBeRenamed(oldPoint: RenamePoint, newPoint: RenamePoint): RenameMatch | null {
  if (oldPoint.pointId === newPoint.pointId) return null;
  if (oldPoint.stationId !== newPoint.stationId) return null;
  if (!isRenameOld(oldPoint) || !newPoint.isActive || !newPoint.hasReadings) return null;
  // First seen after the old point's last reading, give or take the station's clock.
  if (newPoint.firstSeenAt.getTime() < oldPoint.lastReadingAt!.getTime() - RENAME_CLOCK_TOLERANCE_MS) return null;
  if (!dataTypesAgree(oldPoint.dataType, newPoint.dataType)) return null;
  if (!unitsAgree(oldPoint.unit, newPoint.unit)) return null;
  if (oldPoint.notSameAs.includes(newPoint.pointId)) return null;
  return matchOf(oldPoint, newPoint);
}

const byId = (x: string, y: string) => {
  const dx = BigInt(x);
  const dy = BigInt(y);
  return dx < dy ? -1 : dx > dy ? 1 : 0;
};

/**
 * Every pair to propose among the given points (any number of stations).
 * Deterministic: by station, then the old point's id.
 */
export function findRenamePairs(points: readonly RenamePoint[]): RenamePair[] {
  const byStation = new Map<string, RenamePoint[]>();
  for (const p of points) byStation.set(p.stationId, [...(byStation.get(p.stationId) ?? []), p]);

  const pairs: RenamePair[] = [];
  for (const [stationId, stationPoints] of byStation) {
    const olds = stationPoints.filter(isRenameOld);
    if (olds.length === 0) continue;
    const news = stationPoints.filter((p) => p.isActive);

    // Each old point's strongest candidates; more than one is ambiguous.
    const claims: Array<{ old: RenamePoint; newPointId: string; match: RenameMatch }> = [];
    for (const old of olds) {
      const candidates = news
        .map((n) => ({ n, match: couldBeRenamed(old, n) }))
        .filter((c): c is { n: RenamePoint; match: RenameMatch } => c.match !== null);
      if (candidates.length === 0) continue;
      const best = Math.min(...candidates.map((c) => MATCH_RANK[c.match]));
      const top = candidates.filter((c) => MATCH_RANK[c.match] === best);
      if (top.length !== 1) continue;
      claims.push({ old, newPointId: top[0]!.n.pointId, match: top[0]!.match });
    }

    // A new point claimed more than once: the strongest claim, then the old
    // point that stopped last; still tied, nobody.
    const byNew = new Map<string, typeof claims>();
    for (const c of claims) byNew.set(c.newPointId, [...(byNew.get(c.newPointId) ?? []), c]);
    for (const [newPointId, group] of byNew) {
      const best = Math.min(...group.map((c) => MATCH_RANK[c.match]));
      const strongest = group.filter((c) => MATCH_RANK[c.match] === best);
      const latest = Math.max(...strongest.map((c) => c.old.lastReadingAt!.getTime()));
      const winners = strongest.filter((c) => c.old.lastReadingAt!.getTime() === latest);
      if (winners.length !== 1) continue;
      const w = winners[0]!;
      pairs.push({ stationId, oldPointId: w.old.pointId, newPointId, match: w.match });
    }
  }
  return pairs.sort((x, y) => byId(x.stationId, y.stationId) || byId(x.oldPointId, y.oldPointId));
}

/** The point ids a point's tags say it is not. Tolerant of anything a person or an old build left there. */
export function notSameAsFromTags(tags: unknown): string[] {
  if (tags === null || typeof tags !== "object" || Array.isArray(tags)) return [];
  const list = (tags as Record<string, unknown>)[RENAME_NOT_SAME_TAG];
  if (!Array.isArray(list)) return [];
  const ids: string[] = [];
  for (const entry of list) {
    if (entry !== null && typeof entry === "object" && "pointId" in entry) {
      const id = (entry as { pointId: unknown }).pointId;
      if (typeof id === "string" && /^\d{1,18}$/.test(id)) ids.push(id);
    }
  }
  return ids;
}

/** A recorded gap, as the gap decision reads it. */
export interface RecordedGap {
  gapId: string;
  from: Date;
  to: Date;
  cause: string;
}

/**
 * What a merge does about the stretch from the old name's last reading to
 * the new name's first (RenameGapPlan), given every gap already recorded on
 * either point:
 *
 *   - the readings meet or overlap: nothing (`none`);
 *   - a gap spans the whole stretch: nothing (`covered`);
 *   - a gap starts at or before the old name's last reading and runs into
 *     the stretch but stops short: it is EXTENDED to the new name's first
 *     reading (`extend`) - the collector's own rule for a loss seen again
 *     (phb-bas `record_gap`: extend, never add a second row beside it, never
 *     shrink). The office's ten VAVs: the collector recorded 6 Nov 13:15 to
 *     14 Nov 10:25, its end inferred from capacity x interval, and the new
 *     histories begin at 10:45;
 *   - otherwise one gap is RECORDED (`record`), cause `roll_overwrite`: the
 *     readings between were on the station under the new name and rolled off
 *     before the collector knew the name. That is what the cause means; the
 *     rename itself goes in the notes, because there is no cause for it and
 *     none is invented.
 */
export function planRenameGap(gaps: readonly RecordedGap[], oldLast: Date, newFirst: Date): RenameGapPlan {
  if (newFirst.getTime() <= oldLast.getTime()) return { kind: "none" };
  const covering = gaps
    .filter((g) => g.from.getTime() <= oldLast.getTime() && g.to.getTime() >= newFirst.getTime())
    .sort((a, b) => a.from.getTime() - b.from.getTime() || byId(a.gapId, b.gapId))[0];
  if (covering !== undefined) {
    return { kind: "covered", gapId: covering.gapId, from: covering.from.toISOString(), to: covering.to.toISOString() };
  }
  const touching = gaps
    .filter((g) => g.from.getTime() <= oldLast.getTime() && g.to.getTime() >= oldLast.getTime())
    .sort((a, b) => b.to.getTime() - a.to.getTime() || byId(a.gapId, b.gapId))[0];
  if (touching !== undefined) {
    return {
      kind: "extend",
      gapId: touching.gapId,
      from: touching.from.toISOString(),
      to: touching.to.toISOString(),
      newTo: newFirst.toISOString(),
      cause: touching.cause,
    };
  }
  return { kind: "record", from: oldLast.toISOString(), to: newFirst.toISOString(), cause: "roll_overwrite" };
}

/** The new point ids a SURVIVING point's tags say were merged into it (RENAME_HISTORY_TAG). */
export function mergedFromTags(tags: unknown): string[] {
  if (tags === null || typeof tags !== "object" || Array.isArray(tags)) return [];
  const list = (tags as Record<string, unknown>)[RENAME_HISTORY_TAG];
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => (entry !== null && typeof entry === "object" ? (entry as { newPointId?: unknown }).newPointId : null))
    .filter((id): id is string => typeof id === "string");
}

// ---------------------------------------------------------------------------
// What the list, the preview and the merge carry (client-safe: no database)
// ---------------------------------------------------------------------------

/** One half of a proposed pair, as the list shows it. */
export interface RenamedPointSide {
  pointId: string;
  /** As stored, oBIX-escaped: what the collector keys on. */
  niagaraHistoryName: string;
  /** Niagara's escapes decoded: what Workbench shows. */
  name: string;
  label: string | null;
  equipmentName: string | null;
  role: string | null;
  roleName: string | null;
  unit: string | null;
  readings: number;
  firstReadingAt: string | null;
  lastReadingAt: string | null;
  firstSeenAt: string;
}

export interface RenamedPair {
  stationId: string;
  match: RenameMatch;
  old: RenamedPointSide;
  new: RenamedPointSide;
}

export interface RenamedPairList {
  stationId: string;
  stationName: string;
  /** The building's zone, for every time on the list; null for a station on no building. */
  timeZone: string | null;
  pairs: RenamedPair[];
}

/** What the merge does about the stretch between the old name's last reading and the new name's first. */
export type RenameGapPlan =
  /** The two names' readings meet or overlap: nothing is missing between them. */
  | { kind: "none" }
  /** A recorded gap already spans the whole stretch: nothing is added. */
  | { kind: "covered"; gapId: string; from: string; to: string }
  /**
   * A recorded gap starts at or before the old name's last reading and stops
   * short of the new name's first (the collector inferred its end from
   * capacity x interval): its end moves to the new name's first reading -
   * the collector's own rule for a loss seen again: extend, never add a
   * second row beside it, never shrink.
   */
  | { kind: "extend"; gapId: string; from: string; to: string; newTo: string; cause: string }
  /** Nothing recorded: one gap is written, cause `roll_overwrite`, the rename in its notes. */
  | { kind: "record"; from: string; to: string; cause: "roll_overwrite" };

/** Where a kept value came from: the old point's own, the new point's (the old had none), or neither has one. */
export type RenameValueFrom = "kept" | "new" | "none";

/** The surviving point, as it will read after the merge. */
export interface RenameMergeAfter {
  niagaraHistoryName: string;
  /** Decoded. */
  name: string;
  /** What the browsing screens call it: label, else Niagara's display name, else the decoded name. */
  shownName: string;
  label: string | null;
  labelFrom: RenameValueFrom;
  roleName: string | null;
  roleFrom: RenameValueFrom;
  equipmentName: string | null;
  equipmentFrom: RenameValueFrom;
}

export interface RenameMergePreview {
  pair: RenamedPair;
  timeZone: string | null;
  /** The new point's readings that move: all of them, less the duplicates dropped. */
  readingsMoved: number;
  /** Readings on both points at the same timestamp with the same value: one of each is kept. */
  duplicatesDropped: number;
  /** Readings on both points at the same timestamp with DIFFERENT values: the merge is refused. */
  conflicts: number;
  /** The first few conflicting timestamps, ISO. */
  conflictExamples: string[];
  gap: RenameGapPlan;
  after: RenameMergeAfter;
  /** The new point's collector checkpoint, which the surviving point takes. */
  checkpoint: { carried: boolean; lastRecordAt: string | null };
  /** Rows that move from the new point to the surviving one (trend summaries are also cleared). */
  moved: { gaps: number; links: number; trendSummaries: number; reportFindings: number; duplicateOf: number };
}

export interface RenameMergeResult {
  /** The surviving point: the old point's id. */
  pointId: string;
  /** What was done, in the preview's terms, measured inside the merge. */
  merged: RenameMergePreview;
}

export interface RenameDismissResult {
  oldPointId: string;
  newPointId: string;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

/** The notice: "1 point looks renamed", "11 points look renamed". */
export function describeRenamedPairs(n: number): string {
  return n === 1 ? "1 point looks renamed" : `${count(n)} points look renamed`;
}

/** Why the rule paired them, in a few words for the list. */
export function describeRenameMatch(match: RenameMatch): string {
  switch (match) {
    case "name_and_equipment_role":
      return "same name, equipment and role";
    case "name":
      return "same name";
    case "equipment_role":
      return "same equipment and role";
  }
}

/**
 * An instant in the building's zone, with the year: a rename's two dates are
 * often weeks apart. The locale and zone are parameters so a test can pin
 * them; the screen passes the building's zone and the browser's locale.
 */
export function renameInstant(iso: string | null, timeZone: string | null, locale?: string): string {
  if (iso === null) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: timeZone ?? undefined,
  });
}

const span = (from: string | null, to: string | null, zone: string | null, locale?: string) =>
  `${renameInstant(from, zone, locale)} to ${renameInstant(to, zone, locale)}`;

function keptPhrase(what: string, value: string | null, from: RenameValueFrom): string | null {
  if (from === "none" || value === null) return null;
  return from === "kept" ? `its ${what} (${value})` : `the ${what} ${value}, taken from the new point because it had none`;
}

/**
 * The Preview, sentence by sentence: exactly what Merge will do. Written by
 * code from the numbers the server measured, never by a model, and the same
 * sentences the confirmation repeats.
 */
export function describeRenameMerge(preview: RenameMergePreview, locale?: string): string[] {
  const { pair, timeZone: zone, after, gap } = preview;
  const oldName = pair.old.niagaraHistoryName;
  const newName = pair.new.niagaraHistoryName;
  const at = (iso: string | null) => renameInstant(iso, zone, locale);
  const sentences: string[] = [];

  // Readings.
  let readings =
    `Readings: the ${plural(pair.new.readings, "reading", "readings")} of ${newName} ` +
    `(${span(pair.new.firstReadingAt, pair.new.lastReadingAt, zone, locale)}) move to this point, ` +
    `beside its own ${count(pair.old.readings)} (${span(pair.old.firstReadingAt, pair.old.lastReadingAt, zone, locale)}).`;
  if (preview.conflicts > 0) {
    readings +=
      ` ${plural(preview.conflicts, "reading shares", "readings share")} a timestamp with this point's own but not ` +
      `its value (the first at ${at(preview.conflictExamples[0] ?? null)}). The merge is refused: two values for ` +
      `one instant mean these may not be one sensor, and a person has to look at both first.`;
  } else if (preview.duplicatesDropped > 0) {
    readings +=
      ` ${plural(preview.duplicatesDropped, "reading shares", "readings share")} a timestamp and a value with ` +
      `this point's own; one of each is kept, so ${count(preview.readingsMoved)} move.`;
  } else {
    readings += " No reading shares a timestamp.";
  }
  sentences.push(readings);

  // The gap.
  switch (gap.kind) {
    case "none":
      sentences.push("Gap: none. The two names' readings meet, so nothing is missing between them.");
      break;
    case "covered":
      sentences.push(
        `Gap: the gap already recorded from ${at(gap.from)} to ${at(gap.to)} covers the stretch between the ` +
          `two names; nothing is added.`,
      );
      break;
    case "extend":
      sentences.push(
        `Gap: the gap already recorded from ${at(gap.from)} to ${at(gap.to)} is extended to ${at(gap.newTo)}, ` +
          `the new name's first reading, and its note says the history was renamed. Nothing in it was ` +
          `collected, and the station no longer holds it.`,
      );
      break;
    case "record":
      sentences.push(
        `Gap: a gap is recorded from ${at(gap.from)} to ${at(gap.to)}, with a note that the history was ` +
          `renamed. Nothing in it was collected, and the station no longer holds it.`,
      );
      break;
  }

  // What it will be called.
  const kept = [
    keptPhrase("label", after.label, after.labelFrom),
    keptPhrase("role", after.roleName, after.roleFrom),
    keptPhrase("equipment", after.equipmentName, after.equipmentFrom),
  ].filter((p): p is string => p !== null);
  sentences.push(
    `Name: the point is collected as ${newName} from now on and shows as ${after.shownName}` +
      (kept.length > 0 ? `. It keeps ${kept.join(", ")}` : "") +
      `. The old name, ${oldName}, stays in its notes.`,
  );

  // The new row, and the collector.
  sentences.push(
    `${newName}'s own point is removed. ` +
      (preview.checkpoint.carried
        ? `Its collector checkpoint carries over, so collection continues from ${at(preview.checkpoint.lastRecordAt)} ` +
          `without fetching anything again.`
        : `It had no collector checkpoint, so the next collector pass reads what the station holds for the new ` +
          `name; a reading already here is skipped, never doubled.`),
  );

  // Everything else that pointed at the new row.
  const others: string[] = [];
  if (preview.moved.gaps > 0) others.push(plural(preview.moved.gaps, "recorded gap", "recorded gaps"));
  if (preview.moved.reportFindings > 0) others.push(plural(preview.moved.reportFindings, "report finding", "report findings"));
  if (preview.moved.links > 0) others.push(plural(preview.moved.links, "point link", "point links"));
  if (preview.moved.duplicateOf > 0) others.push(plural(preview.moved.duplicateOf, "duplicate copy", "duplicate copies"));
  if (others.length > 0) sentences.push(`Also moved to this point: ${others.join(", ")}.`);
  if (preview.moved.trendSummaries > 0) {
    sentences.push(
      `${plural(preview.moved.trendSummaries, "cached trend summary is", "cached trend summaries are")} cleared, ` +
        `so the next one reads the whole trend; what they cost stays on the Usage page.`,
    );
  }
  return sentences;
}

/** After a merge, one line for the notice. */
export function describeRenameMergeResult(result: RenameMergeResult): string {
  const m = result.merged;
  const gap = m.gap.kind === "extend" ? ", extended the recorded gap" : m.gap.kind === "record" ? ", recorded the gap" : "";
  return (
    `Merged ${m.pair.new.niagaraHistoryName} into ${m.after.shownName}: moved ` +
    `${plural(m.readingsMoved, "reading", "readings")}${gap}. It is one point now, collected as ` +
    `${m.after.niagaraHistoryName}.`
  );
}
