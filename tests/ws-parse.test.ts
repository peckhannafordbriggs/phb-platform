import { describe, expect, it } from "vitest";
import { type PdfPage, type Segment, readPdf } from "@/lib/modules/wire-sheets/pdf";
import { normalizeForMatch, readSooText } from "@/lib/modules/wire-sheets/soo-text";
import { decodeSlotPath, parseWireSheet, wireSheetStatus } from "@/lib/modules/wire-sheets/wire-sheet";
import { WIRE_SHEET_FIXTURES, textPdf, wireSheetFixture } from "./ws-fixtures";

/**
 * The wire sheet parser against Workbench's real output.
 *
 * EF-2 is held wire for wire against the drawing, read by a person on
 * 2026-10-30 from the rendered page. The other six are held to their counts,
 * which were checked the same way for UH-1 and by spot checks for the rest, so
 * a change that moves any number is a change somebody has to look at.
 */

const wireText = (p: ReturnType<typeof parseWireSheet>) =>
  p.wires.map((w) => `${w.from.block}.${w.from.slot} -> ${w.to.block}.${w.to.slot}`).sort();

describe("EF-2, wire for wire", async () => {
  const parse = parseWireSheet(await readPdf(wireSheetFixture("EF2Logic.pdf")));

  it("reads the title box", () => {
    expect(parse.folderSlot).toBe("slot:/Control$20Logic/EF$2d2");
    expect(parse.folderPath).toBe("/Control Logic/EF-2");
    expect(parse.exportedOn).toBe("30-Sep-2026");
  });

  it("reads every block with its type and visible slots", () => {
    expect(parse.blocks).toHaveLength(12);
    expect(parse.blocks.find((b) => b.name === "Tstat")).toEqual({ name: "Tstat", type: "Tstat", slots: ["Out", "Cv", "Sp"] });
    expect(parse.blocks.find((b) => b.name === "EF-2 Status")).toEqual({
      name: "EF-2 Status",
      type: "Boolean Writable",
      slots: ["Out", "In10", "In16", "elapsedActiveTime", "resetElapsedActiveTime"],
    });
  });

  it("rebuilds every wire drawn on the sheet, and no others", () => {
    expect(wireText(parse)).toEqual(
      [
        "Tstat.Out -> EF-2 SS.In10",
        "EF-2 Temp.Out -> Tstat.Cv",
        "Elevator Temp Setpoint.Out -> Tstat.Sp",
        "EF-2 SS.Out -> EF-2 Status.resetElapsedActiveTime",
        "EF-2 SS.Out -> Not1.In",
        "EF-2 SS.Out -> And1.In A",
        "EF-2 Status.Out -> Not.In",
        "EF-2 Status.Out -> And2.In A",
        "Not.Out -> And1.In B",
        "Not1.Out -> And2.In B",
        "EF-2 Runtime Limit.Out -> Multiply.In A",
        "Multiply.Out -> GreaterThan1.In B",
        "EF-2 Status.elapsedActiveTime -> GreaterThan1.In A",
      ].sort(),
    );
    expect(parse.wires.every((w) => w.drawn === "line")).toBe(true);
  });

  it("reads the link table and places each marker on its slot", () => {
    expect(parse.links.map((l) => [l.id, l.at && `${l.at.block}.${l.at.slot}`])).toEqual([
      ["L1", "EF-2 Temp.In10"],
      ["L2", "EF-2 Status.elapsedActiveTime"],
      ["L3", "EF-2 Status.In10"],
      ["L4", "EF-2 Status.resetElapsedActiveTime"],
      ["L5", "EF-2 SS.Out"],
    ]);
    expect(parse.links[0]).toMatchObject({
      source: "/Drivers/NrioNetwork/IO-1/points/EF-2 Temp.Out",
      target: "/Control Logic/EF-2/EF-2 Temp.In10",
    });
  });

  it("keeps free text as labels and reports a clean read", () => {
    expect(parse.labels).toContain("EF-2 Alarm Logic");
    expect(parse.labels).toContain("EF-2 Fan Failure Alarm");
    expect(parse.unresolvedWireEnds).toBe(0);
    expect(parse.warnings).toEqual([]);
    expect(wireSheetStatus(parse)).toBe("parsed");
  });
});

