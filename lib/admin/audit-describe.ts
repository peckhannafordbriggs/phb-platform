import type { AuditAction } from "@/lib/audit";
import { isShownOnAuditScreen, SCREEN_AUDIT_ACTIONS } from "./audit-screen";

/**
 * Turning an audit row into a sentence a person can read.
 *
 * This is the point of Phase 10. The table has been written correctly since
 * Phase 3 and read with difficulty ever since: `grant.added` beside two UUIDs is
 * a record, not an answer. Under app-only Graph auth Exchange records the
 * *application* as the sender rather than the person, so for anything touching
 * mail this table is the only record of who did it — which makes "unreadable"
 * closer to "unavailable" than it sounds.
 *
 * Pure, and deliberately separate from the service: it takes a row and a lookup
 * of module display names, and returns a description. No database, no React, so
 * the wording is testable on its own and the same function renders the audit
 * page and the inline history on an employee's detail page. Two renderers would
 * eventually disagree about what an action means.
 */

export interface AuditParty {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
}

/** The shape the service selects. Narrower than the Prisma row on purpose. */
export interface DescribableAuditEvent {
  action: string;
  moduleKey: string | null;
  metadata: unknown;
  actor: AuditParty | null;
  target: AuditParty | null;
}

export interface AuditDescription {
  /** The whole event as one sentence, without the timestamp. */
  sentence: string;
  /** Who acted. "The platform" when the actor is null. */
  actorLabel: string;
  /** Who it was done to, or null for events with no employee subject. */
  targetLabel: string | null;
  /**
   * The target changed their own record rather than an admin changing it.
   *
   * PHASE-10 asks for this specifically. It is recorded two ways and both are
   * honoured: `metadata.self`, written by the position path since Phase 3, and
   * actor id equal to target id, which covers every other action without
   * needing the metadata to have been written.
   */
  self: boolean;
  /**
   * False when the action is not one this file knows.
   *
   * Later phases add actions — mail, jobs — and an audit viewer that invented
   * plausible prose for an action it did not recognise would be worse than one
   * that admitted it. An unknown action renders its raw name.
   */
  known: boolean;
}

/** Display name, falling back to the email, then to something honest. */
function nameOf(party: AuditParty | null): string {
  if (party === null) return "The platform";

  const full = [party.firstName, party.lastName]
    .filter((part): part is string => part !== null && part.trim().length > 0)
    .join(" ")
    .trim();

  return full.length > 0 ? full : party.email;
}

function metadataOf(event: DescribableAuditEvent): Record<string, unknown> {
  const raw = event.metadata;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as Record<string, unknown>;
}

