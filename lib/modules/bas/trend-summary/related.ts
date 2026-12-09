import { DX_TYPES, PACKAGED_HEAT_TYPES, classify } from "../reports/engine/inventory";
import type { PointSeries } from "../reports/engine/types";

/**
 * Which other points a trend summary reads beside the one on screen
 * (2026-11-30, the diagnostic summary). Chosen by RULE, never by the model,
 * and never from a point's name: a point is related to another only through
 * the roles people assigned in Settings -> Points and the equipment they put
 * it on.
 *
 * In this order, at most MAX_RELATED in all:
 *
 *   1. the setpoint partner, from the vocabulary's `setpoint_for` on the
 *      same equipment - exactly the pairing bas_v_setpoint_pair makes
 *   2. the command / status partner, from `status_of` on the same equipment -
 *      the pairing bas_v_command_status_pair makes
 *   3. other points on the same equipment whose role is relevant to this
 *      point's role (RELATED_ROLES, `sameEquipment`)
 *   4. a few roles on the parent equipment, the unit serving it
 *      (`servingUnit`)
 *   5. outdoor air temperature and humidity anywhere in the building, where
 *      the rule says outdoor conditions bear on the point (`outdoor`)
 *
 * THE PLANT FALLBACK (2026-12-02). Source 4 needs a parent, and CEI's air
 * handlers have none: the plant is equipment of its own on its own station,
 * so a valve's chilled or hot water supply temperature was never read. When
 * the equipment has no parent and a rule wants one of PLANT_SUPPLY_ROLES from
 * the serving unit, the building is asked instead - and answers only when it
 * holds EXACTLY ONE shown, collected point with that role. That point is read
 * in source 4's place as "building-wide plant", labelled everywhere as not
 * linked to this unit, and the model may lean on it to "likely" and no
 * further (narrator.ts). Two or more and none is read - never the one with
 * the most readings, which would be a guess at which plant serves the unit -
 * and the facts say so; none at all is "not trended at this building". A
 * unit WITH a parent is untouched: its parent is asked, as before.
 *
 * Hidden and inactive points are never candidates (the query leaves them
 * out). Of several points with one role in one place, the one with the most
 * readings in the range is taken, ties by id, so the choice is stable. Every
 * relevant role the rules looked for and did not find is listed as not
 * trended, which is what the summary's "what would help" reads; a role that
 * was found but did not fit under the cap is listed as trended and not used,
 * so nobody is told to add a point that exists.
 *
 * A point with no role gets no related points at all: what a point IS is
 * never inferred from its name. The summary then says that assigning a role
 * would allow a diagnosis.
 *
 * RELATED_ROLES is the table a controls engineer reviews. Keep it small:
 * each list is in order of diagnostic value, because the cap cuts from the
 * end.
 */

export const MAX_RELATED = 6;

/** The roles that describe the outdoor air, source 5. */
export const OUTDOOR_ROLES: readonly string[] = ["outside_air_temp", "outside_air_humidity"];

/**
 * The plant supply temperatures a serving-unit rule may take from the
 * building when no serving unit is recorded (the plant fallback, above), with
 * the water each one reads - the words the narrator holds a cause to when it
 * caps one at "likely".
 */
export const PLANT_SUPPLY_WATER: Readonly<Record<string, string>> = {
  chw_supply_temp: "chilled water",
  hw_supply_temp: "hot water",
};
export const PLANT_SUPPLY_ROLES: readonly string[] = Object.keys(PLANT_SUPPLY_WATER);

export interface RelatedRule {
  /** Roles on the same equipment, in order of diagnostic value. */
  sameEquipment: readonly string[];
  /** Roles on the parent equipment - the unit serving this one. */
  servingUnit: readonly string[];
  /** Whether outdoor air temperature and humidity bear on this point. */
  outdoor: boolean;
}

const rule = (sameEquipment: readonly string[], servingUnit: readonly string[] = [], outdoor = false): RelatedRule => ({
  sameEquipment,
  servingUnit,
  outdoor,
});

