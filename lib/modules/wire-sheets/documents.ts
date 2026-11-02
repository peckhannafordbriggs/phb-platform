import { createHash } from "node:crypto";
import { writeAuditEvent } from "@/lib/audit";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { MAX_UPLOAD_BYTES, WIRE_SHEETS_MODULE_KEY as moduleKey } from "./constants";
import { type WsResult, cleanText, fail, isUniqueViolation, ok, parseId } from "./result";
import type { UploadFields } from "./schemas";
import type { WsDocumentSummary } from "./types";
import type { DocumentKind, MimeType, ParseStatus } from "./vocab";

/**
 * Uploaded documents. The original bytes are kept exactly as uploaded
 * (`ws_documents.content`), so a file can always be downloaded again and read
 * again when the parsers improve.
 *
 * Milestone 4 stores files without reading them: every upload is `unparsed`
 * with no `parser_version`, which the screen shows as "Not read yet".
 * Milestone 5 adds reading at upload and "Read again" for these.
 */

/** The file's type from its first bytes. The browser's declared type and the file name are not trusted. */
export function sniffMimeType(bytes: Uint8Array): MimeType | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((b, i) => bytes[i] === b)) return "image/png";
  // The PDF header may follow up to 1 KB of junk, which readers accept.
  if (Buffer.from(bytes.subarray(0, 1024)).toString("latin1").includes("%PDF-")) return "application/pdf";
  return null;
}

const SUMMARY_SELECT = {
  id: true,
  kind: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  revision: true,
  parseStatus: true,
  parserVersion: true,
  uploadedAt: true,
  uploadedBy: { select: { firstName: true, lastName: true } },
} as const satisfies Prisma.WsDocumentSelect;

function toSummary(d: Prisma.WsDocumentGetPayload<{ select: typeof SUMMARY_SELECT }>): WsDocumentSummary {
  return {
    id: d.id.toString(),
    kind: d.kind as DocumentKind,
    fileName: d.fileName,
    mimeType: d.mimeType as MimeType,
    sizeBytes: d.sizeBytes,
    revision: d.revision,
    parseStatus: d.parseStatus as ParseStatus,
    read: d.parserVersion !== null,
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
          // Not read yet (milestone 4): unparsed, with no parser version.
          parseStatus: "unparsed",
          parsed: { kind: input.kind },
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
