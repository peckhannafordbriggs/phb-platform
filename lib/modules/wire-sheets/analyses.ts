import { writeAuditEvent } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { logUnexpected } from "@/lib/logger";
import { WIRE_SHEETS_MODULE_KEY as moduleKey } from "./constants";
import { COMPARE_PROMPT_VERSION, type Comparer, type SheetInScope, checkFindings, overallResult } from "./compare";
import { EXTRACT_PROMPT_VERSION, ExtractError, type Extractor, checkQuotes } from "./extract";
import { type WsResult, cleanText, fail, ok, parseId } from "./result";
import type { StartAnalysisInput } from "./schemas";
import type { SooText } from "./soo-text";
import type { WsAnalysis, WsCitation, WsRejectedRequirement } from "./types";
import type { AnalysisStatus, FindingResult, OverallResult, RequirementCategory, Severity } from "./vocab";
import type { WireSheetParse } from "./wire-sheet";

/**
 * Analysis runs, in two steps, each one request and one model call:
 *
 *   1. runAnalysis: read one SOO for one piece of equipment and store the
 *      requirements it states, each with a verified quote (milestone 7).
 *   2. compareAnalysis: hold each requirement against the wire sheets in
 *      scope, store a finding per requirement and the overall result (8).
 *
 * The screen runs both in a row; a run that stopped after step 1 can be
 * compared later. Each step's row state is written first, so a request that
 * dies leaves "extracting" or "comparing", which reads as "stalled" after five
 * minutes, never a silent nothing. One step at a time per project.
 */

const STALL_MS = 5 * 60_000;

const ANALYSIS_SELECT = {
  id: true,
  equipment: true,
  wireSheetIds: true,
  status: true,
  overallResult: true,
  model: true,
  error: true,
  rejected: true,
  createdAt: true,
  finishedAt: true,
  createdBy: { select: { firstName: true, lastName: true } },
  sooDocument: { select: { id: true, fileName: true, revision: true } },
  requirements: {
    orderBy: { ordinal: "asc" },
    select: {
      ordinal: true,
      category: true,
      text: true,
      paragraphId: true,
      quote: true,
      result: true,
      severity: true,
      reasoning: true,
      citations: true,
      evidenceNeeded: true,
      checkerNote: true,
    },
  },
} as const satisfies Prisma.WsAnalysisSelect;

type AnalysisRow = Prisma.WsAnalysisGetPayload<{ select: typeof ANALYSIS_SELECT }>;

