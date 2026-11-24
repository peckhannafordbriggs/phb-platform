/**
 * Reads a PDF into plain geometry: per page, the stroked line segments, the
 * filled rectangles and the text runs, all in page coordinates with the origin
 * at the TOP-left and y growing downwards (the way the page is looked at).
 *
 * This is the only file that knows pdf.js exists. Everything that interprets a
 * page (./wire-sheet.ts, ./soo-text.ts) takes `PdfPage`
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

/** pdf.js's codes inside a packed path (its DrawOPS). */
const DRAW = { moveTo: 0, lineTo: 1, curveTo: 2, quadraticCurveTo: 3, closePath: 4 } as const;

type Box = Omit<Rect, "filled">;

/**
 * One packed path in view space: its straight lines, and its rectangles.
 * pdf.js 5+ writes a PDF `re` as moveTo, three lineTo and closePath, so a
 * closed four-corner axis-aligned subpath is read back as a rectangle, which is
 * how Workbench draws a block; every other subpath is lines.
 */
function readPath(data: ArrayLike<number>, m: Matrix): { lines: Array<[Point, Point]>; boxes: Box[] } {
  const lines: Array<[Point, Point]> = [];
  const boxes: Box[] = [];
  let sub: Point[] = []; // user space, so the rectangle test is exact
  let straight = true;
  let current: Point | null = null;
  const flush = (closed: boolean) => {
    const [p0, p1, p2, p3] = sub;
    if (closed && straight && sub.length === 4 && p0!.y === p1!.y && p1!.x === p2!.x && p2!.y === p3!.y && p3!.x === p0!.x) {
      const a = apply(m, p0!.x, p0!.y);
      const b = apply(m, p2!.x, p2!.y);
      boxes.push({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) });
    } else {
      for (let k = 1; k < sub.length; k++) {
        lines.push([apply(m, sub[k - 1]!.x, sub[k - 1]!.y), apply(m, sub[k]!.x, sub[k]!.y)]);
      }
      if (closed && sub.length > 1) lines.push([apply(m, sub[sub.length - 1]!.x, sub[sub.length - 1]!.y), apply(m, sub[0]!.x, sub[0]!.y)]);
    }
    sub = [];
    straight = true;
  };
  for (let i = 0; i < data.length; ) {
    const op = data[i++];
    if (op === DRAW.moveTo) {
      flush(false);
      current = { x: data[i]!, y: data[i + 1]! };
      sub = [current];
      i += 2;
    } else if (op === DRAW.lineTo) {
      current = { x: data[i]!, y: data[i + 1]! };
      sub.push(current);
      i += 2;
    } else if (op === DRAW.curveTo || op === DRAW.quadraticCurveTo) {
      // Workbench draws no curves; keep the end point so a path stays connected.
      const n = op === DRAW.curveTo ? 6 : 4;
      flush(false);
      current = { x: data[i + n - 2]!, y: data[i + n - 1]! };
      sub = [current];
      straight = false;
      i += n;
    } else if (op === DRAW.closePath) {
      const first = sub[0];
      flush(true);
      if (first !== undefined) sub = [first];
    } else {
      break; // an unknown code: stop rather than read coordinates as operators
    }
  }
  flush(false);
  return { lines, boxes };
}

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
  const FILLS = new Set<number>([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  // pdf.js transfers the buffer to its worker; give it a copy so the caller's
  // bytes (which are about to be stored) are not detached.
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    verbosity: 0,
    disableFontFace: true,
    useSystemFonts: false,
  });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (error) {
    await task.destroy();
    throw error;
  }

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
          // pdf.js reports every stroke colour change as one of these two.
          case OPS.setStrokeRGBColor:
          case OPS.setStrokeTransparent:
            group++;
            break;
          case OPS.constructPath: {
            // pdf.js 5+: one op per painted path, [paint operator, [packed path], bounds].
            const [paint, [data]] = args as [number, [ArrayLike<number> | null]];
            if (data === null || paint === OPS.endPath) break;
            const { lines, boxes } = readPath(data, multiply(toView, ctm));
            if (paint === OPS.stroke || paint === OPS.closeStroke) {
              for (const [a, b] of lines) {
                segments.push({ a: { x: round(a.x), y: round(a.y) }, b: { x: round(b.x), y: round(b.y) }, group });
              }
              for (const r of boxes) rects.push({ ...r, filled: false });
            } else if (FILLS.has(paint)) {
              for (const r of boxes) rects.push({ ...r, filled: true });
            }
            break;
          }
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
    await task.destroy();
  }
}