function stringField(meta: Record<string, unknown>, key: string): string | null {
  const value = meta[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

/** "Bid review on Anderson" for a Cost Intelligence run. */
function runSubject(meta: Record<string, unknown>): string {
  return `${stringField(meta, "workflowName") ?? "a workflow"} on ${stringField(meta, "projectName") ?? "a project"}`;
}

/** " (one of 10 in a bulk change)" - B8.5's bulk rows are one per point. */
function bulkSuffix(meta: Record<string, unknown>): string {
  const n = meta.selectionSize;
  const many = typeof n === "number" && n > 1;
  // The two name-derived actions (2026-11-19) say which one they were.
  const source = stringField(meta, "source");
  if (source === "name_prefixes") {
    return many ? ` (one of ${n} attached from name prefixes)` : " (attached from name prefixes)";
  }
  if (source === "suggestions") {
    return many
      ? ` (one of ${n} high-confidence suggestions applied together)`
      : " (a high-confidence suggestion)";
  }
  return many ? ` (one of ${n} in a bulk change)` : " (in a bulk change)";
}

/**
 * A module's display name, or its key when the module is not in the lookup.
 *
 * The key is the fallback rather than a guess, because a module can be
 * deactivated or renamed and its old audit rows still have to render. Nothing
 * here knows any particular module — CLAUDE.md and PHASE-10 both forbid
 * hardcoding a module key, and a lookup keyed on the stable `key` is how this
 * file stays ignorant of which modules exist.
 */
function moduleLabel(
  moduleKey: string | null,
  moduleNames: ReadonlyMap<string, string>,
): string {
  if (moduleKey === null || moduleKey.length === 0) return "a module";
  return moduleNames.get(moduleKey) ?? moduleKey;
}

/** "job 26-104A", or "a project" when the metadata predates the field. */
function fpJob(meta: Record<string, unknown>): string {
  const job = stringField(meta, "jobNumber");
  return job === null ? "a project" : `job ${job}`;
}

/** Freeze Protection field names as a person says them, for `changes` metadata. */
const FP_FIELD_WORDS: Record<string, string> = {
  name: "the name",
  tag: "the tag",
  equipmentType: "the equipment type",
  areaServed: "the area served",
  coil: "the coil type",
  notes: "the notes",
  buildingId: "the building",
  sortOrder: "the order",
  verificationDate: "the verification date",
  transmittedTo: "who it was transmitted to",
  transmittedDate: "the transmittal date",
  status: "the status",
  exposure: "outside air exposure",
  protection: "the protection",
  testFanStops: "the fan test",
  testDamperCloses: "the damper test",
  testValveFullFlow: "the valve test",
  testManualReset: "the reset test",
  tripTempF: "the trip temperature",
  testedBy: "who tested",
  testDate: "the test date",
  elements: "the elements tested",
  notifyWho: "who was notified",
  notifyDate: "the notice date",
  notifyMethod: "the notice method",
  notifyResponse: "the notice response",
  deficiencyDescription: "the deficiency",
  deficiencyOwner: "the deficiency owner",
  deficiencyDue: "the deficiency due date",
  documentedWith: "who it was confirmed with",
  documentedName: "the confirming name",
  documentedDate: "the confirmation date",
  documentedMethod: "the confirmation method",
};

/** The uploaded schedule's file name, quoted, for import rows. */
function fpFile(meta: Record<string, unknown>): string {
  const file = stringField(meta, "fileName");
  return file === null ? "an equipment schedule" : `"${file}"`;
}

/** The unit's name. Rows written before 2026-10-23 called it "tag". */
function fpUnit(meta: Record<string, unknown>): string {
  return stringField(meta, "name") ?? stringField(meta, "tag") ?? "a unit";
}

function fpFields(meta: Record<string, unknown>): string {
  const changes = meta.changes;
  const keys = changes !== null && typeof changes === "object" ? Object.keys(changes) : [];
  if (keys.length === 0) return "details";
  const words = keys.map((k) => FP_FIELD_WORDS[k] ?? k);
  return words.length <= 2 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/**
 * The known actions, as sentence builders.
 *
 * Keyed by the same literals as `AuditAction` so adding a member there without
 * adding a case here is visible: `KNOWN_ACTIONS` is typed as a total record, so
 * this file stops compiling.
 */
type SentenceBuilder = (context: {
  actor: string;
  target: string | null;
  module: string;
  meta: Record<string, unknown>;
  self: boolean;
}) => string;

const KNOWN_ACTIONS: Record<AuditAction, SentenceBuilder> = {
  "login.denied": ({ meta }) => {
    const reason = stringField(meta, "reason");
    const email = stringField(meta, "email");
    const who = email ?? "Someone";
    return reason === null
      ? `${who} was denied sign-in`
      : `${who} was denied sign-in — ${reason}`;
  },

  "employee.provisioned": ({ target }) =>
    `${target ?? "An employee"} signed in for the first time and was added with no access`,

  "employee.profile_completed": ({ target }) =>
    `${target ?? "An employee"} completed their profile`,

  "employee.profile_reset": ({ actor, target }) =>
    `${actor} asked ${target ?? "an employee"} to complete their profile again`,

  "employee.enabled": ({ actor, target }) =>
    `${actor} re-enabled ${target ?? "an employee"}`,

  "employee.disabled": ({ actor, target }) =>
    `${actor} disabled ${target ?? "an employee"}`,

  "employee.admin_granted": ({ actor, target }) =>
    `${actor} made ${target ?? "an employee"} a platform administrator`,

  "employee.admin_revoked": ({ actor, target }) =>
    `${actor} removed platform administrator access from ${target ?? "an employee"}`,

  "grant.added": ({ actor, target, module }) =>
    `${actor} granted ${module} to ${target ?? "an employee"}`,

  "grant.removed": ({ actor, target, module }) =>
    `${actor} revoked ${module} from ${target ?? "an employee"}`,

  // "administrator for", not "administrator" - the sentence has to survive
  // being read next to employee.admin_granted without the two looking alike.
  "grant.admin_added": ({ actor, target, module }) =>
    `${actor} made ${target ?? "an employee"} an administrator for ${module}`,

  // Named subjects, because "created a project" with two UUIDs beside it is the
  // exact unreadability audit-describe exists to fix. The name comes from
  // metadata rather than a join: the row it describes may since have been
  // renamed or deleted, and the log should say what happened at the time.
  "bas.project_created": ({ actor, meta }) =>
    `${actor} created the project ${stringField(meta, "name") ?? "(unnamed)"}`,

  "bas.project_updated": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "a project";
    const previous = stringField(meta, "previousName");
    return previous !== null && previous !== name
      ? `${actor} renamed the project ${previous} to ${name}`
      : `${actor} updated the project ${name}`;
  },

  "bas.project_deleted": ({ actor, meta }) =>
    `${actor} deleted the project ${stringField(meta, "name") ?? "(unnamed)"}`,

  "bas.building_created": ({ actor, meta }) =>
    `${actor} added the building ${stringField(meta, "name") ?? "(unnamed)"}` +
    `${stringField(meta, "timezone") !== null ? ` (${stringField(meta, "timezone")})` : ""}`,

  "bas.building_updated": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "a building";
    const previousName = stringField(meta, "previousName");
    const zone = stringField(meta, "timezone");
    const previousZone = stringField(meta, "previousTimezone");

    // The timezone is called out ahead of a rename. A rename is cosmetic; a
    // zone change silently re-reads every stored reading in that building.
    if (zone !== null && previousZone !== null && zone !== previousZone) {
      return `${actor} changed ${name}'s timezone from ${previousZone} to ${zone}`;
    }
    return previousName !== null && previousName !== name
      ? `${actor} renamed the building ${previousName} to ${name}`
      : `${actor} updated the building ${name}`;
  },

  "bas.building_deleted": ({ actor, meta }) =>
    `${actor} deleted the building ${stringField(meta, "name") ?? "(unnamed)"}`,

  "bas.station_created": ({ actor, meta }) =>
    `${actor} registered the station ${stringField(meta, "niagaraStationName") ?? "(unnamed)"}`,

  "bas.station_updated": ({ actor, meta }) => {
    const name = stringField(meta, "niagaraStationName") ?? "a station";
    const previous = stringField(meta, "previousNiagaraStationName");
    const mode = stringField(meta, "connectionMode");
    const previousMode = stringField(meta, "previousConnectionMode");

    // A renamed Niagara station is not cosmetic - that string is in every oBIX
    // URL - so it is called out ahead of a mode change.
    if (previous !== null && previous !== name) {
      return `${actor} renamed the station ${previous} to ${name}`;
    }
    if (mode !== null && previousMode !== null && mode !== previousMode) {
      return `${actor} changed how ${name} is reached, from ${previousMode} to ${mode}`;
    }
    return `${actor} updated the station ${name}`;
  },

  "bas.station_deleted": ({ actor, meta }) =>
    `${actor} deleted the station ${stringField(meta, "niagaraStationName") ?? "(unnamed)"}`,

  // Says "on the browsing screens" every time, because "hid the point" alone
  // reads as "stopped collecting it", and those are different columns with
  // very different costs. The label is preferred over the oBIX key when a
  // person has typed one.
  "bas.point_visibility_changed": ({ actor, meta }) => {
    const name =
      stringField(meta, "label") ?? stringField(meta, "niagaraHistoryName") ?? "a point";
    return meta.visible === true
      ? `${actor} showed the point ${name} on the browsing screens again`
      : `${actor} hid the point ${name} from the browsing screens (still collected)`;
  },

  // Three shapes - set, changed, cleared - and the point is always identified
  // by its oBIX key, because the label is the thing that moved and a sentence
  // that named the point only by its new label would not survive the next
  // rename. "Cleared" says where the point's name goes back to, so nobody
  // reads it as the point having lost its name.
  "bas.point_label_changed": ({ actor, meta }) => {
    const key = stringField(meta, "niagaraHistoryName") ?? "a point";
    const previous = stringField(meta, "previousLabel");
    const label = stringField(meta, "label");
    if (label === null) {
      return `${actor} cleared the label "${previous ?? ""}" from the point ${key} (back to its Niagara name)`;
    }
    return previous === null
      ? `${actor} labelled the point ${key} "${label}"`
      : `${actor} relabelled the point ${key} from "${previous}" to "${label}"`;
  },

  // B8.5. The point is named by label, then oBIX key - the label is a person's
  // name for it and the key survives every rename. "Cleared" says what the
  // point goes back to (nobody has looked), so it does not read as a deletion.
  // The bulk suffix is there because ten identical sentences in a row are
  // otherwise indistinguishable from ten separate decisions.
  "bas.point_role_changed": ({ actor, meta }) => {
    const name =
      stringField(meta, "label") ?? stringField(meta, "niagaraHistoryName") ?? "a point";
    const previous = stringField(meta, "previousRole");
    const role = stringField(meta, "role");
    const bulk = meta.viaBulk === true ? bulkSuffix(meta) : "";
    if (role === null) {
      return `${actor} cleared the role ${previous ?? ""} from the point ${name} (back to unclassified)${bulk}`;
    }
    return previous === null
      ? `${actor} gave the point ${name} the role ${role}${bulk}`
      : `${actor} changed the role of the point ${name} from ${previous} to ${role}${bulk}`;
  },

  "bas.point_equipment_changed": ({ actor, meta }) => {
    const name =
      stringField(meta, "label") ?? stringField(meta, "niagaraHistoryName") ?? "a point";
    const previous = stringField(meta, "previousEquipmentName");
    const equipment = stringField(meta, "equipmentName");
    const bulk = meta.viaBulk === true ? bulkSuffix(meta) : "";
    if (equipment === null) {
      return `${actor} detached the point ${name} from the equipment ${previous ?? ""}${bulk}`;
    }
    return previous === null
      ? `${actor} attached the point ${name} to the equipment ${equipment}${bulk}`
      : `${actor} moved the point ${name} from the equipment ${previous} to ${equipment}${bulk}`;
  },

  "bas.equipment_created": ({ actor, meta }) => {
    const type = stringField(meta, "equipType");
    const parent = stringField(meta, "parentName");
    const source = stringField(meta, "source");
    return (
      `${actor} added the equipment ${stringField(meta, "name") ?? "(unnamed)"}` +
      (type !== null ? ` (${type})` : "") +
      (parent !== null ? ` under ${parent}` : "") +
      (source === "name_prefixes"
        ? " from the station's point name prefixes"
        : source === "suggestions"
          ? " from a high-confidence suggestion"
          : source === "auto"
            ? " from the station's point name prefixes, in the automatic assignment pass"
            : "")
    );
  },

  // 2026-11-19. The pass's own row per point: what it filled and that it was
  // the pass, so a role nobody remembers choosing is traceable to its name.
  "bas.point_auto_assigned": ({ actor, meta }) => {
    const name =
      stringField(meta, "label") ??
      stringField(meta, "pointName") ??
      stringField(meta, "niagaraHistoryName") ??
      "a point";
    const roleMeta = meta.role !== null && typeof meta.role === "object" ? (meta.role as Record<string, unknown>) : null;
    const equipmentMeta =
      meta.equipment !== null && typeof meta.equipment === "object" ? (meta.equipment as Record<string, unknown>) : null;
    const role = roleMeta === null ? null : stringField(roleMeta, "role");
    const equipment = equipmentMeta === null ? null : stringField(equipmentMeta, "name");
    const who = meta.trigger === "run_now" ? `${actor}, with Run assignment now,` : actor;
    const parts: string[] = [];
    if (role !== null) parts.push(`gave the point ${name} the role ${role}`);
    if (equipment !== null) parts.push(`${parts.length > 0 ? "attached it" : `attached the point ${name}`} to the equipment ${equipment}`);
    if (parts.length === 0) parts.push(`assigned the point ${name}`);
    return `${who} ${parts.join(" and ")}, automatically from its name`;
  },

  "bas.auto_assignment_ran": ({ actor, meta }) => {
    const station = stringField(meta, "stationName") ?? stringField(meta, "stationId") ?? "?";
    const count = (key: string) => (typeof meta[key] === "number" ? (meta[key] as number) : 0);
    const roles = count("roleAssigned");
    const equipment = count("equipmentAttached");
    const created = Array.isArray(meta.equipmentCreated) ? meta.equipmentCreated.length : 0;
    const open = count("needDecision");
    const hidden = count("duplicatesHidden");
    const shown = count("duplicatesShown");
    const opener =
      meta.trigger === "run_now"
        ? `${actor} ran the automatic point assignment on station ${station}`
        : `${actor} assigned points automatically on station ${station}`;
    const did =
      roles + equipment + created === 0
        ? "nothing new to assign"
        : [
            `a role on ${roles} point${roles === 1 ? "" : "s"}`,
            `equipment on ${equipment}`,
            ...(created > 0 ? [`${created} piece${created === 1 ? "" : "s"} of equipment created`] : []),
          ].join(", ");
    // The duplicate step (2026-11-23), said only when it changed something;
    // rows written before it existed carry neither count.
    // The stopped-at-the-station step (2026-12-07), by the same rule.
    const stoppedHidden = count("stoppedHidden");
    const stoppedShown = count("stoppedShown");
    const copies = [
      ...(hidden > 0 ? [`${hidden} dead duplicate cop${hidden === 1 ? "y" : "ies"} hidden`] : []),
      ...(shown > 0 ? [`${shown} former cop${shown === 1 ? "y" : "ies"} shown again`] : []),
      ...(stoppedHidden > 0
        ? [`${stoppedHidden} histor${stoppedHidden === 1 ? "y" : "ies"} stopped at the station hidden`]
        : []),
      ...(stoppedShown > 0
        ? [`${stoppedShown} stopped histor${stoppedShown === 1 ? "y" : "ies"} shown again`]
        : []),
    ];
    return `${opener}: ${did}${copies.length > 0 ? `; ${copies.join(", ")}` : ""}; ${open} point${open === 1 ? " needs" : "s need"} a decision`;
  },

  // 2026-11-23. Both names, always: the copy and the live point it copies,
  // each with its station, because the two often share a name ("DA_SAP").
  "bas.point_auto_hidden": ({ actor, meta }) => {
    const name = stringField(meta, "label") ?? stringField(meta, "pointName") ?? stringField(meta, "niagaraHistoryName") ?? "a point";
    const station = stringField(meta, "stationName");
    const live = meta.duplicateOf !== null && typeof meta.duplicateOf === "object" ? (meta.duplicateOf as Record<string, unknown>) : null;
    const liveName = live === null ? null : (stringField(live, "pointName") ?? stringField(live, "niagaraHistoryName"));
    const liveStation = live === null ? null : stringField(live, "stationName");
    const readings = meta.readings !== null && typeof meta.readings === "object" ? (meta.readings as Record<string, unknown>) : null;
    const value = readings === null ? null : stringField(readings, "modeValue");
    const days = typeof meta.windowDays === "number" ? meta.windowDays : 7;
    const who = meta.trigger === "run_now" ? `${actor}, with Run assignment now,` : actor;
    const copy = `${name}${station === null ? "" : ` on ${station}`}`;
    // 2026-12-07: a history that stopped, or is empty, at the station. The
    // sentence carries the numbers the definition judged it by.
    if (meta.reason === "stopped_at_station") {
      const since = stringField(meta, "newestReadingAt");
      const silent = typeof meta.silentDays === "number" ? Math.round(meta.silentDays) : null;
      const multiple = typeof meta.horizonMultiple === "number" ? Math.round(meta.horizonMultiple) : null;
      const detail = [
        since === null ? null : `its newest reading is from ${since.slice(0, 10)}`,
        silent === null ? null : `${silent} days ago`,
        multiple === null ? null : `${multiple} times its measured roll horizon`,
      ].filter((part) => part !== null);
      return `${who} hid the point ${copy}: its history stopped at the station${detail.length > 0 ? ` - ${detail.join(", ")}` : ""}, and the station still answers for it with nothing newer (still collected)`;
    }
    if (meta.reason === "empty_at_station") {
      const listed = typeof meta.listedDays === "number" ? Math.round(meta.listedDays) : null;
      return `${who} hid the point ${copy}: its history is empty at the station${listed === null ? "" : ` - listed for ${listed} days with no record`} (still collected)`;
    }
    const of = liveName === null ? "a live point" : `${liveName}${liveStation === null ? "" : ` on ${liveStation}`}`;
    // The on/off rule (2026-11-23) says what it measured: state changes.
    const why =
      meta.test === "on_off"
        ? `: it did not change state for ${days} days while that point did`
        : value === null
          ? ""
          : `: it read ${value} for ${days} days while that point varied`;
    return `${who} hid the point ${copy} as a dead copy of ${of}${meta.swap === true ? ", in place of the other way round" : ""}${why} (still collected)`;
  },

  "bas.point_auto_shown": ({ actor, meta }) => {
    const name = stringField(meta, "label") ?? stringField(meta, "pointName") ?? stringField(meta, "niagaraHistoryName") ?? "a point";
    const station = stringField(meta, "stationName");
    const previous =
      meta.previousDuplicateOf !== null && typeof meta.previousDuplicateOf === "object"
        ? (meta.previousDuplicateOf as Record<string, unknown>)
        : null;
    const previousName = previous === null ? null : (stringField(previous, "pointName") ?? stringField(previous, "niagaraHistoryName"));
    const previousStation = previous === null ? null : stringField(previous, "stationName");
    const who = meta.trigger === "run_now" ? `${actor}, with Run assignment now,` : actor;
    // 2026-12-07: a history hidden as stopped or empty that recorded again.
    if (meta.reason === "new_reading") {
      const was = meta.previousReason === "empty_at_station" ? "empty at the station" : "stopped at the station";
      const newest = stringField(meta, "newestReadingAt");
      return `${who} showed the point ${name}${station === null ? "" : ` on ${station}`} again, no longer hidden as ${was}: a new reading arrived${newest === null ? "" : ` (${newest.slice(0, 10)})`}`;
    }
    const other = previousName === null ? "the point it copied" : `${previousName}${previousStation === null ? "" : ` on ${previousStation}`}`;
    const why =
      meta.reason === "swap"
        ? `its readings vary again and ${other} now reads one value, so that one is hidden instead`
        : "its readings vary again";
    return `${who} showed the point ${name}${station === null ? "" : ` on ${station}`} again, no longer hidden as a duplicate copy: ${why}`;
  },

  // 2026-12-02. Both names, always: the one the point had and the one the
  // station gave it, because the merge is the only record that they are one.
  "bas.point_rename_merged": ({ actor, meta }) => {
    const previous = stringField(meta, "previousName") ?? "a point";
    const current = stringField(meta, "niagaraHistoryName") ?? "its new name";
    const station = stringField(meta, "stationName");
    const moved = typeof meta.readingsMoved === "number" ? meta.readingsMoved : 0;
    const gap = meta.gap !== null && typeof meta.gap === "object" ? stringField(meta.gap as Record<string, unknown>, "kind") : null;
    const gapWords = gap === "extend" ? "; the recorded gap was extended" : gap === "record" ? "; the gap was recorded" : "";
    return (
      `${actor} merged ${current} into ${previous}${station === null ? "" : ` on ${station}`}: the station had ` +
      `renamed the history. ${moved.toLocaleString("en-US")} reading${moved === 1 ? "" : "s"} moved${gapWords}`
    );
  },

  "bas.point_rename_dismissed": ({ actor, meta }) => {
    const name = stringField(meta, "label") ?? stringField(meta, "niagaraHistoryName") ?? "a point";
    const other = stringField(meta, "notName") ?? "another point";
    const station = stringField(meta, "stationName");
    return `${actor} said ${other} is not ${name} under a new name${station === null ? "" : ` on ${station}`}; the pair will not be proposed again`;
  },

  // 2026-11-19. One sentence for the whole action; the per-point rows beside
  // it carry each point's own history.
  "bas.equipment_from_names": ({ actor, meta }) => {
    const created = Array.isArray(meta.created) ? meta.created.length : 0;
    const matched = Array.isArray(meta.matched) ? meta.matched.length : 0;
    const points = typeof meta.pointsAttached === "number" ? meta.pointsAttached : 0;
    const station = stringField(meta, "stationId") ?? "?";
    const parts = [`added ${created} piece${created === 1 ? "" : "s"} of equipment`];
    if (matched > 0) parts.push(`used ${matched} that already existed`);
    return `${actor} ${parts.join(" and ")} from the point name prefixes on station ${station}, attaching ${points} point${points === 1 ? "" : "s"}`;
  },

  "bas.suggestions_applied": ({ actor, meta }) => {
    const roles = typeof meta.roleChanged === "number" ? meta.roleChanged : 0;
    const equipment = typeof meta.equipmentChanged === "number" ? meta.equipmentChanged : 0;
    const station = stringField(meta, "stationId") ?? "?";
    return (
      `${actor} applied high-confidence name suggestions on station ${station}: ` +
      `a role on ${roles} point${roles === 1 ? "" : "s"}` +
      (equipment > 0 ? `, equipment on ${equipment}` : "")
    );
  },

  // The parent is called out ahead of a rename, because reparenting changes
  // which setpoints the equipment's points pair with and a rename changes
  // nothing the views read.
  "bas.equipment_updated": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "equipment";
    const previousName = stringField(meta, "previousName");
    const changed = Array.isArray(meta.changed)
      ? (meta.changed as unknown[]).filter((f): f is string => typeof f === "string")
      : [];
    if (changed.includes("parentEquipmentId")) {
      const parent = stringField(meta, "parentName");
      const previousParent = stringField(meta, "previousParentName");
      if (parent === null) {
        return `${actor} removed the equipment ${name} from under ${previousParent ?? "its parent"}`;
      }
      return previousParent === null
        ? `${actor} placed the equipment ${name} under ${parent}`
        : `${actor} moved the equipment ${name} from under ${previousParent} to under ${parent}`;
    }
    if (previousName !== null && previousName !== name) {
      return `${actor} renamed the equipment ${previousName} to ${name}`;
    }
    const fields = changed.length > 0 ? changed.join(", ") : "its details";
    return `${actor} edited the equipment ${name} (${fields})`;
  },

  "bas.equipment_deleted": ({ actor, meta }) =>
    `${actor} deleted the equipment ${stringField(meta, "name") ?? "(unnamed)"}`,

  // Names the account. "The login changed" cannot show an escalation from
  // bas_collector to admin; "changed it to admin" can. The password is not here
  // and never will be - see the note on the action in lib/audit.ts.
  "bas.credential_set": ({ actor, meta }) => {
    const username = stringField(meta, "username");
    const station = stringField(meta, "stationId") ?? "(unknown)";
    return username === null
      ? `${actor} set the Niagara login for station ${station}`
      : `${actor} set the Niagara login for station ${station} to ${username}`;
  },

  "bas.credential_cleared": ({ actor, meta }) =>
    `${actor} removed the stored Niagara login for station ${stringField(meta, "stationId") ?? "(unknown)"}`,

  // The question, in the person's own words, trimmed so a long one does not
  // swallow the audit table. The outcome kind is named because "asked" alone
  // does not say whether an answer came back - and "no data" and "could not
  // answer" are outcomes the log exists to make visible.
  "bas.question_asked": ({ actor, meta }) => {
    const raw = stringField(meta, "question") ?? "(question not recorded)";
    const question = raw.length > 140 ? `${raw.slice(0, 137)}...` : raw;
    const outcome = stringField(meta, "outcome");
    const suffix =
      outcome === "answered"
        ? ""
        : outcome === "no_data"
          ? " - no data matched"
          : outcome === "cannot_answer"
            ? " - could not be answered"
            : outcome === "clarify"
              ? " - asked for clarification"
              : outcome === "not_configured"
                ? " - Analyze is not configured"
                : "";
    return `${actor} asked Building Automation "${question}"${suffix}`;
  },

  // Reports (Phase 1). The report is named from metadata, never joined: it
  // may since have been renamed or deleted, and the log says what happened
  // at the time.
  "bas.report_created": ({ actor, meta }) =>
    `${actor} created the report ${stringField(meta, "name") ?? "(unnamed)"}` +
    `${stringField(meta, "siteName") !== null ? ` for ${stringField(meta, "siteName")}` : ""}`,

  "bas.report_updated": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "a report";
    const previous = stringField(meta, "previousName");
    return previous !== null && previous !== name
      ? `${actor} renamed the report ${previous} to ${name}`
      : `${actor} updated the report ${name}`;
  },

  // Since 2026-11-20 a report with runs can be deleted, and its runs stay.
  "bas.report_deleted": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "(unnamed)";
    const kept = typeof meta.runsKept === "number" ? meta.runsKept : 0;
    return kept > 0
      ? `${actor} deleted the report ${name}; its ${kept} generated report${kept === 1 ? " was" : "s were"} kept`
      : `${actor} deleted the report ${name}`;
  },

  // The transition is the sentence: "activated", "paused", "resumed".
  "bas.report_state_changed": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "a report";
    const to = stringField(meta, "to");
    const from = stringField(meta, "from");
    if (to === "paused_owner_disabled") {
      return `${actor} paused the report ${name} because its owner's account (${stringField(meta, "ownerEmail") ?? "unknown"}) is disabled`;
    }
    const verb =
      to === "active" && from === "paused"
        ? "resumed"
        : to === "active"
          ? "activated"
          : to === "paused"
            ? "paused"
            : `moved to ${to ?? "an unknown state"}`;
    return `${actor} ${verb} the report ${name}`;
  },

  "bas.report_questions_changed": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "a report";
    const change = stringField(meta, "change");
    const count = typeof meta.count === "number" ? meta.count : null;
    switch (change) {
      case "added":
        return `${actor} added a ${stringField(meta, "kind") ?? ""} question to the report ${name}`.replace("  ", " ");
      case "removed":
        return `${actor} removed a question from the report ${name}`;
      case "reordered":
        return `${actor} reordered the questions on the report ${name}`;
      case "preset":
        return `${actor} set the report ${name} to the preset ${stringField(meta, "presetKey") ?? "(none)"}` +
          `${count !== null ? ` (${count} questions)` : ""}`;
      // The checklist (2026-11-12): one row per save that changed the set,
      // with the count and the preset label when the shared part matches one.
      case "set": {
        const preset = stringField(meta, "presetKey");
        return `${actor} set the questions on the report ${name}` +
          `${count !== null ? ` (${count} question${count === 1 ? "" : "s"}` : ""}` +
          `${preset !== null ? `${count !== null ? ", " : " ("}${preset}` : ""}` +
          `${count !== null || preset !== null ? ")" : ""}`;
      }
      default:
        return `${actor} changed the questions on the report ${name}`;
    }
  },

  // "outside the company" is said every time it is true: that is the fact
  // the row exists to record.
  "bas.report_recipient_added": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "a report";
    const email = stringField(meta, "email") ?? "(address not recorded)";
    return meta.isExternal === true
      ? `${actor} added ${email}, an address outside the company, to the report ${name}`
      : `${actor} added ${email} to the report ${name}`;
  },

  "bas.report_recipient_removed": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "a report";
    const email = stringField(meta, "email") ?? "(address not recorded)";
    return meta.isExternal === true
      ? `${actor} removed ${email}, an address outside the company, from the report ${name}`
      : `${actor} removed ${email} from the report ${name}`;
  },

  "bas.personal_question_created": ({ actor, meta }) =>
    `${actor} saved a question to their library: "${clip(stringField(meta, "text") ?? "", 100)}"`,

  "bas.personal_question_updated": ({ actor, meta }) =>
    `${actor} edited a question in their library: "${clip(stringField(meta, "text") ?? "", 100)}"`,

  "bas.personal_question_deleted": ({ actor, meta }) =>
    `${actor} deleted a question from their library: "${clip(stringField(meta, "text") ?? "", 100)}"`,

  "bas.library_question_promoted": ({ actor, meta }) => {
    const section = stringField(meta, "sectionLabel");
    return `${actor} added a question to the shared library, answered by the planner${section !== null ? ` under ${section}` : ""}: "${clip(stringField(meta, "text") ?? "", 100)}"`;
  },

  "bas.report_run_started": ({ actor, meta }) =>
    `${actor} started a ${stringField(meta, "trigger") ?? "manual"} run of the report ${stringField(meta, "name") ?? "(unnamed)"}`,

  // Queued, not started: the worker starts it. The scheduler names the
  // period; a person's request is just that.
  "bas.report_run_requested": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "(unnamed)";
    if (stringField(meta, "trigger") === "scheduled") {
      const end = stringField(meta, "periodEnd");
      return `The scheduler queued a run of the report ${name}${typeof end === "string" ? ` for the period ending ${end.slice(0, 10)}` : ""}`;
    }
    return `${actor} queued a run of the report ${name}`;
  },

  "bas.report_owner_transferred": ({ actor, meta }) =>
    `${actor} transferred the report ${stringField(meta, "name") ?? "(unnamed)"} to ${stringField(meta, "toEmail") ?? "a new owner"}${meta !== null && typeof meta === "object" && (meta as { resumed?: unknown }).resumed === true ? ", which resumed it" : ""}`,

  // The outcome is the sentence, and a partial run says why.
  "bas.report_run_finished": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "a report";
    const status = stringField(meta, "status");
    const cost = typeof meta.costUsd === "number" ? ` ($${meta.costUsd.toFixed(4)})` : "";
    if (status === "failed") {
      return `${actor}: the run of the report ${name} failed - ${stringField(meta, "error") ?? "no error recorded"}`;
    }
    if (status === "partial") {
      return `${actor}: the run of the report ${name} finished partial${cost} - ${stringField(meta, "partialReason") ?? "no reason recorded"}`;
    }
    return `${actor}: the run of the report ${name} succeeded${cost}`;
  },

  "bas.building_occupancy_updated": ({ actor, meta }) =>
    `${actor} set the occupied hours for the building ${stringField(meta, "name") ?? "(unnamed)"}: ${stringField(meta, "hours") ?? "none"}`,

  // Both halves named every time: the ceiling is one setting with two numbers.
  "bas.report_ceiling_changed": ({ actor, meta }) => {
    const words = (value: unknown): string => {
      const v = value as { usd?: unknown; minutes?: unknown } | null;
      const usd = typeof v?.usd === "number" ? `$${v.usd.toFixed(2)}` : "?";
      const minutes = typeof v?.minutes === "number" ? `${v.minutes} minutes` : "?";
      return `${usd} and ${minutes}`;
    };
    return `${actor} set the Reports safety ceiling to ${words(meta.to)} per run (was ${words(meta.from)})`;
  },

  "bas.report_pdf_retry_requested": ({ actor, meta }) =>
    `${actor} asked for the PDF of the report ${stringField(meta, "name") ?? "(unnamed)"} to be rendered again`,

  "bas.report_resend_requested": ({ actor, meta }) => {
    const count = typeof meta.count === "number" ? meta.count : 0;
    return `${actor} asked for ${count} failed email${count === 1 ? "" : "s"} of the report ${stringField(meta, "name") ?? "(unnamed)"} to be sent again`;
  },

  "bas.report_send_to_me_requested": ({ actor, meta }) =>
    `${actor} asked for a copy of the report ${stringField(meta, "name") ?? "(unnamed)"} to be emailed to ${stringField(meta, "email") ?? "them"}`,

  // Counts rather than names: a sync can touch every skill, and the sync row
  // in cip_skill_syncs holds the detail.
  "cip.skills_synced": ({ actor, meta }) => {
    const n = (key: string) => {
      const v = meta[key];
      return typeof v === "number" ? v : 0;
    };
    const skipped = n("skillsSkipped");
    return (
      `${actor} synced the Cost Intelligence skill catalog: ` +
      `${n("skillsAdded")} added, ${n("skillsUpdated")} updated, ${n("skillsDeleted")} removed` +
      (skipped > 0 ? `, ${skipped} could not be read` : "")
    );
  },

  "cip.projects_synced": ({ actor, meta }) => {
    const n = (key: string) => {
      const v = meta[key];
      return typeof v === "number" ? v : 0;
    };
    const skipped = n("projectsSkipped");
    return (
      `${actor} synced the Cost Intelligence projects: ` +
      `${n("projectsAdded")} added, ${n("projectsUpdated")} updated, ${n("projectsRemoved")} removed` +
      (skipped > 0 ? `, ${skipped} could not be read` : "")
    );
  },

  "cip.run_started": ({ actor, meta }) =>
    `${actor} started ${stringField(meta, "workflowName") ?? "a workflow"} on ${stringField(meta, "projectName") ?? "a project"} (run ${stringField(meta, "runId") ?? "?"})`,

  "cip.run_cancelled": ({ actor, meta }) => `${actor} cancelled run ${stringField(meta, "runId") ?? "?"}`,

  "cip.run_continued": ({ actor, meta }) =>
    `${actor} continued run ${stringField(meta, "runId") ?? "?"}` +
    (typeof meta.step === "number" ? ` from step ${meta.step}` : ""),

  "cip.checkpoint_answered": ({ actor, meta }) =>
    `${actor} answered a question on run ${stringField(meta, "runId") ?? "?"}`,

  // The worker's own events: the actor is the platform, so the run leads.
  "cip.run_succeeded": ({ meta }) =>
    `Run ${stringField(meta, "runId") ?? "?"} (${runSubject(meta)}) finished` +
    (typeof meta.costUsd === "number" ? `, $${meta.costUsd.toFixed(2)}` : ""),

  "cip.run_failed": ({ meta }) =>
    `Run ${stringField(meta, "runId") ?? "?"} (${runSubject(meta)}) failed` +
    (typeof meta.step === "number" ? ` at step ${meta.step}` : "") +
    `: ${stringField(meta, "error") ?? "no reason recorded"}`,

  "cip.question_asked": ({ meta }) =>
    `Run ${stringField(meta, "runId") ?? "?"} asked a question` +
    (typeof meta.step === "number" ? ` at step ${meta.step}` : "") +
    `: "${clip(stringField(meta, "question") ?? "", 200)}"`,

  "cip.outputs_published": ({ meta }) => {
    const files = Array.isArray(meta.files) ? meta.files.filter((f): f is string => typeof f === "string") : [];
    const shown = files.length > 3 ? `${files.slice(0, 3).join(", ")} and ${files.length - 3} more` : files.join(", ");
    return `Run ${stringField(meta, "runId") ?? "?"} saved ${files.length} file${files.length === 1 ? "" : "s"} to AI FILES: ${shown}`;
  },

  "cip.skills_sync_failed": ({ actor, meta }) =>
    `${actor}'s sync of the Cost Intelligence skill catalog failed: ${stringField(meta, "error") ?? "no reason recorded"}`,

  "cip.projects_sync_failed": ({ actor, meta }) =>
    `${actor}'s sync of the Cost Intelligence projects failed: ${stringField(meta, "error") ?? "no reason recorded"}`,

  "cip.request_failed": ({ actor, meta }) =>
    `${actor} hit an unexpected Cost Intelligence error (${stringField(meta, "operation") ?? "unknown"}): ` +
    `${stringField(meta, "error") ?? "no message"}`,

  "cip.workflow_created": ({ actor, meta }) =>
    `${actor} created the Cost Intelligence workflow "${stringField(meta, "name") ?? "(unnamed)"}"`,

  // Says what changed, because "updated" alone cannot tell a rename from an
  // activation, and the activation is the one that changes what runs can use.
  "cip.workflow_updated": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "(unnamed)";
    const changes: string[] = [];
    const previousName = stringField(meta, "previousName");
    if (previousName !== null) changes.push(`renamed it from "${previousName}"`);
    const status = stringField(meta, "status");
    const previousStatus = stringField(meta, "previousStatus");
    if (status !== null) changes.push(`changed it from ${previousStatus ?? "?"} to ${status}`);
    if (meta.descriptionChanged === true) changes.push("edited its description");
    return changes.length === 0
      ? `${actor} updated the Cost Intelligence workflow "${name}"`
      : `${actor} ${changes.join(", ")} (Cost Intelligence workflow "${name}")`;
  },

  "cip.workflow_steps_changed": ({ actor, meta }) => {
    const name = stringField(meta, "name") ?? "(unnamed)";
    const steps = Array.isArray(meta.steps) ? meta.steps.filter((s): s is string => typeof s === "string") : [];
    const shown = steps.length > 6 ? `${steps.slice(0, 6).join(" → ")} → …` : steps.join(" → ");
    return steps.length === 0
      ? `${actor} removed every step from the Cost Intelligence workflow "${name}"`
      : `${actor} set the steps of the Cost Intelligence workflow "${name}" to ${shown}`;
  },

  "cip.workflow_deleted": ({ actor, meta }) =>
    `${actor} deleted the draft Cost Intelligence workflow "${stringField(meta, "name") ?? "(unnamed)"}"`,

  "kb.synced": ({ actor, meta }) => {
    const n = (key: string) => {
      const v = meta[key];
      return typeof v === "number" ? v : 0;
    };
    const failed = n("projectsFailed");
    return (
      `${actor} synced the Knowledge Base: ${n("projectsSeen")} projects, ${n("filesSeen")} files, ` +
      `${n("filesQueued")} new or changed, ${n("filesIndexed")} indexed, ${n("filesFailed")} could not be read, ` +
      `${n("filesSkipped")} skipped, ${n("filesRemoved")} removed` +
      (failed > 0 ? `, ${failed} project(s) could not be read` : "")
    );
  },

  "kb.index_cleared": ({ actor, meta }) => {
    const n = (key: string) => {
      const v = meta[key];
      return typeof v === "number" ? v : 0;
    };
    return (
      `${actor} cleared the Knowledge Base index: ${n("projects")} projects, ${n("documents")} files and ` +
      `${n("chunks")} passages removed, to be rebuilt by the next sync`
    );
  },

  "kb.answer_reported": ({ actor, meta }) => {
    const reason = stringField(meta, "reason") ?? "no reason recorded";
    const n = meta.citationN;
    return (
      `${actor} ${meta.updated === true ? "updated their report on" : "reported"} a Knowledge Base answer as wrong ` +
      `(${reason.replace(/_/g, " ")}${typeof n === "number" ? `, source [${n}]` : ""})`
    );
  },

  "kb.answer_report_closed": ({ actor, meta }) =>
    `${actor} ${stringField(meta, "status") === "dismissed" ? "dismissed" : "resolved"} a report on a Knowledge Base answer: ` +
    `${stringField(meta, "note") ?? "no note"}`,

  "kb.sync_failed": ({ actor, meta }) =>
    `${actor}'s sync of the Knowledge Base failed: ${stringField(meta, "error") ?? "no reason recorded"}`,

  // Freeze Protection. Every sentence names the job number, which is how people
  // find a project; the unit tag where there is one.
  "fp.project_created": ({ actor, meta }) =>
    `${actor} created the freeze protection project ${fpJob(meta)} "${stringField(meta, "name") ?? "(unnamed)"}"`,
  "fp.project_updated": ({ actor, meta }) => {
    const changes: string[] = [];
    const previousJob = stringField(meta, "previousJobNumber");
    if (previousJob !== null) changes.push(`changed its job number from ${previousJob}`);
    const previousName = stringField(meta, "previousName");
    if (previousName !== null) changes.push(`renamed it from "${previousName}"`);
    return changes.length === 0
      ? `${actor} updated the freeze protection project ${fpJob(meta)}`
      : `${actor} ${changes.join(" and ")} on freeze protection project ${fpJob(meta)}`;
  },
  "fp.project_deleted": ({ actor, meta }) =>
    `${actor} deleted the freeze protection project ${fpJob(meta)} "${stringField(meta, "name") ?? "(unnamed)"}" and everything in it`,
  "fp.building_created": ({ actor, meta }) =>
    `${actor} added the building "${stringField(meta, "name") ?? "(unnamed)"}" to ${fpJob(meta)}`,
  "fp.building_updated": ({ actor, meta }) =>
    `${actor} renamed the building "${stringField(meta, "previousName") ?? "?"}" to "${stringField(meta, "name") ?? "?"}" on ${fpJob(meta)}`,
  "fp.building_deleted": ({ actor, meta }) =>
    `${actor} removed the building "${stringField(meta, "name") ?? "(unnamed)"}" from ${fpJob(meta)}`,
  "fp.equipment_created": ({ actor, meta }) =>
    stringField(meta, "source") === "import"
      ? `${actor} imported ${fpUnit(meta)} into the ${fpJob(meta)} equipment list from ${fpFile(meta)}`
      : stringField(meta, "source") === "form"
        ? `${actor} added ${fpUnit(meta)} to the ${fpJob(meta)} equipment list from the form ${fpFile(meta)}`
        : `${actor} added ${fpUnit(meta)} to the ${fpJob(meta)} equipment list`,
  "fp.form_imported": ({ actor, meta }) => {
    const n = (key: string) => (typeof meta[key] === "number" ? (meta[key] as number) : 0);
    const parts = [`added ${n("created")} unit${n("created") === 1 ? "" : "s"}`, `filled blanks on ${n("filled")}`];
    const differences = n("differences");
    return `${actor} imported a freeze protection form ${fpFile(meta)} into ${fpJob(meta)}: ${parts.join(", ")}${
      differences > 0 ? `, ${differences} answer${differences === 1 ? "" : "s"} differing from the platform kept as they were` : ""
    }`;
  },
  "fp.schedule_imported": ({ actor, meta }) => {
    const created = typeof meta.created === "number" ? meta.created : 0;
    const skipped = Array.isArray(meta.skipped) ? meta.skipped.length : 0;
    return `${actor} imported ${created} unit${created === 1 ? "" : "s"} into the ${fpJob(meta)} equipment list from ${fpFile(meta)}${
      skipped > 0 ? `, skipping ${skipped} already there` : ""
    }`;
  },
  "fp.equipment_updated": ({ actor, meta }) =>
    `${actor} changed ${fpFields(meta)} of ${fpUnit(meta)} on ${fpJob(meta)}`,
  "fp.equipment_deleted": ({ actor, meta }) =>
    `${actor} removed ${fpUnit(meta)} and its results from the ${fpJob(meta)} equipment list`,
  "fp.verification_created": ({ actor, meta }) =>
    `${actor} started the ${stringField(meta, "verificationDate") ?? "?"} freeze protection verification on ${fpJob(meta)}`,
  "fp.verification_updated": ({ actor, meta }) =>
    `${actor} changed ${fpFields(meta)} of a freeze protection verification on ${fpJob(meta)}`,
  "fp.verification_deleted": ({ actor, meta }) =>
    `${actor} deleted the ${stringField(meta, "verificationDate") ?? "?"} freeze protection verification on ${fpJob(meta)}`,
  "fp.verification_signed": ({ actor, meta }) =>
    `${actor} ${stringField(meta, "role") === "reviewed" ? "reviewed and signed" : "marked completed"} the ${stringField(meta, "verificationDate") ?? "?"} freeze protection verification on ${fpJob(meta)}`,
  "fp.verification_unsigned": ({ actor, meta }) =>
    `${actor} removed the ${stringField(meta, "role") === "reviewed" ? "review signature" : "completion"} from the ${stringField(meta, "verificationDate") ?? "?"} freeze protection verification on ${fpJob(meta)}`,
  "fp.result_updated": ({ actor, meta }) =>
    `${actor} recorded ${fpFields(meta)} for ${fpUnit(meta)} on ${fpJob(meta)}`,

  "grant.admin_removed": ({ actor, target, module }) =>
    `${actor} removed ${target ?? "an employee"}'s administrator access for ${module}`,

  "position.created": ({ actor, meta }) => {
    const name = stringField(meta, "name");
    return `${actor} added the position ${name ?? "(unnamed)"}`;
  },

  "position.updated": ({ actor, meta }) => {
    const name = stringField(meta, "name");
    const status = stringField(meta, "status");
    if (status === "hidden") {
      return `${actor} hid the position ${name ?? "(unnamed)"} from the list`;
    }
    if (status === "active") {
      return `${actor} restored the position ${name ?? "(unnamed)"} to the list`;
    }
    return `${actor} renamed a position to ${name ?? "(unnamed)"}`;
  },

  "department.created": ({ actor, meta }) => {
    const name = stringField(meta, "name");
    return `${actor} added the department ${name ?? "(unnamed)"}`;
  },

  "department.updated": ({ actor, meta }) => {
    const name = stringField(meta, "name");
    const status = stringField(meta, "status");
    if (status === "hidden") {
      return `${actor} hid the department ${name ?? "(unnamed)"} from the list`;
    }
    if (status === "active") {
      return `${actor} restored the department ${name ?? "(unnamed)"} to the list`;
    }
    return `${actor} renamed a department to ${name ?? "(unnamed)"}`;
  },

  "department.deleted": ({ actor, meta }) => {
    const name = stringField(meta, "name");
    return `${actor} removed the department ${name ?? "(unnamed)"}`;
  },

  /**
   * The one PHASE-10 calls out by name.
   *
   * An employee setting their own position and an admin setting it for them are
   * the same write through the same service, and the difference is exactly what
   * an admin looking at the log wants to see.
   */
  "employee.position_changed": ({ actor, target, meta, self }) => {
    const from = stringField(meta, "from");
    const wasFreeText = meta.usedFreeTextPosition === true;
    const suffix = from === null ? "" : ` (previously ${from})`;
    const flag = wasFreeText ? ", entered as free text" : "";

    return self
      ? `${target ?? actor} changed their own position${suffix}${flag}`
      : `${actor} changed the position of ${target ?? "an employee"}${suffix}${flag}`;
  },

  "employee.department_changed": ({ actor, target, meta, self }) => {
    const from = stringField(meta, "from");
    const suffix = from === null ? "" : ` (previously ${from})`;

    return self
      ? `${target ?? actor} changed their own department${suffix}`
      : `${actor} changed the department of ${target ?? "an employee"}${suffix}`;
  },

  "mail.draft_edited": ({ actor, meta }) => {
    const subject = stringField(meta, "subject");
    return `${actor} edited a draft${subject === null ? "" : `: ${subject}`}`;
  },

  /**
   * The most important row in the table.
   *
   * Under app-only auth Exchange records the application as the sender, so this
   * is the only record anywhere of which person sent a message to a vendor.
   */
  "mail.sent": ({ actor, meta }) => {
    const subject = stringField(meta, "subject");
    const recipients = Array.isArray(meta.recipients)
      ? meta.recipients.filter((r): r is string => typeof r === "string")
      : [];

    const to =
      recipients.length === 0
        ? ""
        : ` to ${recipients.slice(0, 3).join(", ")}${
            recipients.length > 3 ? ` +${recipients.length - 3} more` : ""
          }`;

    return `${actor} sent${subject === null ? " a message" : ` "${subject}"`}${to}`;
  },

  "mail.moved": ({ actor, meta }) => {
    const subject = stringField(meta, "subject");
    const destination = stringField(meta, "destinationFolderId");
    return `${actor} moved${subject === null ? " a message" : ` "${subject}"`}${
      destination === null ? "" : " to another folder"
    }`;
  },

  "mail.deleted": ({ actor, meta }) => {
    const subject = stringField(meta, "subject");
    // Deliberately "to Deleted Items": the platform's delete is a move, and a
    // log line reading "deleted" alone would overstate what happened.
    return `${actor} moved${
      subject === null ? " a message" : ` "${subject}"`
    } to Deleted Items`;
  },

  "mail.draft_created": ({ actor, meta }) => {
    const mode = stringField(meta, "mode");
    const subject = stringField(meta, "subject");
    const kind =
      mode === "reply"
        ? "a reply"
        : mode === "replyAll"
          ? "a reply-all"
          : mode === "forward"
            ? "a forward"
            : "a draft";
    return `${actor} created ${kind}${subject === null ? "" : `: ${subject}`}`;
  },

  "mail.attachment_added": ({ actor, meta }) => {
    const name = stringField(meta, "name");
    return `${actor} attached ${name ?? "a file"} to a draft`;
  },

  "mail.attachment_removed": ({ actor, meta }) => {
    const name = stringField(meta, "name");
    return `${actor} removed ${name ?? "a file"} from a draft`;
  },

  /**
   * Needs Review. "To Trash", never "deleted": the note is still in the
   * SharePoint folder, and a sentence that said otherwise would send somebody
   * looking for a deletion that did not happen.
   */
  "review.note_set_aside": ({ actor, meta }) => {
    const reason = stringField(meta, "reason");
    const itemId = stringField(meta, "itemId");
    const which = itemId === null ? "a Needs Review note" : `the Needs Review note ${itemId}`;
    if (reason === "replied") {
      return `${actor} sent a reply from ${which}, which moved it to Trash as replied`;
    }
    const why = reason === "done" ? " as done (no action needed)" : "";
    return `${actor} moved ${which} to Trash${why}`;
  },

  "review.note_restored": ({ actor, meta }) => {
    const itemId = stringField(meta, "itemId");
    return `${actor} restored ${itemId === null ? "a Needs Review note" : `the Needs Review note ${itemId}`} from Trash`;
  },

  /*
   * Platform alerts (2026-12-09). The scheduler job's emails, one row per
   * email event. Counts, never addresses: the row carries employee ids and
   * the sentence says how many.
   */
  "alert.raised": ({ actor, meta }) => `${actor} sent the ${alertName(meta)} alert to ${alertRecipientsPhrase(meta)}${alertSubjectPhrase(meta)}`,
  "alert.reminded": ({ actor, meta }) =>
    `${actor} sent a reminder that the ${alertName(meta)} alert is still open to ${alertRecipientsPhrase(meta)}${alertSubjectPhrase(meta)}`,
  "alert.recovered": ({ actor, meta }) => {
    const open = Array.isArray(meta.open) ? meta.open.length : 0;
    const still = open === 0 ? "" : `, with ${open} still open`;
    return `${actor} sent the ${alertName(meta)} recovery email to ${alertRecipientsPhrase(meta)}${still}`;
  },
  "alert.test_requested": ({ actor, meta }) => `${actor} asked for a test of the ${alertName(meta)} alert`,
  "alert.test_sent": ({ actor, meta }) => `${actor} sent a TEST of the ${alertName(meta)} alert to ${alertRecipientsPhrase(meta)}`,
};

