/**
 * Reads a PDF into plain geometry: per page, the stroked line segments, the
 * filled rectangles and the text runs, all in page coordinates with the origin
 * at the TOP-left and y growing downwards (the way the page is looked at).
 *
 * This is the only file that knows pdf.js exists. Everything that interprets a
 * page (./wire-sheet.ts, and the SOO reader in milestone 6) takes `PdfPage`
 * values and is a pure function, so it is tested without a PDF and cannot
 * reach the network or the filesystem.
 *
 * pdf.js runs in-process with its fake worker. The legacy build is the one
 * that supports Node without a DOM.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Segment {
  a: Point;
  b: Point;
  /**
   * Increments every time the drawing state changes colour. Workbench sets the
   * stroke colour once at the start of every link it draws, so a change of
   * group is where one wire ends and the next begins, even when the two touch.
   */
  group: number;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  filled: boolean;
}

export interface TextRun {
  str: string;
  /** Left edge of the run. */
  x: number;
  /** Baseline. */
  y: number;
  width: number;
  /** Font size in page units; the run occupies roughly y - height .. y. */
  height: number;
}

export interface PdfPage {
  number: number;
  width: number;
  height: number;
  segments: Segment[];
  rects: Rect[];
  texts: TextRun[];
}

type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(m: Matrix, n: Matrix): Matrix {
  // m applied after n: the PDF convention, where `cm` pre-multiplies the CTM.
  return [
    n[0] * m[0] + n[1] * m[2],
    n[0] * m[1] + n[1] * m[3],
    n[2] * m[0] + n[3] * m[2],
    n[2] * m[1] + n[3] * m[3],
    n[4] * m[0] + n[5] * m[2] + m[4],
    n[4] * m[1] + n[5] * m[3] + m[5],
  ];
}

function apply(m: Matrix, x: number, y: number): Point {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

const round = (v: number) => Math.round(v * 100) / 100;

/** A page limit, so a 400-page drawing set cannot hold a request for minutes. */
export const MAX_PAGES = 60;

/**
 * Every page of the document as geometry. Throws on a file pdf.js cannot open;
 * the caller turns that into a parse status, never a 500.
 */
export async function readPdf(bytes: Uint8Array): Promise<PdfPage[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // The worker, loaded in-process and by name. pdf.js would otherwise import it
  // from a path computed at run time, which the standalone build's file trace
  // cannot see, so the deployed image would lack it and every upload would fail.
  const g = globalThis as { pdfjsWorker?: unknown };
  g.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const { OPS } = pdfjs;
  // pdf.js transfers the buffer to its worker; give it a copy so the caller's
  // bytes (which are about to be stored) are not detached.
  const doc = await pdfjs.getDocument({
    data: bytes.slice(),
    verbosity: 0,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
  }).promise;

  try {
    const pages: PdfPage[] = [];
    const count = Math.min(doc.numPages, MAX_PAGES);
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const toView = viewport.transform as Matrix;
      const segments: Segment[] = [];
      const rects: Rect[] = [];

      const ops = await page.getOperatorList();
      let ctm: Matrix = IDENTITY;
      const stack: Matrix[] = [];
      let group = 0;
      // The path built since the last paint operator, already in view space.
      let pendingLines: Array<[Point, Point]> = [];
      let pendingRects: Array<Omit<Rect, "filled">> = [];

      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i];
        const args = ops.argsArray[i] as unknown[] | null;
        switch (fn) {
          case OPS.save:
            stack.push(ctm);
            break;
          case OPS.restore:
            ctm = stack.pop() ?? IDENTITY;
            break;
          case OPS.transform:
            ctm = multiply(ctm, args as unknown as Matrix);
            break;
          case OPS.setStrokeRGBColor:
          case OPS.setStrokeGray:
          case OPS.setStrokeColor:
          case OPS.setStrokeColorN:
            group++;
            break;
          case OPS.constructPath: {
            const [pathOps, coords] = args as [number[], number[]];
            const m = multiply(toView, ctm);
            let c = 0;
            let current: Point | null = null;
            let start: Point | null = null;
            for (const op of pathOps) {
              if (op === OPS.moveTo) {
                current = apply(m, coords[c]!, coords[c + 1]!);
                start = current;
                c += 2;
              } else if (op === OPS.lineTo) {
                const next = apply(m, coords[c]!, coords[c + 1]!);
                if (current !== null) pendingLines.push([current, next]);
                current = next;
                c += 2;
              } else if (op === OPS.rectangle) {
                const p = apply(m, coords[c]!, coords[c + 1]!);
                const q = apply(m, coords[c]! + coords[c + 2]!, coords[c + 1]! + coords[c + 3]!);
                pendingRects.push({
                  x0: Math.min(p.x, q.x),
                  y0: Math.min(p.y, q.y),
                  x1: Math.max(p.x, q.x),
                  y1: Math.max(p.y, q.y),
                });
                c += 4;
              } else if (op === OPS.curveTo) {
                // Workbench draws no curves; keep the end point so a path stays connected.
                current = apply(m, coords[c + 4]!, coords[c + 5]!);
                c += 6;
              } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
                current = apply(m, coords[c + 2]!, coords[c + 3]!);
                c += 4;
              } else if (op === OPS.closePath) {
                if (current !== null && start !== null) pendingLines.push([current, start]);
                current = start;
              }
            }
            break;
          }
          case OPS.stroke:
          case OPS.closeStroke:
            for (const [a, b] of pendingLines) {
              segments.push({ a: { x: round(a.x), y: round(a.y) }, b: { x: round(b.x), y: round(b.y) }, group });
            }
            for (const r of pendingRects) rects.push({ ...r, filled: false });
            pendingLines = [];
            pendingRects = [];
            break;
          case OPS.fill:
          case OPS.eoFill:
          case OPS.fillStroke:
          case OPS.eoFillStroke:
          case OPS.closeFillStroke:
          case OPS.closeEOFillStroke:
            for (const r of pendingRects) rects.push({ ...r, filled: true });
            pendingLines = [];
            pendingRects = [];
            break;
          case OPS.endPath:
            pendingLines = [];
            pendingRects = [];
            break;
          default:
            break;
        }
      }

      const content = await page.getTextContent();
      const texts: TextRun[] = [];
      for (const item of content.items) {
        if (!("str" in item) || item.str.trim().length === 0) continue;
        const t = item.transform as Matrix;
        const origin = apply(toView, t[4], t[5]);
        texts.push({
          str: item.str,
          x: round(origin.x),
          y: round(origin.y),
          width: round(item.width),
          height: round(item.height || Math.hypot(t[2], t[3])),
        });
      }

      pages.push({ number: n, width: viewport.width, height: viewport.height, segments, rects, texts });
      page.cleanup();
    }
    return pages;
  } finally {
    await doc.destroy();
  }
}
