import { describe, expect, it } from "vitest";
import { lintWireSheet } from "@/lib/modules/wire-sheets/lint";
import { readPdf } from "@/lib/modules/wire-sheets/pdf";
import { type WireSheetParse, WIRE_SHEET_PARSER_VERSION, parseWireSheet } from "@/lib/modules/wire-sheets/wire-sheet";
import { WIRE_SHEET_FIXTURES, wireSheetFixture } from "./ws-fixtures";

/** Tridium Niagara wire sheet checks: code only, on the parse, never a model. */

describe("the seven Seton sheets", () => {
  // Read against the drawings on 2026-11-24. The And / GreaterThan blocks on the
  // fan and unit heater sheets are the alarm logic the sheets' own labels name;
  // none of their outputs reaches a point, a wire or a link.
  const expected: Record<(typeof WIRE_SHEET_FIXTURES)[number], string[]> = {
    "EF1.pdf": ["unused_output:And1", "unused_output:And2", "unused_output:GreaterThan1"],
    "EF2Logic.pdf": ["unused_output:And1", "unused_output:And2", "unused_output:GreaterThan1"],
    "HotWaterPlant.pdf": [
      "unused_output:And1",
      "unused_output:And2",
      "unused_output:P1 DP psid",
      "unused_output:GreaterThan3",
      "unused_output:And",
      "unused_output:And3",
      "unused_output:HW System Pressure psig",
    ],
    "RRExLogic.pdf": ["unused_output:Exhaust CD %", "unused_output:Exhaust CD Feedback %"],
    "RTULogic.pdf": ["unused_output:GreaterThan"],
    // A VAV's points folder: idle points under /Drivers are normal.
    "StratoBZ424Logic.pdf": [],
    "UH1Logic.pdf": ["unused_output:UH-1 Coil", "unused_output:And1", "unused_output:And2", "unused_output:GreaterThan1"],
  };
  for (const name of WIRE_SHEET_FIXTURES) {
    it(`${name}`, async () => {
      const findings = lintWireSheet(parseWireSheet(await readPdf(wireSheetFixture(name))));
      expect(findings.map((f) => `${f.check}:${f.block}${f.slot === null ? "" : `.${f.slot}`}`)).toEqual(expected[name]);
    });
  }

  it("words a decision block and a value block differently", async () => {
    const ef2 = lintWireSheet(parseWireSheet(await readPdf(wireSheetFixture("EF2Logic.pdf"))));
    expect(ef2[0]!.message).toBe(
      "And1 (And): its result drives nothing on this sheet and no link. If it is alarm or interlock logic, it has no effect; a graphic may still show it.",
    );
    const uh1 = lintWireSheet(parseWireSheet(await readPdf(wireSheetFixture("UH1Logic.pdf"))));
    expect(uh1[0]!.message).toMatch(/^UH-1 Coil \(Reset\): its value feeds nothing .* Fine if it is only shown on a graphic or trended/);
  });
});

/** A sheet built by hand, for the cases the Seton sheets do not have. */
function sheet(partial: Partial<WireSheetParse>): WireSheetParse {
  return {
    kind: "wire_sheet",
    parserVersion: WIRE_SHEET_PARSER_VERSION,
    folderPath: "/Control Logic/AHU-1",
    folderSlot: null,
    exportedOn: null,
    blocks: [],
    wires: [],
    links: [],
    labels: [],
    unresolvedWireEnds: 0,
    unlabelledStubs: 0,
    warnings: [],
    ...partial,
  };
}
const codes = (p: WireSheetParse) => lintWireSheet(p).map((f) => `${f.check}:${f.block}${f.slot === null ? "" : `.${f.slot}`}`);