/** "collector silent" / "backup missing", or the raw value for an alert this file has not heard of. */
function alertName(meta: Record<string, unknown>): string {
  const alert = stringField(meta, "alert");
  if (alert === "collector_silent") return "collector silent";
  if (alert === "backup_missing") return "backup missing";
  return alert ?? "platform";
}

function alertRecipientsPhrase(meta: Record<string, unknown>): string {
  const n = typeof meta.recipients === "number" ? meta.recipients : 0;
  const failed = typeof meta.failed === "number" ? meta.failed : 0;
  return `${n} recipient${n === 1 ? "" : "s"}${failed > 0 ? ` (${failed} more failed)` : ""}`;
}

/** What the email was about: the silent stations by name, or the newest dump. */
function alertSubjectPhrase(meta: Record<string, unknown>): string {
  if (Array.isArray(meta.stations)) {
    const names = meta.stations
      .map((s) => (s !== null && typeof s === "object" ? stringField(s as Record<string, unknown>, "stationName") : null))
      .filter((n): n is string => n !== null);
    if (names.length > 0) return `: ${names.length} station${names.length === 1 ? "" : "s"} silent (${names.join(", ")})`;
  }
  const reason = stringField(meta, "reason");
  if (reason === "no_dump") return ": no backup in storage";
  if (reason === "too_old") return ": the newest backup is too old";
  if (reason === "too_small") return ": the newest backup is too small";
  return "";
}

