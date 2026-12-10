import { describe, expect, it } from "vitest";
import { readOfficeRenames } from "./bas-renamed-fixture";
import {
  NO_LONGER_REPORTED,
  RENAME_CLOCK_TOLERANCE_MS,
  couldBeRenamed,
  describeRenameMerge,
  describeRenameMergeResult,
  describeRenamedPairs,
  findRenamePairs,
  notSameAsFromTags,
  planRenameGap,
  renameKey,
  type RenameMergePreview,
  type RenamePoint,
} from "@/lib/modules/bas/renamed-points";
import { COLLECTOR_POLL_INTERVAL_MINUTES } from "@/lib/modules/bas/types";

/**
 * Renamed histories, the rules alone (lib/modules/bas/renamed-points.ts):
 * which pairs are proposed, what the gap decision is, and the sentences a
 * Preview shows. No database; tests/bas-point-rename-merge.test.ts drives the
 * merge itself on the office as production holds it.
 */

const RENAMES = readOfficeRenames();
const DISCOVERED = new Date("2026-11-19T15:25:00Z");

let nextId = 100;
function point(over: Partial<RenamePoint> & { niagaraHistoryName: string }): RenamePoint {
  nextId += 1;
  return {
    pointId: String(nextId),
    stationId: "6",
    isActive: true,
    inactiveReason: null,
    equipmentId: null,
    role: null,
    unit: null,
    dataType: "real",
    firstSeenAt: new Date("2026-09-16T00:00:00Z"),
    lastReadingAt: null,
    hasReadings: true,
    notSameAs: [],
    ...over,
  };
}

const vavUnit = (name: string) => /^VAV\$2d(\d+)/.exec(name)?.[1] ?? null;

/** The office as production holds it: each renamed pair, plus the points that were not renamed. */
function officePoints(): { points: RenamePoint[]; ids: Map<string, string> } {
  const points: RenamePoint[] = [];
  const ids = new Map<string, string>();
  for (const r of RENAMES) {
    const unit = vavUnit(r.oldName);
    const old = point({
      niagaraHistoryName: r.oldName,
      isActive: false,
      inactiveReason: NO_LONGER_REPORTED,
      lastReadingAt: r.oldLast,
      equipmentId: unit === null ? "1" : `vav-${unit}`,
      role: unit === null ? null : "zone_temp",
      unit: unit === null ? null : "fahrenheit",
      dataType: unit === null ? "enum" : "real",
    });
    const neu = point({
      niagaraHistoryName: r.newName,
      firstSeenAt: DISCOVERED,
      equipmentId: unit === null ? null : `vav-${unit}`,
      role: unit === null ? null : "zone_temp",
      unit: unit === null ? null : "fahrenheit",
      dataType: unit === null ? "enum" : "real",
    });
    points.push(old, neu);
    ids.set(r.oldName, old.pointId);
    ids.set(r.newName, neu.pointId);
  }
  // Collected all along, on the same equipment: never a rename of anything.
  points.push(point({ niagaraHistoryName: "Outside_Air_Temp_Analog_Input1", equipmentId: "1", role: "outside_air_temp", unit: "fahrenheit" }));
  points.push(point({ niagaraHistoryName: "Unit_Status_Mode", equipmentId: "1" }));
  // Discovered the same day as the renames, with nothing that stopped to match.
  points.push(point({ niagaraHistoryName: "BuildingStaticPressure", firstSeenAt: DISCOVERED, unit: "inches of water" }));
  points.push(point({ niagaraHistoryName: "Conference$20Room$20CO2", firstSeenAt: DISCOVERED, unit: "parts per million" }));
  // Excluded by rule, inactive for another reason.
  points.push(point({ niagaraHistoryName: "AuditHistory", isActive: false, inactiveReason: "niagara_system_log", dataType: "str" }));
  return { points, ids };
}

describe("the name key", () => {
  it("decodes Niagara's escapes, ignores case and separators, and drops a leading zero", () => {
    expect(renameKey("Unit$20Status")).toBe("UNITSTATUS");
    expect(renameKey("UnitStatus")).toBe("UNITSTATUS");
    expect(renameKey("AHU_07_Oa_Temp")).toBe(renameKey("AHU_7_Oa_Temp"));
    expect(renameKey("VAV$2d1$20130$2d132_ZoneTemperature")).toBe("VAV1130132ZONETEMPERATURE");
    expect(renameKey("VAV_1_ZoneTemperature")).toBe("VAV1ZONETEMPERATURE");
    // Only a leading zero goes: a zero inside a number stays, and a lone zero is a number.
    expect(renameKey("AHU_007")).toBe(renameKey("AHU_7"));
    expect(renameKey("AHU_70")).not.toBe(renameKey("AHU_7"));
    expect(renameKey("V100_Temp")).toBe("V100TEMP");
    expect(renameKey("Zone_0")).toBe("ZONE0");
  });
});

