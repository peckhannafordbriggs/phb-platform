import { createHash } from "node:crypto";
import { writeAuditEvent } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { logUnexpected } from "@/lib/logger";
import { MAX_UPLOAD_BYTES, WIRE_SHEETS_MODULE_KEY as moduleKey } from "./constants";
import { readPdf } from "./pdf";
import { type WsResult, cleanText, fail, isUniqueViolation, ok, parseId } from "./result";
import type { UploadFields } from "./schemas";
import { SOO_TEXT_VERSION, type SooText, readSooText } from "./soo-text";
import { lintWireSheet } from "./lint";
import type { WsDocumentDigest, WsDocumentSummary } from "./types";
import type { DocumentKind, MimeType, ParseStatus } from "./vocab";
import { WIRE_SHEET_PARSER_VERSION, type WireSheetParse, parseWireSheet, wireSheetStatus } from "./wire-sheet";

/**
 * Uploaded documents. The original bytes are kept exactly as uploaded
 * (`ws_documents.content`), and what the parser read is stored beside them.
 *
 * A PDF is read during the upload: a wire sheet for its blocks, wires and links
 * (well under a second for a Workbench export), an SOO for its text (about
 * 1.5 s for the 3024 x 2160 M5.00 sheet). A file that cannot be read is still
 * stored, as `failed` with the reason. `parser_version` records which parser
 * read a file; a file with none, or an older one, can be read again.
 */

/** The parser version per kind, or null where no reader exists yet. */
const READER_VERSION: Record<DocumentKind, number | null> = { wire_sheet: WIRE_SHEET_PARSER_VERSION, soo: SOO_TEXT_VERSION };

/** The file's type from its first bytes. The browser's declared type and the file name are not trusted. */
export function sniffMimeType(bytes: Uint8Array): MimeType | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((b, i) => bytes[i] === b)) return "image/png";
  // The PDF header may follow up to 1 KB of junk, which readers accept.
  if (Buffer.from(bytes.subarray(0, 1024)).toString("latin1").includes("%PDF-")) return "application/pdf";
  return null;
}

interface Reading {
  parseStatus: ParseStatus;
  parsed: Prisma.InputJsonValue | undefined;
  parseError: string | null;
  parserVersion: number | null;
}

/** Reads a file as the kind the engineer said it is. Never throws. */
export async function readDocument(kind: DocumentKind, mimeType: MimeType, bytes: Uint8Array): Promise<Reading> {
  const version = READER_VERSION[kind];
  // No reader for this kind yet, or a screenshot: stored, nothing read.
  if (version === null || mimeType === "image/png") {
    return { parseStatus: "unparsed", parsed: { kind }, parseError: null, parserVersion: version === null ? null : version };
  }
  try {
    const pages = await readPdf(bytes);
    if (kind === "soo") {
      const text = readSooText(pages);
      // No text at all is a scan: stored, nothing to read.
      return { parseStatus: text.characters === 0 ? "unparsed" : "parsed", parsed: text as unknown as Prisma.InputJsonValue, parseError: null, parserVersion: version };
    }
    const parse = parseWireSheet(pages);
    return { parseStatus: wireSheetStatus(parse), parsed: parse as unknown as Prisma.InputJsonValue, parseError: null, parserVersion: version };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { parseStatus: "failed", parsed: undefined, parseError: `The file could not be read as a PDF: ${reason}`.slice(0, 500), parserVersion: version };
  }
}

const SUMMARY_SELECT = {
  id: true,
  kind: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  revision: true,
  parseStatus: true,
  parseError: true,
  parserVersion: true,
  parsed: true,
  uploadedAt: true,
  uploadedBy: { select: { firstName: true, lastName: true } },
} as const satisfies Prisma.WsDocumentSelect;

type SummaryRow = Prisma.WsDocumentGetPayload<{ select: typeof SUMMARY_SELECT }>;

function digest(d: SummaryRow): WsDocumentDigest | null {
  if (d.parserVersion === null || d.parsed === null) return null;
  if (d.kind === "soo") {
    const s = d.parsed as unknown as SooText;
    return Array.isArray(s.paragraphs) && s.characters > 0 ? { kind: "soo", pages: s.pages, paragraphs: s.paragraphs.length } : null;
  }
  const p = d.parsed as unknown as WireSheetParse;
  if (!Array.isArray(p.blocks) || p.blocks.length === 0) return null;
  return {
    kind: "wire_sheet",
    folderPath: p.folderPath,
    exportedOn: p.exportedOn,
    blocks: p.blocks.length,
    wires: p.wires.length,
    links: p.links.length,
    warnings: p.warnings,
    // The checks trust the reader, so a sheet read by an older one is not checked.
    checks: d.parserVersion < WIRE_SHEET_PARSER_VERSION ? null : lintWireSheet(p).length,
  };
}