// Shared lists, so a group of roles reads the same partners.
const DAT_PARTNERS = [
  "supply_fan_status",
  "cooling_valve_cmd",
  "heating_valve_cmd",
  "compressor_status",
  "cooling_stage_cmd",
  "heating_stage_cmd",
  "reheat_valve_cmd",
  "mixed_air_temp",
  "return_air_temp",
  "oa_damper_cmd",
  "preheat_air_temp",
] as const;
const COMPRESSOR_PARTNERS = [
  "supply_air_temp",
  "discharge_air_temp",
  "return_air_temp",
  "mixed_air_temp",
  "supply_fan_status",
  "suction_pressure",
  "discharge_pressure",
] as const;
const CHW_PARTNERS = ["chw_return_temp", "chiller_status", "pump_status", "chw_flow", "water_dp"] as const;
const HW_PARTNERS = ["hw_return_temp", "boiler_status", "pump_status", "hw_flow"] as const;

/**
 * Role -> the roles worth reading beside it. A setpoint role with no entry
 * of its own reads its measured role's entry (zone_temp_sp reads zone_temp's).
 * A role with no entry here reads its vocabulary partners and nothing else.
 */
export const RELATED_ROLES: Readonly<Record<string, RelatedRule>> = {
  // --- spaces and terminal units
  zone_temp: rule(
    ["vav_damper_cmd", "reheat_valve_cmd", "supply_air_flow", "discharge_air_temp", "space_humidity"],
    ["supply_air_temp", "supply_fan_status"],
    true,
  ),
  space_humidity: rule(["zone_temp", "space_co2"], ["supply_air_temp", "cooling_valve_cmd"], true),
  space_co2: rule(["supply_air_flow", "vav_damper_cmd", "zone_temp"], ["oa_damper_cmd", "outside_air_flow"]),
  dewpoint: rule(["space_humidity", "zone_temp"], [], true),
  vav_damper_cmd: rule(
    ["zone_temp", "zone_temp_sp", "zone_temp_cooling_sp", "supply_air_flow", "supply_air_flow_sp", "discharge_air_temp"],
    ["duct_static_pressure", "supply_air_temp"],
  ),
  reheat_valve_cmd: rule(
    ["zone_temp", "zone_temp_sp", "zone_temp_heating_sp", "discharge_air_temp", "vav_damper_cmd", "supply_air_flow"],
    ["supply_air_temp"],
    true,
  ),
  supply_air_flow: rule(["vav_damper_cmd", "zone_temp", "discharge_air_temp"], ["duct_static_pressure", "supply_fan_status"]),
  bypass_damper_cmd: rule(["duct_static_pressure", "supply_fan_status"]),

  // --- air handlers and rooftop units
  supply_air_temp: rule(DAT_PARTNERS, ["supply_air_temp"], true),
  discharge_air_temp: rule(DAT_PARTNERS, ["supply_air_temp"], true),
  mixed_air_temp: rule(["oa_damper_cmd", "return_air_temp", "supply_fan_status"], [], true),
  return_air_temp: rule(["supply_air_temp", "mixed_air_temp", "supply_fan_status", "return_air_humidity"], [], true),
  return_air_humidity: rule(["cooling_valve_cmd", "supply_air_temp", "oa_damper_cmd"], [], true),
  preheat_air_temp: rule(["heating_valve_cmd", "mixed_air_temp", "supply_fan_status"], [], true),
  outside_air_temp: rule(["oa_damper_cmd", "mixed_air_temp"], [], true),
  outside_air_humidity: rule(["oa_damper_cmd", "return_air_humidity"], [], true),
  cooling_valve_cmd: rule(
    ["supply_air_temp", "discharge_air_temp", "supply_air_temp_sp", "discharge_air_temp_sp", "supply_fan_status", "heating_valve_cmd", "mixed_air_temp"],
    ["chw_supply_temp"],
    true,
  ),
  heating_valve_cmd: rule(
    ["supply_air_temp", "discharge_air_temp", "supply_air_temp_sp", "discharge_air_temp_sp", "supply_fan_status", "cooling_valve_cmd", "preheat_air_temp"],
    ["hw_supply_temp"],
    true,
  ),
  oa_damper_cmd: rule(
    ["mixed_air_temp", "return_air_temp", "supply_fan_status", "cooling_valve_cmd", "compressor_status", "outside_air_flow"],
    [],
    true,
  ),
  ra_damper_cmd: rule(["oa_damper_cmd", "mixed_air_temp", "building_static_pressure"]),
  ea_damper_cmd: rule(["oa_damper_cmd", "building_static_pressure", "return_fan_speed"]),
  duct_static_pressure: rule(["supply_fan_speed", "supply_fan_status", "bypass_damper_cmd"]),
  building_static_pressure: rule(["return_fan_speed", "ea_damper_cmd", "oa_damper_cmd", "supply_fan_speed"], [], true),
  outside_air_flow: rule(["oa_damper_cmd", "supply_fan_status"]),
  supply_fan_speed: rule(["duct_static_pressure", "duct_static_pressure_sp", "supply_fan_status", "supply_fan_cmd"]),
  supply_fan_status: rule(["supply_fan_speed", "duct_static_pressure", "supply_air_temp"]),
  supply_fan_cmd: rule(["supply_fan_speed", "duct_static_pressure"]),
  return_fan_speed: rule(["building_static_pressure", "supply_fan_speed", "return_fan_status"]),
  return_fan_status: rule(["return_fan_speed", "supply_fan_status"]),
  return_fan_cmd: rule(["return_fan_speed", "supply_fan_status"]),
  filter_dp: rule(["supply_fan_status", "supply_fan_speed"]),
  filter_status: rule(["filter_dp", "supply_fan_status"]),

  // --- DX
  compressor_status: rule(COMPRESSOR_PARTNERS, [], true),
  compressor_cmd: rule(COMPRESSOR_PARTNERS, [], true),
  cooling_stage_cmd: rule(COMPRESSOR_PARTNERS, [], true),
  heating_stage_cmd: rule(["supply_air_temp", "discharge_air_temp", "return_air_temp", "mixed_air_temp", "supply_fan_status"], [], true),
  suction_pressure: rule(["compressor_status", "discharge_pressure", "supply_air_temp"], [], true),
  discharge_pressure: rule(["compressor_status", "suction_pressure", "supply_air_temp"], [], true),

  // --- plant
  chw_supply_temp: rule(CHW_PARTNERS, [], true),
  chw_return_temp: rule(["chw_supply_temp", "chw_supply_temp_sp", "chw_flow", "pump_status", "chiller_status"], [], true),
  hw_supply_temp: rule(HW_PARTNERS, [], true),
  hw_return_temp: rule(["hw_supply_temp", "hw_supply_temp_sp", "hw_flow", "pump_status", "boiler_status"], [], true),
  cw_supply_temp: rule(["cw_return_temp", "tower_fan_status", "chiller_status"], [], true),
  cw_return_temp: rule(["cw_supply_temp", "tower_fan_status", "chiller_status"], [], true),
  chw_flow: rule(["pump_speed", "pump_status", "water_dp", "chw_supply_temp", "chw_return_temp"]),
  hw_flow: rule(["pump_speed", "pump_status", "water_dp", "hw_supply_temp", "hw_return_temp"]),
  water_dp: rule(["pump_speed", "pump_status", "chw_flow", "hw_flow"]),
  pump_speed: rule(["water_dp", "pump_status", "chw_flow", "hw_flow"]),
  pump_status: rule(["pump_speed", "water_dp", "chw_flow", "hw_flow"]),
  pump_cmd: rule(["pump_speed", "water_dp"]),
  chiller_status: rule(["chw_supply_temp", "chw_supply_temp_sp", "chw_return_temp", "pump_status", "cw_supply_temp"], [], true),
  chiller_cmd: rule(["chw_supply_temp", "chw_return_temp", "pump_status"], [], true),
  boiler_status: rule(["hw_supply_temp", "hw_supply_temp_sp", "hw_return_temp", "pump_status"], [], true),
  boiler_cmd: rule(["hw_supply_temp", "hw_return_temp", "pump_status"], [], true),
  tower_fan_status: rule(["cw_supply_temp", "cw_return_temp"], [], true),
  tower_fan_cmd: rule(["cw_supply_temp", "cw_return_temp"], [], true),

  // --- electrical, read against what the equipment was doing
  power_kw: rule(["supply_fan_status", "compressor_status", "chiller_status", "supply_fan_speed"], [], true),
  demand_kw: rule(["supply_fan_status", "compressor_status", "chiller_status"], [], true),
  current_amps: rule(["supply_fan_status", "compressor_status", "supply_fan_speed"]),

  // --- occupancy
  occupancy_status: rule(["zone_temp", "supply_fan_status"]),
  occupancy_cmd: rule(["zone_temp", "supply_fan_status"]),
};