describe("all seven Seton sheets", () => {
  const expected: Record<(typeof WIRE_SHEET_FIXTURES)[number], { folder: string; blocks: number; wires: number; links: number }> = {
    "EF1.pdf": { folder: "/Control Logic/EF-1", blocks: 14, wires: 15, links: 7 },
    "EF2Logic.pdf": { folder: "/Control Logic/EF-2", blocks: 12, wires: 13, links: 5 },
    "HotWaterPlant.pdf": { folder: "/Control Logic/Hot Water Plant", blocks: 36, wires: 39, links: 30 },
    "RRExLogic.pdf": { folder: "/Control Logic/Bathroom Exhaust", blocks: 8, wires: 6, links: 5 },
    "RTULogic.pdf": { folder: "/Control Logic/RTU Logic", blocks: 118, wires: 135, links: 150 },
    "StratoBZ424Logic.pdf": { folder: "/Drivers/BacnetNetwork/VAV-1-1/points/VAV_1_1", blocks: 29, wires: 12, links: 10 },
    "UH1Logic.pdf": { folder: "/Control Logic/Unit Heaters", blocks: 15, wires: 16, links: 6 },
  };

  for (const name of WIRE_SHEET_FIXTURES) {
    it(`${name}: every wire end lands on a slot`, async () => {
      const parse = parseWireSheet(await readPdf(wireSheetFixture(name)));
      const e = expected[name];
      expect(parse.folderPath).toBe(e.folder);
      expect(parse.blocks).toHaveLength(e.blocks);
      expect(parse.wires).toHaveLength(e.wires);
      expect(parse.links).toHaveLength(e.links);
      // Each link-table row is two whole paths. pdf.js 5+ can join a long source
      // and its target into one text run; the reader must cut them apart again.
      for (const l of parse.links) {
        expect(l.source, l.id).toMatch(/^\/.+\.[^/]+$/);
        expect(l.target, l.id).toMatch(/^\/.+\.[^/]+$/);
      }
      expect(parse.unresolvedWireEnds).toBe(0);
      // Reader 2: a marker just past a block's edge is not part of a slot name,
      // and every link-table row finds its marker on the sheet.
      expect(parse.blocks.flatMap((b) => b.slots).filter((s) => /\sL\d+$/.test(s))).toEqual([]);
      expect(parse.links.filter((l) => l.at === null).map((l) => l.id)).toEqual([]);
      expect(wireSheetStatus(parse)).toBe("parsed");
      // Names are how findings will cite blocks.
      expect(new Set(parse.blocks.map((b) => b.name)).size).toBe(parse.blocks.length);
      // Every wire joins slots that exist on the blocks it names.
      for (const w of parse.wires) {
        for (const end of [w.from, w.to]) {
          expect(parse.blocks.find((b) => b.name === end.block)?.slots, `${w.id} ${end.block}.${end.slot}`).toContain(end.slot);
        }
      }
    });
  }

  it("UH-1's wires match the drawing", async () => {
    const parse = parseWireSheet(await readPdf(wireSheetFixture("UH1Logic.pdf")));
    const wires = wireText(parse);
    expect(wires).toContain("Tstat.Out -> NumericSwitch.In Switch");
    expect(wires).toContain("NumericSwitch.Out -> UH-1 HGTV.In10");
    expect(wires).toContain("UH-1 HGTV.Out -> UH-1 Coil.In A");
    // UH-1 resets its runtime from its own status, where EF-2 resets from its command.
    expect(wires).toContain("UH-1 Status.Out -> UH-1 Status.resetElapsedActiveTime");
  });

  it("Hot Water Plant: a link Workbench drew only as two stubs is still a wire", async () => {
    const parse = parseWireSheet(await readPdf(wireSheetFixture("HotWaterPlant.pdf")));
    const w = parse.wires.find((x) => x.to.block === "VAV Coil Demand Total" && x.to.slot === "In B");
    expect(w).toMatchObject({ from: { block: "Add 1-5 - 2-1", slot: "Out" }, drawn: "stubs" });
  });
});

// ---------------------------------------------------------------------------
// The geometry rules, on hand-built pages
// ---------------------------------------------------------------------------

/** A page with two blocks: A (Out) on the left, B (In) on the right, rows 10 apart. */
function page(segments: Segment[], extraTexts: PdfPage["texts"] = []): PdfPage {
  const t = (str: string, x: number, y: number) => ({ str, x, y, width: str.length * 4, height: 5.39 });
  return {
    number: 1,
    width: 792,
    height: 612,
    rects: [
      { x0: 100, y0: 100, x1: 160, y1: 140, filled: true },
      { x0: 300, y0: 100, x1: 360, y1: 140, filled: true },
    ],
    // Row centres sit at baseline - 0.35 * height: Out and In at about 126.
    texts: [t("A", 101, 108), t("Numeric Writable", 101, 116), t("Out", 101, 128), t("B", 301, 108), t("Not", 301, 116), t("In", 301, 128), ...extraTexts],
    segments,
  };
}
const seg = (ax: number, ay: number, bx: number, by: number, group = 1): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, group });
const Y = 126.1;

it("RTULogic: a source printed up against its target is read as two paths", async () => {
  const parse = parseWireSheet(await readPdf(wireSheetFixture("RTULogic.pdf")));
  expect(parse.links.find((l) => l.id === "L37")).toMatchObject({
    source: "/Drivers/BacnetNetwork/VAV-1-2/points/VAV_1_2/Unocc Heating Demand.Out",
    target: "/Control Logic/RTU Logic/Add 1-1 - 1-4 HTG.In B",
  });
});

