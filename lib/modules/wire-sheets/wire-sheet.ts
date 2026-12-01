import type { PdfPage, Point, Rect, Segment, TextRun } from "./pdf";
import type { ParseStatus } from "./vocab";

/**
 * A Workbench wire sheet export, read into blocks, wires and links.
 *
 * What a Workbench "print to PDF" of a wire sheet contains, observed on the
 * seven Seton sheets (2026-10-30):
 *
 *   - Page 1 is the sheet. Every block is a filled grey rectangle holding its
 *     name, its type, then one row per visible slot.
 *   - A wire between two blocks on the sheet is a run of short stroked line
 *     segments from the source block's right edge, at the row of an output
 *     slot, to the target block's left edge, at the row of an input slot.
 *     Workbench sets the stroke colour at the start of every wire, so a colour
 *     change is where one wire ends, even where two wires share a trunk.
 *   - A link that crosses the sheet boundary is NOT drawn as a wire. The slot
 *     carries a short stub and a marker, "L1", and the link table on the
 *     following pages gives that link's full source and target paths.
 *   - The bottom-right box holds the folder's slot path ("slot:/Control$20Logic/EF$2d2")
 *     and the export date.
 *
 * So the internal logic exists ONLY as geometry. Reading the link table alone
 * would miss every wire on the sheet, which is most of the program.
 *
 * Pure: no I/O. `readPdf` (./pdf.ts) produces the input.
 */

/**
 * 2 (2026-11-24): a link marker just past a block's right edge is no longer
 * read into that block's slot name. RTULogic read 14 markers that way and made
 * 8 false wires out of the stubs beside them.
 */
export const WIRE_SHEET_PARSER_VERSION = 2;

export interface SlotRef {
  /** Block name as shown on the sheet. Unique within a parse (a repeat gets " (2)"). */
  block: string;
  slot: string;
}

export interface WsBlock {
  name: string;
  /** The grey second line, e.g. "Numeric Writable". Null when the block shows none. */
  type: string | null;
  /** Visible slots, top to bottom. Hidden slots are not on the sheet and are not here. */
  slots: string[];
}

export interface WsWire {
  /** "W1", "W2"... in drawing order. Stable for a given file and parser version. */
  id: string;
  from: SlotRef;
  to: SlotRef;
  /**
   * "line": drawn end to end. "stubs": Workbench drew only a stub at each end;
   * the two are paired because they were drawn as one shape.
   */
  drawn: "line" | "stubs";
}

export interface WsLink {
  /** The marker on the sheet, "L1". Not unique: one source can fan out to several targets. */
  id: string;
  source: string;
  target: string;
  /** The slot on this sheet the marker sits on, when it could be placed. */
  at: SlotRef | null;
}

export interface WireSheetParse {
  kind: "wire_sheet";
  parserVersion: number;
  /** The folder the sheet shows, decoded: "/Control Logic/EF-2". Null if the title box was not found. */
  folderPath: string | null;
  /** Workbench's own spelling, kept so it can be matched against a station: "slot:/Control$20Logic/EF$2d2". */
  folderSlot: string | null;
  /** As printed in the title box, e.g. "30-Sep-2026". */
  exportedOn: string | null;
  blocks: WsBlock[];
  wires: WsWire[];
  links: WsLink[];
  /** Free text on the sheet that belongs to no block: section titles and annotations. */
  labels: string[];
  /** Wire ends that touched no slot. Non-zero makes the parse partial. */
  unresolvedWireEnds: number;
  /**
   * Stubs that are neither a marked link nor half of a stub-drawn wire. Usually
   * a link whose "L" marker text is missing on a dense sheet; the link table
   * still lists it, only its slot on this sheet is unknown.
   */
  unlabelledStubs: number;
  warnings: string[];
}

