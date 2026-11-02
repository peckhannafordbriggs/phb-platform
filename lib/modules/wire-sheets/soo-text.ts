import type { PdfPage, TextRun } from "./pdf";

/**
 * The text of a sequence-of-operations document, as paragraphs with a page and
 * a position.
 *
 * Mechanical sheets are large (M5.00 is 3024 x 2160) and set in several
 * columns beside diagrams and point lists, so reading text in page order mixes
 * columns. Paragraphs are built bottom-up instead: runs on one baseline that
 * sit close together form a line, and lines that stack closely and overlap
 * horizontally form a paragraph. Diagram labels end up as short paragraphs of
 * their own rather than inside a sentence.
 *
 * What this is for: the requirement step quotes the SOO, and code checks every
 * quote against this text (`normalizeForMatch`). The position lets the screen
 * say where a quote came from. Pure: `readPdf` (./pdf.ts) produces the input.
 */

export const SOO_TEXT_VERSION = 1;

export interface SooParagraph {
  /** "P1", "P2"... in reading order. */
  id: string;
  page: number;
  /** Top-left of the paragraph, in page units from the top-left corner. */
  x: number;
  y: number;
  text: string;
}

export interface SooText {
  kind: "soo";
  parserVersion: number;
  pages: number;
  paragraphs: SooParagraph[];
  /** Characters of text found. Zero means a scanned or image-only document. */
  characters: number;
}

interface Line {
  x0: number;
  x1: number;
  y: number;
  height: number;
  text: string;
}

function lines(runs: TextRun[]): Line[] {
  const sorted = [...runs].sort((a, b) => a.y - b.y || a.x - b.x);
  const out: Line[] = [];
  for (const r of sorted) {
    const text = r.str.replace(/\s+/g, " ");
    // Same baseline, and the gap since the previous run is under about two characters.
    const last = out.findLast(
      (l) => Math.abs(l.y - r.y) <= r.height * 0.3 && r.x - l.x1 <= r.height * 1.2 && r.x >= l.x0 - 0.5,
    );
    if (last !== undefined) {
      const gap = r.x - last.x1;
      last.text += (gap > r.height * 0.15 && !last.text.endsWith(" ") ? " " : "") + text;
      last.x1 = Math.max(last.x1, r.x + r.width);
    } else {
      out.push({ x0: r.x, x1: r.x + r.width, y: r.y, height: r.height, text });
    }
  }
  return out.map((l) => ({ ...l, text: l.text.trim() })).filter((l) => l.text.length > 0);
}

function paragraphs(page: PdfPage): Array<Omit<SooParagraph, "id">> {
  const groups: Line[][] = [];
  for (const line of lines(page.texts)) {
    // The paragraph whose last line sits directly above this one and overlaps it.
    const above = groups.findLast((g) => {
      const prev = g[g.length - 1]!;
      const gap = line.y - prev.y;
      const overlap = Math.min(prev.x1, line.x1) - Math.max(prev.x0, line.x0);
      return gap > 0 && gap <= Math.max(prev.height, line.height) * 1.9 && overlap > 0 && Math.abs(prev.x0 - line.x0) <= prev.height * 3;
    });
    if (above !== undefined) above.push(line);
    else groups.push([line]);
  }
  return groups.map((g) => ({
    page: page.number,
    x: Math.round(Math.min(...g.map((l) => l.x0))),
    y: Math.round(g[0]!.y - g[0]!.height),
    text: g.map((l) => l.text).join("\n"),
  }));
}

export function readSooText(pages: PdfPage[]): SooText {
  const all = pages.flatMap((page) =>
    paragraphs(page).sort((a, b) => {
      // Reading order on a drawing: columns left to right, top to bottom within one.
      const band = page.width / 12;
      return Math.floor(a.x / band) - Math.floor(b.x / band) || a.y - b.y || a.x - b.x;
    }),
  );
  const out = all.map((p, i) => ({ ...p, id: `P${i + 1}` }));
  return {
    kind: "soo",
    parserVersion: SOO_TEXT_VERSION,
    pages: pages.length,
    paragraphs: out,
    characters: out.reduce((n, p) => n + p.text.length, 0),
  };
}

/**
 * Text reduced to what a quote must match: case, whitespace, line breaks and
 * the typographic dashes and quotes drawings use are all folded. A quote is
 * accepted when its normalized form is a substring of the document's.
 */
export function normalizeForMatch(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‐-―−]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[•·]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