describe("wire geometry", () => {
  it("joins segments whatever order and direction they were drawn in", () => {
    const parse = parseWireSheet([page([seg(230, Y, 300, Y), seg(160, Y, 230, Y)])]);
    expect(wireText(parse)).toEqual(["A.Out -> B.In"]);
  });

  it("bridges the one-step gap where a wire hops another", () => {
    const parse = parseWireSheet([page([seg(160, Y, 220, Y), seg(226, Y, 300, Y)])]);
    expect(wireText(parse)).toEqual(["A.Out -> B.In"]);
    expect(parse.unresolvedWireEnds).toBe(0);
  });

  it("does not bridge a gap wider than a step: the ends are reported, not guessed", () => {
    const parse = parseWireSheet([page([seg(160, Y, 200, Y), seg(240, Y, 300, Y)])]);
    expect(parse.wires).toEqual([]);
    expect(parse.unresolvedWireEnds).toBe(2);
    expect(wireSheetStatus(parse)).toBe("partial");
  });

  it("never joins two drawing groups, even where they touch", () => {
    const parse = parseWireSheet([page([seg(160, Y, 230, Y, 1), seg(230, Y, 300, Y, 2)])]);
    expect(parse.wires).toEqual([]);
  });

  it("ignores lines that touch no slot (the title box, rules)", () => {
    const parse = parseWireSheet([page([seg(600, 500, 700, 500), seg(700, 500, 700, 560)])]);
    expect(parse.unresolvedWireEnds).toBe(0);
    expect(parse.warnings).toEqual([]);
  });

  it("treats a short line to a marker as a link stub, not a wire", () => {
    const parse = parseWireSheet([page([seg(160, Y, 166.7, Y)], [{ str: "L1", x: 168, y: 128, width: 5.4, height: 5.39 }])]);
    expect(parse.wires).toEqual([]);
    expect(parse.unlabelledStubs).toBe(0);
  });

  it("an unreadable page is unparsed, not an error", () => {
    const parse = parseWireSheet([{ number: 1, width: 792, height: 612, rects: [], texts: [], segments: [] }]);
    expect(wireSheetStatus(parse)).toBe("unparsed");
  });
});

describe("helpers", () => {
  it("decodes Niagara's $xx escapes", () => {
    expect(decodeSlotPath("slot:/Control$20Logic/Unit$20Heaters")).toBe("/Control Logic/Unit Heaters");
    expect(decodeSlotPath("slot:/Control$20Logic/EF$2d2")).toBe("/Control Logic/EF-2");
  });
});

describe("SOO text", () => {
  it("reads lines into a paragraph with its page and position", async () => {
    const soo = readSooText(await readPdf(textPdf(["EXHAUST FAN - EF-2", "THE UNIT SHALL MAINTAIN A COOLING", "SETPOINT OF 104 DEG F (ADJ.)."])));
    expect(soo.paragraphs).toHaveLength(1);
    expect(soo.paragraphs[0]).toMatchObject({ id: "P1", page: 1, x: 72 });
    expect(normalizeForMatch(soo.paragraphs[0]!.text)).toContain("maintain a cooling setpoint of 104 deg f");
  });

  it("splits text that is far apart into separate paragraphs, in reading order", () => {
    const t = (str: string, x: number, y: number) => ({ str, x, y, width: str.length * 5, height: 9 });
    const page: PdfPage = {
      number: 1,
      width: 3024,
      height: 2160,
      rects: [],
      segments: [],
      // Two columns: right column first in the content stream, to show order is rebuilt.
      texts: [t("RIGHT COLUMN FIRST LINE", 1600, 100), t("RIGHT COLUMN SECOND LINE", 1600, 112), t("LEFT COLUMN", 100, 100), t("A DIAGRAM LABEL", 100, 900)],
    };
    const soo = readSooText([page]);
    expect(soo.paragraphs.map((p) => p.text)).toEqual(["LEFT COLUMN", "A DIAGRAM LABEL", "RIGHT COLUMN FIRST LINE\nRIGHT COLUMN SECOND LINE"]);
  });

  it("a PDF with no text has zero characters", async () => {
    expect(readSooText(await readPdf(textPdf([]))).characters).toBe(0);
  });

  it("folds case, spacing, line breaks, dashes and bullets for quote matching", () => {
    expect(normalizeForMatch("EXHAUST FAN \u2013 TEMPERATURE\nCONTROLLED  (EF-2)")).toBe("exhaust fan - temperature controlled (ef-2)");
    expect(normalizeForMatch("\u2022\nCONTINUOUS OPERATION")).toBe("continuous operation");
  });
});
