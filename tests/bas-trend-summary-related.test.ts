import { describe, expect, it } from "vitest";
import { BAS_POINT_ROLES } from "../prisma/bas-vocabularies";
import {
  MAX_RELATED,
  RELATED_ROLES,
  rolesNamedInRules,
  selectRelated,
  type PrimaryForSelection,
  type RelatedCandidate,
  type VocabRole,
} from "@/lib/modules/bas/trend-summary/related";

/**
 * Which points a diagnostic trend summary reads beside the one on screen
 * (2026-11-30): chosen by rule from the role vocabulary and the equipment,
 * never by the model and never from a name. The vocabulary here is the
 * real one (prisma/bas-vocabularies.ts), so `setpoint_for` and `status_of`
 * are exactly what bas_v_setpoint_pair and bas_v_command_status_pair join on.
 */

const vocab = new Map<string, VocabRole>(
  BAS_POINT_ROLES.map((r) => [
    r.pointRole,
    {
      pointRole: r.pointRole,
      displayName: r.displayName,
      measurement: r.measurement,
      isSetpoint: r.isSetpoint ?? false,
      isCommand: r.isCommand ?? false,
      isStatus: r.isStatus ?? false,
      setpointFor: r.setpointFor ?? null,
      statusOf: r.statusOf ?? null,
    },
  ]),
);

// A VAV box (V4_22) served by an air handler (AHU_7), and outdoor air on the roof.
const VAV = "10";
const AHU = "20";
let nextId = 100;
const at = (equipmentId: string | null, role: string, readings = 336, name?: string): RelatedCandidate => {
  nextId += 1;
  return {
    pointId: String(nextId),
    name: name ?? `${equipmentId === VAV ? "V4_22" : equipmentId === AHU ? "AHU_7" : "Roof"}/${role}`,
    role,
    equipmentId,
    equipmentName: equipmentId === VAV ? "V4_22" : equipmentId === AHU ? "AHU_7" : null,
    readings,
  };
};
const candidates: RelatedCandidate[] = [
  ...[
    "zone_temp",
    "zone_temp_sp",
    "zone_temp_cooling_sp",
    "zone_temp_heating_sp",
    "vav_damper_cmd",
    "reheat_valve_cmd",
    "supply_air_flow",
    "supply_air_flow_sp",
    "discharge_air_temp",
    "space_humidity",
  ].map((r) => at(VAV, r)),
  ...[
    "supply_air_temp",
    "supply_air_temp_sp",
    "supply_fan_status",
    "supply_fan_cmd",
    "supply_fan_speed",
    "duct_static_pressure",
    "duct_static_pressure_sp",
    "cooling_valve_cmd",
    "heating_valve_cmd",
    "mixed_air_temp",
    "return_air_temp",
    "oa_damper_cmd",
    "filter_dp",
  ].map((r) => at(AHU, r)),
  at(null, "outside_air_temp"),
  at(null, "outside_air_humidity"),
];
const id = (role: string, equipmentId: string | null) => candidates.find((c) => c.role === role && c.equipmentId === equipmentId)!.pointId;

const vavPoint = (role: string | null): PrimaryForSelection => ({
  pointId: role === null ? "1" : id(role, VAV),
  role,
  equipmentId: VAV,
  equipmentName: "V4_22",
  parentEquipmentId: AHU,
  parentEquipmentName: "AHU_7",
});
const ahuPoint = (role: string): PrimaryForSelection => ({
  pointId: id(role, AHU),
  role,
  equipmentId: AHU,
  equipmentName: "AHU_7",
  parentEquipmentId: null,
  parentEquipmentName: null,
});
const picked = (primary: PrimaryForSelection, pool = candidates) => {
  const s = selectRelated(primary, pool, vocab);
  return { ...s, roles: s.selected.map((p) => `${p.role}:${p.relationship}`) };
};

describe("the rules table", () => {
  it("names only roles the vocabulary has", () => {
    const unknown = rolesNamedInRules().filter((r) => !vocab.has(r));
    expect(unknown).toEqual([]);
  });

  it("never lists a role as related to itself on the same equipment", () => {
    for (const [role, rule] of Object.entries(RELATED_ROLES)) expect(rule.sameEquipment, role).not.toContain(role);
  });
});

