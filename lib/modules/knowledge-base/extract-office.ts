import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { cleanText, type KbSection, type KbSheetRow } from "./chunk";

/**
 * Readers added 2026-11-30 beside extract.ts's: .csv, .pptx and legacy .doc.
 *
 *   csv   one row per line, like a sheet: the first row names the columns
 *         when it is all text, and cells are cited as on a sheet named CSV
 *   pptx  per slide, `Slide 3: <title>`, the slide's text then its speaker
 *         notes, in the order the deck shows them (presentation.xml), read
 *         straight from the zip
 *   doc   converted to .docx by LibreOffice (soffice, headless), then read by
 *         the Word reader. LibreOffice is in the KB worker image; locally it is
 *         found on PATH, at KB_SOFFICE_PATH, or in its default Windows folder,
 *         and a .doc fails with that sentence when it is not installed
 */

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

export const KB_CSV_SHEET = "CSV";

/** RFC 4180 rows: quoted fields, doubled quotes, newlines inside quotes. Comma, semicolon or tab, by the first line. */
export function parseCsv(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, "");
  const firstLine = body.slice(0, body.search(/\r?\n|$/));
  const delimiter = [",", ";", "\t"].reduce((best, d) =>
    firstLine.split(d).length > firstLine.split(best).length ? d : best,
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && body[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const NUMERIC = /^-?[$\d,]*\.?\d+%?$/;

export async function readCsvRows(filePath: string): Promise<KbSheetRow[]> {
  const rows = parseCsv(await readFile(filePath, "utf8"));
  const out: KbSheetRow[] = [];
  let headers: Map<number, string> | null = null;
  rows.forEach((raw, index) => {
    const cells = raw
      .map((value, i) => ({ col: i + 1, text: cleanText(value).replace(/\n+/g, " ") }))
      .filter((c) => c.text !== "");
    if (cells.length === 0) return;
    const cols = cells.map((c) => c.col);
    const at = { sheet: KB_CSV_SHEET, row: index + 1, minCol: Math.min(...cols), maxCol: Math.max(...cols) };
    if (headers === null && cells.length >= 2 && cells.every((c) => !NUMERIC.test(c.text))) {
      headers = new Map(cells.map((c) => [c.col, c.text]));
      out.push({ ...at, text: cells.map((c) => c.text).join(" | ") });
      return;
    }
    const named = headers;
    out.push({
      ...at,
      text: cells.map((c) => (named?.get(c.col) ? `${named.get(c.col)}: ${c.text}` : c.text)).join(" | "),
    });
  });
  return out;
}

// ---------------------------------------------------------------------------
// PowerPoint (.pptx)
// ---------------------------------------------------------------------------

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");

/** Paragraphs of DrawingML text (<a:p> holding <a:t> runs), skipping placeholders whose type is in `skip`. */
function shapeTexts(xml: string, skip: ReadonlySet<string> = new Set()): { title: string | null; text: string } {
  let title: string | null = null;
  const lines: string[] = [];
  for (const shape of xml.match(/<p:sp\b[\s\S]*?<\/p:sp>/g) ?? []) {
    const type = /<p:ph\b[^>]*\btype="([^"]+)"/.exec(shape)?.[1] ?? null;
    if (type && skip.has(type)) continue;
    const paragraphs = (shape.match(/<a:p\b[\s\S]*?<\/a:p>/g) ?? [])
      .map((p) => decode((p.match(/<a:t>([\s\S]*?)<\/a:t>/g) ?? []).map((t) => t.slice(5, -6)).join("")).trim())
      .filter(Boolean);
    if (paragraphs.length === 0) continue;
    if ((type === "title" || type === "ctrTitle") && title === null) title = paragraphs.join(" ");
    else lines.push(...paragraphs);
  }
  // Tables on a slide live in graphic frames, not shapes.
  for (const frame of xml.match(/<p:graphicFrame\b[\s\S]*?<\/p:graphicFrame>/g) ?? []) {
    for (const tr of frame.match(/<a:tr\b[\s\S]*?<\/a:tr>/g) ?? []) {
      const cells = (tr.match(/<a:tc\b[\s\S]*?<\/a:tc>/g) ?? []).map((tc) =>
        decode((tc.match(/<a:t>([\s\S]*?)<\/a:t>/g) ?? []).map((t) => t.slice(5, -6)).join(" ")).trim(),
      );
      if (cells.some(Boolean)) lines.push(cells.join(" | "));
    }
  }
  return { title, text: lines.join("\n") };
}

function relationships(xml: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const rel of xml?.match(/<Relationship\b[^>]*\/>/g) ?? []) {
    const id = /\bId="([^"]+)"/.exec(rel)?.[1];
    const target = /\bTarget="([^"]+)"/.exec(rel)?.[1];
    if (id && target) map.set(id, target);
  }
  return map;
}