function toSummary(d: SummaryRow): WsDocumentSummary {
  const reader = READER_VERSION[d.kind as DocumentKind];
  return {
    id: d.id.toString(),
    kind: d.kind as DocumentKind,
    fileName: d.fileName,
    mimeType: d.mimeType as MimeType,
    sizeBytes: d.sizeBytes,
    revision: d.revision,
    parseStatus: d.parseStatus as ParseStatus,
    parseError: d.parseError,
    read: d.parserVersion !== null,
    canReadAgain: reader !== null && d.mimeType === "application/pdf" && d.parserVersion !== reader,
    digest: digest(d),
    uploadedBy: d.uploadedBy === null ? null : `${d.uploadedBy.firstName} ${d.uploadedBy.lastName}`,
    uploadedAt: d.uploadedAt.toISOString(),
  };
}

/** A project's documents, SOOs first, newest first within a kind. Never reads file content. */
export async function listDocuments(rawProjectId: string): Promise<WsDocumentSummary[]> {
  const projectId = parseId(rawProjectId);
  if (projectId === null) return [];
  const rows = await prisma.wsDocument.findMany({
    where: { projectId },
    orderBy: [{ kind: "asc" }, { uploadedAt: "desc" }, { id: "desc" }],
    select: SUMMARY_SELECT,
  });
  return rows.map(toSummary);
}

/** One document and everything read from it, for its detail view. Scoped to its project. */
export async function getParsedDocument(
  rawProjectId: string,
  rawId: string,
): Promise<{ summary: WsDocumentSummary; parsed: WireSheetParse | SooText | null } | null> {
  const projectId = parseId(rawProjectId);
  const id = parseId(rawId);
  if (projectId === null || id === null) return null;
  const row = await prisma.wsDocument.findFirst({ where: { id, projectId }, select: SUMMARY_SELECT });
  if (row === null) return null;
  const summary = toSummary(row);
  return { summary, parsed: summary.digest === null ? null : (row.parsed as unknown as WireSheetParse | SooText) };
}

/** The original file. Scoped to its project, so an id from another project is a 404. */
export async function getDocumentFile(
  rawProjectId: string,
  rawId: string,
): Promise<{ fileName: string; mimeType: string; content: Uint8Array } | null> {
  const projectId = parseId(rawProjectId);
  const id = parseId(rawId);
  if (projectId === null || id === null) return null;
  return prisma.wsDocument.findFirst({ where: { id, projectId }, select: { fileName: true, mimeType: true, content: true } });
}

export interface UploadInput extends UploadFields {
  fileName: string;
  bytes: Uint8Array;
}

function logFailedRead(reading: Reading, actorId: string, rawProjectId: string) {
  // Logged without the file name: names can carry client or site details.
  if (reading.parseStatus === "failed") {
    logUnexpected("ws.document_read_failed", new Error(reading.parseError ?? "unknown"), { moduleKey, employeeId: actorId, reason: `project ${rawProjectId}` });
  }
}