/** What a piece of equipment is, for "could it have this role at all". */
export interface UnitKind {
  /** bas_equipment.equip_type, null when no type is set. */
  type: string | null;
  /** The type's category in the vocabulary (air_side, terminal, plant...), null when no type is set. */
  category: string | null;
  /** The roles its points carry. */
  roles: readonly string[];
}

const DX_ONLY_ROLES: readonly string[] = ["compressor_status", "compressor_cmd", "cooling_stage_cmd", "suction_pressure", "discharge_pressure"];
const WATER_COIL_ROLES: readonly string[] = ["cooling_valve_cmd", "heating_valve_cmd"];
const TERMINAL_ONLY_ROLES: readonly string[] = ["reheat_valve_cmd", "vav_damper_cmd"];
const AIR_HANDLER_ONLY_ROLES: readonly string[] = ["mixed_air_temp", "return_air_temp", "oa_damper_cmd", "preheat_air_temp", "duct_static_pressure", "duct_static_pressure_sp"];

/**
 * Whether a unit of this kind could carry the role at all - so that a role
 * it could not have is never reported as "not trended" and the summary never
 * suggests trending a compressor on a chilled-water air handler or a reheat
 * valve on one. DX or water coil by the reports' own Step 1 (inventory.ts
 * `classify`, `DX_TYPES`, `PACKAGED_HEAT_TYPES`); terminal or air handler by
 * the equipment type's category. Where nothing says, the role is allowed:
 * not knowing is not a reason to stay quiet about a gap.
 */