describe("the office pairs, from the fixture", () => {
  it("proposes exactly the eleven renames: ten VAVs by equipment and role, Unit Status by name", () => {
    const { points, ids } = officePoints();
    const pairs = findRenamePairs(points);
    expect(pairs.map((p) => [p.oldPointId, p.newPointId])).toEqual(
      RENAMES.map((r) => [ids.get(r.oldName), ids.get(r.newName)]).sort((a, b) => Number(a[0]) - Number(b[0])),
    );
    for (const r of RENAMES) {
      const pair = pairs.find((p) => p.oldPointId === ids.get(r.oldName))!;
      expect(pair.match, r.oldName).toBe(vavUnit(r.oldName) === null ? "name" : "equipment_role");
    }
    expect(describeRenamedPairs(pairs.length)).toBe("11 points look renamed");
    expect(describeRenamedPairs(1)).toBe("1 point looks renamed");
  });

  it("proposes nothing once a pair is said not to be the same point", () => {
    const { points, ids } = officePoints();
    const old = points.find((p) => p.pointId === ids.get("Unit$20Status"))!;
    old.notSameAs = [ids.get("UnitStatus")!];
    const pairs = findRenamePairs(points);
    expect(pairs).toHaveLength(10);
    expect(pairs.some((p) => p.oldPointId === old.pointId)).toBe(false);
  });
});