/**
 * Describes one audit row.
 *
 * `moduleNames` maps a module key to its display name. Pass an empty map and
 * every module renders as its key, which is degraded but never wrong.
 */
export function describeAuditEvent(
  event: DescribableAuditEvent,
  moduleNames: ReadonlyMap<string, string> = new Map(),
): AuditDescription {
  const meta = metadataOf(event);
  const actorLabel = nameOf(event.actor);
  const targetLabel = event.target === null ? null : nameOf(event.target);

  const self =
    meta.self === true ||
    (event.actor !== null &&
      event.target !== null &&
      event.actor.id === event.target.id);

  const builder = KNOWN_ACTIONS[event.action as AuditAction] as
    | SentenceBuilder
    | undefined;

  if (builder === undefined) {
    /**
     * An action this file has never heard of. Say so rather than guess.
     *
     * This is the path a later phase's new action takes before anyone writes a
     * case for it, and it has to stay legible: the raw action name plus whoever
     * was involved is a worse sentence than the others and an honest one.
     */
    return {
      sentence:
        targetLabel === null
          ? `${actorLabel} — ${event.action}`
          : `${actorLabel} — ${event.action} — ${targetLabel}`,
      actorLabel,
      targetLabel,
      self,
      known: false,
    };
  }

  return {
    sentence: builder({
      actor: actorLabel,
      target: targetLabel,
      module: moduleLabel(event.moduleKey, moduleNames),
      meta,
      self,
    }),
    actorLabel,
    targetLabel,
    self,
    known: true,
  };
}

