import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

// Only the session is mocked. The guard, the routes and the service are real.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { auth } from "@/auth";
import * as projects from "@/app/api/modules/wire-sheets/projects/route";
import * as project from "@/app/api/modules/wire-sheets/projects/[id]/route";
import { WIRE_SHEETS_MODULE_KEY } from "@/lib/modules/wire-sheets/constants";
import { getProjectHistory } from "@/lib/modules/wire-sheets/projects";
import type { WsProject, WsProjectSummary } from "@/lib/modules/wire-sheets/types";
import { createEmployee, disconnectDb, grantModule, resetDb, testDb } from "./db";

/**
 * Tridium Niagara projects, milestone 3: the shared list, create, rename,
 * delete, and the audit rows that are each project's History tab.
 */

const authMock = vi.mocked(auth);

async function signIn(grant: boolean) {
  const employee = await createEmployee();
  if (grant) await grantModule(employee.id, WIRE_SHEETS_MODULE_KEY);
  authMock.mockResolvedValue({
    entraOid: employee.entraOid,
    issuedAt: Math.floor(Date.now() / 1000),
    user: {},
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  } as unknown as Session as never);
  return employee;
}

const req = (method: string, body?: unknown) =>
  new Request("http://localhost/api", {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const data = async <T>(res: Response) => ((await res.json()) as { data: T }).data;

async function newProject(name: string, jobNumber: string | null = null) {
  const res = await projects.POST(req("POST", { name, jobNumber }));
  expect(res.status).toBe(201);
  return data<WsProject>(res);
}

const EVERY_ROUTE: [string, () => Promise<Response>][] = [
  ["GET projects", () => projects.GET()],
  ["POST projects", () => projects.POST(req("POST", { name: "X" }))],
  ["GET project", () => project.GET(req("GET"), ctx("1"))],
  ["PATCH project", () => project.PATCH(req("PATCH", { name: "Y" }), ctx("1"))],
  ["DELETE project", () => project.DELETE(req("DELETE"), ctx("1"))],
];

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  await resetDb();
  await testDb.module.create({ data: { key: WIRE_SHEETS_MODULE_KEY, displayName: "Tridium Niagara", sortOrder: 600 } });
});
afterEach(() => vi.restoreAllMocks());
afterAll(disconnectDb);

describe("access", () => {
  it("401 on every route with no session", async () => {
    authMock.mockResolvedValue(null as never);
    for (const [name, call] of EVERY_ROUTE) expect((await call()).status, name).toBe(401);
  });

  it("404 on every route without the grant, and nothing is written", async () => {
    await signIn(false);
    for (const [name, call] of EVERY_ROUTE) expect((await call()).status, name).toBe(404);
    expect(await testDb.wsProject.count()).toBe(0);
    expect(await testDb.auditEvent.count({ where: { action: { startsWith: "ws." } } })).toBe(0);
  });

  it("projects are shared: a second granted employee sees and changes the first one's", async () => {
    await signIn(true);
    const p = await newProject("Seton");
    await signIn(true);
    expect((await data<WsProjectSummary[]>(await projects.GET())).map((x) => x.id)).toEqual([p.id]);
    expect((await project.PATCH(req("PATCH", { name: "Seton HS" }), ctx(p.id))).status).toBe(200);
  });
});

describe("the list", () => {
  it("is every project, newest first, with who created it and its document counts", async () => {
    const me = await signIn(true);
    const first = await newProject("First", "24-001");
    const second = await newProject("Second");
    // A document from milestone 4's table, written directly: the counts read it.
    await testDb.wsDocument.create({
      data: {
        projectId: BigInt(first.id),
        kind: "wire_sheet",
        fileName: "EF2Logic.pdf",
        mimeType: "application/pdf",
        sizeBytes: 3,
        sha256: "a".repeat(64),
        content: Buffer.from("abc"),
        parseStatus: "parsed",
        parsed: {},
      },
    });

    const list = await data<WsProjectSummary[]>(await projects.GET());
    expect(list.map((p) => p.id)).toEqual([second.id, first.id]);
    expect(list[1]).toMatchObject({
      name: "First",
      jobNumber: "24-001",
      createdBy: `${me.firstName} ${me.lastName}`,
      sooCount: 0,
      wireSheetCount: 1,
    });
    expect(new Date(list[1]!.lastActivityAt).getTime()).toBeGreaterThanOrEqual(new Date(list[1]!.createdAt).getTime());
  });

  it("is empty, not an error, before anything exists", async () => {
    await signIn(true);
    expect(await data<WsProjectSummary[]>(await projects.GET())).toEqual([]);
  });
});

describe("writes", () => {
  it("trims, and stores a blank job number as none", async () => {
    await signIn(true);
    const p = await newProject("  Seton  ", "   ");
    expect(p).toMatchObject({ name: "Seton", jobNumber: null });
  });

  it("refuses a blank name and an unknown field, and writes nothing", async () => {
    await signIn(true);
    expect((await projects.POST(req("POST", { name: "   " }))).status).toBe(422);
    expect((await projects.POST(req("POST", { name: "X", colour: "red" }))).status).toBe(422);
    expect((await projects.POST(req("POST", "not json"))).status).toBe(422);
    expect(await testDb.wsProject.count()).toBe(0);
  });

  it("404s a project that does not exist, and a malformed id", async () => {
    await signIn(true);
    for (const id of ["999", "abc", "0", "-1"]) {
      expect((await project.GET(req("GET"), ctx(id))).status, id).toBe(404);
      expect((await project.PATCH(req("PATCH", { name: "Y" }), ctx(id))).status, id).toBe(404);
      expect((await project.DELETE(req("DELETE"), ctx(id))).status, id).toBe(404);
    }
  });

  it("an update that changes nothing writes no audit row", async () => {
    await signIn(true);
    const p = await newProject("Seton", "24-118");
    await project.PATCH(req("PATCH", { name: "Seton", jobNumber: "24-118" }), ctx(p.id));
    expect(await testDb.auditEvent.count({ where: { action: "ws.project_updated" } })).toBe(0);
  });
});

describe("history", () => {
  it("records each change as a sentence, newest first, and keeps it after the project is deleted", async () => {
    await signIn(true);
    const p = await newProject("Seton");
    await project.PATCH(req("PATCH", { name: "Seton High School", jobNumber: "24-118" }), ctx(p.id));
    await project.PATCH(req("PATCH", { jobNumber: null }), ctx(p.id));
    expect((await project.DELETE(req("DELETE"), ctx(p.id))).status).toBe(200);
    expect(await testDb.wsProject.count()).toBe(0);

    const sentences = (await getProjectHistory(p.id)).map((h) => h.sentence);
    expect(sentences).toHaveLength(4);
    expect(sentences[0]).toContain('deleted the Tridium Niagara project "Seton High School" and its documents');
    expect(sentences[1]).toContain('removed its job number on the Tridium Niagara project "Seton High School"');
    expect(sentences[2]).toContain('renamed it from "Seton" and set its job number to 24-118');
    expect(sentences[3]).toContain('created the Tridium Niagara project "Seton"');
  });

  it("does not mix projects", async () => {
    await signIn(true);
    const a = await newProject("A");
    await newProject("B");
    expect(await getProjectHistory(a.id)).toHaveLength(1);
  });
});
