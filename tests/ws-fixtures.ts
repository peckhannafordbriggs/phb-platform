import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Fixtures for the Tridium Niagara (wire-sheets) tests: the seven real
 * Workbench wire sheet exports from the Seton example project, exported
 * 30 September 2026. Committed with the owner's agreement (2026-11-02),
 * because the parser's job is to read Workbench's real output. No SOO is
 * committed: SOO tests build a PDF with `textPdf`.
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

/** A one-page PDF with each line set as text, top to bottom. Enough to be read like an SOO. */
export function textPdf(lines: string[]): Uint8Array {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const content = lines.map((l, i) => `BT /F1 11 Tf 72 ${720 - i * 14} Td (${esc(l)}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) body += `${String(off).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, "latin1"));
}

/** The eight-byte PNG signature and a few bytes after it. Sniffed as PNG; never decoded. */
export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
