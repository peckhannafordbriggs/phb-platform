import { describeAuditEvent } from "@/lib/admin/audit-describe";
import { writeAuditEvent } from "@/lib/audit";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { WIRE_SHEETS_MODULE_KEY as moduleKey, WIRE_SHEETS_MODULE_NAME } from "./constants";
import { type WsResult, cleanText, fail, ok, parseId } from "./result";
import type { CreateProjectInput, UpdateProjectInput } from "./schemas";
import type { WsHistoryEntry, WsProject, WsProjectSummary } from "./types";

/**
 * Review projects. A project is a set of documents reviewed together, usually
 * one job. Every employee with the module grant sees and can change every
 * project (decision 2026-10-30): there are no per-project permissions.
 *
 * Every write writes its audit row in the same transaction, and those rows are
 * the project's History tab.
 */

const CREATOR = { select: { firstName: true, lastName: true } } as const;
const fullName = (p: { firstName: string; lastName: string } | null) => (p === null ? null : `${p.firstName} ${p.lastName}`);

async function summaries(where: Prisma.WsProjectWhereInput): Promise<WsProjectSummary[]> {
  const projects = await prisma.wsProject.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, name: true, jobNumber: true, createdAt: true, createdBy: CREATOR },
  });
  if (projects.length === 0) return [];
  const counts = await prisma.wsDocument.groupBy({
    by: ["projectId", "kind"],
    where: { projectId: { in: projects.map((p) => p.id) } },
    _count: { _all: true },
    _max: { uploadedAt: true },
  });
  return projects.map((p) => {
    const mine = counts.filter((c) => c.projectId === p.id);
    const count = (kind: string) => mine.find((c) => c.kind === kind)?._count._all ?? 0;
    const newest = mine.reduce<Date>((at, c) => (c._max.uploadedAt !== null && c._max.uploadedAt > at ? c._max.uploadedAt : at), p.createdAt);
    return {
      id: p.id.toString(),
      name: p.name,
      jobNumber: p.jobNumber,
      createdBy: fullName(p.createdBy),
      createdAt: p.createdAt.toISOString(),
      sooCount: count("soo"),
      wireSheetCount: count("wire_sheet"),
      lastActivityAt: newest.toISOString(),
    };
  });
}

/** Every project ever created, newest first. The module's home page. */
export function listProjects(): Promise<WsProjectSummary[]> {
  return summaries({});
}

/** One project, or null if the id is malformed or missing. */
export async function getProject(rawId: string): Promise<WsProject | null> {
  const id = parseId(rawId);
  if (id === null) return null;
  return (await summaries({ id }))[0] ?? null;
}

const MODULE_NAMES = new Map([[moduleKey, WIRE_SHEETS_MODULE_NAME]]);
const PARTY = { select: { id: true, firstName: true, lastName: true, email: true } } as const;

/** Everything audited on this project and its documents, newest first. */
export async function getProjectHistory(rawId: string): Promise<WsHistoryEntry[]> {
  if (parseId(rawId) === null) return [];
  const rows = await prisma.auditEvent.findMany({
    where: { moduleKey, metadata: { path: ["projectId"], equals: rawId } },
    orderBy: { occurredAt: "desc" },
    take: 500,
    select: { id: true, action: true, moduleKey: true, metadata: true, occurredAt: true, actor: PARTY, target: PARTY },
  });
  return rows.map((r) => ({ id: r.id, at: r.occurredAt.toISOString(), sentence: describeAuditEvent(r, MODULE_NAMES).sentence }));
}

export async function createProject(actorId: string, input: CreateProjectInput): Promise<WsResult<WsProject>> {
  const name = cleanText(input.name);
  if (name === null) return fail("invalid", "Enter a project name.");
  const jobNumber = cleanText(input.jobNumber);

  const id = await prisma.$transaction(async (tx) => {
    const p = await tx.wsProject.create({ data: { name, jobNumber, createdById: actorId } });
    await writeAuditEvent(tx, {
      action: "ws.project_created",
      actorEmployeeId: actorId,
      moduleKey,
      metadata: { projectId: p.id.toString(), name, jobNumber },
    });
    return p.id;
  });
  return ok((await getProject(id.toString()))!);
}

export async function updateProject(actorId: string, rawId: string, input: UpdateProjectInput): Promise<WsResult<WsProject>> {
  const id = parseId(rawId);
  if (id === null) return fail("not_found", "Project not found.");
  const before = await prisma.wsProject.findUnique({ where: { id } });
  if (before === null) return fail("not_found", "Project not found.");

  const data: Prisma.WsProjectUpdateInput = {};
  if (input.name !== undefined) {
    const name = cleanText(input.name);
    if (name === null) return fail("invalid", "Enter a project name.");
    if (name !== before.name) data.name = name;
  }
  if (input.jobNumber !== undefined) {
    const jobNumber = cleanText(input.jobNumber);
    if (jobNumber !== before.jobNumber) data.jobNumber = jobNumber;
  }
  if (Object.keys(data).length === 0) return ok((await getProject(rawId))!);

  await prisma.$transaction(async (tx) => {
    const after = await tx.wsProject.update({ where: { id }, data });
    await writeAuditEvent(tx, {
      action: "ws.project_updated",
      actorEmployeeId: actorId,
      moduleKey,
      metadata: {
        projectId: rawId,
        name: after.name,
        jobNumber: after.jobNumber,
        ...(data.name !== undefined && { previousName: before.name }),
        ...(data.jobNumber !== undefined && { previousJobNumber: before.jobNumber }),
      },
    });
  });
  return ok((await getProject(rawId))!);
}

/** Removes the project and every document in it. The audit log keeps every row it wrote. */
export async function deleteProject(actorId: string, rawId: string): Promise<WsResult<{ id: string }>> {
  const id = parseId(rawId);
  if (id === null) return fail("not_found", "Project not found.");
  const p = await prisma.wsProject.findUnique({ where: { id }, include: { _count: { select: { documents: true } } } });
  if (p === null) return fail("not_found", "Project not found.");

  await prisma.$transaction(async (tx) => {
    await tx.wsProject.delete({ where: { id } });
    await writeAuditEvent(tx, {
      action: "ws.project_deleted",
      actorEmployeeId: actorId,
      moduleKey,
      metadata: { projectId: rawId, name: p.name, jobNumber: p.jobNumber, documentCount: p._count.documents },
    });
  });
  return ok({ id: rawId });
}
