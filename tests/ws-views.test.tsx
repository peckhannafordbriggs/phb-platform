import { describe, expect, it, vi } from "vitest";

/**
 * The Tridium Niagara home list as it renders. next/navigation is stubbed for
 * the client pieces, and the session because ./shell.tsx also holds the grant
 * check. Nothing else is mocked.
 */
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/wire-sheets",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound: vi.fn(),
}));

import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DocumentList, ProjectList } from "@/app/(modules)/wire-sheets/shell";
import type { WsDocumentSummary, WsProjectSummary } from "@/lib/modules/wire-sheets/types";

const ROW: WsProjectSummary = {
  id: "7",
  name: "Seton High School",
  jobNumber: "24-118",
  createdBy: "Dana Whitfield",
  createdAt: "2026-10-30T16:00:00.000Z",
  sooCount: 1,
  wireSheetCount: 7,
  lastActivityAt: "2026-10-30T17:05:00.000Z",
};

describe("the client/server boundary", () => {
  it("ui.tsx exports components only", () => {
    // A constant exported from a "use client" file reaches a server component
    // as a stub function. BASE did, on 2026-11-02, and every project link
    // became "/wire-sheets/1/function() { throw ... }" - a 404 for every tab.
    // Vitest does not apply the boundary, so this is checked on the source.
    const source = readFileSync("app/(modules)/wire-sheets/ui.tsx", "utf8");
    expect(source).toMatch(/^"use client";/);
    const exported = [...source.matchAll(/^export (?:async )?(\w+) (\w+)/gm)].map((m) => `${m[1]} ${m[2]}`);
    expect(exported.length).toBeGreaterThan(0);
    // Types are erased before the boundary exists, so they are allowed.
    for (const e of exported) expect(e, e).toMatch(/^(function [A-Z]|type )/);
  });
});

describe("project list", () => {
  it("says there are no projects rather than showing an empty table", () => {
    const html = renderToStaticMarkup(createElement(ProjectList, { projects: [] }));
    expect(html).toContain("No projects yet");
    expect(html).not.toContain("<table");
  });

  it("links each project to its Analyze tab and shows its facts", () => {
    const html = renderToStaticMarkup(
      createElement(ProjectList, { projects: [ROW, { ...ROW, id: "8", name: "Old job", jobNumber: null, createdBy: null }] }),
    );
    expect(html).toContain("Projects (2)");
    expect(html).toContain('href="/wire-sheets/7"');
    expect(html).toContain("Seton High School");
    expect(html).toContain("24-118");
    expect(html).toContain("Dana Whitfield");
    // A project whose creator's account is gone still reads as a sentence, not a blank.
    expect(html).toContain("Former employee");
    // New York time: 17:05Z on 30 October is 1:05 PM there.
    expect(html).toContain("1:05 PM");
  });
});

describe("document list", () => {
  const DOC: WsDocumentSummary = {
    id: "3",
    kind: "wire_sheet",
    fileName: "EF2Logic.pdf",
    mimeType: "application/pdf",
    sizeBytes: 9257,
    revision: "9.30.26",
    parseStatus: "parsed",
    parseError: null,
    read: true,
    canReadAgain: false,
    digest: { kind: "wire_sheet", folderPath: "/Control Logic/EF-2", exportedOn: "30-Sep-2026", blocks: 12, wires: 13, links: 5, warnings: [] },
    uploadedBy: null,
    uploadedAt: "2026-11-02T16:00:00.000Z",
  };

  it("says nothing is uploaded rather than showing empty groups", () => {
    const html = renderToStaticMarkup(createElement(DocumentList, { projectId: "7", documents: [] }));
    expect(html).toContain("Nothing uploaded yet");
    expect(html).not.toContain("Wire sheets (");
  });

  it("groups by kind, says what was read, and links the detail and the download", () => {
    const unread = { ...DOC, id: "2", kind: "soo" as const, fileName: "M500.pdf", revision: null, parseStatus: "unparsed" as const, read: false, digest: null };
    const html = renderToStaticMarkup(createElement(DocumentList, { projectId: "7", documents: [unread, DOC] }));
    expect(html.indexOf("Sequences of operations (1)")).toBeLessThan(html.indexOf("Wire sheets (1)"));
    expect(html).toContain("Not read yet");
    expect(html).toContain(">Read<");
    expect(html).toContain("/Control Logic/EF-2 · 12 blocks · 13 wires · 5 links");
    expect(html).toContain('href="/wire-sheets/7/documents?doc=3"');
    // An unread file has nothing to open.
    expect(html).not.toContain("documents?doc=2");
    expect(html).not.toContain("Read again");
    expect(html).toContain("rev 9.30.26");
    expect(html).toContain("PDF · 9 KB · Former employee");
    expect(html).toContain('href="/api/modules/wire-sheets/projects/7/documents/3/file"');
  });
});

describe("read again and failures", () => {
  it("offers Read again only where a newer reader exists, and shows why a file failed", () => {
    const base = {
      id: "3",
      kind: "wire_sheet" as const,
      fileName: "x.pdf",
      mimeType: "application/pdf" as const,
      sizeBytes: 100,
      revision: null,
      uploadedBy: null,
      uploadedAt: "2026-11-02T16:00:00.000Z",
    };
    const html = renderToStaticMarkup(
      createElement(DocumentList, {
        projectId: "7",
        documents: [
          { ...base, parseStatus: "unparsed", parseError: null, read: false, canReadAgain: true, digest: null },
          { ...base, id: "4", parseStatus: "failed", parseError: "The file could not be read as a PDF: Invalid PDF structure.", read: true, canReadAgain: false, digest: null },
        ],
      }),
    );
    expect(html.match(/Read again/g)).toHaveLength(1);
    expect(html).toContain("Could not be read");
    expect(html).toContain("Invalid PDF structure");
  });
});