describe("each check", () => {
  const and = { name: "And1", type: "And", slots: ["Out", "In A", "In B"] };
  const sp = { name: "SAT Setpoint", type: "Numeric Writable", slots: ["Out", "In10", "In16"] };
  const fan = { name: "Fan SS", type: "Boolean Writable", slots: ["Out", "In10", "In16"] };

  it("a block nobody connects to, logic or point, unless it is a point in a driver's points folder", () => {
    expect(codes(sheet({ blocks: [and, sp] }))).toEqual(["disconnected:And1", "disconnected:SAT Setpoint"]);
    expect(codes(sheet({ folderPath: "/Drivers/BacnetNetwork/VAV-1/points", blocks: [and, sp] }))).toEqual(["disconnected:And1"]);
  });

  it("logic whose output reaches nothing; a wire or an outgoing link is enough", () => {
    const w = { id: "W1", from: { block: "SAT Setpoint", slot: "Out" }, to: { block: "And1", slot: "In A" }, drawn: "line" as const };
    expect(codes(sheet({ blocks: [and, sp], wires: [w] }))).toEqual(["unused_output:And1"]);
    const out = { id: "L1", source: "/Control Logic/AHU-1/And1.Out", target: "/Control Logic/Alarms/Fan Fail.In10", at: { block: "And1", slot: "Out" } };
    expect(codes(sheet({ blocks: [and, sp], wires: [w], links: [out] }))).toEqual([]);
    // Placed or not: the link table alone says the output is used.
    expect(codes(sheet({ blocks: [and, sp], wires: [w], links: [{ ...out, at: null }] }))).toEqual([]);
    // A prefix of another block's name is not that block ("And" is not "And1").
    expect(codes(sheet({ blocks: [{ ...and, name: "And" }, sp], wires: [{ ...w, to: { block: "And", slot: "In A" } }], links: [out] }))).toEqual([
      "unused_output:And",
    ]);
  });

  it("a link from a block to its own extension does not count as its output being used", () => {
    const own = { id: "L1", source: "/Control Logic/AHU-1/And1.Out", target: "/Control Logic/AHU-1/And1/AlarmExt.In", at: { block: "And1", slot: "Out" } };
    expect(codes(sheet({ blocks: [and], links: [own] }))).toEqual(["unused_output:And1"]);
  });

  it("an input fed twice, by wires and links, across display and slot spellings", () => {
    const a = { id: "W1", from: { block: "SAT Setpoint", slot: "Out" }, to: { block: "Fan SS", slot: "In10" }, drawn: "line" as const };
    const b = { id: "W2", from: { block: "And1", slot: "Out" }, to: { block: "Fan SS", slot: "In10" }, drawn: "line" as const };
    const f = lintWireSheet(sheet({ blocks: [and, sp, fan], wires: [a, b] })).find((x) => x.check === "two_sources");
    expect(f).toMatchObject({ block: "Fan SS", slot: "In10" });
    expect(f!.message).toBe("Fan SS.In10 is fed by 2 sources (W1 from SAT Setpoint.Out; W2 from And1.Out). It will follow whichever changed last.");

    const status = { name: "Status", type: "Boolean Writable", slots: ["Out", "elapsedActiveTime"] };
    const wire = { id: "W1", from: { block: "And1", slot: "Out" }, to: { block: "Status", slot: "elapsedActiveTime" }, drawn: "line" as const };
    const link = { id: "L2", source: "/Drivers/x/Runtime.Out", target: "/Control Logic/AHU-1/Status.Elapsed Active Time", at: null };
    expect(codes(sheet({ blocks: [and, status], wires: [wire], links: [link] }))).toContain("two_sources:Status.elapsedActiveTime");
  });

  it("with no folder found, reads a link's direction from its marker", () => {
    const w = { id: "W1", from: { block: "SAT Setpoint", slot: "Out" }, to: { block: "And1", slot: "In A" }, drawn: "line" as const };
    const out = { id: "L1", source: "/x/And1.Out", target: "/y/Alarm.In10", at: { block: "And1", slot: "Out" } };
    expect(codes(sheet({ folderPath: null, blocks: [and, sp], wires: [w], links: [out] }))).toEqual([]);
  });
});
