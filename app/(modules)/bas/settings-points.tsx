"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  groupRoles,
  pointDisplayName,
  pointMatchesSearch,
  pointNeedsDecision,
  pointsCountState,
} from "@/lib/modules/bas/types";
import type {
  BasVocabularies,
  BuildingEquipmentList,
  PointSuggestion,
  SettingsEquipment,
  SettingsPoint,
  StationPointsList,
} from "@/lib/modules/bas/types";
import {
  ApiError,
  ROLE_RIPPLE_NOTE,
  applyHighConfidenceSuggestions,
  bulkClassifyPoints,
  bulkSetPointVisibility,
  createEquipment,
  createEquipmentFromNames,
  deleteEquipment,
  describeApplySuggestionsResult,
  describeBulkResult,
  describeBulkVisibilityPlan,
  describeBulkVisibilityResult,
  describeEquipmentFromNamesResult,
  describeCollected,
  RISK_EXPLANATION,
  describeCopyOf,
  describeStoppedPoint,
  describePlausibility,
  describePointCompleteness,
  describeSuggestion,
  fetchBuildingEquipment,
  fetchStationPoints,
  fetchVocabularies,
  updateEquipment,
  updatePointEquipment,
  updatePointLabel,
  updatePointRole,
  updatePointVisibility,
  STUCK_HIDE_SUGGESTION,
} from "./health-client";
import {
  LevelPill,
  PrefixPreview,
  SuggestionsPreview,
  highConfidencePoints,
  initialPrefixDrafts,
  newEquipmentOffered,
  prefixRequestRows,
  prefixRowStates,
  suggestionLevels,
  type PrefixDraft,
} from "./settings-points-names";
import { Pencil } from "lucide-react";
import { decodeNiagaraName } from "@/lib/modules/bas/suggestions";
import { Button, Dropdown, FieldLabel, INPUT, SearchBar, Segmented } from "@/components/ui";
import { TONE_INK, TONE_STYLE } from "./tone";
import { HorizonCell } from "./collection-health";

/**
 * The Points level of the Settings tree: one station's points, and
 * everything a person can do to them (B8.2 to B8.5).
 *
 * B8.2 listed them. B8.3 made *Shown* a checkbox and B8.4 the label a cell.
 * B8.5 adds the two pickers - role and equipment - the inline equipment form
 * with its parent and notes, a selection with bulk assign, and suggestions.
 *
 * THE RULE THAT THIS FILE IS BUILT AROUND: nothing is written until a person
 * clicks. A suggestion is a sentence on the row and a button; the service
 * that computed it never wrote it, and the click is what sends the request.
 * "Apply all high-confidence suggestions" and "Create N pieces of equipment
 * from name prefixes" (2026-11-19) each open a preview first - every row it
 * would change, with a box, and for the equipment an editable name and type -
 * and one confirm is one request, applied by the server in one transaction.
 *
 * Every classification write refetches the list rather than patching local
 * state, as the settings tree does: the suggestions are computed
 * server-side from what the row now holds, and a row patched by hand would
 * keep offering a suggestion the database has already accepted.
 */

/** The kit's input; buttons are the kit's `Button` (2026-11-10). */
const FIELD = INPUT;
const EMPTY = <span className="text-[var(--muted)]">—</span>;

// ---------------------------------------------------------------- filters

/**
 * The list's filters (B8.5). Pure data, so `pointMatchesFilters` can be
 * tested without a DOM and the "select all shown" button can be proved to
 * select exactly the filtered rows. `"any"` is no filter; `"none"` is the
 * NULL value (no role, no equipment); anything else is a value to equal.
 */
export interface PointFilters {
  role: "any" | "none" | string;
  equipment: "any" | "none" | string;
  collected: "any" | "yes" | "no";
  /**
   * The automatic assignment (2026-11-19). `needs_decision`: collected and no
   * role (pointNeedsDecision) - each row's suggestion, when it has one, is the
   * one-click choice. `auto`: what the pass wrote. `manual`: what a person set.
   */
  assignment: "any" | "needs_decision" | "auto" | "manual";
  /**
   * `unknown` (2026-11-20): collected points whose history size cannot be
   * worked out - roll_risk `roll_horizon_unknown`, the Projects card's own
   * predicate, so the list and the card's count agree.
   */
  history: "any" | "unknown";
  /**
   * Shown or hidden (2026-11-23). `hidden`: every hidden point, whoever hid
   * it. `duplicate_copy`: the dead copies the platform hid - each row says
   * what it is a copy of and offers Unhide. `stopped` (2026-12-07): the
   * histories the platform hid because they stopped, or are empty, at the
   * station - each row says which and since when, and offers Unhide.
   */
  visibility: "any" | "hidden" | "duplicate_copy" | "stopped";
}

export const NO_POINT_FILTERS: PointFilters = {
  role: "any",
  equipment: "any",
  collected: "any",
  assignment: "any",
  history: "any",
  visibility: "any",
};

/** A dead copy the platform hid (2026-11-23): the filter's predicate, and the row's. */
export function pointIsHiddenCopy(point: Pick<SettingsPoint, "visible" | "hiddenReason">): boolean {
  return !point.visible && point.hiddenReason === "duplicate_copy";
}

/**
 * A history the platform hid because it stopped, or is empty, at the station
 * (2026-12-07): the filter's predicate, and the row's.
 */
export function pointIsHiddenStopped(point: Pick<SettingsPoint, "visible" | "hiddenReason">): boolean {
  return !point.visible && (point.hiddenReason === "stopped_at_station" || point.hiddenReason === "empty_at_station");
}

/** The row's words: "stopped at the station since Jan 8, 2026", or "empty at the station". */
export function describeStoppedRow(
  point: Pick<SettingsPoint, "hiddenReason" | "stoppedSince">,
  locale?: string,
  timeZone?: string,
): string {
  const words = describeStoppedPoint(
    { kind: point.hiddenReason === "empty_at_station" ? "empty" : "stopped", since: point.stoppedSince ?? null },
    locale,
    timeZone,
  );
  // After "automatically ·", so no capital; the date keeps its own.
  return words.charAt(0).toLowerCase() + words.slice(1);
}

/**
 * What a hidden point's state reads as in the point panel (2026-12-09).
 *
 * The panel said "Hidden" for every hidden point, which reads as somebody's
 * decision. A point the PLATFORM hid says why, in the words the rest of the
 * module uses for that reason: `label` is the short state ("Stopped at the
 * station", "Empty at the station", "Duplicate copy") and `detail` is the
 * sentence under it, with the date a stopped history stopped on. A point a
 * PERSON hid is plain "Hidden" with no detail, as before. Null for a point
 * that is shown.
 */
export function describeHiddenState(
  point: Pick<SettingsPoint, "visible" | "hiddenReason" | "stoppedSince" | "duplicateOf">,
  locale?: string,
  timeZone?: string,
): { label: string; detail: string | null; automatic: boolean } | null {
  if (point.visible) return null;
  if (pointIsHiddenStopped(point)) {
    const kind = point.hiddenReason === "empty_at_station" ? "empty" : "stopped";
    const words = describeStoppedPoint({ kind, since: point.stoppedSince ?? null }, locale, timeZone);
    return {
      label: describeStoppedPoint({ kind, since: null }, locale, timeZone),
      detail:
        kind === "stopped"
          ? `${words}. Hidden automatically; shown again when a new reading arrives.`
          : `${words}: it has never held a record. Hidden automatically; shown again when a reading arrives.`,
      automatic: true,
    };
  }
  if (pointIsHiddenCopy(point)) {
    return {
      label: "Duplicate copy",
      detail:
        point.duplicateOf === null
          ? "Hidden automatically: a copy of a point collected live on another station."
          : `Hidden automatically: ${describeCopyOf(point.duplicateOf)}.`,
      automatic: true,
    };
  }
  return { label: "Hidden", detail: null, automatic: false };
}

/** The card's predicate, for one row. */
export function pointHistoryUnknown(point: Pick<SettingsPoint, "collected" | "rollRisk">): boolean {
  return point.collected && point.rollRisk === "roll_horizon_unknown";
}

export function pointMatchesFilters(point: SettingsPoint, filters: PointFilters): boolean {
  if (filters.role === "none" && point.pointRole !== null) return false;
  if (filters.role !== "any" && filters.role !== "none" && point.pointRole !== filters.role) {
    return false;
  }
  if (filters.equipment === "none" && point.equipmentId !== null) return false;
  if (
    filters.equipment !== "any" &&
    filters.equipment !== "none" &&
    point.equipmentId !== filters.equipment
  ) {
    return false;
  }
  if (filters.collected === "yes" && !point.collected) return false;
  if (filters.collected === "no" && point.collected) return false;
  if (filters.assignment === "needs_decision" && !pointNeedsDecision(point)) return false;
  if (filters.assignment === "auto" && point.assignmentSource !== "auto") return false;
  if (filters.assignment === "manual" && point.assignmentSource !== "manual") return false;
  if (filters.history === "unknown" && !pointHistoryUnknown(point)) return false;
  // Absent on a filter object built before the field existed: no filter.
  if (filters.visibility === "hidden" && point.visible) return false;
  if (filters.visibility === "duplicate_copy" && !pointIsHiddenCopy(point)) return false;
  if (filters.visibility === "stopped" && !pointIsHiddenStopped(point)) return false;
  return true;
}

/**
 * "Download names" on the Needs a decision filter (2026-11-23): the names of
 * the rows that need a decision, one per line, as Niagara spells them with
 * its `$2f`-style escapes decoded - the shape of docs/fixtures/*.txt, so the
 * next building's list arrives as a file instead of a database session.
 * Only points that need a decision, whatever else is passed.
 */
export function needsDecisionNamesText(points: readonly SettingsPoint[]): string {
  const names = points.filter(pointNeedsDecision).map((p) => decodeNiagaraName(p.niagaraHistoryName));
  return names.length === 0 ? "" : `${names.join("\n")}\n`;
}