export function couldHave(role: string, unit: UnitKind): boolean {
  const c = classify(unit.roles.map((r) => ({ role: r }) as PointSeries));
  const dx = c.dx || (unit.type !== null && DX_TYPES.includes(unit.type));
  const unknownPlant = !dx && !c.hydronic && unit.type === null;
  if (DX_ONLY_ROLES.includes(role)) return dx || unknownPlant;
  if (WATER_COIL_ROLES.includes(role)) return !dx || c.hydronic;
  if (role === "heating_stage_cmd") return dx || c.stagedHeat || unknownPlant || (unit.type !== null && PACKAGED_HEAT_TYPES.includes(unit.type));
  if (TERMINAL_ONLY_ROLES.includes(role)) return unit.category === null || unit.category === "terminal";
  if (AIR_HANDLER_ONLY_ROLES.includes(role)) return unit.category === null || unit.category === "air_side";
  return true;
}

/** One row of the role vocabulary, as the selection reads it. */
export interface VocabRole {
  pointRole: string;
  displayName: string;
  measurement: string | null;
  isSetpoint: boolean;
  isCommand: boolean;
  isStatus: boolean;
  setpointFor: string | null;
  statusOf: string | null;
}

/** A point the rules may pick: shown, collected, with a role, in the building. */
export interface RelatedCandidate {
  pointId: string;
  name: string;
  role: string;
  equipmentId: string | null;
  equipmentName: string | null;
  /** Readings in the range, for choosing between two points with one role. */
  readings: number;
}

