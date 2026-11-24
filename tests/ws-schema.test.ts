import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_UPLOAD_BYTES } from "@/lib/modules/wire-sheets/constants";
import {
  ANALYSIS_STATUSES,
  DOCUMENT_KINDS,
  FINDING_RESULTS,
  MIME_TYPES,
  PARSE_STATUSES,
  REQUIREMENT_CATEGORIES,
  SEVERITIES,
} from "@/lib/modules/wire-sheets/vocab";
import { createEmployee, disconnectDb, resetDb, testDb } from "./db";

/**
 * add_ws_tables: the rules the database holds for Tridium Niagara, so a row the
 * service would refuse cannot be written by any other path either.
 */

afterAll(disconnectDb);
beforeEach(resetDb);

async function constraintDef(name: string): Promise<string> {
  const rows = await testDb.$queryRawUnsafe<{ def: string }[]>(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = $1`,
    name,
  );
  expect(rows, name).toHaveLength(1);
  return rows[0]!.def;
}
const listed = (def: string) => [...def.matchAll(/'([a-z_/]+)'::text/g)].map((m) => m[1]!).sort();

describe("closed vocabularies agree with the database", () => {
  it.each([
    ["ws_documents_kind_check", DOCUMENT_KINDS],
    ["ws_documents_mime_type_check", MIME_TYPES],
    ["ws_documents_parse_status_check", PARSE_STATUSES],
    ["ws_analyses_status_check", ANALYSIS_STATUSES],
    ["ws_requirements_category_check", REQUIREMENT_CATEGORIES],
    ["ws_requirements_result_check", FINDING_RESULTS],
    ["ws_requirements_severity_check", SEVERITIES],
  ] as const)("%s", async (constraint, values) => {
    expect(listed(await constraintDef(constraint))).toEqual([...values].sort());
  });

  it("the size limit is the same number in code and in the database", async () => {
    expect(await constraintDef("ws_documents_size_check")).toContain(String(MAX_UPLOAD_BYTES));
  });
});

describe("rows the database refuses", () => {
  async function project() {
    const employee = await createEmployee();
    return testDb.wsProject.create({ data: { name: "Seton", createdById: employee.id } });
  }
  const doc = (projectId: bigint, over: Record<string, unknown> = {}) => ({
    projectId,
    kind: "wire_sheet",
    fileName: "EF2Logic.pdf",
    mimeType: "application/pdf",
    sizeBytes: 3,
    sha256: "a".repeat(64),
    content: Buffer.from("abc"),
    parseStatus: "parsed",
    parsed: { kind: "wire_sheet" },
    ...over,
  });

  it("accepts a well-formed document", async () => {
    const p = await project();
    await expect(testDb.wsDocument.create({ data: doc(p.id) })).resolves.toBeTruthy();
  });

  it("refuses blank names", async () => {
    await expect(testDb.wsProject.create({ data: { name: "  " } })).rejects.toThrow();
    await expect(testDb.wsProject.create({ data: { name: "X", jobNumber: " " } })).rejects.toThrow();
    const p = await project();
    await expect(testDb.wsDocument.create({ data: doc(p.id, { fileName: " " }) })).rejects.toThrow();
    await expect(testDb.wsDocument.create({ data: doc(p.id, { revision: "" }) })).rejects.toThrow();
  });

  it("refuses a size that is not the content's length", async () => {
    const p = await project();
    await expect(testDb.wsDocument.create({ data: doc(p.id, { sizeBytes: 4 }) })).rejects.toThrow();
  });

  it("refuses a hash that is not lowercase hex", async () => {
    const p = await project();
    await expect(testDb.wsDocument.create({ data: doc(p.id, { sha256: "A".repeat(64) }) })).rejects.toThrow();
  });

  it("holds parsed and failed to each other", async () => {
    const p = await project();
    await expect(testDb.wsDocument.create({ data: doc(p.id, { parseStatus: "failed" }) })).rejects.toThrow();
    await expect(
      testDb.wsDocument.create({ data: doc(p.id, { parsed: undefined, parseError: "not a pdf" }) }),
    ).rejects.toThrow();
    await expect(
      testDb.wsDocument.create({ data: doc(p.id, { parseStatus: "failed", parsed: undefined, parseError: "not a pdf" }) }),
    ).resolves.toBeTruthy();
  });

  it("refuses the same file twice in one project, and allows it in another", async () => {
    const a = await project();
    const b = await project();
    await testDb.wsDocument.create({ data: doc(a.id) });
    await expect(testDb.wsDocument.create({ data: doc(a.id, { fileName: "copy.pdf" }) })).rejects.toThrow();
    await expect(testDb.wsDocument.create({ data: doc(b.id) })).resolves.toBeTruthy();
  });

  it("deleting a project deletes its documents; deleting an employee keeps both", async () => {
    const employee = await createEmployee();
    const p = await testDb.wsProject.create({ data: { name: "Seton", createdById: employee.id } });
    await testDb.wsDocument.create({ data: { ...doc(p.id), uploadedById: employee.id } });

    await testDb.employee.delete({ where: { id: employee.id } });
    expect(await testDb.wsProject.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ createdById: null });
    expect(await testDb.wsDocument.count()).toBe(1);

    await testDb.wsProject.delete({ where: { id: p.id } });
    expect(await testDb.wsDocument.count()).toBe(0);
  });
});