/**
 * Short labels for the action filter.
 *
 * A separate record from the sentence builders because a dropdown option and a
 * sentence are different registers - "Granted a module" reads correctly in a
 * list of choices where "Jim Schwarz granted Change Orders to Sarah Martin"
 * does not. Typed as a total record over AuditAction for the same reason
 * KNOWN_ACTIONS is: adding an action without labelling it stops the build.
 */
const ACTION_LABELS: Record<AuditAction, string> = {
  "login.denied": "Sign-in denied",
  "employee.provisioned": "First sign-in",
  "employee.profile_completed": "Profile completed",
  "employee.profile_reset": "Asked to complete profile again",
  "employee.enabled": "Employee enabled",
  "employee.disabled": "Employee disabled",
  "employee.admin_granted": "Made an administrator",
  "employee.admin_revoked": "Administrator access removed",
  "grant.added": "Module granted",
  "grant.removed": "Module revoked",
  "grant.admin_added": "Made a module administrator",
  "grant.admin_removed": "Module administrator access removed",
  "bas.project_created": "BAS project created",
  "bas.project_updated": "BAS project updated",
  "bas.project_deleted": "BAS project deleted",
  "bas.building_created": "BAS building added",
  "bas.building_updated": "BAS building updated",
  "bas.building_deleted": "BAS building deleted",
  "bas.station_created": "BAS station registered",
  "bas.station_updated": "BAS station updated",
  "bas.station_deleted": "BAS station deleted",
  "bas.credential_set": "BAS station login set",
  "bas.credential_cleared": "BAS station login removed",
  "bas.point_visibility_changed": "BAS point shown or hidden",
  "bas.point_label_changed": "BAS point labelled",
  "bas.point_role_changed": "BAS point role changed",
  "bas.point_equipment_changed": "BAS point equipment changed",
  "bas.equipment_created": "BAS equipment added",
  "bas.equipment_from_names": "BAS equipment created from point names",
  "bas.suggestions_applied": "BAS name suggestions applied",
  "bas.point_auto_assigned": "BAS point assigned automatically",
  "bas.auto_assignment_ran": "BAS automatic assignment ran",
  "bas.point_auto_hidden": "BAS point hidden automatically",
  "bas.point_auto_shown": "BAS point shown again automatically",
  "bas.point_rename_merged": "BAS renamed point merged",
  "bas.point_rename_dismissed": "BAS renamed-point pair dismissed",
  "bas.equipment_updated": "BAS equipment updated",
  "bas.equipment_deleted": "BAS equipment deleted",
  "bas.question_asked": "BAS question asked",
  "bas.report_created": "BAS report created",
  "bas.report_updated": "BAS report updated",
  "bas.report_deleted": "BAS report deleted",
  "bas.report_state_changed": "BAS report activated, paused or resumed",
  "bas.report_questions_changed": "BAS report questions changed",
  "bas.report_recipient_added": "BAS report recipient added",
  "bas.report_recipient_removed": "BAS report recipient removed",
  "bas.personal_question_created": "BAS personal question saved",
  "bas.personal_question_updated": "BAS personal question edited",
  "bas.personal_question_deleted": "BAS personal question deleted",
  "bas.library_question_promoted": "BAS question promoted to the shared library",
  "bas.report_run_started": "BAS report run started",
  "bas.report_run_finished": "BAS report run finished",
  "bas.report_run_requested": "BAS report run queued",
  "bas.report_owner_transferred": "BAS report owner transferred",
  "bas.building_occupancy_updated": "BAS building occupied hours set",
  "bas.report_ceiling_changed": "BAS Reports safety ceiling changed",
  "bas.report_pdf_retry_requested": "BAS report PDF retried",
  "bas.report_resend_requested": "BAS report email resent",
  "bas.report_send_to_me_requested": "BAS report emailed to self",
  "cip.skills_synced": "Cost Intelligence skills synced",
  "cip.projects_synced": "Cost Intelligence projects synced",
  "cip.run_started": "Cost Intelligence run started",
  "cip.run_cancelled": "Cost Intelligence run cancelled",
  "cip.run_continued": "Cost Intelligence run continued",
  "cip.checkpoint_answered": "Cost Intelligence run question answered",
  "cip.run_succeeded": "Cost Intelligence run finished",
  "cip.run_failed": "Cost Intelligence run failed",
  "cip.question_asked": "Cost Intelligence run asked a question",
  "cip.outputs_published": "Cost Intelligence files saved",
  "cip.skills_sync_failed": "Cost Intelligence skill sync failed",
  "cip.projects_sync_failed": "Cost Intelligence project sync failed",
  "cip.request_failed": "Cost Intelligence error",
  "cip.workflow_created": "Cost Intelligence workflow created",
  "cip.workflow_updated": "Cost Intelligence workflow updated",
  "cip.workflow_steps_changed": "Cost Intelligence workflow steps changed",
  "cip.workflow_deleted": "Cost Intelligence workflow deleted",
  "kb.synced": "Knowledge Base synced",
  "kb.sync_failed": "Knowledge Base sync failed",
  "kb.index_cleared": "Knowledge Base index cleared",
  "kb.answer_reported": "Knowledge Base answer reported",
  "kb.answer_report_closed": "Knowledge Base report closed",
  "fp.project_created": "Freeze Protection project created",
  "fp.project_updated": "Freeze Protection project updated",
  "fp.project_deleted": "Freeze Protection project deleted",
  "fp.building_created": "Freeze Protection building added",
  "fp.building_updated": "Freeze Protection building renamed",
  "fp.building_deleted": "Freeze Protection building removed",
  "fp.equipment_created": "Freeze Protection unit added",
  "fp.equipment_updated": "Freeze Protection unit changed",
  "fp.equipment_deleted": "Freeze Protection unit removed",
  "fp.verification_created": "Freeze Protection verification started",
  "fp.verification_updated": "Freeze Protection verification changed",
  "fp.verification_deleted": "Freeze Protection verification deleted",
  "fp.verification_signed": "Freeze Protection verification signed",
  "fp.verification_unsigned": "Freeze Protection signature removed",
  "fp.result_updated": "Freeze Protection result recorded",
  "fp.schedule_imported": "Freeze Protection schedule imported",
  "fp.form_imported": "Freeze Protection form imported",
  "position.created": "Position added",
  "position.updated": "Position renamed or hidden",
  "department.created": "Department added",
  "department.updated": "Department renamed or hidden",
  "department.deleted": "Department removed",
  "employee.position_changed": "Position changed",
  "employee.department_changed": "Department changed",
  "mail.draft_edited": "Draft edited",
  "mail.sent": "Message sent",
  "mail.moved": "Message moved",
  "mail.deleted": "Message deleted",
  "mail.draft_created": "Draft created",
  "mail.attachment_added": "Attachment added",
  "mail.attachment_removed": "Attachment removed",
  "review.note_set_aside": "Needs Review note moved to Trash",
  "review.note_restored": "Needs Review note restored",
  "alert.raised": "Platform alert sent",
  "alert.reminded": "Platform alert reminder sent",
  "alert.recovered": "Platform alert recovery sent",
  "alert.test_requested": "Platform test alert requested",
  "alert.test_sent": "Platform test alert sent",
};