export function wireSheetStatus(parse: WireSheetParse): Exclude<ParseStatus, "failed"> {
  if (parse.blocks.length === 0) return "unparsed";
  return parse.unresolvedWireEnds > 0 || parse.warnings.length > 0 ? "partial" : "parsed";
}

// ---------------------------------------------------------------------------
// Tolerances, in page units (1/72 inch). Workbench draws on an exact grid; these
// absorb the rounding pdf.js and the export introduce, and nothing more.
// ---------------------------------------------------------------------------

/**
 * Workbench scales a sheet to fit the page, so distances are measured in
 * "units": 1 is the Seton EF-2 scale, where slot text is 5.39 high and a grid
 * step is 6.73. Each sheet's unit comes from its own slot text.
 */
const TEXT_AT_UNIT = 5.39;
interface Tolerance {
  /** How far a wire end may sit from a block edge and still touch it. */
  edge: number;
  /** How far from a slot row's centre a wire end may sit and still be on that row. */
  row: number;
  /** The gap Workbench leaves where one wire hops another: one grid step. */
  hop: number;
  /** How far a marker's text may sit from the stub end it labels. */
  markerGap: number;
}
function tolerance(unit: number): Tolerance {
  return { edge: 1.5 * unit, row: 3.2 * unit, hop: 7.5 * unit, markerGap: 6 * unit };
}
/** Two segment ends closer than this are the same point, at any scale. */
const JOIN = 0.1;
/** A filled rectangle bigger than this share of the page is a frame, not a block. */
const MAX_BLOCK_AREA = 0.25;
/** At most this many unresolved-end warnings are kept, so a bad sheet cannot bloat the row. */
const MAX_WARNINGS = 20;

const MARKER = /^L\d+$/;
const EXPORT_DATE = /^\d{1,2}-[A-Z][a-z]{2}-\d{4}$/;

interface Row {
  text: string;
  /** Vertical centre of the row's text. */
  cy: number;
}

interface PlacedBlock {
  rect: Rect;
  name: string;
  type: string | null;
  slots: Row[];
}