describe("what is not a pair", () => {
  const old = (over: Partial<RenamePoint> = {}) =>
    point({
      niagaraHistoryName: "VAV$2d1_DamperPosition",
      isActive: false,
      inactiveReason: NO_LONGER_REPORTED,
      lastReadingAt: new Date("2026-11-06T13:15:00Z"),
      equipmentId: "vav-1",
      role: "vav_damper_cmd",
      unit: "percent",
      ...over,
    });
  const neu = (over: Partial<RenamePoint> = {}) =>
    point({ niagaraHistoryName: "VAV_1_DischargeAirTemp", firstSeenAt: DISCOVERED, equipmentId: "vav-1", role: "discharge_air_temp", unit: "fahrenheit", ...over });

  it("two unrelated points on the same equipment: different role, different name", () => {
    expect(findRenamePairs([old(), neu()])).toEqual([]);
    // Same equipment, neither has a role: still nothing - equipment alone is not a match.
    expect(findRenamePairs([old({ role: null, unit: null }), neu({ role: null, unit: null })])).toEqual([]);
  });

  it("a point that was on the station all along, before the old one stopped", () => {
    expect(couldBeRenamed(old(), neu({ role: "vav_damper_cmd", unit: "percent", firstSeenAt: new Date("2026-09-16T00:00:00Z") }))).toBeNull();
    expect(couldBeRenamed(old(), neu({ role: "vav_damper_cmd", unit: "percent" }))).toBe("equipment_role");
  });

  // 2026-12-09. first_seen_at is the database's clock and a reading's time is
  // the station's. Since the collector registers a renamed history within one
  // pass, a station clock that runs ahead puts the old point's last reading
  // AFTER the moment the new point was first seen.
  describe("the station's clock: first seen up to two collector passes before the last reading", () => {
    const LAST = new Date("2026-11-06T13:15:00Z");
    const MINUTE = 60_000;
    const renamed = (firstSeenAt: Date) =>
      couldBeRenamed(old({ lastReadingAt: LAST }), neu({ role: "vav_damper_cmd", unit: "percent", firstSeenAt }));

    it("the tolerance is two 15-minute passes, and is read from the collector's interval", () => {
      expect(COLLECTOR_POLL_INTERVAL_MINUTES).toBe(15);
      expect(RENAME_CLOCK_TOLERANCE_MS).toBe(2 * COLLECTOR_POLL_INTERVAL_MINUTES * MINUTE);
    });

    it("proposes a pair whose new point was first seen 22 minutes before the old one's last reading (the office JACE's measured lead)", () => {
      expect(renamed(new Date(LAST.getTime() - 22 * MINUTE))).toBe("equipment_role");
      // And at the same instant, which the strict comparison refused.
      expect(renamed(LAST)).toBe("equipment_role");
    });

    it("the two sides of the line: exactly two passes before is a pair, one second more is not", () => {
      expect(renamed(new Date(LAST.getTime() - RENAME_CLOCK_TOLERANCE_MS))).toBe("equipment_role");
      expect(renamed(new Date(LAST.getTime() - RENAME_CLOCK_TOLERANCE_MS - 1_000))).toBeNull();
      expect(renamed(new Date(LAST.getTime() - RENAME_CLOCK_TOLERANCE_MS - 1))).toBeNull();
    });

    it("still refuses a point collected beside the old one for an hour, a day or all along", () => {
      for (const before of [60 * MINUTE, 24 * 60 * MINUTE, 51 * 24 * 60 * MINUTE]) {
        expect(renamed(new Date(LAST.getTime() - before)), `${before / MINUTE} minutes before`).toBeNull();
      }
    });

    it("findRenamePairs proposes the pair inside the tolerance and nothing outside it", () => {
      const o = old({ lastReadingAt: LAST });
      const inside = neu({ role: "vav_damper_cmd", unit: "percent", firstSeenAt: new Date(LAST.getTime() - 22 * MINUTE) });
      const outside = neu({ role: "vav_damper_cmd", unit: "percent", firstSeenAt: new Date(LAST.getTime() - 31 * MINUTE) });
      expect(findRenamePairs([o, inside]).map((p) => [p.oldPointId, p.newPointId])).toEqual([[o.pointId, inside.pointId]]);
      expect(findRenamePairs([o, outside])).toEqual([]);
    });
  });

  it("an old point still collected, or inactive for another reason, or with no readings", () => {
    const n = neu({ role: "vav_damper_cmd", unit: "percent" });
    expect(couldBeRenamed(old({ isActive: true, inactiveReason: null }), n)).toBeNull();
    expect(couldBeRenamed(old({ inactiveReason: "manual" }), n)).toBeNull();
    expect(couldBeRenamed(old({ lastReadingAt: null }), n)).toBeNull();
  });

  it("a new point not yet collected, not collected, or on another station", () => {
    expect(couldBeRenamed(old(), neu({ role: "vav_damper_cmd", unit: "percent", hasReadings: false }))).toBeNull();
    expect(couldBeRenamed(old(), neu({ role: "vav_damper_cmd", unit: "percent", isActive: false, inactiveReason: "manual" }))).toBeNull();
    expect(couldBeRenamed(old(), neu({ role: "vav_damper_cmd", unit: "percent", stationId: "7" }))).toBeNull();
  });

  it("types or units that disagree, and a role a unit carries more than once", () => {
    expect(couldBeRenamed(old(), neu({ role: "vav_damper_cmd", unit: "percent", dataType: "bool" }))).toBeNull();
    expect(couldBeRenamed(old(), neu({ role: "vav_damper_cmd", unit: "inches of water" }))).toBeNull();
    // One side unitless does not disagree.
    expect(couldBeRenamed(old(), neu({ role: "vav_damper_cmd", unit: null }))).toBe("equipment_role");
    expect(couldBeRenamed(old({ role: "filter_status", unit: null }), neu({ role: "filter_status", unit: null }))).toBeNull();
  });

  it("CEI_AHU_7's AHU_07_Oa_Temp beside AHU_7_Oa_Temp: both still reported, so not a rename", () => {
    const stopped = point({
      niagaraHistoryName: "AHU_07_Oa_Temp",
      stationId: "8",
      lastReadingAt: new Date("2026-01-05T22:42:00Z"),
      firstSeenAt: new Date("2026-11-20T00:00:00Z"),
    });
    const live = point({ niagaraHistoryName: "AHU_7_Oa_Temp", stationId: "8", firstSeenAt: new Date("2026-11-20T00:00:00Z") });
    expect(findRenamePairs([stopped, live])).toEqual([]);
  });
});

