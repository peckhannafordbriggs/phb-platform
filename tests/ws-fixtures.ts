import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Fixtures for the Tridium Niagara (wire-sheets) tests: the seven real
 * Workbench wire sheet exports from the Seton example project, exported
 * 30 September 2026. Committed with the owner's agreement (2026-11-02),
 * because the parser's job is to read Workbench's real output.
 */

export const WIRE_SHEET_FIXTURES = [
  "EF1.pdf",
  "EF2Logic.pdf",
  "HotWaterPlant.pdf",
  "RRExLogic.pdf",
  "RTULogic.pdf",
  "StratoBZ424Logic.pdf",
  "UH1Logic.pdf",
] as const;

export function wireSheetFixture(name: (typeof WIRE_SHEET_FIXTURES)[number]): Uint8Array {
  return new Uint8Array(readFileSync(path.join(process.cwd(), "tests/fixtures/wire-sheets", name)));
}

/** The eight-byte PNG signature and a few bytes after it. Sniffed as PNG; never decoded. */
export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