export async function uploadDocument(actorId: string, rawProjectId: string, input: UploadInput): Promise<WsResult<WsDocumentSummary>> {
  const projectId = parseId(rawProjectId);
  if (projectId === null) return fail("not_found", "Project not found.");
  const project = await prisma.wsProject.findUnique({ where: { id: projectId }, select: { name: true } });
  if (project === null) return fail("not_found", "Project not found.");

  const fileName = cleanText(input.fileName)?.slice(0, 255) ?? null;
  if (fileName === null) return fail("invalid", "The file has no name.");
  if (input.bytes.byteLength === 0) return fail("invalid", `${fileName} is empty.`);
  if (input.bytes.byteLength > MAX_UPLOAD_BYTES) {
    return fail("too_large", `${fileName} is ${(input.bytes.byteLength / 1048576).toFixed(1)} MB. The limit is 25 MB.`);
  }
  const mimeType = sniffMimeType(input.bytes);
  if (mimeType === null) return fail("unsupported_file", `${fileName} is not a PDF or a PNG.`);

  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const existing = await prisma.wsDocument.findUnique({ where: { projectId_sha256: { projectId, sha256 } }, select: { fileName: true } });
  if (existing !== null) return fail("duplicate_file", `This file is already in the project as ${existing.fileName}.`);
  const revision = cleanText(input.revision);

  const reading = await readDocument(input.kind, mimeType, input.bytes);
  logFailedRead(reading, actorId, rawProjectId);

  try {
    const id = await prisma.$transaction(async (tx) => {
      const d = await tx.wsDocument.create({
        data: {
          projectId,
          kind: input.kind,
          fileName,
          mimeType,
          sizeBytes: input.bytes.byteLength,
          sha256,
          content: Buffer.from(input.bytes),
          revision,
          ...reading,
          uploadedById: actorId,
        },
        select: { id: true },
      });
      await writeAuditEvent(tx, {
        action: "ws.document_uploaded",
        actorEmployeeId: actorId,
        moduleKey,
        metadata: {
          projectId: rawProjectId,
          name: project.name,
          documentId: d.id.toString(),
          kind: input.kind,
          fileName,
          revision,
          sha256,
          sizeBytes: input.bytes.byteLength,
          parseStatus: reading.parseStatus,
        },
      });
      return d.id;
    });
    return ok(toSummary(await prisma.wsDocument.findUniqueOrThrow({ where: { id }, select: SUMMARY_SELECT })));
  } catch (error) {
    // Two people uploading the same file at once: the unique index decides.
    if (isUniqueViolation(error)) return fail("duplicate_file", `${fileName} is already in the project.`);
    throw error;
  }
}

/** Reads a stored file again with the current parser and replaces what was read before. */
export async function readAgain(actorId: string, rawProjectId: string, rawId: string): Promise<WsResult<WsDocumentSummary>> {
  const projectId = parseId(rawProjectId);
  const id = parseId(rawId);
  if (projectId === null || id === null) return fail("not_found", "Document not found.");
  const d = await prisma.wsDocument.findFirst({
    where: { id, projectId },
    select: { kind: true, mimeType: true, content: true, fileName: true, revision: true, sha256: true, project: { select: { name: true } } },
  });
  if (d === null) return fail("not_found", "Document not found.");

  const reading = await readDocument(d.kind as DocumentKind, d.mimeType as MimeType, d.content);
  logFailedRead(reading, actorId, rawProjectId);
  await prisma.$transaction(async (tx) => {
    // Prisma needs DbNull, not undefined, to clear a JSON column.
    await tx.wsDocument.update({ where: { id }, data: { ...reading, parsed: reading.parsed ?? Prisma.DbNull } });
    await writeAuditEvent(tx, {
      action: "ws.document_read",
      actorEmployeeId: actorId,
      moduleKey,
      metadata: {
        projectId: rawProjectId,
        name: d.project.name,
        documentId: rawId,
        kind: d.kind,
        fileName: d.fileName,
        revision: d.revision,
        sha256: d.sha256,
        parseStatus: reading.parseStatus,
        parserVersion: reading.parserVersion,
      },
    });
  });
  return ok(toSummary(await prisma.wsDocument.findUniqueOrThrow({ where: { id }, select: SUMMARY_SELECT })));
}

export async function deleteDocument(actorId: string, rawProjectId: string, rawId: string): Promise<WsResult<{ id: string }>> {
  const projectId = parseId(rawProjectId);
  const id = parseId(rawId);
  if (projectId === null || id === null) return fail("not_found", "Document not found.");
  const d = await prisma.wsDocument.findFirst({
    where: { id, projectId },
    select: { kind: true, fileName: true, revision: true, sha256: true, project: { select: { name: true } } },
  });
  if (d === null) return fail("not_found", "Document not found.");

  await prisma.$transaction(async (tx) => {
    await tx.wsDocument.delete({ where: { id } });
    await writeAuditEvent(tx, {
      action: "ws.document_deleted",
      actorEmployeeId: actorId,
      moduleKey,
      metadata: { projectId: rawProjectId, name: d.project.name, documentId: rawId, kind: d.kind, fileName: d.fileName, revision: d.revision, sha256: d.sha256 },
    });
  });
  return ok({ id: rawId });
}