export type Relationship =
  | "setpoint"
  | "measured value"
  | "status"
  | "command"
  | "same equipment"
  | "serving unit"
  /** The building's only point with a plant supply role, read where no serving unit is recorded: NOT linked to this unit. */
  | "building-wide plant"
  | "outdoor air";

export interface RelatedPick extends RelatedCandidate {
  relationship: Relationship;
}

export interface PrimaryForSelection {
  pointId: string;
  role: string | null;
  equipmentId: string | null;
  equipmentName: string | null;
  parentEquipmentId: string | null;
  parentEquipmentName: string | null;
  /** What the equipment and its parent are; absent, every missing role is reported. */
  unit?: UnitKind;
  servingUnit?: UnitKind;
}

export interface RelatedSelection {
  selected: RelatedPick[];
  /** "Zone temperature setpoint on V4_22" - looked for, not trended. */
  notTrended: string[];
  /** Found, but past the cap: trended, not read. */
  overCap: string[];
  /** Why nothing could be looked for: no role, or no equipment. */
  reason: "no_role" | "no_equipment" | null;
  /** The equipment has no parent recorded, so serving-unit roles were not looked for on one. */
  noServingUnit: boolean;
  /** Each plant supply role wanted from a serving unit that is not recorded, and what the building held instead. */
  plantFallback: PlantFallback[];
}

export interface PlantFallback {
  /** chw_supply_temp or hw_supply_temp. */
  role: string;
  /** The equipment that wanted it, by name - the unit the point is not linked to. */
  forEquipment: string | null;
  /** Shown, collected points in the building with the role. */
  inBuilding: number;
  /** The one read, when the building has exactly one and the cap left room; else null. */
  used: RelatedPick | null;
}

type Where = "equipment" | "parent" | "building";

/**
 * The selection, pure: the vocabulary, the candidates the database offered
 * and the primary point in; the related points, in source order, out.
 */
