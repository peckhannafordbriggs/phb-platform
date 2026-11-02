import { writeAuditEvent } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { logUnexpected } from "@/lib/logger";
import { WIRE_SHEETS_MODULE_KEY as moduleKey } from "./constants";
import { EXTRACT_PROMPT_VERSION, ExtractError, type Extractor, checkQuotes } from "./extract";
import { type WsResult, cleanText, fail, ok, parseId } from "./result";
import type { StartAnalysisInput } from "./schemas";
import type { SooText } from "./soo-text";
import type { WsAnalysis, WsRejectedRequirement } from "./types";
import type { AnalysisStatus, RequirementCategory } from "./vocab";

/**
 * Analysis runs. Milestone 7: one run reads one SOO for one piece of
 * equipment and stores the requirements it states, each with a verified quote.
 *
 * The run is synchronous within the request (one model call, typically under
 * a minute), and its row is written first, so a request that dies leaves a
 * row that says `extracting` and reads as "stalled" after five minutes, never
 * a silent nothing. One run at a time per project.
 */

const STALL_MS = 5 * 60_000;

const ANALYSIS_SELECT = {
  id: true,
  equipment: true,
  wireSheetIds: true,
  status: true,
  model: true,
  error: true,
  rejected: true,
  createdAt: true,
  finishedAt: true,
  createdBy: { select: { firstName: true, lastName: true } },
  sooDocument: { select: { id: true, fileName: true, revision: true } },
  requirements: { orderBy: { ordinal: "asc" }, select: { ordinal: true, category: true, text: true, paragraphId: true, quote: true } },
} as const satisfies Prisma.WsAnalysisSelect;

type AnalysisRow = Prisma.WsAnalysisGetPayload<{ select: typeof ANALYSIS_SELECT }>;

async function toView(a: AnalysisRow, now = Date.now()): Promise<WsAnalysis> {
  const ids = (a.wireSheetIds as string[]).map((id) => BigInt(id));
  const sheets = await prisma.wsDocument.findMany({ where: { id: { in: ids } }, select: { id: true, fileName: true } });
  const stalled = a.status === "extracting" && now - a.createdAt.getTime() > STALL_MS;
  return {
    id: a.id.toString(),
    equipment: a.equipment,
    soo: a.sooDocument === null ? null : { id: a.sooDocument.id.toString(), fileName: a.sooDocument.fileName, revision: a.sooDocument.revision },
    // A sheet removed since the run keeps its place in the scope, with no name.
    wireSheets: ids.map((id) => ({ id: id.toString(), fileName: sheets.find((s) => s.id === id)?.fileName ?? null })),
    status: stalled ? "stalled" : (a.status as AnalysisStatus),
    model: a.model,
    error: a.error,
    createdBy: a.createdBy === null ? null : `${a.createdBy.firstName} ${a.createdBy.lastName}`,
    createdAt: a.createdAt.toISOString(),
    finishedAt: a.finishedAt?.toISOString() ?? null,
    requirements: a.requirements.map((r) => ({ ...r, category: r.category as RequirementCategory })),
    rejected: (a.rejected as WsRejectedRequirement[] | null) ?? [],
  };
}