describe("one partner per point, never a guess", () => {
  const stoppedAt = new Date("2026-11-06T13:15:00Z");
  const old = (name: string, over: Partial<RenamePoint> = {}) =>
    point({ niagaraHistoryName: name, isActive: false, inactiveReason: NO_LONGER_REPORTED, lastReadingAt: stoppedAt, equipmentId: "vav-2", role: "zone_temp", ...over });
  const neu = (name: string, over: Partial<RenamePoint> = {}) =>
    point({ niagaraHistoryName: name, firstSeenAt: DISCOVERED, equipmentId: "vav-2", role: "zone_temp", ...over });

  it("two equally good new points for one old point: ambiguous, nothing proposed", () => {
    expect(findRenamePairs([old("VAV$2d2_Zone"), neu("VAV_2_ZoneA"), neu("VAV_2_ZoneB")])).toEqual([]);
  });

  it("a name match beats an equipment-and-role match", () => {
    const o = old("VAV$2d2_Zone");
    const byName = neu("VAV-2 Zone", { equipmentId: null, role: null });
    const byRole = neu("VAV_2_Other");
    expect(findRenamePairs([o, byName, byRole])).toEqual([
      { stationId: "6", oldPointId: o.pointId, newPointId: byName.pointId, match: "name" },
    ]);
  });

  it("one new point claimed by two old ones goes to the one that stopped last", () => {
    const earlier = old("VAV$2d2_Zone_v1", { lastReadingAt: new Date("2026-10-01T00:00:00Z") });
    const later = old("VAV$2d2_Zone_v2");
    const n = neu("VAV_2_Zone_v3");
    expect(findRenamePairs([earlier, later, n])).toEqual([
      { stationId: "6", oldPointId: later.pointId, newPointId: n.pointId, match: "equipment_role" },
    ]);
  });

  it("the tags a dismissal writes are read back, and junk is ignored", () => {
    expect(notSameAsFromTags({ renameNotSameAs: [{ pointId: "117", name: "VAV_9_ZoneTemperature" }, { pointId: 5 }, "x"] })).toEqual(["117"]);
    expect(notSameAsFromTags(null)).toEqual([]);
    expect(notSameAsFromTags([])).toEqual([]);
  });
});

describe("the gap decision", () => {
  const oldLast = new Date("2026-11-06T13:15:00.007Z");
  const newFirst = new Date("2026-11-14T10:45:00.074Z");
  const gap = (id: string, from: string, to: string, cause = "roll_overwrite") => ({ gapId: id, from: new Date(from), to: new Date(to), cause });

  it("the office: the collector's gap stops 20 minutes short and is extended to the new first reading", () => {
    // Production gap 49: 6 Nov 13:15:00.007 to 14 Nov 10:25:06.316, inferred from 500 x 900 s.
    expect(planRenameGap([gap("49", "2026-11-06T13:15:00.007Z", "2026-11-14T10:25:06.316Z")], oldLast, newFirst)).toEqual({
      kind: "extend",
      gapId: "49",
      from: "2026-11-06T13:15:00.007Z",
      to: "2026-11-14T10:25:06.316Z",
      newTo: "2026-11-14T10:45:00.074Z",
      cause: "roll_overwrite",
    });
  });

  it("covered, recorded, none", () => {
    expect(planRenameGap([gap("1", "2026-11-06T00:00:00Z", "2026-11-15T00:00:00Z")], oldLast, newFirst)).toMatchObject({ kind: "covered", gapId: "1" });
    // A gap elsewhere neither covers nor touches the stretch.
    expect(planRenameGap([gap("2", "2026-09-17T20:17:00Z", "2026-09-18T02:39:00Z")], oldLast, newFirst)).toEqual({
      kind: "record",
      from: oldLast.toISOString(),
      to: newFirst.toISOString(),
      cause: "roll_overwrite",
    });
    expect(planRenameGap([], oldLast, newFirst)).toMatchObject({ kind: "record" });
    // The readings meet or overlap: nothing is missing.
    expect(planRenameGap([], newFirst, oldLast)).toEqual({ kind: "none" });
  });
});