export function selectRelated(
  primary: PrimaryForSelection,
  candidates: readonly RelatedCandidate[],
  vocab: ReadonlyMap<string, VocabRole>,
): RelatedSelection {
  const empty = (reason: RelatedSelection["reason"]): RelatedSelection => ({
    selected: [],
    notTrended: [],
    overCap: [],
    reason,
    noServingUnit: false,
    plantFallback: [],
  });
  const role = primary.role;
  if (role === null || role === "unclassified" || !vocab.has(role)) return empty("no_role");

  const own = vocab.get(role)!;
  const ruleFor = RELATED_ROLES[role] ?? (own.setpointFor !== null ? RELATED_ROLES[own.setpointFor] : undefined);

  // The wanted list, in source order; a role wanted twice keeps its first place.
  const wanted: Array<{ role: string; where: Where; relationship: Relationship }> = [];
  const seen = new Set<string>([role]);
  const want = (r: string, where: Where, relationship: Relationship) => {
    const key = `${where}:${r}`;
    if (seen.has(r) && where !== "parent") return;
    if (seen.has(key)) return;
    seen.add(where === "parent" ? key : r);
    wanted.push({ role: r, where, relationship });
  };

  // 1. Setpoint partner: what this point is the setpoint for, or the setpoints for it.
  if (own.setpointFor !== null) want(own.setpointFor, "equipment", "measured value");
  for (const v of sortedVocab(vocab)) if (v.setpointFor === role) want(v.pointRole, "equipment", "setpoint");
  // 2. Command / status partner.
  if (own.statusOf !== null) want(own.statusOf, "equipment", "command");
  for (const v of sortedVocab(vocab)) if (v.statusOf === role) want(v.pointRole, "equipment", "status");
  // 3. Same equipment.
  for (const r of ruleFor?.sameEquipment ?? []) want(r, "equipment", "same equipment");
  // 4. Serving unit.
  for (const r of ruleFor?.servingUnit ?? []) want(r, "parent", "serving unit");
  // 5. Outdoor air.
  if (ruleFor?.outdoor === true) for (const r of OUTDOOR_ROLES) want(r, "building", "outdoor air");

  const selected: RelatedPick[] = [];
  const notTrended: string[] = [];
  const overCap: string[] = [];
  const plantFallback: PlantFallback[] = [];
  const taken = new Set<string>([primary.pointId]);
  const label = (r: string) => vocab.get(r)?.displayName ?? r;
  const noEquipment = primary.equipmentId === null;
  const noServingUnit = !noEquipment && primary.parentEquipmentId === null && wanted.some((w) => w.where === "parent");

  for (const w of wanted) {
    if (noEquipment && w.where !== "building") continue;
    if (w.where === "parent" && primary.parentEquipmentId === null) {
      if (!PLANT_SUPPLY_ROLES.includes(w.role)) continue;
      // The plant fallback: the building's one point with this role, or none.
      // Counted over every shown, collected point with the role - the query
      // offers each one in the building - and never chosen by readings.
      const inBuilding = candidates.filter((c) => c.role === w.role);
      const fallback: PlantFallback = { role: w.role, forEquipment: primary.equipmentName, inBuilding: inBuilding.length, used: null };
      plantFallback.push(fallback);
      if (inBuilding.length === 0) {
        notTrended.push(`${label(w.role)} at this building`);
        continue;
      }
      const only = inBuilding.length === 1 ? inBuilding[0]! : null;
      if (only === null || taken.has(only.pointId)) continue;
      if (selected.length >= MAX_RELATED) {
        overCap.push(only.name);
        continue;
      }
      // On this unit's own equipment it is linked to it, whatever the parent.
      const pick: RelatedPick = { ...only, relationship: only.equipmentId === primary.equipmentId ? "same equipment" : "building-wide plant" };
      taken.add(only.pointId);
      selected.push(pick);
      fallback.used = pick;
      continue;
    }
    const place = w.where === "equipment" ? primary.equipmentId : w.where === "parent" ? primary.parentEquipmentId : null;
    const pool = candidates.filter(
      (c) => c.role === w.role && !taken.has(c.pointId) && (place === null || c.equipmentId === place),
    );
    const best = [...pool].sort((a, b) => b.readings - a.readings || compareIds(a.pointId, b.pointId))[0];
    if (best === undefined) {
      const kind = w.where === "equipment" ? primary.unit : w.where === "parent" ? primary.servingUnit : undefined;
      if (kind !== undefined && !couldHave(w.role, kind)) continue;
      const where =
        w.where === "equipment"
          ? ` on ${primary.equipmentName}`
          : w.where === "parent"
            ? ` on ${primary.parentEquipmentName}, the unit serving ${primary.equipmentName}`
            : " at this building";
      notTrended.push(`${label(w.role)}${where}`);
      continue;
    }
    if (selected.length >= MAX_RELATED) {
      overCap.push(best.name);
      continue;
    }
    taken.add(best.pointId);
    selected.push({ ...best, relationship: w.relationship });
  }

  return { selected, notTrended, overCap, reason: noEquipment ? "no_equipment" : null, noServingUnit, plantFallback };
}

/** The vocabulary in a fixed order: a single setpoint before a pair, then by key. */
function sortedVocab(vocab: ReadonlyMap<string, VocabRole>): VocabRole[] {
  const rank = (v: VocabRole) => (/_cooling_sp$|_heating_sp$/.test(v.pointRole) ? 1 : 0);
  return [...vocab.values()].sort((a, b) => rank(a) - rank(b) || a.pointRole.localeCompare(b.pointRole));
}

function compareIds(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** Every role named anywhere in the table, for the test that holds it to the vocabulary. */
export function rolesNamedInRules(): string[] {
  const out = new Set<string>();
  for (const [key, r] of Object.entries(RELATED_ROLES)) {
    out.add(key);
    for (const x of [...r.sameEquipment, ...r.servingUnit]) out.add(x);
  }
  for (const r of [...OUTDOOR_ROLES, ...PLANT_SUPPLY_ROLES]) out.add(r);
  return [...out].sort();
}