/** A project's runs, newest first, each with its requirements. */
export async function listAnalyses(rawProjectId: string): Promise<WsAnalysis[]> {
  const projectId = parseId(rawProjectId);
  if (projectId === null) return [];
  const rows = await prisma.wsAnalysis.findMany({ where: { projectId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: ANALYSIS_SELECT, take: 50 });
  return Promise.all(rows.map((r) => toView(r)));
}

export async function runAnalysis(
  actorId: string,
  rawProjectId: string,
  input: StartAnalysisInput,
  extractor: Extractor,
): Promise<WsResult<WsAnalysis>> {
  const projectId = parseId(rawProjectId);
  if (projectId === null) return fail("not_found", "Project not found.");
  const project = await prisma.wsProject.findUnique({ where: { id: projectId }, select: { name: true } });
  if (project === null) return fail("not_found", "Project not found.");

  const equipment = cleanText(input.equipment);
  if (equipment === null) return fail("invalid", "Enter the equipment as the SOO names it, for example EF-2.");

  const soo = await prisma.wsDocument.findFirst({
    where: { id: BigInt(input.sooDocumentId), projectId, kind: "soo" },
    select: { id: true, fileName: true, parseStatus: true, parsed: true },
  });
  if (soo === null) return fail("invalid", "Choose a sequence of operations from this project.");
  const text = soo.parsed as unknown as SooText | null;
  if (soo.parseStatus !== "parsed" || text === null || !Array.isArray(text.paragraphs) || text.paragraphs.length === 0) {
    return fail("invalid", `${soo.fileName} has no text to read. Use "Read again" on the Documents tab, or upload a PDF with text.`);
  }

  const sheetIds = [...new Set(input.wireSheetDocumentIds)];
  const sheets = await prisma.wsDocument.count({ where: { id: { in: sheetIds.map(BigInt) }, projectId, kind: "wire_sheet" } });
  if (sheets !== sheetIds.length) return fail("invalid", "Choose wire sheets from this project.");

  const running = await prisma.wsAnalysis.findFirst({
    where: { projectId, status: "extracting", createdAt: { gt: new Date(Date.now() - STALL_MS) } },
    select: { equipment: true },
  });
  if (running !== null) return fail("busy", `An analysis of ${running.equipment} is still running on this project. Wait for it to finish.`);

  const created = await prisma.wsAnalysis.create({
    data: {
      projectId,
      equipment,
      sooDocumentId: soo.id,
      wireSheetIds: sheetIds,
      status: "extracting",
      model: extractor.model,
      promptVersion: EXTRACT_PROMPT_VERSION,
      createdById: actorId,
    },
    select: { id: true },
  });
  const id = created.id;

  let outcome: { status: "extracted" | "failed"; error: string | null; count: number };
  try {
    const { output, usage } = await extractor.extract(equipment, text.paragraphs);
    if (!output.equipment_found) {
      const note = cleanText(output.note);
      outcome = { status: "failed", error: `The SOO does not mention ${equipment}.${note === null ? "" : ` ${note}`}`.slice(0, 1000), count: 0 };
      await prisma.wsAnalysis.update({ where: { id }, data: { status: "failed", error: outcome.error, usage, finishedAt: new Date() } });
    } else {
      const { accepted, rejected } = checkQuotes(output, text.paragraphs);
      outcome = { status: "extracted", error: null, count: accepted.length };
      await prisma.$transaction([
        prisma.wsRequirement.createMany({ data: accepted.map((r) => ({ analysisId: id, ...r })) }),
        prisma.wsAnalysis.update({
          where: { id },
          data: { status: "extracted", usage, rejected: rejected.length > 0 ? (rejected as unknown as Prisma.InputJsonValue) : Prisma.DbNull, finishedAt: new Date() },
        }),
      ]);
    }
  } catch (error) {
    const message = error instanceof ExtractError ? error.message : "The analysis stopped unexpectedly. Try again.";
    if (!(error instanceof ExtractError)) logUnexpected("ws.analysis_failed", error, { moduleKey, employeeId: actorId });
    outcome = { status: "failed", error: message, count: 0 };
    await prisma.wsAnalysis.update({ where: { id }, data: { status: "failed", error: message, finishedAt: new Date() } });
  }

  await writeAuditEvent(prisma, {
    action: "ws.analysis_run",
    actorEmployeeId: actorId,
    moduleKey,
    metadata: {
      projectId: rawProjectId,
      name: project.name,
      analysisId: id.toString(),
      equipment,
      sooDocumentId: soo.id.toString(),
      wireSheetIds: sheetIds,
      model: extractor.model,
      status: outcome.status,
      requirements: outcome.count,
    },
  });

  const row = await prisma.wsAnalysis.findUniqueOrThrow({ where: { id }, select: ANALYSIS_SELECT });
  return ok(await toView(row));
}