async function toView(a: AnalysisRow, now = Date.now()): Promise<WsAnalysis> {
  const ids = (a.wireSheetIds as string[]).map((id) => BigInt(id));
  const sheets = await prisma.wsDocument.findMany({ where: { id: { in: ids } }, select: { id: true, fileName: true } });
  const running = a.status === "extracting" || a.status === "comparing";
  const stalled = running && now - a.createdAt.getTime() > STALL_MS;
  return {
    id: a.id.toString(),
    equipment: a.equipment,
    soo: a.sooDocument === null ? null : { id: a.sooDocument.id.toString(), fileName: a.sooDocument.fileName, revision: a.sooDocument.revision },
    // A sheet removed since the run keeps its place in the scope, with no name.
    wireSheets: ids.map((id) => ({ id: id.toString(), fileName: sheets.find((s) => s.id === id)?.fileName ?? null })),
    status: stalled ? "stalled" : (a.status as AnalysisStatus),
    overallResult: a.overallResult as OverallResult | null,
    model: a.model,
    error: a.error,
    createdBy: a.createdBy === null ? null : `${a.createdBy.firstName} ${a.createdBy.lastName}`,
    createdAt: a.createdAt.toISOString(),
    finishedAt: a.finishedAt?.toISOString() ?? null,
    requirements: a.requirements.map((r) => ({
      ...r,
      category: r.category as RequirementCategory,
      result: r.result as FindingResult | null,
      severity: r.severity as Severity | null,
      citations: (r.citations as WsCitation[] | null) ?? [],
    })),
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

/** A refusal when a step is already running on the project, else null. Runs older than five minutes have stalled and do not count. */
async function runningOn(projectId: bigint): Promise<WsResult<never> | null> {
  const running = await prisma.wsAnalysis.findFirst({
    where: { projectId, status: { in: ["extracting", "comparing"] }, createdAt: { gt: new Date(Date.now() - STALL_MS) } },
    select: { equipment: true },
  });
  return running === null ? null : fail("busy", `An analysis of ${running.equipment} is still running on this project. Wait for it to finish.`);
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

  const busy = await runningOn(projectId);
  if (busy !== null) return busy;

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

/**
 * Step 2: every requirement of a run against the wire sheets in its scope.
 * Allowed on a run that has requirements and is not running: an extracted
 * run, a finished one (comparing again replaces the findings), or one whose
 * earlier comparison failed.
 */
export async function compareAnalysis(actorId: string, rawProjectId: string, rawId: string, comparer: Comparer): Promise<WsResult<WsAnalysis>> {
  const projectId = parseId(rawProjectId);
  const id = parseId(rawId);
  if (projectId === null || id === null) return fail("not_found", "Analysis not found.");
  const run = await prisma.wsAnalysis.findFirst({ where: { id, projectId }, select: { ...ANALYSIS_SELECT, project: { select: { name: true } } } });
  if (run === null) return fail("not_found", "Analysis not found.");
  if (run.requirements.length === 0) return fail("invalid", "This run has no requirements to compare. Run Analyze again.");
  const busy = await runningOn(projectId);
  if (busy !== null) return busy;

  const ids = (run.wireSheetIds as string[]).map((x) => BigInt(x));
  const docs = await prisma.wsDocument.findMany({ where: { id: { in: ids }, projectId, kind: "wire_sheet" }, select: { id: true, fileName: true, parsed: true } });
  // Keyed by position in the run's scope, the numbering the screen shows, so a
  // removed or unread sheet leaves a gap rather than shifting every later key.
  const sheets: SheetInScope[] = ids.flatMap((sid, i) => {
    const d = docs.find((x) => x.id === sid);
    const parse = d?.parsed as unknown as WireSheetParse | null | undefined;
    return d !== undefined && parse != null && Array.isArray(parse.blocks) && parse.blocks.length > 0 ? [{ key: `S${i + 1}`, fileName: d.fileName, parse }] : [];
  });
  if (sheets.length === 0) return fail("invalid", "None of this run's wire sheets has been read. Tick a wire sheet with blocks on it and run Analyze again.");

  const view = await toView(run);
  // Comparing again starts clean: no finding from an earlier comparison survives a failed one.
  await prisma.$transaction([
    prisma.wsRequirement.updateMany({
      where: { analysisId: id },
      data: { result: null, severity: null, reasoning: null, citations: Prisma.DbNull, evidenceNeeded: null, checkerNote: null },
    }),
    prisma.wsAnalysis.update({ where: { id }, data: { status: "comparing", error: null, overallResult: null, finishedAt: null } }),
  ]);

  let outcome: { status: "done" | "failed"; overall: OverallResult | null; error: string | null };
  try {
    const { output, usage } = await comparer.compare(run.equipment, view.requirements, sheets);
    const findings = checkFindings(output, view.requirements, sheets);
    const overall = overallResult([...findings.values()].map((f) => f.result));
    outcome = { status: "done", overall, error: null };
    await prisma.$transaction([
      ...[...findings].map(([ordinal, f]) =>
        prisma.wsRequirement.update({
          where: { analysisId_ordinal: { analysisId: id, ordinal } },
          data: { ...f, citations: f.citations as unknown as Prisma.InputJsonValue },
        }),
      ),
      prisma.wsAnalysis.update({
        where: { id },
        data: { status: "done", overallResult: overall, compareUsage: usage, compareVersion: COMPARE_PROMPT_VERSION, finishedAt: new Date() },
      }),
    ]);
  } catch (error) {
    const message = error instanceof ExtractError ? error.message : "The comparison stopped unexpectedly. Try again.";
    if (!(error instanceof ExtractError)) logUnexpected("ws.compare_failed", error, { moduleKey, employeeId: actorId });
    outcome = { status: "failed", overall: null, error: message };
    await prisma.wsAnalysis.update({ where: { id }, data: { status: "failed", error: message, finishedAt: new Date() } });
  }

  const after = await prisma.wsAnalysis.findUniqueOrThrow({ where: { id }, select: ANALYSIS_SELECT });
  const counts: Record<string, number> = {};
  for (const r of after.requirements) if (r.result !== null) counts[r.result] = (counts[r.result] ?? 0) + 1;
  await writeAuditEvent(prisma, {
    action: "ws.analysis_compared",
    actorEmployeeId: actorId,
    moduleKey,
    metadata: {
      projectId: rawProjectId,
      name: run.project.name,
      analysisId: rawId,
      equipment: run.equipment,
      model: comparer.model,
      status: outcome.status,
      overallResult: outcome.overall,
      counts,
    },
  });
  return ok(await toView(after));
}