/** The file's name: the station's, so two downloads never overwrite each other unnoticed. */
export function needsDecisionFileName(stationName: string | null, stationId: string): string {
  const base = (stationName ?? `station-${stationId}`).replace(/[^A-Za-z0-9_-]+/g, "_");
  return `${base}-needs-a-decision.txt`;
}

function downloadText(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** The rows the search AND the filters leave: what "select all shown" selects. */
/**
 * The Points list's search (2026-11-10): the three names, as everywhere else
 * on the module, and here also the role's name and the equipment's - "zone
 * temp" or "RTU-1" finds the points that carry them.
 */
export function pointMatchesQuery(point: SettingsPoint, term: string): boolean {
  if (pointMatchesSearch(point, term)) return true;
  const needle = term.trim().toLowerCase();
  if (needle.length === 0) return true;
  return [point.roleName, point.pointRole, point.equipmentName].some(
    (name) => name !== null && name.toLowerCase().includes(needle),
  );
}

export function shownPoints(
  points: readonly SettingsPoint[],
  query: string,
  filters: PointFilters,
): SettingsPoint[] {
  return points.filter(
    (point) => pointMatchesQuery(point, query) && pointMatchesFilters(point, filters),
  );
}

// ------------------------------------------------------------ the station

/** What the bulk form holds before Apply. "" is "leave it alone". */
interface BulkDraft {
  role: "" | "__clear__" | string;
  equipment: "" | "__clear__" | "__new__" | string;
}

const EMPTY_BULK: BulkDraft = { role: "", equipment: "" };

/** A write about to happen, shown for confirmation with its count. */
/** Hide or Show on a selection, waiting for Confirm (2026-11-20). */
interface VisibilityPlan {
  pointIds: string[];
  visible: boolean;
  sentence: string;
}

interface PendingBulk {
  pointIds: string[];
  role?: string | null;
  equipmentId?: string | null;
  sentence: string;
}

interface EquipmentFormState {
  mode: "create" | "edit";
  equipment: SettingsEquipment | null;
  /** Points to attach once created (the bulk form's "New equipment…"). */
  attachTo: string[];
}

export function StationPoints({
  stationId,
  stationName = null,
  expectedTotal,
  initialQuery,
  initialFilters = NO_POINT_FILTERS,
}: {
  stationId: string;
  /** Niagara's name for the station, for the downloaded file's name. */
  stationName?: string | null;
  expectedTotal: number;
  /**
   * The tree's search term, if any (B8.4). A station that surfaced because
   * one of its points matched would otherwise show all of them and leave the
   * person to find the match by eye.
   */
  initialQuery: string;
  /** The filters the list opens with: `history: "unknown"` from the Projects card's link. */
  initialFilters?: PointFilters;
}) {
  const [list, setList] = useState<StationPointsList | null>(null);
  const [vocabularies, setVocabularies] = useState<BasVocabularies | null>(null);
  const [equipment, setEquipment] = useState<BuildingEquipmentList | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState(initialQuery);
  const [filters, setFilters] = useState<PointFilters>(initialFilters);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = useState<BulkDraft>(EMPTY_BULK);
  const [pending, setPending] = useState<PendingBulk | null>(null);
  /** Hide or Show on the selection, staged for confirmation (2026-11-20). */
  const [visibilityPlan, setVisibilityPlan] = useState<VisibilityPlan | null>(null);
  /** The open "Apply all high-confidence suggestions" preview: its ticked points. */
  const [suggestionSelection, setSuggestionSelection] = useState<ReadonlySet<string> | null>(null);
  /** The open "Equipment from name prefixes" preview, as edited. */
  const [prefixDrafts, setPrefixDrafts] = useState<PrefixDraft[] | null>(null);
  const [equipmentForm, setEquipmentForm] = useState<EquipmentFormState | null>(null);
  const [showEquipment, setShowEquipment] = useState(false);
  const [busy, setBusy] = useState(false);

  const failed = (cause: unknown) =>
    setSaveError(cause instanceof ApiError ? cause.message : "Something went wrong.");

  const reload = useCallback(
    async (signal?: AbortSignal) => {
      const loaded = await fetchStationPoints(stationId, signal);
      setList(loaded);
      // Drop any selected id the list no longer has.
      setSelected((current) => {
        const ids = new Set(loaded.points.map((p) => p.pointId));
        return new Set([...current].filter((id) => ids.has(id)));
      });
      return loaded;
    },
    [stationId],
  );

  const loadEquipment = useCallback(
    async (siteId: string | null, signal?: AbortSignal) => {
      if (siteId === null) {
        setEquipment(null);
        return;
      }
      setEquipment(await fetchBuildingEquipment(siteId, signal));
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const loaded = await reload(controller.signal);
        await Promise.all([
          loadEquipment(loaded.siteId, controller.signal),
          fetchVocabularies().then(setVocabularies),
        ]);
      } catch (cause: unknown) {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(
          cause instanceof ApiError
            ? cause
            : new ApiError("unexpected", "Something went wrong."),
        );
      }
    })();
    return () => controller.abort();
  }, [reload, loadEquipment]);

  /** Run a write, then refetch what it could have changed. */
  const run = useCallback(
    async (action: () => Promise<string | null>, refetchEquipment = false) => {
      setBusy(true);
      setSaveError(null);
      setNotice(null);
      try {
        const summary = await action();
        const loaded = await reload();
        if (refetchEquipment) await loadEquipment(loaded.siteId);
        if (summary !== null) setNotice(summary);
        return true;
      } catch (cause: unknown) {
        failed(cause);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [reload, loadEquipment],
  );

  /**
   * The label (B8.4). NOT optimistic: the server trims and normalises what
   * was typed, and the row should show what the database holds.
   */
  const saveLabel = useCallback(
    async (point: SettingsPoint, label: string | null): Promise<void> => {
      setSaveError(null);
      try {
        const saved = await updatePointLabel(point.pointId, label);
        setList((current) =>
          current === null
            ? current
            : {
                ...current,
                points: current.points.map((row) =>
                  row.pointId === point.pointId ? { ...row, label: saved.label } : row,
                ),
              },
        );
      } catch (cause: unknown) {
        failed(cause);
        throw cause;
      }
    },
    [],
  );

  /**
   * The Shown checkbox (B8.3). Optimistic: flip the row, call the API, flip
   * it back if that fails. Hiding is reversible and never stops collection;
   * since 2026-11-20 a hidden point is also left out of reports, Analyze and
   * the stuck-value check.
   */
  const toggleVisible = useCallback((point: SettingsPoint, visible: boolean) => {
    const flip = (to: boolean) =>
      setList((current) =>
        current === null
          ? current
          : {
              ...current,
              points: current.points.map((row) =>
                row.pointId === point.pointId ? { ...row, visible: to } : row,
              ),
            },
      );
    setSaveError(null);
    flip(visible);
    void updatePointVisibility(point.pointId, visible).catch((cause: unknown) => {
      flip(!visible);
      failed(cause);
    });
  }, []);

  /**
   * Unhide a point the platform hid - a dead copy (2026-11-23) or a history
   * stopped at the station (2026-12-07). The same PATCH the Shown box sends,
   * so it is a person's choice - 'manual' - and no automatic step ever hides
   * it again. Refetched rather than flipped,
   * because the row's "copy of" goes with it.
   */
  const unhide = useCallback(
    (point: SettingsPoint) =>
      run(async () => {
        await updatePointVisibility(point.pointId, true);
        return `Showed ${pointDisplayName(point)}. Shown by a person now, so it will not be hidden automatically again.`;
      }).then(() => undefined),
    [run],
  );

  const setRole = useCallback(
    (point: SettingsPoint, role: string | null) =>
      run(async () => {
        await updatePointRole(point.pointId, role);
        return null;
      }).then(() => undefined),
    [run],
  );

  const setPointEquipment = useCallback(
    (point: SettingsPoint, equipmentId: string | null) =>
      run(async () => {
        await updatePointEquipment(point.pointId, equipmentId);
        return null;
      }).then(() => undefined),
    [run],
  );

  /**
   * Accept one suggestion: create the equipment if the suggestion says it is
   * new, then one bulk request on a selection of one carrying both halves.
   * Two audit rows at most, both the person's.
   */
  const applySuggestion = useCallback(
    (point: SettingsPoint) => {
      const suggestion = point.suggestion;
      if (suggestion === null || list === null) return Promise.resolve();
      return run(async () => {
        const equipmentId = await ensureSuggestedEquipment(list.siteId, suggestion);
        const body: { pointIds: string[]; role?: string | null; equipmentId?: string | null } = {
          pointIds: [point.pointId],
        };
        if (suggestion.role !== null) body.role = suggestion.role;
        if (equipmentId !== null) body.equipmentId = equipmentId;
        const result = await bulkClassifyPoints(body);
        return describeBulkResult(result);
      }, true).then(() => undefined);
    },
    [list, run],
  );

  /**
   * "Apply all high-confidence suggestions", confirmed: the ticked points,
   * one request. The server recomputes each suggestion and applies the plan
   * in one transaction - equipment created once, every half filled only
   * where it is still empty - or refuses the whole selection as stale.
   */
  const confirmSuggestions = useCallback(() => {
    if (suggestionSelection === null) return;
    const pointIds = [...suggestionSelection];
    setSuggestionSelection(null);
    void run(async () => {
      const result = await applyHighConfidenceSuggestions(stationId, pointIds);
      return describeApplySuggestionsResult(result);
    }, true);
  }, [suggestionSelection, run, stationId]);

  /**
   * "Create N pieces of equipment from name prefixes", confirmed: the ticked
   * rows by key with their edited names and types, one request.
   */
  const confirmPrefixes = useCallback(() => {
    if (prefixDrafts === null) return;
    const states = prefixRowStates(prefixDrafts, equipment?.equipment ?? []);
    if (states.some((state) => state.problem !== null)) return;
    const rows = prefixRequestRows(prefixDrafts, states);
    if (rows.length === 0) return;
    setPrefixDrafts(null);
    void run(async () => {
      const result = await createEquipmentFromNames(stationId, rows);
      return describeEquipmentFromNamesResult(result);
    }, true);
  }, [prefixDrafts, equipment, run, stationId]);

  /** Stage the bulk form as a sentence with its count, for confirmation. */
  const stageBulk = useCallback(() => {
    if (list === null || selected.size === 0) return;
    if (bulk.role === "" && bulk.equipment === "") return;
    if (bulk.equipment === "__new__") {
      setEquipmentForm({ mode: "create", equipment: null, attachTo: [...selected] });
      return;
    }
    const roleName =
      bulk.role === "" || bulk.role === "__clear__"
        ? null
        : (vocabularies?.roles.find((r) => r.pointRole === bulk.role)?.displayName ?? bulk.role);
    const equipmentName =
      bulk.equipment === "" || bulk.equipment === "__clear__"
        ? null
        : (equipment?.equipment.find((e) => e.equipmentId === bulk.equipment)?.name ??
          bulk.equipment);
    const plan: PendingBulk = {
      pointIds: [...selected],
      sentence: describeBulkPlan(
        bulk.role === "" ? undefined : bulk.role === "__clear__" ? null : roleName,
        bulk.equipment === "" ? undefined : bulk.equipment === "__clear__" ? null : equipmentName,
        selected.size,
      ),
    };
    if (bulk.role !== "") plan.role = bulk.role === "__clear__" ? null : bulk.role;
    if (bulk.equipment !== "") plan.equipmentId = bulk.equipment === "__clear__" ? null : bulk.equipment;
    setPending(plan);
  }, [list, selected, bulk, vocabularies, equipment]);

  const confirmBulk = useCallback(() => {
    if (pending === null) return;
    const plan = pending;
    setPending(null);
    void run(async () => {
      const body: { pointIds: string[]; role?: string | null; equipmentId?: string | null } = {
        pointIds: plan.pointIds,
      };
      if (plan.role !== undefined) body.role = plan.role;
      if (plan.equipmentId !== undefined) body.equipmentId = plan.equipmentId;
      const result = await bulkClassifyPoints(body);
      setSelected(new Set());
      setBulk(EMPTY_BULK);
      return describeBulkResult(result);
    });
  }, [pending, run]);

  const stageVisibility = useCallback(
    (visible: boolean) => {
      if (selected.size === 0) return;
      setPending(null);
      setVisibilityPlan({
        pointIds: [...selected],
        visible,
        sentence: describeBulkVisibilityPlan(selected.size, visible),
      });
    },
    [selected],
  );

  const confirmVisibility = useCallback(() => {
    if (visibilityPlan === null) return;
    const plan = visibilityPlan;
    setVisibilityPlan(null);
    void run(async () => {
      const result = await bulkSetPointVisibility(plan.pointIds, plan.visible);
      setSelected(new Set());
      return describeBulkVisibilityResult(result, plan.visible);
    });
  }, [visibilityPlan, run]);

  const submitEquipment = useCallback(
    (values: EquipmentValues) => {
      if (equipmentForm === null || list === null) return Promise.resolve(false);
      const form = equipmentForm;
      return run(async () => {
        if (form.mode === "edit" && form.equipment !== null) {
          await updateEquipment(form.equipment.equipmentId, {
            name: values.name,
            equipType: values.equipType,
            parentEquipmentId: values.parentEquipmentId === "" ? null : values.parentEquipmentId,
            notes: values.notes === "" ? null : values.notes,
          });
          setEquipmentForm(null);
          return null;
        }
        if (list.siteId === null) throw new ApiError("station_unassigned", "This station is attached to no building.");
        const { equipmentId } = await createEquipment({
          siteId: list.siteId,
          name: values.name,
          equipType: values.equipType,
          parentEquipmentId: values.parentEquipmentId === "" ? null : values.parentEquipmentId,
          notes: values.notes === "" ? null : values.notes,
        });
        setEquipmentForm(null);
        if (form.attachTo.length > 0) {
          const result = await bulkClassifyPoints({ pointIds: form.attachTo, equipmentId });
          setSelected(new Set());
          setBulk(EMPTY_BULK);
          return `Added ${values.name}. ${describeBulkResult(result)}`;
        }
        return `Added ${values.name}.`;
      }, true);
    },
    [equipmentForm, list, run],
  );

  const removeEquipment = useCallback(
    (item: SettingsEquipment) =>
      run(async () => {
        await deleteEquipment(item.equipmentId);
        return `Deleted ${item.name}.`;
      }, true),
    [run],
  );

  if (error !== null) {
    return (
      <p className="mt-3 rounded-[var(--radius-row)] border p-3 text-xs" style={TONE_STYLE.bad} role="alert">
        {error.message}
      </p>
    );
  }
  if (list === null) {
    return <p className="mt-3 text-xs text-[var(--muted)]">Loading points…</p>;
  }

  const shown = shownPoints(list.points, query, filters);
  const levels = suggestionLevels(list.points);
  const highPoints = highConfidencePoints(list.points);
  const prefixGroups = list.equipmentFromNames ?? [];
  const canClassify = vocabularies !== null;

  return (
    <>
      {saveError !== null && (
        <p className="mt-3 rounded-[var(--radius-row)] border p-3 text-xs" style={TONE_STYLE.bad} role="alert">
          Could not save that change: {saveError} The list shows what the database
          still holds.
        </p>
      )}
      {notice !== null && (
        <p className="mt-3 rounded-[var(--radius-row)] border p-3 text-xs" style={TONE_STYLE.ok} role="status">
          {notice}
        </p>
      )}

      {list.points.length > 0 && canClassify && (
        <ClassificationToolbar
          list={list}
          shown={shown}
          filters={filters}
          onFiltersChange={(next) => setFilters(next)}
          vocabularies={vocabularies}
          equipment={equipment}
          selected={selected}
          onSelectionChange={setSelected}
          bulk={bulk}
          onBulkChange={setBulk}
          onStageBulk={stageBulk}
          pending={pending}
          onConfirmBulk={confirmBulk}
          onCancelBulk={() => setPending(null)}
          visibilityPlan={visibilityPlan}
          onStageVisibility={stageVisibility}
          onConfirmVisibility={confirmVisibility}
          onCancelVisibility={() => setVisibilityPlan(null)}
          levels={levels}
          suggestionsOpen={suggestionSelection !== null}
          onStageSuggestions={() =>
            setSuggestionSelection(new Set(highPoints.map((p) => p.pointId)))
          }
          prefixGroups={prefixGroups.length}
          newFromPrefixes={newEquipmentOffered(prefixGroups)}
          prefixesOpen={prefixDrafts !== null}
          onStagePrefixes={() => setPrefixDrafts(initialPrefixDrafts(prefixGroups))}
          onDownloadNames={(rows) =>
            downloadText(needsDecisionFileName(stationName, stationId), needsDecisionNamesText(rows))
          }
          busy={busy}
        />
      )}

      {suggestionSelection !== null && (
        <div className="mt-3">
          <SuggestionsPreview
            points={highPoints}
            selected={suggestionSelection}
            onSelectionChange={setSuggestionSelection}
            onConfirm={confirmSuggestions}
            onCancel={() => setSuggestionSelection(null)}
            busy={busy}
          />
        </div>
      )}

      {prefixDrafts !== null && vocabularies !== null && (
        <div className="mt-3">
          <PrefixPreview
            drafts={prefixDrafts}
            onDraftsChange={setPrefixDrafts}
            equipment={equipment?.equipment ?? []}
            equipmentTypes={vocabularies.equipmentTypes}
            onConfirm={confirmPrefixes}
            onCancel={() => setPrefixDrafts(null)}
            busy={busy}
          />
        </div>
      )}

      {equipmentForm !== null && vocabularies !== null && (
        <EquipmentForm
          state={equipmentForm}
          vocabularies={vocabularies}
          equipment={equipment?.equipment ?? []}
          busy={busy}
          onSubmit={submitEquipment}
          onCancel={() => setEquipmentForm(null)}
        />
      )}

      <PointsTable
        list={list}
        expectedTotal={expectedTotal}
        query={query}
        onQueryChange={setQuery}
        rowFilter={(point) => pointMatchesFilters(point, filters)}
        vocabularies={vocabularies}
        equipment={equipment?.equipment ?? (list.siteId === null ? null : [])}
        selected={canClassify ? selected : undefined}
        onSelectionChange={canClassify ? setSelected : undefined}
        onToggleVisible={toggleVisible}
        onUnhide={unhide}
        onSaveLabel={saveLabel}
        onSetRole={canClassify ? setRole : undefined}
        onSetEquipment={canClassify ? setPointEquipment : undefined}
        onNewEquipment={
          canClassify && list.siteId !== null
            ? (point) =>
                setEquipmentForm({ mode: "create", equipment: null, attachTo: [point.pointId] })
            : undefined
        }
        onApplySuggestion={canClassify ? applySuggestion : undefined}
        busy={busy}
      />

      {list.siteId !== null && canClassify && (
        <EquipmentPanel
          equipment={equipment}
          open={showEquipment}
          onToggle={() => setShowEquipment((open) => !open)}
          onNew={() => setEquipmentForm({ mode: "create", equipment: null, attachTo: [] })}
          onEdit={(item) => setEquipmentForm({ mode: "edit", equipment: item, attachTo: [] })}
          onDelete={(item) => void removeEquipment(item)}
          busy={busy}
        />
      )}
    </>
  );
}

/**
 * The equipment a suggestion names, created if it does not exist yet. Null
 * when the suggestion names no equipment or the station has no building to
 * create it on - in which case only the role half is applied.
 */
async function ensureSuggestedEquipment(
  siteId: string | null,
  suggestion: PointSuggestion,
): Promise<string | null> {
  if (suggestion.equipmentName === null) return null;
  if (suggestion.equipmentId !== null) return suggestion.equipmentId;
  if (siteId === null || suggestion.equipType === null) return null;
  const { equipmentId } = await createEquipment({
    siteId,
    name: suggestion.equipmentName,
    equipType: suggestion.equipType,
  });
  return equipmentId;
}

/**
 * "Set the role to Zone Temperature and attach to VAV-3 on 10 points."
 * `undefined` leaves a half out of the sentence; `null` says "clear".
 * Exported for the test that holds the confirmation to the count.
 */
export function describeBulkPlan(
  roleName: string | null | undefined,
  equipmentName: string | null | undefined,
  count: number,
): string {
  const parts: string[] = [];
  if (roleName === null) parts.push("clear the role");
  else if (roleName !== undefined) parts.push(`set the role to ${roleName}`);
  if (equipmentName === null) parts.push("detach from equipment");
  else if (equipmentName !== undefined) parts.push(`attach to ${equipmentName}`);
  const verb = parts.join(" and ");
  const sentence = `${verb} on ${count} ${count === 1 ? "point" : "points"}`;
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
}

// ---------------------------------------------------------------- toolbar

function ClassificationToolbar({
  list,
  shown,
  filters,
  onFiltersChange,
  vocabularies,
  equipment,
  selected,
  onSelectionChange,
  bulk,
  onBulkChange,
  onStageBulk,
  pending,
  onConfirmBulk,
  onCancelBulk,
  visibilityPlan = null,
  onStageVisibility,
  onConfirmVisibility,
  onCancelVisibility,
  levels,
  suggestionsOpen,
  onStageSuggestions,
  prefixGroups,
  newFromPrefixes,
  prefixesOpen,
  onStagePrefixes,
  onDownloadNames,
  busy,
}: {
  list: StationPointsList;
  shown: SettingsPoint[];
  filters: PointFilters;
  onFiltersChange: (next: PointFilters) => void;
  vocabularies: BasVocabularies;
  equipment: BuildingEquipmentList | null;
  selected: ReadonlySet<string>;
  onSelectionChange: (next: ReadonlySet<string>) => void;
  bulk: BulkDraft;
  onBulkChange: (next: BulkDraft) => void;
  onStageBulk: () => void;
  pending: PendingBulk | null;
  onConfirmBulk: () => void;
  onCancelBulk: () => void;
  /** Hide / Show on the selection (2026-11-20). Absent: the two buttons are not drawn. */
  visibilityPlan?: VisibilityPlan | null;
  onStageVisibility?: (visible: boolean) => void;
  onConfirmVisibility?: () => void;
  onCancelVisibility?: () => void;
  levels: { high: number; medium: number };
  suggestionsOpen: boolean;
  onStageSuggestions: () => void;
  /** Rows the name-prefix preview would show. */
  prefixGroups: number;
  /** Of those, new equipment a type is proposed for. */
  newFromPrefixes: number;
  prefixesOpen: boolean;
  onStagePrefixes: () => void;
  /** "Download names" on the Needs a decision filter (2026-11-23). Absent: no button. */
  onDownloadNames?: (rows: SettingsPoint[]) => void;
  busy: boolean;
}) {
  // Filter options come from what the list holds, so a filter can never
  // name a role no point on this station carries.
  const rolesInUse = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of list.points) {
      if (p.pointRole !== null) seen.set(p.pointRole, p.roleName ?? p.pointRole);
    }
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [list.points]);
  const equipmentInUse = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of list.points) {
      if (p.equipmentId !== null) seen.set(p.equipmentId, p.equipmentName ?? p.equipmentId);
    }
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [list.points]);
  const groups = useMemo(() => groupRoles(vocabularies.roles), [vocabularies.roles]);
  const hasBuilding = list.siteId !== null;
  const noun = (n: number) => (n === 1 ? "point" : "points");
  // Counted over the whole list, not the filtered rows, so the option reads
  // the same whichever filter is on.
  const needDecision = list.points.filter(pointNeedsDecision).length;
  const autoAssigned = list.points.filter((p) => p.collected && p.assignmentSource === "auto").length;

  return (
    <div className="mt-3 space-y-3 rounded-[var(--radius-row)] border border-[var(--border)] bg-[var(--surface)] p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-[var(--muted)]">Filter</span>
        <Dropdown
          label="Filter by role"
          value={filters.role}
          onChange={(role) => onFiltersChange({ ...filters, role })}
          options={[
            { value: "any", label: "Any role" },
            { value: "none", label: "No role" },
            ...rolesInUse.map(([key, name]) => ({ value: key, label: name })),
          ]}
          className="min-w-40"
        />
        <Dropdown
          label="Filter by equipment"
          value={filters.equipment}
          onChange={(equipment) => onFiltersChange({ ...filters, equipment })}
          options={[
            { value: "any", label: "Any equipment" },
            { value: "none", label: "No equipment" },
            ...equipmentInUse.map(([id, name]) => ({ value: id, label: name })),
          ]}
          className="min-w-44"
        />
        <Dropdown
          label="Filter by collected"
          value={filters.collected}
          onChange={(collected) =>
            onFiltersChange({ ...filters, collected: collected as PointFilters["collected"] })
          }
          options={[
            { value: "any", label: "Collected or not" },
            { value: "yes", label: "Collected" },
            { value: "no", label: "Not collected" },
          ]}
          className="min-w-40"
        />
        <Dropdown
          label="Filter by assignment"
          value={filters.assignment}
          onChange={(assignment) =>
            onFiltersChange({ ...filters, assignment: assignment as PointFilters["assignment"] })
          }
          options={[
            { value: "any", label: "Any assignment" },
            { value: "needs_decision", label: `Needs a decision (${needDecision})` },
            { value: "auto", label: `Auto-assigned (${autoAssigned})` },
            { value: "manual", label: "Set by a person" },
          ]}
          className="min-w-48"
        />
        {/*
          The names that need a decision, as a file (2026-11-23): what is
          shown under this filter, one Niagara name per line.
        */}
        {filters.assignment === "needs_decision" && onDownloadNames !== undefined && (
          <Button
            size="sm"
            disabled={shown.filter(pointNeedsDecision).length === 0}
            onClick={() => onDownloadNames(shown)}
            title="One Niagara name per line, the rows this filter shows, so a list for the integrator needs no database access."
          >
            Download names ({shown.filter(pointNeedsDecision).length})
          </Button>
        )}
        <Dropdown
          label="Filter by history size"
          value={filters.history}
          onChange={(history) => onFiltersChange({ ...filters, history: history as PointFilters["history"] })}
          options={[
            { value: "any", label: "Any history size" },
            { value: "unknown", label: `History size unknown (${list.points.filter(pointHistoryUnknown).length})` },
          ]}
          className="min-w-48"
        />
        <Dropdown
          label="Filter by shown or hidden"
          value={filters.visibility ?? "any"}
          onChange={(visibility) =>
            onFiltersChange({ ...filters, visibility: visibility as PointFilters["visibility"] })
          }
          options={[
            { value: "any", label: "Shown or hidden" },
            { value: "hidden", label: `Hidden (${list.points.filter((p) => !p.visible).length})` },
            {
              value: "duplicate_copy",
              label: `Hidden: duplicate copies (${list.points.filter(pointIsHiddenCopy).length})`,
            },
            {
              value: "stopped",
              label: `Hidden: stopped at the station (${list.points.filter(pointIsHiddenStopped).length})`,
            },
          ]}
          className="min-w-52"
        />
        <span className="text-[var(--muted)]">·</span>
        <Button size="sm"
          disabled={busy || shown.length === 0}
          onClick={() => onSelectionChange(new Set(shown.map((p) => p.pointId)))}
        >
          Select all {shown.length} shown
        </Button>
        <Button size="sm"
          disabled={busy || selected.size === 0}
          onClick={() => onSelectionChange(new Set())}
        >
          Select none
        </Button>
        <span aria-live="polite">
          {selected.size} selected
        </span>
      </div>

      {/*
        The bulk form. Disabled, not hidden, with nothing selected: a control
        that appears and disappears teaches people to hunt for it.
      */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-[var(--muted)]">On the selection, set</span>
        <select
          className={FIELD}
          aria-label="Role to set on the selected points"
          value={bulk.role}
          disabled={busy || selected.size === 0}
          onChange={(e) => onBulkChange({ ...bulk, role: e.target.value })}
        >
          <option value="">Role: leave as is</option>
          <option value="__clear__">Clear the role</option>
          {groups.map((group) => (
            <optgroup key={group.key} label={group.label}>
              {group.roles.map((role) => (
                <option key={role.pointRole} value={role.pointRole}>
                  {role.displayName}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <select
          className={FIELD}
          aria-label="Equipment to set on the selected points"
          value={bulk.equipment}
          disabled={busy || selected.size === 0 || !hasBuilding}
          title={hasBuilding ? undefined : "This station is attached to no building, so it has no equipment."}
          onChange={(e) => onBulkChange({ ...bulk, equipment: e.target.value })}
        >
          <option value="">Equipment: leave as is</option>
          <option value="__clear__">Detach from equipment</option>
          {(equipment?.equipment ?? []).map((item) => (
            <option key={item.equipmentId} value={item.equipmentId}>
              {item.name}
              {item.equipTypeName !== null ? ` (${item.equipTypeName})` : ""}
            </option>
          ))}
          <option value="__new__">New equipment…</option>
        </select>
        <Button size="sm"
          disabled={busy || selected.size === 0 || (bulk.role === "" && bulk.equipment === "")}
          onClick={onStageBulk}
        >
          Apply to {selected.size} {noun(selected.size)}
        </Button>
      </div>

      {pending !== null && (
        <p className="flex flex-wrap items-center gap-2 rounded-[var(--radius-control)] border px-3 py-2 text-xs" style={TONE_STYLE.warn} role="alertdialog">
          <span>{pending.sentence}</span>
          <Button size="sm"  disabled={busy} onClick={onConfirmBulk}>
            Confirm
          </Button>
          <Button size="sm"  disabled={busy} onClick={onCancelBulk}>
            Cancel
          </Button>
        </p>
      )}

      {/*
        Hidden, on a selection (2026-11-20). A hidden point keeps being
        collected and stays in every data-loss figure; it leaves the browsing
        screens, reports, Analyze and the stuck-value check. Built for a JACE's
        local copies of a station collected on its own (CEI_JCI_N2's AHU_7/*,
        which log 0). Confirmed with the count, audited per point.
      */}
      {onStageVisibility !== undefined && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[var(--muted)]">On the selection</span>
          <Button size="sm"
            disabled={busy || selected.size === 0}
            onClick={() => onStageVisibility(false)}
          >
            Hide {selected.size} {noun(selected.size)}…
          </Button>
          <Button size="sm"
            disabled={busy || selected.size === 0}
            onClick={() => onStageVisibility(true)}
          >
            Show {selected.size} {noun(selected.size)}…
          </Button>
          <span className="text-[var(--muted)]">
            Hidden points keep being collected; they are left out of reports, Analyze and the
            stuck-value check.
          </span>
        </div>
      )}

      {visibilityPlan !== null && (
        <p
          className="flex flex-wrap items-center gap-2 rounded-[var(--radius-control)] border px-3 py-2 text-xs"
          style={TONE_STYLE.warn}
          role="alertdialog"
          data-testid="bas-visibility-confirm"
        >
          <span>{visibilityPlan.sentence}</span>
          <Button size="sm" disabled={busy} onClick={onConfirmVisibility}>
            Confirm
          </Button>
          <Button size="sm" disabled={busy} onClick={onCancelVisibility}>
            Cancel
          </Button>
        </p>
      )}

      {/*
        Suggestions. The counts and a button that opens a preview - never
        applied on their own. Disabled, not hidden, at zero, so the absence
        of suggestions on a station reads as "none" rather than as a feature
        that is not there. Medium suggestions are applied from their own row
        only, one click each.
      */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-[var(--muted)]">
          {levels.high + levels.medium}{" "}
          {levels.high + levels.medium === 1 ? "suggestion" : "suggestions"} from point names
          ({levels.high} high-confidence, {levels.medium} medium), applied only when clicked.
          Medium ones are applied from their own row.
        </span>
        <Button size="sm"
          disabled={busy || levels.high === 0 || suggestionsOpen}
          onClick={onStageSuggestions}
        >
          Apply all {levels.high} high-confidence…
        </Button>
      </div>

      {/*
        Equipment from name prefixes (2026-11-19). A station on no building
        has nowhere to put equipment; the button says so rather than hiding.
      */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-[var(--muted)]">
          {prefixGroups === 0
            ? "No point name on this station starts with a unit that still needs equipment."
            : `${prefixGroups} ${prefixGroups === 1 ? "unit" : "units"} in the point names still ${
                prefixGroups === 1 ? "has" : "have"
              } points with no equipment.`}
        </span>
        <Button size="sm"
          disabled={busy || !hasBuilding || prefixGroups === 0 || prefixesOpen}
          title={hasBuilding ? undefined : "This station is attached to no building, so it has no equipment."}
          onClick={onStagePrefixes}
        >
          {newFromPrefixes > 0
            ? `Create ${newFromPrefixes} ${newFromPrefixes === 1 ? "piece" : "pieces"} of equipment from name prefixes…`
            : `Review ${prefixGroups} ${prefixGroups === 1 ? "unit" : "units"} from name prefixes…`}
        </Button>
      </div>

      <p className="text-xs text-[var(--muted)]">{ROLE_RIPPLE_NOTE}</p>
    </div>
  );
}

// ------------------------------------------------------------- the table

/**
 * The list itself. Pure - no fetch, no hooks of its own - so tests can render
 * it with a payload whose counts disagree and read the alarm off the HTML.
 * Exported for that reason, re-exported from settings-view.tsx.
 *
 * EVERYTHING the service returned is drawn. Nothing here filters on
 * `collected` or on `visible`: an uncollected point is the row somebody most
 * needs to see, and a HIDDEN point must stay on this list too - this is
 * where it gets shown again (B8.3).
 *
 * What narrows the rows is the search box (B8.4) and the filters (B8.5),
 * and they narrow what is DRAWN, not what was fetched: the counts above the
 * table are still the service's, the alarm still compares the service's two
 * numbers, and the narrowing reports its own "N of M match" beside them.
 *
 * The pickers and the selection render only when their handlers are passed,
 * so a static render (and the B8.2-B8.4 tests) sees the list as it was.
 */
export function PointsTable({
  list,
  expectedTotal,
  query = "",
  onQueryChange,
  rowFilter,
  vocabularies = null,
  equipment = null,
  selected,
  onSelectionChange,
  onToggleVisible,
  onUnhide,
  onSaveLabel,
  onSetRole,
  onSetEquipment,
  onNewEquipment,
  onApplySuggestion,
  busy = false,
}: {
  list: StationPointsList;
  /** The tree's own count for the row above, so a stale tree is named as such. */
  expectedTotal: number;
  /** The search term. Blank draws every row. */
  query?: string;
  /** Absent in a static render; the search box is then read-only. */
  onQueryChange?: (query: string) => void;
  /** The filters (B8.5), as a predicate. Absent draws every row the search leaves. */
  rowFilter?: (point: SettingsPoint) => boolean;
  /** The vocabulary for the role picker. Null renders the role as text. */
  vocabularies?: BasVocabularies | null;
  /** The building's equipment for the picker. Null means the station has no building. */
  equipment?: SettingsEquipment[] | null;
  /** The selection (B8.5). Absent hides the checkbox column. */
  selected?: ReadonlySet<string>;
  onSelectionChange?: (next: ReadonlySet<string>) => void;
  /** Absent in a static render; the checkbox is then read-only. */
  onToggleVisible?: (point: SettingsPoint, visible: boolean) => void;
  /** Unhide a dead copy the platform hid (2026-11-23). Absent: no button. */
  onUnhide?: (point: SettingsPoint) => Promise<void>;
  /** Absent in a static render; the label is then plain text. */
  onSaveLabel?: (point: SettingsPoint, label: string | null) => Promise<void>;
  onSetRole?: (point: SettingsPoint, role: string | null) => Promise<void>;
  onSetEquipment?: (point: SettingsPoint, equipmentId: string | null) => Promise<void>;
  onNewEquipment?: (point: SettingsPoint) => void;
  onApplySuggestion?: (point: SettingsPoint) => Promise<void>;
  busy?: boolean;
}) {
  const { rendered, inDatabase } = list.pointsAccountedFor;
  const { alarm } = pointsCountState(list.pointsAccountedFor);
  const missing = inDatabase - rendered;
  const noun = (n: number) => (n === 1 ? "point" : "points");
  const searching = query.trim().length > 0;
  const shown = list.points.filter(
    (point) => pointMatchesQuery(point, query) && (rowFilter === undefined || rowFilter(point)),
  );
  const narrowed = shown.length !== list.points.length;
  const selectable = selected !== undefined && onSelectionChange !== undefined;
  const columns = 11 + (selectable ? 1 : 0);
  const [editing, setEditing] = useState<SettingsPoint | null>(null);

  return (
    <div className="mt-3 space-y-2">
      {/*
        The accounting check, said out loud only when it fails. `inDatabase` is
        counted by a query with no joins; `rendered` is what the joined list
        query returned.
      */}
      {alarm && (
        <p className="rounded-[var(--radius-row)] border p-3 text-xs" style={TONE_STYLE.bad} role="alert">
          This list shows {rendered} of the {inDatabase} {noun(inDatabase)} the
          database holds for this station, so {missing} could not be placed and{" "}
          {missing === 1 ? "is" : "are"} not on this screen. Report this - a
          point missing from Settings may still be collecting, or may have
          stopped.
        </p>
      )}

      {!alarm && inDatabase !== expectedTotal && (
        <p className="text-xs text-[var(--muted)]">
          The tree counted {expectedTotal} {noun(expectedTotal)} for this
          station when it loaded; the database now holds {inDatabase}. Reload
          to refresh the station row.
        </p>
      )}

      <p className="text-xs text-[var(--muted)]">
        {inDatabase} {noun(inDatabase)} in the database for this station,{" "}
        {rendered} listed.
      </p>

      {list.points.length === 0 ? (
        <p className="text-xs text-[var(--muted)]">
          No points registered. Run discover against this station to register
          its histories.
        </p>
      ) : (
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <SearchBar
              label="Search this station's points by any of their names, their role or their equipment"
              placeholder="Search by label, station name, Niagara name, role or equipment (e.g. VAV$2d8)"
              value={query}
              onChange={(next) => onQueryChange?.(next)}
              hotkey={false}
              className="w-full max-w-md"
            />
            {narrowed && (
              <span className="text-xs text-[var(--muted)]">
                {shown.length} of {list.points.length} {noun(list.points.length)} match
              </span>
            )}
          </div>
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--surface)] text-left">
                <tr className="text-left text-[var(--muted)]">
                  {selectable && (
                    <th className="eyebrow py-2 pr-2 text-[var(--muted)]">
                      <span className="sr-only">Select</span>
                    </th>
                  )}
                  <th
                    className="eyebrow py-2 pr-3 text-[var(--muted)]"
                    title="What a person calls this point. Shown in Point Explorer and Collection Health in place of the station's name, and nowhere else. Blank means the station's name is used. A label replaces the station's name on those screens; it never changes what the collector asks the station for."
                  >
                    Label
                  </th>
                  <th
                    className="eyebrow py-2 pr-3 text-[var(--muted)]"
                    title="The oBIX history key, exactly as the station spells it. This is what the collector asks the station for, so the Niagara name is never editable."
                  >
                    Niagara name
                  </th>
                  <th
                    className="eyebrow py-2 pr-3 text-[var(--muted)]"
                    title="What the station reports for this history. Not the person's label - that is the Label column."
                  >
                    Station name
                  </th>
                  <th
                    className="eyebrow py-2 pr-3 text-[var(--muted)]"
                    title="What the point measures or commands, from the vocabulary. Not cosmetic: the setpoint and command/status pairings, the unclassified count and the Analyze catalogue all judge a point by its role, so a wrong role is judged by the wrong rule. Blank means nobody has looked."
                  >
                    Role
                  </th>
                  <th
                    className="eyebrow py-2 pr-3 text-[var(--muted)]"
                    title="The equipment this point belongs to. A point pairs with its setpoint only through shared equipment, so a point with none is outside every cross-equipment comparison."
                  >
                    Equipment
                  </th>
                  <th
                    className="eyebrow py-2 pr-3 text-[var(--muted)]"
                    title="What a name pattern would classify this point as. Never applied on its own: nothing is written until the button is clicked. A point with no confident pattern shows none."
                  >
                    Suggestion
                  </th>
                  <th className="eyebrow py-2 pr-3 text-[var(--muted)]">Collected</th>
                  <th className="eyebrow py-2 pr-3 text-[var(--muted)]">Completeness</th>
                  <th
                    className="eyebrow py-2 pr-3 text-[var(--muted)]"
                    title="How long the station keeps this history before overwriting it. Measured from the shortest span its full buffer has been seen to hold, or configured from capacity x interval. A buffer that has never filled has overwritten nothing and reads Not full yet."
                  >
                    Roll horizon
                  </th>
                  <th
                    className="eyebrow py-2 pr-3 text-[var(--muted)]"
                    title="Whether the value is still changing. A measured quantity - a temperature, a pressure, a damper position - is judged against a threshold for its kind; a setpoint, a status or command point, or a point with no role is not judged and says so. A flag means go and look, not that the sensor is confirmed dead."
                  >
                    Value
                  </th>
                  <th
                    className="eyebrow py-2 text-[var(--muted)]"
                    title="Whether the point appears in Point Explorer and the Collection Health table. Unticking hides it from those two screens only: it is still collected and still counts in every risk figure."
                  >
                    Shown
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((point) => (
                  <PointRow
                    key={point.pointId}
                    point={point}
                    vocabularies={vocabularies}
                    equipment={equipment}
                    selected={selectable ? selected.has(point.pointId) : null}
                    onSelect={
                      selectable
                        ? (checked) => {
                            const next = new Set(selected);
                            if (checked) next.add(point.pointId);
                            else next.delete(point.pointId);
                            onSelectionChange(next);
                          }
                        : undefined
                    }
                    onToggleVisible={onToggleVisible}
                    onUnhide={onUnhide}
                    onSaveLabel={onSaveLabel}
                    onEdit={onSaveLabel === undefined ? undefined : setEditing}
                    onSetRole={onSetRole}
                    onSetEquipment={onSetEquipment}
                    onNewEquipment={onNewEquipment}
                    onApplySuggestion={onApplySuggestion}
                    busy={busy}
                  />
                ))}
                {narrowed && shown.length === 0 && (
                  <tr className="border-t border-[var(--divider-soft)]">
                    <td className="py-2 text-[var(--muted)]" colSpan={columns}>
                      {searching
                        ? `No point on this station matches "${query.trim()}" by label, station name, Niagara name, role or equipment`
                        : "No point on this station matches the filters"}
                      . Clear {searching ? "the search" : "them"} to see all{" "}
                      {list.points.length}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {editing !== null && (
        <PointDrawer
          key={editing.pointId}
          point={list.points.find((p) => p.pointId === editing.pointId) ?? editing}
          vocabularies={vocabularies}
          equipment={equipment}
          onSaveLabel={onSaveLabel}
          onSetRole={onSetRole}
          onSetEquipment={onSetEquipment}
          onToggleVisible={onToggleVisible}
          onNewEquipment={onNewEquipment}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function PointRow({
  point,
  vocabularies,
  equipment,
  selected,
  onSelect,
  onToggleVisible,
  onUnhide,
  onSaveLabel,
  onEdit,
  onSetRole,
  onSetEquipment,
  onNewEquipment,
  onApplySuggestion,
  busy,
}: {
  point: SettingsPoint;
  vocabularies: BasVocabularies | null;
  equipment: SettingsEquipment[] | null;
  /** Null when there is no selection column. */
  selected: boolean | null;
  onSelect?: (checked: boolean) => void;
  onToggleVisible?: (point: SettingsPoint, visible: boolean) => void;
  onUnhide?: (point: SettingsPoint) => Promise<void>;
  onSaveLabel?: (point: SettingsPoint, label: string | null) => Promise<void>;
  onEdit?: (point: SettingsPoint) => void;
  onSetRole?: (point: SettingsPoint, role: string | null) => Promise<void>;
  onSetEquipment?: (point: SettingsPoint, equipmentId: string | null) => Promise<void>;
  onNewEquipment?: (point: SettingsPoint) => void;
  onApplySuggestion?: (point: SettingsPoint) => Promise<void>;
  busy: boolean;
}) {
  const collected = describeCollected(point);
  const completeness = describePointCompleteness(point);
  const plausibility = describePlausibility(point.plausibility, point.unit);
  const name = pointDisplayName(point);
  // "Not checked · role not set" sits two columns right of the role picker.
  // When the picker is live the words are the door: a label for the row's
  // select, so clicking them focuses it. No new control, the same sentence.
  const pointsAtRolePicker =
    onSetRole !== undefined &&
    vocabularies !== null &&
    point.plausibility.state === "not_checked" &&
    point.plausibility.notCheckedReason === "no_role";

  return (
    <tr className="group border-t border-[var(--divider-soft)] align-top">
      {selected !== null && (
        <td className="py-2 pr-2">
          <input
            type="checkbox"
            checked={selected}
            disabled={busy}
            aria-label={`Select ${name}`}
            onChange={(event) => onSelect?.(event.target.checked)}
          />
        </td>
      )}
      <td className="py-2 pr-3">
        <LabelCell point={point} editable={onSaveLabel !== undefined} onEdit={onEdit} />
      </td>
      <td className="py-2 pr-3 font-mono">{point.niagaraHistoryName}</td>
      <td className="py-2 pr-3">{point.niagaraDisplayName ?? EMPTY}</td>
      <td className="py-2 pr-3">
        <RoleCell point={point} vocabularies={vocabularies} onSet={onSetRole} busy={busy} />
      </td>
      <td className="py-2 pr-3">
        <EquipmentCell
          point={point}
          equipment={equipment}
          onSet={onSetEquipment}
          onNew={onNewEquipment}
          busy={busy}
        />
      </td>
      <td className="py-2 pr-3">
        <SuggestionCell point={point} onApply={onApplySuggestion} busy={busy} />
      </td>
      <td className="py-2 pr-3">
        <span style={{ color: TONE_INK[collected.tone] }}>{collected.label}</span>
        {collected.detail !== null && (
          <span className="text-[var(--muted)]"> · {collected.detail}</span>
        )}
      </td>
      <td className="py-2 pr-3" style={{ color: TONE_INK[completeness.tone] }}>
        {completeness.label}
      </td>
      <td className="py-2 pr-3 tabular-nums">
        <HorizonCell horizon={point.horizon} />
      </td>
      <td className="py-2 pr-3 tabular-nums">
        <span style={{ color: TONE_INK[plausibility.tone] }}>{plausibility.label}</span>
        {plausibility.detail !== null &&
          (pointsAtRolePicker ? (
            <label
              htmlFor={roleSelectId(point)}
              className="cursor-pointer text-[var(--muted)] underline decoration-dotted"
              title="Click to set the role. A point is judged only once its role names a measured quantity."
            >
              {" "}· {plausibility.detail}
            </label>
          ) : (
            <span className="text-[var(--muted)]"> · {plausibility.detail}</span>
          ))}
        {/* The stuck-value warning suggests Hide for a copy (2026-11-20). */}
        {point.plausibility.state === "flat" && (
          <span className="text-[var(--muted)]" title={STUCK_HIDE_SUGGESTION} data-testid="bas-flat-hide-hint">
            {" "}· a copy? hide it
          </span>
        )}
      </td>
      <td className="py-2">
        <label
          className="inline-flex items-center gap-1.5"
          title="Hidden: still collected and counted in every data-loss figure; left out of the browsing screens, reports, Analyze and the stuck-value check."
        >
          <input
            type="checkbox"
            checked={point.visible}
            readOnly={onToggleVisible === undefined}
            onChange={(event) => onToggleVisible?.(point, event.target.checked)}
            aria-label={`Show ${name} on the browsing screens, in reports and in Analyze`}
          />
          {point.visible ? "Shown" : "Hidden"}
        </label>
        {/* A dead copy the platform hid (2026-11-23): what it copies, and Unhide. */}
        {pointIsHiddenCopy(point) && (
          <span className="block text-[var(--muted)]" data-testid="bas-point-copy-of">
            automatically
            {point.duplicateOf !== null && <> · {describeCopyOf(point.duplicateOf)}</>}
            {onUnhide !== undefined && (
              <>
                {" "}
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void onUnhide(point)}
                  title="Show this point again. It becomes a person's choice, and is never hidden automatically again."
                >
                  Unhide
                </Button>
              </>
            )}
          </span>
        )}
        {/* A history stopped or empty at the station (2026-12-07): which, since when, and Unhide. */}
        {pointIsHiddenStopped(point) && (
          <span
            className="block text-[var(--muted)]"
            data-testid="bas-point-stopped"
            title={RISK_EXPLANATION[point.hiddenReason === "empty_at_station" ? "empty_at_station" : "stopped_at_station"]}
          >
            automatically ·{" "}
            {describeStoppedRow(point)}
            {onUnhide !== undefined && (
              <>
                {" "}
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void onUnhide(point)}
                  title="Show this point again. It becomes a person's choice, and is never hidden automatically again. A stopped history then reads OK, because nothing is being lost; an empty one reads Never collected and counts at risk until it records."
                >
                  Unhide
                </Button>
              </>
            )}
          </span>
        )}
      </td>
    </tr>
  );
}

/** The role select's id, so the Value cell's "role not set" can be its label. */
function roleSelectId(point: SettingsPoint): string {
  return `bas-role-${point.pointId}`;
}

/**
 * The role picker (B8.5): the 91 roles in four groups, with "No role" first.
 * Text when there is no handler or no vocabulary. The change is sent at once
 * - a select has no half-typed state worth a Save button - and the list is
 * refetched, so the cell shows what the database holds.
 */
/** The role picker: the 91 roles in their four groups, or "No role". The same control in the row and the drawer. */
function RoleSelect({
  id,
  value,
  vocabularies,
  disabled,
  ariaLabel,
  title,
  onChange,
}: {
  id?: string;
  value: string | null;
  vocabularies: BasVocabularies;
  disabled: boolean;
  ariaLabel: string;
  title?: string;
  onChange: (role: string | null) => void;
}) {
  const groups = useMemo(() => groupRoles(vocabularies.roles), [vocabularies.roles]);
  return (
    <select
      id={id}
      className={FIELD + " min-w-[11rem]"}
      value={value ?? ""}
      disabled={disabled}
      aria-label={ariaLabel}
      title={title}
      onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}
    >
      <option value="">No role</option>
      {groups.map((group) => (
        <optgroup key={group.key} label={group.label}>
          {group.roles.map((role) => (
            <option key={role.pointRole} value={role.pointRole} title={role.description}>
              {role.displayName}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function RoleCell({
  point,
  vocabularies,
  onSet,
  busy,
}: {
  point: SettingsPoint;
  vocabularies: BasVocabularies | null;
  onSet?: (point: SettingsPoint, role: string | null) => Promise<void>;
  busy: boolean;
}) {
  if (onSet === undefined || vocabularies === null) {
    return (
      <span title={point.pointRole ?? undefined}>
        {point.roleName ?? point.pointRole ?? EMPTY}
      </span>
    );
  }
  return (
    <RoleSelect
      id={roleSelectId(point)}
      value={point.pointRole}
      vocabularies={vocabularies}
      disabled={busy}
      ariaLabel={`Role for ${pointDisplayName(point)}`}
      title={point.pointRole ?? "No role. Nobody has looked at this point yet."}
      onChange={(role) => void onSet(point, role)}
    />
  );
}

/**
 * The equipment picker (B8.5): the building's equipment, "None", and "New
 * equipment…", which opens the inline form. Text when there is no handler.
 * A station with no building has no equipment to offer and the cell says so.
 */
/** The equipment picker: the building's equipment, "None", and "New equipment…" when a form can open. */
function EquipmentSelect({
  value,
  equipment,
  disabled,
  ariaLabel,
  onChange,
  onNew,
}: {
  value: string | null;
  equipment: SettingsEquipment[];
  disabled: boolean;
  ariaLabel: string;
  onChange: (equipmentId: string | null) => void;
  onNew?: () => void;
}) {
  return (
    <select
      className={FIELD + " min-w-[11rem]"}
      value={value ?? ""}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(event) => {
        const next = event.target.value;
        if (next === "__new__") {
          onNew?.();
          return;
        }
        onChange(next === "" ? null : next);
      }}
    >
      <option value="">None</option>
      {equipment.map((item) => (
        <option key={item.equipmentId} value={item.equipmentId}>
          {item.name}
          {item.equipTypeName !== null ? ` (${item.equipTypeName})` : ""}
        </option>
      ))}
      {onNew !== undefined && <option value="__new__">New equipment…</option>}
    </select>
  );
}

function EquipmentCell({
  point,
  equipment,
  onSet,
  onNew,
  busy,
}: {
  point: SettingsPoint;
  equipment: SettingsEquipment[] | null;
  onSet?: (point: SettingsPoint, equipmentId: string | null) => Promise<void>;
  onNew?: (point: SettingsPoint) => void;
  busy: boolean;
}) {
  if (onSet === undefined) {
    return <>{point.equipmentName ?? EMPTY}</>;
  }
  if (equipment === null) {
    return (
      <span
        className="text-[var(--muted)]"
        title="This station is attached to no building. Equipment belongs to a building, so attach the station first."
      >
        {point.equipmentName ?? "No building"}
      </span>
    );
  }
  return (
    <EquipmentSelect
      value={point.equipmentId}
      equipment={equipment}
      disabled={busy}
      ariaLabel={`Equipment for ${pointDisplayName(point)}`}
      onChange={(equipmentId) => void onSet(point, equipmentId)}
      onNew={onNew === undefined ? undefined : () => onNew(point)}
    />
  );
}

/**
 * The suggestion, as a sentence and a button (B8.5). Nothing happens until
 * the button is clicked. A point with no confident pattern renders a dash,
 * and that dash is the whole point of the Temp1-Temp3 test.
 */
function SuggestionCell({
  point,
  onApply,
  busy,
}: {
  point: SettingsPoint;
  onApply?: (point: SettingsPoint) => Promise<void>;
  busy: boolean;
}) {
  if (point.suggestion === null) return EMPTY;
  const text = describeSuggestion(point.suggestion);
  return (
    <span className="inline-flex flex-wrap items-center gap-1" title={point.suggestion.confidence}>
      <span>{text}</span>
      <LevelPill level={point.suggestion.level} />
      {onApply !== undefined && (
        <Button size="sm"
          disabled={busy}
          ariaLabel={`Apply the suggestion ${text} to ${pointDisplayName(point)}`}
          onClick={() => void onApply(point)}
        >
          Apply
        </Button>
      )}
    </span>
  );
}

/**
 * The Label cell (B8.4): text until clicked, then an input with Save and
 * Cancel. Enter saves, Escape cancels. Saving a blank clears the label, and
 * the cell says so rather than leaving a person to wonder whether an empty
 * box is "no change" or "no label".
 *
 * The input is seeded with the current label, never with the Niagara name:
 * pre-filling it with the fallback would invite people to save the station's
 * own name as a label, which is a copy that stops tracking discover.
 */
/**
 * The point's display name, with the pencil that opens its drawer (2026-11-10).
 *
 * The name is what the browsing screens call the point - the label when one
 * is set, Niagara's name otherwise - and the pencil appears on hover and on
 * focus, so renaming is discoverable from the row rather than from a column
 * heading. An unlabelled point says so beneath its name. Read-only renders
 * (no handler) show the name and nothing else.
 */
function LabelCell({
  point,
  editable,
  onEdit,
}: {
  point: SettingsPoint;
  editable: boolean;
  onEdit?: (point: SettingsPoint) => void;
}) {
  const name = pointDisplayName(point);
  if (!editable) {
    return <span className="font-medium">{name}</span>;
  }
  return (
    <span className="inline-flex flex-col gap-0.5">
      <span className="inline-flex items-center gap-1.5">
        <span className="font-medium">{name}</span>
        <button
          type="button"
          aria-label={`Edit the label for ${name}`}
          title={point.label === null ? "Add a label, set the role and equipment, or hide the point" : "Edit this point"}
          onClick={() => onEdit?.(point)}
          className="rounded p-0.5 text-[var(--muted)] opacity-0 transition-opacity hover:text-[var(--foreground)] focus:opacity-100 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"
        >
          <Pencil size={13} aria-hidden="true" />
        </button>
      </span>
      {point.label === null && <span className="text-[0.6875rem] text-[var(--muted)]">Add label</span>}
    </span>
  );
}

// -------------------------------------------------------------- equipment

/**
 * The building's equipment, under the Points list (B8.5): name, type, parent,
 * notes, how many points, Edit and Delete. Collapsed by default - the list is
 * about points - and carrying its own counting guard like every list here.
 */
function EquipmentPanel({
  equipment,
  open,
  onToggle,
  onNew,
  onEdit,
  onDelete,
  busy,
}: {
  equipment: BuildingEquipmentList | null;
  open: boolean;
  onToggle: () => void;
  onNew: () => void;
  onEdit: (item: SettingsEquipment) => void;
  onDelete: (item: SettingsEquipment) => void;
  busy: boolean;
}) {
  const count = equipment?.equipment.length ?? 0;
  const alarm =
    equipment !== null && pointsCountState(equipment.equipmentAccountedFor).alarm;
  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm"  ariaExpanded={open} onClick={onToggle}>
          {open ? "Hide equipment" : `Equipment in this building (${count})`}
        </Button>
        <Button size="sm"  disabled={busy} onClick={onNew}>
          New equipment
        </Button>
      </div>
      {alarm && equipment !== null && (
        <p className="rounded-[var(--radius-row)] border p-3 text-xs" style={TONE_STYLE.bad} role="alert">
          This list shows {equipment.equipmentAccountedFor.rendered} of the{" "}
          {equipment.equipmentAccountedFor.inDatabase} pieces of equipment the database
          holds for this building. Report this.
        </p>
      )}
      {open && equipment !== null && (
        equipment.equipment.length === 0 ? (
          <p className="text-xs text-[var(--muted)]">
            No equipment in this building yet. Create the air handler or rooftop unit
            first, then the boxes it serves with it as their parent.
          </p>
        ) : (
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--surface)] text-left text-[var(--muted)]">
                <tr>
                  <th className="eyebrow py-2 pr-3 text-[var(--muted)]">Name</th>
                  <th className="eyebrow py-2 pr-3 text-[var(--muted)]">Type</th>
                  <th className="eyebrow py-2 pr-3 text-[var(--muted)]" title="The equipment this one is served by: a VAV box under its rooftop unit.">
                    Under
                  </th>
                  <th className="eyebrow py-2 pr-3 text-[var(--muted)]">Notes</th>
                  <th className="eyebrow py-2 pr-3 text-[var(--muted)]">Points</th>
                  <th className="eyebrow py-2 text-[var(--muted)]">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {equipment.equipment.map((item) => (
                  <tr key={item.equipmentId} className="border-t border-[var(--divider-soft)] align-top">
                    <td className="py-2 pr-3">{item.name}</td>
                    <td className="py-2 pr-3">{item.equipTypeName ?? item.equipType ?? EMPTY}</td>
                    <td className="py-2 pr-3">{item.parentName ?? EMPTY}</td>
                    <td className="py-2 pr-3">{item.notes ?? EMPTY}</td>
                    <td className="py-2 pr-3 tabular-nums">{item.pointCount}</td>
                    <td className="py-2">
                      <span className="inline-flex gap-1">
                        <Button size="sm"  disabled={busy} onClick={() => onEdit(item)}>
                          Edit
                        </Button>
                        <Button size="sm"
                          disabled={busy || item.pointCount > 0}
                          title={
                            item.pointCount > 0
                              ? `${item.pointCount} ${item.pointCount === 1 ? "point is" : "points are"} attached. Detach them first.`
                              : undefined
                          }
                          onClick={() => onDelete(item)}
                        >
                          Delete
                        </Button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}

interface EquipmentValues {
  name: string;
  equipType: string;
  parentEquipmentId: string;
  notes: string;
}

/**
 * Create or edit equipment inline (B8.5): name, type from the vocabulary,
 * optional parent on the same building, optional notes. The parent is a
 * select over the building's equipment minus itself, so a VAV can be put
 * under the RTU at creation or afterwards.
 */
function EquipmentForm({
  state,
  vocabularies,
  equipment,
  busy,
  onSubmit,
  onCancel,
}: {
  state: EquipmentFormState;
  vocabularies: BasVocabularies;
  equipment: SettingsEquipment[];
  busy: boolean;
  onSubmit: (values: EquipmentValues) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<EquipmentValues>({
    name: state.equipment?.name ?? "",
    equipType: state.equipment?.equipType ?? "",
    parentEquipmentId: state.equipment?.parentEquipmentId ?? "",
    notes: state.equipment?.notes ?? "",
  });
  const set = (patch: Partial<EquipmentValues>) =>
    setValues((current) => ({ ...current, ...patch }));
  const parents = equipment.filter((e) => e.equipmentId !== state.equipment?.equipmentId);
  const byCategory = useMemo(() => {
    const map = new Map<string, BasVocabularies["equipmentTypes"]>();
    for (const type of vocabularies.equipmentTypes) {
      const list = map.get(type.category) ?? [];
      list.push(type);
      map.set(type.category, list);
    }
    return [...map.entries()];
  }, [vocabularies]);
  const attaching = state.attachTo.length;

  return (
    <form
      className="mt-3 space-y-2 rounded-[var(--radius-row)] border border-[var(--border)] bg-[var(--surface)] p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit(values);
      }}
    >
      <h4 className="text-xs font-medium text-[var(--foreground)]">
        {state.mode === "edit" ? `Edit ${state.equipment?.name ?? "equipment"}` : "New equipment"}
        {attaching > 0 &&
          ` - then attach ${attaching} selected ${attaching === 1 ? "point" : "points"} to it`}
      </h4>
      <div className="flex flex-wrap items-end gap-3 text-xs">
        <label className="block text-[var(--muted)]">
          Name
          <input
            className={`${FIELD} mt-1 block w-40`}
            type="text"
            value={values.name}
            maxLength={120}
            required
            autoFocus
            placeholder="RTU-1, VAV-3"
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        <label className="block text-[var(--muted)]">
          Type
          <select
            className={`${FIELD} mt-1 block`}
            value={values.equipType}
            required
            onChange={(e) => set({ equipType: e.target.value })}
          >
            <option value="">Choose a type…</option>
            {byCategory.map(([category, types]) => (
              <optgroup key={category} label={category.replace(/_/g, " ")}>
                {types.map((type) => (
                  <option key={type.equipType} value={type.equipType}>
                    {type.displayName}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="block text-[var(--muted)]">
          Under (optional)
          <select
            className={`${FIELD} mt-1 block`}
            value={values.parentEquipmentId}
            onChange={(e) => set({ parentEquipmentId: e.target.value })}
          >
            <option value="">No parent</option>
            {parents.map((item) => (
              <option key={item.equipmentId} value={item.equipmentId}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-[var(--muted)]">
          Notes (optional)
          <input
            className={`${FIELD} mt-1 block w-48`}
            type="text"
            value={values.notes}
            maxLength={2000}
            placeholder="Serves 130-132"
            onChange={(e) => set({ notes: e.target.value })}
          />
        </label>
        <Button size="sm" type="submit"  disabled={busy || values.name.trim() === "" || values.equipType === ""}>
          {state.mode === "edit" ? "Save" : "Create"}
        </Button>
        <Button size="sm"  disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * One point, in a drawer (2026-11-10): the display name, the role and
 * equipment pickers the row already had, Shown or Hidden, and the Niagara
 * name as the one thing that cannot change. Save writes only what changed,
 * through the same four single-field requests the row uses - label, role,
 * equipment, visibility - so the audit rows are the ones those requests
 * already write. Nothing here is a new endpoint.
 */
function PointDrawer({
  point,
  vocabularies,
  equipment,
  onSaveLabel,
  onSetRole,
  onSetEquipment,
  onToggleVisible,
  onNewEquipment,
  onClose,
}: {
  point: SettingsPoint;
  vocabularies: BasVocabularies | null;
  equipment: SettingsEquipment[] | null;
  onSaveLabel?: (point: SettingsPoint, label: string | null) => Promise<void>;
  onSetRole?: (point: SettingsPoint, role: string | null) => Promise<void>;
  onSetEquipment?: (point: SettingsPoint, equipmentId: string | null) => Promise<void>;
  onToggleVisible?: (point: SettingsPoint, visible: boolean) => void;
  onNewEquipment?: (point: SettingsPoint) => void;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(point.label ?? "");
  const [role, setRole] = useState<string | null>(point.pointRole);
  const [equipmentId, setEquipmentId] = useState<string | null>(point.equipmentId);
  const [visible, setVisible] = useState(point.visible);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nextLabel = label.trim().length === 0 ? null : label.trim();
  const dirty =
    nextLabel !== point.label ||
    role !== point.pointRole ||
    equipmentId !== point.equipmentId ||
    visible !== point.visible;
  const name = pointDisplayName(point);
  // Why it is hidden, when the platform hid it (2026-12-09). The point as
  // saved, not the selection below: it describes what is, not what Save will do.
  const hiddenState = describeHiddenState(point);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      if (nextLabel !== point.label && onSaveLabel !== undefined) await onSaveLabel(point, nextLabel);
      if (role !== point.pointRole && onSetRole !== undefined) await onSetRole(point, role);
      if (equipmentId !== point.equipmentId && onSetEquipment !== undefined) {
        await onSetEquipment(point, equipmentId);
      }
      if (visible !== point.visible && onToggleVisible !== undefined) onToggleVisible(point, visible);
      onClose();
    } catch (cause: unknown) {
      setError(cause instanceof ApiError ? cause.message : "Something went wrong.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-30 flex justify-end">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="flex-1 cursor-default bg-black/20"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Edit ${name}`}
        data-testid="bas-point-drawer"
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
        className="flex h-full w-[26rem] max-w-full flex-col overflow-y-auto border-l border-[var(--border)] bg-[var(--neutral-0)] p-6 shadow-[var(--shadow-soft)]"
      >
        <p className="eyebrow text-[var(--muted)]">Point</p>
        <h2 className="mt-1 font-display text-lg font-semibold leading-tight">{name}</h2>
        {point.niagaraDisplayName !== null && point.niagaraDisplayName !== name && (
          <p className="mt-1 text-xs text-[var(--muted)]">Station name: {point.niagaraDisplayName}</p>
        )}

        <div className="mt-5 space-y-4">
          <div>
            <FieldLabel label="Display name">
              <input
                type="text"
                className={INPUT}
                value={label}
                maxLength={120}
                autoFocus
                disabled={saving || onSaveLabel === undefined}
                aria-label={`Label for ${point.niagaraHistoryName}`}
                placeholder={point.niagaraDisplayName ?? point.niagaraHistoryName}
                onChange={(event) => setLabel(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    if (dirty && !saving) void save();
                  }
                }}
              />
            </FieldLabel>
            <p className="mt-1 text-xs text-[var(--muted)]">
              Shown in Point Explorer and Collection Health in place of the station&apos;s name. Blank
              uses the station&apos;s name.
            </p>
          </div>

          <FieldLabel label="Role">
            {vocabularies === null || onSetRole === undefined ? (
              <span className="text-[0.8125rem]">{point.roleName ?? point.pointRole ?? "No role"}</span>
            ) : (
              <RoleSelect
                value={role}
                vocabularies={vocabularies}
                disabled={saving}
                ariaLabel={`Role for ${name}`}
                onChange={setRole}
              />
            )}
          </FieldLabel>

          <FieldLabel label="Equipment">
            {equipment === null || onSetEquipment === undefined ? (
              <span className="text-[0.8125rem] text-[var(--muted)]">{point.equipmentName ?? "No building"}</span>
            ) : (
              <EquipmentSelect
                value={equipmentId}
                equipment={equipment}
                disabled={saving}
                ariaLabel={`Equipment for ${name}`}
                onChange={setEquipmentId}
                onNew={onNewEquipment === undefined ? undefined : () => onNewEquipment(point)}
              />
            )}
          </FieldLabel>

          <div className="flex flex-col gap-1">
            <span className="text-[0.75rem] text-[var(--muted)]">Browsing screens</span>
            <Segmented
              tone="light"
              label="Shown on the browsing screens"
              options={[
                { value: "shown", label: "Shown" },
                // The reason, while the platform has it hidden; "Hidden" when a person did.
                { value: "hidden", label: hiddenState?.label ?? "Hidden" },
              ]}
              value={visible ? "shown" : "hidden"}
              onChange={(next) => setVisible(next === "shown")}
            />
            {hiddenState !== null && hiddenState.automatic ? (
              <p className="text-xs text-[var(--muted)]" data-testid="bas-point-drawer-hidden-why">
                {hiddenState.detail} Choosing Shown makes it a person&rsquo;s choice, and it is never hidden
                automatically again.
              </p>
            ) : (
              <p className="text-xs text-[var(--muted)]">
                Hidden leaves the browsing screens, reports, Analyze and the stuck-value check. The point is
                still collected and still counts in every data-loss figure.
              </p>
            )}
          </div>

          <div className="rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs">
            <p>
              <span className="text-[var(--muted)]">Niagara name: </span>
              <span className="font-mono">{point.niagaraHistoryName}</span>
            </p>
            <p className="mt-1 text-[var(--muted)]">
              This is the collector&apos;s key and cannot change. It is what the collector asks the
              station for.
            </p>
          </div>
        </div>

        {error !== null && (
          <p className="mt-4 rounded-[var(--radius-control)] border p-3 text-xs" style={TONE_STYLE.bad} role="alert">
            Could not save that change: {error}
          </p>
        )}

        <div className="mt-auto flex gap-2 pt-6">
          <Button onClick={() => void save()} disabled={saving || !dirty} className="font-medium">
            {saving ? "Saving…" : "Save"}
          </Button>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </div>
      </aside>
    </div>
  );
}