/** The label for one action, or the raw name when it is not a known action. */
export function auditActionLabel(action: string): string {
  return ACTION_LABELS[action as AuditAction] ?? action;
}

/**
 * The actions offered in the audit filter, ordered for a dropdown.
 *
 * Derived from the same record the renderer uses, so the filter cannot offer an
 * action nothing knows how to describe, and cannot omit one it does. Sorted by
 * label rather than by key, because the key's dotted prefix groups by
 * implementation detail and the label groups by what somebody is looking for.
 */
export function knownAuditActions(): { action: AuditAction; label: string }[] {
  return (Object.keys(KNOWN_ACTIONS) as AuditAction[])
    .map((action) => ({ action, label: ACTION_LABELS[action] }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Modules whose actions the filter offers as one entry. The value `cip.*`
 * matches every action starting `cip.` (listAuditEvents in lib/admin/service.ts).
 *
 * A group is offered only while the screen shows at least one of its actions.
 * Since 2026-10-26 it shows none of them (./audit-screen.ts), so no group is
 * offered today; the mechanism stays for the day the shown set widens.
 */
const ACTION_GROUPS = [{ prefix: "cip.", label: "Cost Intelligence" }];

/**
 * What the Action dropdown offers: the actions the SCREEN shows, with each
 * group's actions folded into one entry. Never an action the list would
 * refuse to show - a filter that produces an empty page by construction is
 * the quiet wrongness Phase 10 exists to remove.
 */
export function auditActionFilterOptions(): { value: string; label: string }[] {
  const inGroup = (action: string) => ACTION_GROUPS.some((g) => action.startsWith(g.prefix));
  return [
    ...knownAuditActions()
      .filter(({ action }) => isShownOnAuditScreen(action) && !inGroup(action))
      .map(({ action, label }) => ({ value: action, label })),
    ...ACTION_GROUPS.filter((g) =>
      SCREEN_AUDIT_ACTIONS.some((a) => a.startsWith(g.prefix)),
    ).map((g) => ({ value: `${g.prefix}*`, label: g.label })),
  ].sort((a, b) => a.label.localeCompare(b.label));
}