describe("selection, by the role on screen", () => {
  it("space temperature: its setpoints first, then the box, capped at six; the rest listed as trended and not used", () => {
    const s = picked(vavPoint("zone_temp"));
    expect(s.roles).toEqual([
      "zone_temp_sp:setpoint",
      "zone_temp_cooling_sp:setpoint",
      "zone_temp_heating_sp:setpoint",
      "vav_damper_cmd:same equipment",
      "reheat_valve_cmd:same equipment",
      "supply_air_flow:same equipment",
    ]);
    expect(s.selected).toHaveLength(MAX_RELATED);
    expect(s.overCap).toEqual(["V4_22/discharge_air_temp", "V4_22/space_humidity", "AHU_7/supply_air_temp", "AHU_7/supply_fan_status", "Roof/outside_air_temp", "Roof/outside_air_humidity"]);
    expect(s.notTrended).toEqual([]);
  });

  it("supply air temperature on the air handler: setpoint, fan proof, the coils, the mixing box", () => {
    const s = picked(ahuPoint("supply_air_temp"));
    expect(s.roles).toEqual([
      "supply_air_temp_sp:setpoint",
      "supply_fan_status:same equipment",
      "cooling_valve_cmd:same equipment",
      "heating_valve_cmd:same equipment",
      "mixed_air_temp:same equipment",
      "return_air_temp:same equipment",
    ]);
    // Looked for and not on this unit - what "what would help" reads.
    expect(s.notTrended).toEqual([
      "Compressor Status on AHU_7",
      "Cooling Stage Command on AHU_7",
      "Heating Stage Command on AHU_7",
      "Reheat Valve Command on AHU_7",
      "Preheat Air Temperature on AHU_7",
    ]);
    expect(s.noServingUnit).toBe(true);
  });

  it("discharge air on a VAV: no setpoint trended is said, and the serving unit's supply air is read", () => {
    const s = picked(vavPoint("discharge_air_temp"));
    expect(s.notTrended[0]).toBe("Discharge Air Temperature Setpoint on V4_22");
    expect(s.roles).toContain("reheat_valve_cmd:same equipment");
  });

  it("a valve: what it heats or cools, then the fan and the opposite coil", () => {
    const s = picked(ahuPoint("cooling_valve_cmd"));
    expect(s.roles).toEqual([
      "supply_air_temp:same equipment",
      "supply_air_temp_sp:same equipment",
      "supply_fan_status:same equipment",
      "heating_valve_cmd:same equipment",
      "mixed_air_temp:same equipment",
      "outside_air_temp:outdoor air",
    ]);
    expect(s.notTrended).toContain("Discharge Air Temperature on AHU_7");
  });

  it("a VAV damper: the zone and its setpoint, the airflow and its setpoint", () => {
    const s = picked(vavPoint("vav_damper_cmd"));
    expect(s.roles).toEqual([
      "zone_temp:same equipment",
      "zone_temp_sp:same equipment",
      "zone_temp_cooling_sp:same equipment",
      "supply_air_flow:same equipment",
      "supply_air_flow_sp:same equipment",
      "discharge_air_temp:same equipment",
    ]);
    expect(s.overCap).toEqual(["AHU_7/duct_static_pressure", "AHU_7/supply_air_temp"]);
  });

  it("fan speed: the static it controls, the static setpoint, the fan's proof and command", () => {
    expect(picked(ahuPoint("supply_fan_speed")).roles).toEqual([
      "duct_static_pressure:same equipment",
      "duct_static_pressure_sp:same equipment",
      "supply_fan_status:same equipment",
      "supply_fan_cmd:same equipment",
    ]);
  });

  it("fan status: its command first, by the vocabulary's status_of", () => {
    expect(picked(ahuPoint("supply_fan_status")).roles).toEqual([
      "supply_fan_cmd:command",
      "supply_fan_speed:same equipment",
      "duct_static_pressure:same equipment",
      "supply_air_temp:same equipment",
    ]);
    expect(picked(ahuPoint("supply_fan_cmd")).roles[0]).toBe("supply_fan_status:status");
  });

  it("static pressure: setpoint, fan speed, fan proof; a bypass damper not trended is said", () => {
    const s = picked(ahuPoint("duct_static_pressure"));
    expect(s.roles).toEqual(["duct_static_pressure_sp:setpoint", "supply_fan_speed:same equipment", "supply_fan_status:same equipment"]);
    expect(s.notTrended).toEqual(["Bypass Damper Command on AHU_7"]);
  });

  it("humidity: no setpoint trended is said; the space temperature, the serving unit's coil and the outdoor air", () => {
    const s = picked(vavPoint("space_humidity"));
    expect(s.notTrended).toEqual(["Space Humidity Setpoint on V4_22", "Space CO2 on V4_22"]);
    expect(s.roles).toEqual([
      "zone_temp:same equipment",
      "supply_air_temp:serving unit",
      "cooling_valve_cmd:serving unit",
      "outside_air_temp:outdoor air",
      "outside_air_humidity:outdoor air",
    ]);
  });

  it("a setpoint: the value it governs first, then that value's partners", () => {
    const s = picked(vavPoint("zone_temp_sp"));
    expect(s.roles[0]).toBe("zone_temp:measured value");
    expect(s.roles).toContain("vav_damper_cmd:same equipment");
  });

  it("an unclassified point: nothing at all, and never a guess from its name", () => {
    for (const role of [null, "unclassified"]) {
      const s = selectRelated({ ...vavPoint(null), role }, candidates, vocab);
      expect(s).toEqual({ selected: [], notTrended: [], overCap: [], reason: "no_role", noServingUnit: false });
    }
  });

  it("a point on no equipment: only the outdoor air can be found, and the reason is said", () => {
    const s = selectRelated({ ...vavPoint("zone_temp"), equipmentId: null, equipmentName: null, parentEquipmentId: null, parentEquipmentName: null }, candidates, vocab);
    expect(s.reason).toBe("no_equipment");
    expect(s.selected.map((p) => p.role)).toEqual(["outside_air_temp", "outside_air_humidity"]);
    expect(s.notTrended).toEqual([]);
  });

  it("takes the better-covered of two points with one role, ties by id", () => {
    const extra = at(VAV, "zone_temp_sp", 900, "V4_22/SpaceTempSp-2");
    const s = picked(vavPoint("zone_temp"), [...candidates, extra]);
    expect(s.selected[0]!.name).toBe("V4_22/SpaceTempSp-2");
  });

  it("never reports as not trended a role that kind of unit could not have", () => {
    // A chilled-water air handler: valves, no compressors, no reheat.
    const chw = { ...ahuPoint("supply_air_temp"), unit: { type: "ahu", category: "air_side", roles: ["supply_air_temp", "cooling_valve_cmd"] } };
    const pool = candidates.filter((c) => c.role === "supply_air_temp_sp" || c.role === "cooling_valve_cmd");
    const s = picked(chw, pool);
    expect(s.notTrended).not.toContain("Compressor Status on AHU_7");
    expect(s.notTrended).not.toContain("Reheat Valve Command on AHU_7");
    expect(s.notTrended).toContain("Heating Valve Command on AHU_7");
    expect(s.notTrended).toContain("Mixed Air Temperature on AHU_7");

    // A rooftop unit: compressors and heat stages, no water coil.
    const rtu = { ...ahuPoint("supply_air_temp"), unit: { type: "rtu", category: "air_side", roles: ["supply_air_temp"] } };
    const r = picked(rtu, pool.filter((c) => c.role === "supply_air_temp_sp"));
    expect(r.notTrended).toContain("Compressor Status on AHU_7");
    expect(r.notTrended).toContain("Heating Stage Command on AHU_7");
    expect(r.notTrended).not.toContain("Heating Valve Command on AHU_7");

    // A VAV box's discharge air: no mixing box on a terminal.
    const box = { ...vavPoint("discharge_air_temp"), unit: { type: "vav", category: "terminal", roles: ["discharge_air_temp"] } };
    const b = picked(box, []);
    expect(b.notTrended).toContain("Reheat Valve Command on V4_22");
    expect(b.notTrended).not.toContain("Mixed Air Temperature on V4_22");
  });

  it("reads only what the database offered: a hidden or inactive point never reaches the rules", () => {
    // The candidate query leaves hidden and inactive points out (load.ts); a
    // role whose only point was left out reads as not trended.
    const pool = candidates.filter((c) => !(c.role === "zone_temp_sp" && c.equipmentId === VAV));
    const s = picked(vavPoint("zone_temp"), pool);
    expect(s.roles).not.toContain("zone_temp_sp:setpoint");
    expect(s.notTrended).toEqual(["Zone Temperature Setpoint on V4_22"]);
  });
});
