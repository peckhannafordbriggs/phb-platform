import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";

// Only the session is mocked. The guard, the routes and the service are real.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { auth } from "@/auth";
import * as projects from "@/app/api/modules/wire-sheets/projects/route";
import * as documents from "@/app/api/modules/wire-sheets/projects/[id]/documents/route";
import * as document from "@/app/api/modules/wire-sheets/projects/[id]/documents/[docId]/route";
import * as file from "@/app/api/modules/wire-sheets/projects/[id]/documents/[docId]/file/route";
import { WIRE_SHEETS_MODULE_KEY } from "@/lib/modules/wire-sheets/constants";
import { getParsedDocument, sniffMimeType } from "@/lib/modules/wire-sheets/documents";
import { WIRE_SHEET_PARSER_VERSION } from "@/lib/modules/wire-sheets/wire-sheet";
import { getProjectHistory } from "@/lib/modules/wire-sheets/projects";
import type { WsDocumentSummary, WsProject, WsProjectSummary } from "@/lib/modules/wire-sheets/types";
import { createEmployee, disconnectDb, grantModule, resetDb, testDb } from "./db";
import { PNG_BYTES, textPdf, wireSheetFixture } from "./ws-fixtures";

/**
 * Tridium Niagara documents: upload, list, download, remove (milestone 4), and
 * reading at upload or again on request: wire sheets (milestone 5), SOOs (6).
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

const json = (method: string) => new Request("http://localhost/api", { method });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const docCtx = (id: string, docId: string) => ({ params: Promise.resolve({ id, docId }) });
const data = async <T>(res: Response) => ((await res.json()) as { data: T }).data;
const code = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

function form(fields: Record<string, string | { bytes: Uint8Array; name: string }>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.append(k, typeof v === "string" ? v : new File([Buffer.from(v.bytes)], v.name));
  return new Request("http://localhost/api", { method: "POST", body });
}
const ef2 = () => ({ bytes: wireSheetFixture("EF2Logic.pdf"), name: "EF2Logic.pdf" });

async function newProject(name = "Seton") {
  const res = await projects.POST(
    new Request("http://localhost/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) }),
  );
  return data<WsProject>(res);
}
async function upload(projectId: string, fields: Parameters<typeof form>[0]) {
  return documents.POST(form(fields), ctx(projectId));
}

const EVERY_ROUTE: [string, () => Promise<Response>][] = [
  ["GET documents", () => documents.GET(json("GET"), ctx("1"))],
  ["POST documents", () => upload("1", { kind: "wire_sheet", file: ef2() })],
  ["POST document (read again)", () => document.POST(json("POST"), docCtx("1", "1"))],
  ["DELETE document", () => document.DELETE(json("DELETE"), docCtx("1", "1"))],
  ["GET file", () => file.GET(json("GET"), docCtx("1", "1"))],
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
    expect(await testDb.wsDocument.count()).toBe(0);
  });
});

describe("upload", () => {
  it("stores a wire sheet byte for byte, reads it, and counts it on the project", async () => {
    const me = await signIn(true);
    const p = await newProject();
    const res = await upload(p.id, { kind: "wire_sheet", revision: " 9.30.26 ", file: ef2() });
    expect(res.status).toBe(201);
    const doc = await data<WsDocumentSummary>(res);
    expect(doc).toMatchObject({
      kind: "wire_sheet",
      fileName: "EF2Logic.pdf",
      mimeType: "application/pdf",
      revision: "9.30.26",
      parseStatus: "parsed",
      read: true,
      canReadAgain: false,
      digest: { kind: "wire_sheet", folderPath: "/Control Logic/EF-2", exportedOn: "30-Sep-2026", blocks: 12, wires: 13, links: 5, warnings: [] },
      uploadedBy: `${me.firstName} ${me.lastName}`,
    });

    const row = await testDb.wsDocument.findUniqueOrThrow({ where: { id: BigInt(doc.id) } });
    const bytes = wireSheetFixture("EF2Logic.pdf");
    expect(Buffer.from(row.content).equals(Buffer.from(bytes))).toBe(true);
    expect(row.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(row.parserVersion).toBe(WIRE_SHEET_PARSER_VERSION);

    const detail = await getParsedDocument(p.id, doc.id);
    expect(detail?.parsed?.kind === "wire_sheet" && detail.parsed.wires).toHaveLength(13);

    const listed = await data<WsProjectSummary[]>(await projects.GET());
    expect(listed[0]).toMatchObject({ wireSheetCount: 1, sooCount: 0 });
  });

  it("records the upload in History without the file's content", async () => {
    await signIn(true);
    const p = await newProject("Seton");
    const doc = await data<WsDocumentSummary>(await upload(p.id, { kind: "soo", revision: "9.2.25", file: { bytes: wireSheetFixture("EF1.pdf"), name: "M500.pdf" } }));
    const audit = await testDb.auditEvent.findFirstOrThrow({ where: { action: "ws.document_uploaded" } });
    expect(audit.metadata).toMatchObject({ projectId: p.id, documentId: doc.id, kind: "soo", fileName: "M500.pdf", revision: "9.2.25" });
    expect(JSON.stringify(audit.metadata).length).toBeLessThan(500);
    const [latest] = await getProjectHistory(p.id);
    expect(latest!.sentence).toContain('uploaded the SOO M500.pdf (rev 9.2.25) to the Tridium Niagara project "Seton"');
  });

  it("refuses the same file twice in a project, and allows it in another", async () => {
    await signIn(true);
    const a = await newProject("A");
    const b = await newProject("B");
    expect((await upload(a.id, { kind: "wire_sheet", file: ef2() })).status).toBe(201);
    const again = await upload(a.id, { kind: "wire_sheet", file: { ...ef2(), name: "renamed.pdf" } });
    expect(again.status).toBe(409);
    expect(await code(again)).toBe("duplicate_file");
    expect((await upload(b.id, { kind: "wire_sheet", file: ef2() })).status).toBe(201);
  });

  it("keeps a screenshot as read with nothing in it, rather than pretending to read it", async () => {
    await signIn(true);
    const p = await newProject();
    const doc = await data<WsDocumentSummary>(await upload(p.id, { kind: "wire_sheet", file: { bytes: PNG_BYTES, name: "sheet.png" } }));
    expect(doc).toMatchObject({ mimeType: "image/png", parseStatus: "unparsed", read: true, canReadAgain: false, digest: null });
  });

  it("reads an SOO for its text", async () => {
    await signIn(true);
    const p = await newProject();
    const bytes = textPdf(["EXHAUST FAN EF-2", "THE FAN SHALL RUN ANYTIME THE ZONE TEMPERATURE EXCEEDS ITS COOLING SETPOINT."]);
    const doc = await data<WsDocumentSummary>(await upload(p.id, { kind: "soo", file: { bytes, name: "M500.pdf" } }));
    expect(doc).toMatchObject({ kind: "soo", parseStatus: "parsed", read: true, canReadAgain: false, digest: { kind: "soo", pages: 1, paragraphs: 1 } });
    const detail = await getParsedDocument(p.id, doc.id);
    expect(detail?.parsed?.kind === "soo" && detail.parsed.paragraphs[0]!.text).toContain("THE FAN SHALL RUN");
  });

  it("an SOO with no text is a scan: stored, nothing to read", async () => {
    await signIn(true);
    const p = await newProject();
    const doc = await data<WsDocumentSummary>(await upload(p.id, { kind: "soo", file: { bytes: textPdf([]), name: "scan.pdf" } }));
    expect(doc).toMatchObject({ parseStatus: "unparsed", read: true, digest: null });
  });

  it("stores a broken PDF as failed, with the reason", async () => {
    await signIn(true);
    const p = await newProject();
    const broken = new TextEncoder().encode("%PDF-1.4\nthis is not really a pdf");
    const doc = await data<WsDocumentSummary>(await upload(p.id, { kind: "wire_sheet", file: { bytes: broken, name: "broken.pdf" } }));
    expect(doc).toMatchObject({ parseStatus: "failed", read: true, digest: null });
    expect(doc.parseError).toMatch(/could not be read as a PDF/);
  });

  it("refuses what is not a PDF or PNG, whatever it is called", async () => {
    await signIn(true);
    const p = await newProject();
    const res = await upload(p.id, { kind: "soo", file: { bytes: new TextEncoder().encode("<html></html>"), name: "M500.pdf" } });
    expect(res.status).toBe(415);
    expect(await testDb.wsDocument.count()).toBe(0);
  });

  it("refuses a missing kind, an unknown kind, an unknown field, an empty file and two files", async () => {
    await signIn(true);
    const p = await newProject();
    expect((await upload(p.id, { file: ef2() })).status).toBe(422);
    expect((await upload(p.id, { kind: "bog", file: ef2() })).status).toBe(422);
    expect((await upload(p.id, { kind: "wire_sheet", owner: "x", file: ef2() })).status).toBe(422);
    expect((await upload(p.id, { kind: "wire_sheet", file: { bytes: new Uint8Array(), name: "empty.pdf" } })).status).toBe(422);
    const two = new FormData();
    two.append("kind", "wire_sheet");
    two.append("file", new File([Buffer.from(ef2().bytes)], "a.pdf"));
    two.append("file", new File([Buffer.from(wireSheetFixture("EF1.pdf"))], "b.pdf"));
    expect((await documents.POST(new Request("http://localhost/api", { method: "POST", body: two }), ctx(p.id))).status).toBe(422);
    expect(await testDb.wsDocument.count()).toBe(0);
  });

  it("refuses a file over 25 MB before storing anything", async () => {
    await signIn(true);
    const p = await newProject();
    const big = new Uint8Array(25 * 1024 * 1024 + 1);
    big.set(new TextEncoder().encode("%PDF-1.4"));
    const res = await upload(p.id, { kind: "wire_sheet", file: { bytes: big, name: "big.pdf" } });
    expect(res.status).toBe(413);
    expect(await testDb.wsDocument.count()).toBe(0);
  });

  it("404s an upload to a project that does not exist", async () => {
    await signIn(true);
    expect((await upload("999", { kind: "wire_sheet", file: ef2() })).status).toBe(404);
  });
});

describe("list, download and remove", () => {
  it("lists SOOs before wire sheets", async () => {
    await signIn(true);
    const p = await newProject();
    await upload(p.id, { kind: "wire_sheet", file: ef2() });
    await upload(p.id, { kind: "soo", file: { bytes: wireSheetFixture("EF1.pdf"), name: "M500.pdf" } });
    const list = await data<WsDocumentSummary[]>(await documents.GET(json("GET"), ctx(p.id)));
    expect(list.map((d) => d.kind)).toEqual(["soo", "wire_sheet"]);
  });

  it("serves the original as an attachment, and only through its own project", async () => {
    await signIn(true);
    const p = await newProject("A");
    const other = await newProject("B");
    const bytes = wireSheetFixture("UH1Logic.pdf");
    const doc = await data<WsDocumentSummary>(await upload(p.id, { kind: "wire_sheet", file: { bytes, name: "UH-1 Logic.pdf" } }));

    const res = await file.GET(json("GET"), docCtx(p.id, doc.id));
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(bytes))).toBe(true);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="UH-1 Logic.pdf"/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");

    expect((await file.GET(json("GET"), docCtx(other.id, doc.id))).status).toBe(404);
    expect((await document.DELETE(json("DELETE"), docCtx(other.id, doc.id))).status).toBe(404);
  });

  it("removes a document and says so in History", async () => {
    await signIn(true);
    const p = await newProject("Seton");
    const doc = await data<WsDocumentSummary>(await upload(p.id, { kind: "wire_sheet", file: ef2() }));
    expect((await document.DELETE(json("DELETE"), docCtx(p.id, doc.id))).status).toBe(200);
    expect(await testDb.wsDocument.count()).toBe(0);
    const [latest] = await getProjectHistory(p.id);
    expect(latest!.sentence).toContain('removed the wire sheet EF2Logic.pdf from the Tridium Niagara project "Seton"');
  });
});

describe("read again", () => {
  it("reads a file stored before reading existed, and says so in History", async () => {
    await signIn(true);
    const p = await newProject("Seton");
    const doc = await data<WsDocumentSummary>(await upload(p.id, { kind: "wire_sheet", file: ef2() }));
    // As milestone 4 stored it: unparsed, no parser version.
    await testDb.wsDocument.update({ where: { id: BigInt(doc.id) }, data: { parseStatus: "unparsed", parsed: { kind: "wire_sheet" }, parserVersion: null } });
    const before = (await data<WsDocumentSummary[]>(await documents.GET(json("GET"), ctx(p.id))))[0]!;
    expect(before).toMatchObject({ read: false, canReadAgain: true, digest: null });

    const res = await document.POST(json("POST"), docCtx(p.id, doc.id));
    expect(res.status).toBe(200);
    expect(await data<WsDocumentSummary>(res)).toMatchObject({ parseStatus: "parsed", read: true, canReadAgain: false, digest: { wires: 13 } });
    const [latest] = await getProjectHistory(p.id);
    expect(latest!.sentence).toContain('read the wire sheet EF2Logic.pdf again on the Tridium Niagara project "Seton" (parsed)');
  });

  it("reads an SOO uploaded before SOOs were read", async () => {
    await signIn(true);
    const p = await newProject();
    const doc = await data<WsDocumentSummary>(await upload(p.id, { kind: "soo", file: { bytes: textPdf(["EXHAUST FAN EF-2"]), name: "M500.pdf" } }));
    await testDb.wsDocument.update({ where: { id: BigInt(doc.id) }, data: { parseStatus: "unparsed", parsed: { kind: "soo" }, parserVersion: null } });
    const res = await document.POST(json("POST"), docCtx(p.id, doc.id));
    expect(await data<WsDocumentSummary>(res)).toMatchObject({ parseStatus: "parsed", read: true, digest: { kind: "soo", paragraphs: 1 } });
  });

  it("404s a document from another project", async () => {
    await signIn(true);
    const p = await newProject("A");
    const other = await newProject("B");
    const doc = await data<WsDocumentSummary>(await upload(p.id, { kind: "wire_sheet", file: ef2() }));
    expect((await document.POST(json("POST"), docCtx(other.id, doc.id))).status).toBe(404);
  });
});

describe("file type", () => {
  it("is decided by the first bytes, not the name", () => {
    expect(sniffMimeType(wireSheetFixture("EF1.pdf"))).toBe("application/pdf");
    expect(sniffMimeType(PNG_BYTES)).toBe("image/png");
    expect(sniffMimeType(new TextEncoder().encode("<html>not a pdf</html>"))).toBeNull();
  });
});