/** Niagara escapes a slot path as `$xx` hex: `$20` is a space, `$2d` a hyphen. */
export function decodeSlotPath(slot: string): string {
  return slot
    .replace(/^slot:/, "")
    .replace(/\$([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

const centre = (t: TextRun) => t.y - t.height * 0.35;

function inside(r: Rect, p: Point, pad: number): boolean {
  return p.x >= r.x0 - pad && p.x <= r.x1 + pad && p.y >= r.y0 - pad && p.y <= r.y1 + pad;
}

/** Text runs on one baseline, left to right, joined with a space. */
function rows(texts: TextRun[]): Row[] {
  const sorted = [...texts].sort((a, b) => a.y - b.y || a.x - b.x);
  const out: Array<{ runs: TextRun[]; y: number }> = [];
  for (const t of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && Math.abs(last.y - t.y) <= 1) last.runs.push(t);
    else out.push({ runs: [t], y: t.y });
  }
  return out.map(({ runs }) => ({
    text: runs
      .sort((a, b) => a.x - b.x)
      .map((r) => r.str.trim())
      .join(" "),
    cy: centre(runs[0]!),
  }));
}

function isLinkTablePage(page: PdfPage): boolean {
  const words = new Set(page.texts.map((t) => t.str.trim()));
  return words.has("Link") && words.has("Source") && words.has("Target");
}

function findBlocks(page: PdfPage): { blocks: PlacedBlock[]; used: Set<TextRun> } {
  const area = page.width * page.height;
  const candidates = page.rects.filter(
    (r) => r.filled && (r.x1 - r.x0) * (r.y1 - r.y0) < area * MAX_BLOCK_AREA && r.x1 - r.x0 > 4 && r.y1 - r.y0 > 4,
  );
  const used = new Set<TextRun>();
  const blocks: PlacedBlock[] = [];
  for (const rect of candidates) {
    // A link marker printed just past a block's edge labels the stub going into
    // the NEXT block (RTULogic's "L35" starts 0.07 right of "1-7 Occ"), so a
    // marker is the block's own text only when it lies wholly inside it.
    const mine = page.texts.filter(
      (t) =>
        !used.has(t) &&
        inside(rect, { x: t.x, y: centre(t) }, 0.5) &&
        (!MARKER.test(t.str.trim()) || (t.x >= rect.x0 && t.x + t.width <= rect.x1)),
    );
    if (mine.length === 0) continue;
    for (const t of mine) used.add(t);
    const lines = rows(mine);
    const [name, type, ...slots] = lines;
    blocks.push({ rect, name: name!.text, type: type?.text ?? null, slots });
  }
  // Reading order: top to bottom, then left to right, so names and repeats are stable.
  blocks.sort((a, b) => a.rect.y0 - b.rect.y0 || a.rect.x0 - b.rect.x0);
  return { blocks, used };
}

const key = (p: Point) => `${Math.round(p.x / JOIN)},${Math.round(p.y / JOIN)}`;

/**
 * The loose ends of each drawn wire.
 *
 * Segment order inside a wire is NOT path order (Workbench emits a leftward run
 * left to right), so ends are found as graph leaves: within one colour group,
 * join segments that share an end point, and every point used by exactly one
 * segment is a loose end. A wire is two loose ends; a fan-out drawn as one
 * shape is one source end and several target ends.
 */
function wireEnds(segments: Segment[], anchored: (p: Point) => boolean, hop: number): Point[][][] {
  const byGroup = new Map<number, Segment[]>();
  for (const s of segments) byGroup.set(s.group, [...(byGroup.get(s.group) ?? []), s]);

  const out: Point[][][] = [];
  for (const group of byGroup.values()) {
    const parent = new Map<string, string>();
    const find = (k: string): string => {
      let r = k;
      while (parent.get(r) !== r) r = parent.get(r)!;
      parent.set(k, r);
      return r;
    };
    const degree = new Map<string, number>();
    const point = new Map<string, Point>();
    for (const s of group) {
      const ka = key(s.a);
      const kb = key(s.b);
      if (ka === kb) continue;
      for (const [k, p] of [
        [ka, s.a],
        [kb, s.b],
      ] as const) {
        if (!parent.has(k)) parent.set(k, k);
        point.set(k, p);
        degree.set(k, (degree.get(k) ?? 0) + 1);
      }
      parent.set(find(ka), find(kb));
    }
    // Workbench leaves a gap of up to one grid step where a wire hops another, or
    // at a corner. Two loose ends of the same wire that close are one point.
    const loose = [...degree].filter(([k, d]) => d === 1 && !anchored(point.get(k)!)).map(([k]) => k);
    for (let i = 0; i < loose.length; i++) {
      for (let j = i + 1; j < loose.length; j++) {
        const p = point.get(loose[i]!)!;
        const q = point.get(loose[j]!)!;
        if (find(loose[i]!) !== find(loose[j]!) && Math.hypot(p.x - q.x, p.y - q.y) <= hop) {
          parent.set(find(loose[i]!), find(loose[j]!));
          degree.set(loose[i]!, 2);
          degree.set(loose[j]!, 2);
        }
      }
    }
    const components = new Map<string, Point[]>();
    for (const [k, d] of degree) {
      if (d !== 1) continue;
      const root = find(k);
      components.set(root, [...(components.get(root) ?? []), point.get(k)!]);
    }
    out.push([...components.values()]);
  }
  return out;
}

interface End {
  block: PlacedBlock;
  slot: Row;
  /** Output ends sit on a block's right edge, input ends on its left. */
  side: "out" | "in";
}

/**
 * The slot a wire end touches. `reach` is how far outside the block the end may
 * stop: the edge tolerance normally, one hop for an end that stopped short
 * because it hopped another wire just before the block.
 */
function resolveEnd(blocks: PlacedBlock[], p: Point, tol: Tolerance, reach = tol.edge): End | null {
  let best: { end: End; score: number } | null = null;
  for (const block of blocks) {
    const { rect } = block;
    if (p.y < rect.y0 - tol.edge || p.y > rect.y1 + tol.edge) continue;
    const out = p.x - rect.x1;
    const inn = rect.x0 - p.x;
    const side =
      out >= -tol.edge && out <= reach ? "out" : inn >= -tol.edge && inn <= reach ? "in" : null;
    if (side === null) continue;
    const dx = Math.abs(side === "out" ? out : inn);
    for (const slot of block.slots) {
      const dy = Math.abs(slot.cy - p.y);
      const score = dx + dy;
      if (dy <= tol.row && (best === null || score < best.score)) best = { end: { block, slot, side }, score };
    }
  }
  return best?.end ?? null;
}

/**
 * A run that crosses the Target column's left edge, split back into its two
 * cells. pdf.js 5+ joins neighbouring text runs when the gap between them is
 * small, and Workbench sometimes prints a long source path right up to the
 * target: "/A/B.Out/Control Logic/C.In B" as one run. The cut goes at the "/"
 * that follows a component holding a slot ("B.Out"), nearest the column edge;
 * a path component never holds a bare ".", Niagara escapes it as $2e.
 */
function splitAtColumn(run: TextRun, edge: number): TextRun[] {
  if (run.x >= edge - 2 || run.x + run.width <= edge + 2 || run.str.length < 2) return [run];
  const perChar = run.width / run.str.length;
  let best: number | null = null;
  for (let i = 1; i < run.str.length; i++) {
    if (run.str[i] !== "/") continue;
    const component = run.str.slice(run.str.lastIndexOf("/", i - 1) + 1, i);
    if (!component.includes(".")) continue;
    if (best === null || Math.abs(run.x + i * perChar - edge) < Math.abs(run.x + best * perChar - edge)) best = i;
  }
  if (best === null) return [run];
  return [
    { ...run, str: run.str.slice(0, best), width: best * perChar },
    { ...run, str: run.str.slice(best), x: Math.max(edge, run.x + best * perChar), width: run.width - best * perChar },
  ];
}

function parseLinkTable(pages: PdfPage[]): Array<Omit<WsLink, "at">> {
  const links: Array<Omit<WsLink, "at">> = [];
  for (const page of pages) {
    const header = (word: string) => page.texts.find((t) => t.str.trim() === word);
    const source = header("Source");
    const target = header("Target");
    const link = header("Link");
    if (source === undefined || target === undefined || link === undefined) continue;
    const body = page.texts.filter((t) => t.y > link.y + 1).flatMap((t) => splitAtColumn(t, target.x));
    const lines = new Map<number, TextRun[]>();
    for (const t of body.sort((a, b) => a.y - b.y)) {
      const key = [...lines.keys()].find((y) => Math.abs(y - t.y) <= 1) ?? t.y;
      lines.set(key, [...(lines.get(key) ?? []), t]);
    }
    for (const [, runs] of [...lines.entries()].sort((a, b) => a[0] - b[0])) {
      const cell = (from: number, to: number) =>
        runs
          .filter((r) => r.x >= from - 2 && r.x < to - 2)
          .sort((a, b) => a.x - b.x)
          .map((r) => r.str)
          .join("")
          .trim();
      const id = cell(link.x, source.x);
      const src = cell(source.x, target.x);
      const tgt = cell(target.x, Infinity);
      if (MARKER.test(id)) {
        links.push({ id, source: src, target: tgt });
      } else if (links.length > 0 && (src.length > 0 || tgt.length > 0)) {
        // A wrapped cell continues the row above.
        const last = links[links.length - 1]!;
        if (src.length > 0) last.source = `${last.source} ${src}`.trim();
        if (tgt.length > 0) last.target = `${last.target} ${tgt}`.trim();
      }
    }
  }
  return links;
}

export function parseWireSheet(pages: PdfPage[]): WireSheetParse {
  const warnings: string[] = [];
  const warn = (message: string) => {
    if (warnings.length < MAX_WARNINGS) warnings.push(message);
  };
  const sheetPages = pages.filter((p) => !isLinkTablePage(p));
  const tablePages = pages.filter(isLinkTablePage);
  if (sheetPages.length > 1) warn(`The sheet spans ${sheetPages.length} pages; wires are read within each page.`);

  const blocks: PlacedBlock[] = [];
  const labels: string[] = [];
  const markerIds = new Set<string>();
  const markerSlots = new Map<string, SlotRef>();
  const wires: WsWire[] = [];
  const wireKeys = new Set<string>();
  let folderSlot: string | null = null;
  let exportedOn: string | null = null;
  let unresolvedWireEnds = 0;
  let unlabelledStubs = 0;

  // Names are how findings cite blocks, so they must be unique across the sheet.
  const seen = new Map<string, number>();
  const ref = (e: End): SlotRef => ({ block: e.block.name, slot: e.slot.text });

  for (const page of sheetPages) {
    const found = findBlocks(page);
    for (const b of found.blocks) {
      const n = (seen.get(b.name) ?? 0) + 1;
      seen.set(b.name, n);
      if (n > 1) b.name = `${b.name} (${n})`;
    }
    blocks.push(...found.blocks);

    const heights = [...found.used].map((t) => t.height).sort((a, b) => a - b);
    const unit = heights.length > 0 ? heights[Math.floor(heights.length / 2)]! / TEXT_AT_UNIT : 1;
    const tol = tolerance(unit);

    const markers: TextRun[] = [];
    for (const t of page.texts) {
      if (found.used.has(t)) continue;
      const s = t.str.trim();
      if (MARKER.test(s)) {
        markers.push(t);
        markerIds.add(s);
      } else if (s.startsWith("slot:")) folderSlot = s;
      else if (EXPORT_DATE.test(s)) exportedOn = s;
      else labels.push(s);
    }

    const markerAt = (p: Point) =>
      markers.find(
        (m) =>
          Math.abs(centre(m) - p.y) <= tol.row &&
          (Math.abs(m.x - p.x) <= tol.markerGap || Math.abs(m.x + m.width - p.x) <= tol.markerGap),
      );
    const anchored = (p: Point) => resolveEnd(found.blocks, p, tol) !== null || markerAt(p) !== undefined;

    // A segment wholly inside a block is the block's own ruling, not a wire.
    const wiring = page.segments.filter(
      (s) => !found.blocks.some((b) => inside(b.rect, s.a, 0.6) && inside(b.rect, s.b, 0.6)),
    );

    const addWire = (from: End, to: End, drawn: WsWire["drawn"]) => {
      const k = `${from.block.name}.${from.slot.text}>${to.block.name}.${to.slot.text}`;
      if (wireKeys.has(k)) return;
      wireKeys.add(k);
      wires.push({ id: `W${wires.length + 1}`, from: ref(from), to: ref(to), drawn });
    };

    for (const group of wireEnds(wiring, anchored, tol.hop)) {
      // Stubs in this group with no marker. Workbench sometimes draws a link as
      // a stub at each end and no line between; such a pair shares a group.
      const bareStubs: End[] = [];

      for (const leaves of group) {
        const outs: End[] = [];
        const ins: End[] = [];
        const loose: Point[] = [];
        let marker: TextRun | undefined;
        for (const p of leaves) {
          // In order: on a slot; at a link marker; on a slot one hop short of the block.
          const exact = resolveEnd(found.blocks, p, tol);
          const m = exact === null ? markerAt(p) : undefined;
          const end = exact ?? (m === undefined ? resolveEnd(found.blocks, p, tol, tol.hop) : null);
          if (end !== null) (end.side === "out" ? outs : ins).push(end);
          else if (m !== undefined) marker = m;
          else loose.push(p);
        }

        // Lines that touch no slot at all are drawing, not wiring: the title box, a rule.
        if (outs.length + ins.length === 0) continue;

        // A stub: a short line off one slot that goes nowhere on this sheet.
        const touched = new Set([...outs, ...ins].map((e) => `${e.block.name}.${e.slot.text}`));
        const span = Math.max(
          ...leaves.flatMap((p) => leaves.map((q) => Math.hypot(p.x - q.x, p.y - q.y))),
        );
        if (touched.size === 1 && leaves.length === 2 && span <= 1.5 * tol.hop) {
          const end = (outs[0] ?? ins[0])!;
          if (marker !== undefined) markerSlots.set(marker.str.trim(), ref(end));
          else bareStubs.push(end);
          continue;
        }

        for (const p of loose) {
          unresolvedWireEnds++;
          warn(`A wire end at (${p.x.toFixed(0)}, ${p.y.toFixed(0)}) on page ${page.number} touches no slot.`);
        }

        const sources = [...new Map(outs.map((o) => [`${o.block.name}.${o.slot.text}`, o])).values()];
        if (sources.length !== 1) {
          if (sources.length > 1) {
            warn(`One drawn wire joins ${sources.length} outputs: ${sources.map((o) => `${o.block.name}.${o.slot.text}`).join(", ")}.`);
          } else {
            const into = [...new Set(ins.map((i) => `${i.block.name}.${i.slot.text}`))];
            warn(`A wire into ${into.join(", ")} has no source on the sheet.`);
          }
          continue;
        }
        for (const to of ins) addWire(sources[0]!, to, "line");
      }

      const stubOuts = bareStubs.filter((e) => e.side === "out");
      const stubIns = bareStubs.filter((e) => e.side === "in");
      if (stubOuts.length === 1 && stubIns.length > 0) {
        for (const to of stubIns) addWire(stubOuts[0]!, to, "stubs");
      } else {
        unlabelledStubs += bareStubs.length;
      }
    }

    // A marker with no stub found: place it on the row it sits beside.
    for (const m of markers) {
      const id = m.str.trim();
      if (markerSlots.has(id)) continue;
      const cy = centre(m);
      const beside = found.blocks
        .flatMap((block) =>
          block.slots.map((slot) => ({
            block,
            slot,
            dx: Math.min(Math.abs(block.rect.x0 - (m.x + m.width)), Math.abs(m.x - block.rect.x1)),
            dy: Math.abs(slot.cy - cy),
          })),
        )
        .filter((c) => c.dy <= tol.row && c.dx <= 2 * tol.hop)
        .sort((a, b) => a.dx - b.dx || a.dy - b.dy)[0];
      if (beside !== undefined) markerSlots.set(id, { block: beside.block.name, slot: beside.slot.text });
    }
  }

  const links: WsLink[] = parseLinkTable(tablePages).map((l) => ({ ...l, at: markerSlots.get(l.id) ?? null }));
  const tableIds = new Set(links.map((l) => l.id));
  const orphanMarkers = [...markerIds].filter((id) => !tableIds.has(id));
  if (orphanMarkers.length > 0 && tablePages.length > 0) {
    warn(`Link markers with no row in the link table: ${orphanMarkers.slice(0, 10).join(", ")}.`);
  }

  return {
    kind: "wire_sheet",
    parserVersion: WIRE_SHEET_PARSER_VERSION,
    folderPath: folderSlot === null ? null : decodeSlotPath(folderSlot),
    folderSlot,
    exportedOn,
    blocks: blocks.map((b) => ({ name: b.name, type: b.type, slots: b.slots.map((s) => s.text) })),
    wires,
    links,
    labels,
    unresolvedWireEnds,
    unlabelledStubs,
    warnings,
  };
}