describe("the Preview's words", () => {
  const preview: RenameMergePreview = {
    pair: {
      stationId: "6",
      match: "equipment_role",
      old: {
        pointId: "67",
        niagaraHistoryName: "VAV$2d1$20130$2d132_ZoneTemperature",
        name: "VAV-1 130-132_ZoneTemperature",
        label: "ROOM 130-132",
        equipmentName: "VAV-1",
        role: "zone_temp",
        roleName: "Zone Temperature",
        unit: "fahrenheit",
        readings: 5368,
        firstReadingAt: "2026-09-11T15:00:00.001Z",
        lastReadingAt: "2026-11-06T13:15:00.007Z",
        firstSeenAt: "2026-09-16T17:32:00.000Z",
      },
      new: {
        pointId: "109",
        niagaraHistoryName: "VAV_1_ZoneTemperature",
        name: "VAV_1_ZoneTemperature",
        label: null,
        equipmentName: "VAV-1",
        role: "zone_temp",
        roleName: "Zone Temperature",
        unit: "fahrenheit",
        readings: 1645,
        firstReadingAt: "2026-11-14T10:45:00.074Z",
        lastReadingAt: "2026-12-01T13:45:00.100Z",
        firstSeenAt: "2026-11-19T15:25:00.000Z",
      },
    },
    timeZone: "America/New_York",
    readingsMoved: 1645,
    duplicatesDropped: 0,
    conflicts: 0,
    conflictExamples: [],
    gap: {
      kind: "extend",
      gapId: "49",
      from: "2026-11-06T13:15:00.007Z",
      to: "2026-11-14T10:25:06.316Z",
      newTo: "2026-11-14T10:45:00.074Z",
      cause: "roll_overwrite",
    },
    after: {
      niagaraHistoryName: "VAV_1_ZoneTemperature",
      name: "VAV_1_ZoneTemperature",
      shownName: "ROOM 130-132",
      label: "ROOM 130-132",
      labelFrom: "kept",
      roleName: "Zone Temperature",
      roleFrom: "kept",
      equipmentName: "VAV-1",
      equipmentFrom: "kept",
    },
    checkpoint: { carried: true, lastRecordAt: "2026-12-01T13:45:00.100Z" },
    moved: { gaps: 0, links: 0, trendSummaries: 0, reportFindings: 0, duplicateOf: 0 },
  };

  it("states the readings moved, the gap, the name and the checkpoint, in the building's zone", () => {
    expect(describeRenameMerge(preview, "en-US")).toEqual([
      "Readings: the 1,645 readings of VAV_1_ZoneTemperature (Nov 14, 2026, 05:45 to Dec 1, 2026, 08:45) move to " +
        "this point, beside its own 5,368 (Sep 11, 2026, 11:00 to Nov 6, 2026, 08:15). No reading shares a timestamp.",
      "Gap: the gap already recorded from Nov 6, 2026, 08:15 to Nov 14, 2026, 05:25 is extended to Nov 14, 2026, " +
        "05:45, the new name's first reading, and its note says the history was renamed. Nothing in it was " +
        "collected, and the station no longer holds it.",
      "Name: the point is collected as VAV_1_ZoneTemperature from now on and shows as ROOM 130-132. It keeps its " +
        "label (ROOM 130-132), its role (Zone Temperature), its equipment (VAV-1). The old name, " +
        "VAV$2d1$20130$2d132_ZoneTemperature, stays in its notes.",
      "VAV_1_ZoneTemperature's own point is removed. Its collector checkpoint carries over, so collection " +
        "continues from Dec 1, 2026, 08:45 without fetching anything again.",
    ]);
  });

  it("says a conflict refuses the merge, and what a duplicate does", () => {
    const refused = describeRenameMerge({ ...preview, conflicts: 2, conflictExamples: ["2026-11-14T10:45:00.074Z"] }, "en-US")[0]!;
    expect(refused).toContain("2 readings share a timestamp with this point's own but not its value (the first at Nov 14, 2026, 05:45). The merge is refused");
    const deduped = describeRenameMerge({ ...preview, duplicatesDropped: 3, readingsMoved: 1642 }, "en-US")[0]!;
    expect(deduped).toContain("3 readings share a timestamp and a value with this point's own; one of each is kept, so 1,642 move.");
  });

  it("names a role taken from the new point, and the trend summaries cleared", () => {
    const sentences = describeRenameMerge(
      {
        ...preview,
        after: { ...preview.after, label: null, labelFrom: "none", shownName: "VAV_1_ZoneTemperature", roleFrom: "new", equipmentFrom: "new" },
        moved: { gaps: 1, links: 0, trendSummaries: 2, reportFindings: 1, duplicateOf: 0 },
      },
      "en-US",
    );
    expect(sentences[2]).toContain("the role Zone Temperature, taken from the new point because it had none");
    expect(sentences).toContain("Also moved to this point: 1 recorded gap, 1 report finding.");
    expect(sentences.at(-1)).toBe(
      "2 cached trend summaries are cleared, so the next one reads the whole trend; what they cost stays on the Usage page.",
    );
  });

  it("the notice after a merge", () => {
    expect(describeRenameMergeResult({ pointId: "67", merged: preview })).toBe(
      "Merged VAV_1_ZoneTemperature into ROOM 130-132: moved 1,645 readings, extended the recorded gap. It is one " +
        "point now, collected as VAV_1_ZoneTemperature.",
    );
  });
});