export async function readPptxSections(filePath: string): Promise<KbSection[]> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(await readFile(filePath));
  const text = async (name: string) => zip.file(name)?.async("string");

  // Slide order is the deck's, from presentation.xml, not the file names'.
  const rels = relationships(await text("ppt/_rels/presentation.xml.rels"));
  const order = [...((await text("ppt/presentation.xml"))?.matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g) ?? [])]
    .map((m) => rels.get(m[1]!))
    .filter((t): t is string => Boolean(t))
    .map((t) => path.posix.join("ppt", t.replace(/^\/?ppt\//, "")));
  const slides =
    order.length > 0
      ? order
      : Object.keys(zip.files)
          .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
          .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));

  const sections: KbSection[] = [];
  for (const [i, name] of slides.entries()) {
    const xml = await text(name);
    if (!xml) continue;
    const slide = shapeTexts(xml, new Set(["sldNum", "dt", "ftr"]));
    const slideRels = relationships(await text(path.posix.join(path.posix.dirname(name), "_rels", `${path.posix.basename(name)}.rels`)));
    const notesTarget = [...slideRels.values()].find((t) => /notesSlide/i.test(t));
    const notesXml = notesTarget ? await text(path.posix.normalize(path.posix.join(path.posix.dirname(name), notesTarget))) : undefined;
    const notes = notesXml ? shapeTexts(notesXml, new Set(["sldNum", "sldImg", "dt", "ftr", "hdr"])).text : "";
    const body = [slide.text, notes && `Notes: ${notes}`].filter(Boolean).join("\n\n");
    if (!slide.title && !body) continue;
    sections.push({ section: `Slide ${i + 1}${slide.title ? `: ${slide.title}` : ""}`.slice(0, 300), text: body || slide.title! });
  }
  return sections;
}

// ---------------------------------------------------------------------------
// Legacy Word (.doc), through LibreOffice
// ---------------------------------------------------------------------------

export const KB_SOFFICE_PATH_VAR = "KB_SOFFICE_PATH";
/** A conversion that takes longer than this is abandoned and the file fails. */
export const KB_SOFFICE_TIMEOUT_MS = 120_000;

/** LibreOffice's command, or null when it is not installed here. */
export function findSoffice(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env[KB_SOFFICE_PATH_VAR]?.trim();
  if (configured) return configured;
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
          "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
        ]
      : ["/usr/bin/soffice", "/usr/local/bin/soffice", "/usr/lib/libreoffice/program/soffice", "/Applications/LibreOffice.app/Contents/MacOS/soffice"];
  return candidates.find((c) => existsSync(c)) ?? null;
}

export class KbConverterMissingError extends Error {
  constructor(fileType: string) {
    super(
      `.${fileType} files need LibreOffice to be read, and it is not installed here. Install it, or set ${KB_SOFFICE_PATH_VAR} to soffice.`,
    );
    this.name = "KbConverterMissingError";
  }
}

/**
 * Converts one file with headless LibreOffice and returns the converted
 * file's path inside `outDir`. Each call has its own LibreOffice profile, so
 * two conversions never fight over one lock.
 */
export async function convertWithLibreOffice(filePath: string, to: "docx", outDir: string): Promise<string> {
  const soffice = findSoffice();
  if (!soffice) throw new KbConverterMissingError(path.extname(filePath).slice(1).toLowerCase());
  const profile = await mkdtemp(path.join(tmpdir(), "kb-soffice-profile-"));
  try {
    await new Promise<void>((resolve, reject) => {
      execFile(
        soffice,
        [
          `-env:UserInstallation=${pathToFileURL(profile).href}`,
          "--headless",
          "--norestore",
          "--convert-to",
          to,
          "--outdir",
          outDir,
          filePath,
        ],
        { timeout: KB_SOFFICE_TIMEOUT_MS, windowsHide: true },
        (error, _stdout, stderr) =>
          error ? reject(new Error(`LibreOffice could not convert the file: ${stderr?.trim() || error.message}`)) : resolve(),
      );
    });
  } finally {
    await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
  const produced = (await readdir(outDir)).find((n) => n.toLowerCase().endsWith(`.${to}`));
  if (!produced) throw new Error("LibreOffice finished but wrote no file.");
  return path.join(outDir, produced);
}

/** .doc: to .docx, then the Word reader. */
export async function readDocSections(
  filePath: string,
  readDocx: (docxPath: string) => Promise<KbSection[]>,
): Promise<KbSection[]> {
  const outDir = await mkdtemp(path.join(tmpdir(), "kb-doc-"));
  try {
    return await readDocx(await convertWithLibreOffice(filePath, "docx", outDir));
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}
