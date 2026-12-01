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
import { AnalysisView, DocumentDetail, DocumentList, ProjectList } from "@/app/(modules)/wire-sheets/shell";
import { AnalyzeForm } from "@/app/(modules)/wire-sheets/ui";
import type { WsAnalysis, WsDocumentSummary, WsProjectSummary } from "@/lib/modules/wire-sheets/types";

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
    digest: { kind: "wire_sheet", folderPath: "/Control Logic/EF-2", exportedOn: "30-Sep-2026", blocks: 12, wires: 13, links: 5, warnings: [], checks: 3 },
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
    expect(html).toContain("/Control Logic/EF-2 · 12 blocks · 13 wires · 5 links · 3 to check");
    expect(html).toContain('href="/wire-sheets/7/documents?doc=3"');
    // An unread file has nothing to open.
    expect(html).not.toContain("documents?doc=2");
    expect(html).not.toContain("Read again");
    expect(html).toContain("rev 9.30.26");
    expect(html).toContain("PDF · 9 KB · Former employee");
    expect(html).toContain('href="/api/modules/wire-sheets/projects/7/documents/3/file"');
  });
});

describe("a wire sheet's checks", () => {
  const SHEET: WsDocumentSummary = {
    id: "3",
    kind: "wire_sheet",
    fileName: "EF2Logic.pdf",
    mimeType: "application/pdf",
    sizeBytes: 9257,
    revision: null,
    parseStatus: "parsed",
    parseError: null,
    read: true,
    canReadAgain: false,
    digest: { kind: "wire_sheet", folderPath: "/Control Logic/EF-2", exportedOn: null, blocks: 2, wires: 1, links: 0, warnings: [], checks: 1 },
    uploadedBy: null,
    uploadedAt: "2026-11-02T16:00:00.000Z",
  };
  const parsed = {
    kind: "wire_sheet" as const,
    parserVersion: 2,
    folderPath: "/Control Logic/EF-2",
    folderSlot: null,
    exportedOn: null,
    blocks: [
      { name: "EF-2 SS", type: "Boolean Writable", slots: ["Out", "In10"] },
      { name: "And1", type: "And", slots: ["Out", "In A", "In B"] },
    ],
    wires: [{ id: "W1", from: { block: "EF-2 SS", slot: "Out" }, to: { block: "And1", slot: "In A" }, drawn: "line" as const }],
    links: [],
    labels: [],
    unresolvedWireEnds: 0,
    unlabelledStubs: 0,
    warnings: [],
  };

  it("lists what the checks found, open, on the sheet's detail", () => {
    const html = renderToStaticMarkup(createElement(DocumentDetail, { projectId: "7", summary: SHEET, parsed }));
    expect(html).toContain("Checks (1)");
    expect(html).toContain("Output goes nowhere");
    expect(html).toContain("And1 (And): its result drives nothing on this sheet and no link.");
  });

  it("asks for a sheet read by an older reader to be read again, and checks nothing", () => {
    const stale = { ...SHEET, canReadAgain: true, digest: { ...SHEET.digest!, checks: null } as WsDocumentSummary["digest"] };
    const html = renderToStaticMarkup(createElement(DocumentDetail, { projectId: "7", summary: stale, parsed }));
    expect(html).toContain("Read this sheet again to run the checks");
    expect(html).not.toContain("Checks (");
    expect(renderToStaticMarkup(createElement(DocumentList, { projectId: "7", documents: [stale] }))).toContain("· read again to check");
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

describe("an SOO", () => {
  const SOO: WsDocumentSummary = {
    id: "5",
    kind: "soo",
    fileName: "M500.pdf",
    mimeType: "application/pdf",
    sizeBytes: 470803,
    revision: "9.2.25",
    parseStatus: "parsed",
    parseError: null,
    read: true,
    canReadAgain: false,
    digest: { kind: "soo", pages: 1, paragraphs: 318 },
    uploadedBy: "Dana Whitfield",
    uploadedAt: "2026-11-02T16:00:00.000Z",
  };

  it("says how much text was read and links its detail", () => {
    const html = renderToStaticMarkup(createElement(DocumentList, { projectId: "7", documents: [SOO] }));
    expect(html).toContain("1 page · 318 paragraphs");
    expect(html).toContain('href="/wire-sheets/7/documents?doc=5"');
  });

  it("shows each paragraph under the id a requirement will quote it by", () => {
    const html = renderToStaticMarkup(
      createElement(DocumentDetail, {
        projectId: "7",
        summary: { ...SOO, digest: { kind: "soo", pages: 1, paragraphs: 1 } },
        parsed: {
          kind: "soo",
          parserVersion: 1,
          pages: 1,
          characters: 60,
          paragraphs: [{ id: "P46", page: 1, x: 446, y: 758, text: "CONTINUOUS OPERATION: THE UNIT SHALL MAINTAIN A COOLING\nSETPOINT OF 104°F (ADJ.)." }],
        },
      }),
    );
    expect(html).toContain("P46");
    expect(html).toContain("SETPOINT OF 104°F (ADJ.).");
    expect(html).toContain("Page 1, 446 from the left, 758 from the top");
  });
});

describe("analyze", () => {
  const RUN: WsAnalysis = {
    id: "9",
    equipment: "EF-2",
    soo: { id: "5", fileName: "M500.pdf", revision: "9.2.25" },
    wireSheets: [{ id: "3", fileName: "EF2Logic.pdf" }, { id: "4", fileName: null }],
    status: "extracted",
    overallResult: null,
    model: "claude-opus-5-5",
    error: null,
    createdBy: "Dana Whitfield",
    createdAt: "2026-11-02T17:00:00.000Z",
    finishedAt: "2026-11-02T17:00:40.000Z",
    requirements: [
      {
        ordinal: 1,
        category: "failure_position",
        text: "The damper fails open.",
        paragraphId: "P49",
        quote: "THE DAMPER POSITION OF FAILURE SHALL BE OPEN",
        result: null,
        severity: null,
        reasoning: null,
        citations: [],
        evidenceNeeded: null,
        checkerNote: null,
      },
    ],
    rejected: [{ text: "Alarm on high temperature.", paragraphId: "P48", quote: "HIGH TEMP ALARM", reason: "The quote is not in P48." }],
  };

  it("shows each requirement with the SOO words it came from, the refused answers, the scope and earlier runs", () => {
    const html = renderToStaticMarkup(createElement(AnalysisView, { projectId: "7", analysis: RUN, earlier: [{ ...RUN, id: "8", equipment: "EF-1" }] }));
    expect(html).toContain("Requirements found, not compared");
    expect(html).toContain("Compare with wire sheets");
    expect(html).toContain("1 requirement");
    expect(html).toContain("failure position");
    expect(html).toContain("The damper fails open.");
    expect(html).toContain("P49");
    expect(html).toContain("THE DAMPER POSITION OF FAILURE SHALL BE OPEN");
    expect(html).toContain("1 answer left out: the quote could not be found in the SOO");
    expect(html).toContain("M500.pdf rev 9.2.25 · S1 EF2Logic.pdf, S2 a removed sheet");
    expect(html).toContain('href="/wire-sheets/7?analysis=8"');
  });

  it("says why a run did not finish, and that a stalled run should be run again", () => {
    const failed = renderToStaticMarkup(
      createElement(AnalysisView, { projectId: "7", analysis: { ...RUN, status: "failed", error: "The SOO does not mention AHU-9.", requirements: [], rejected: [] }, earlier: [] }),
    );
    expect(failed).toContain("Did not finish");
    expect(failed).toContain("The SOO does not mention AHU-9.");
    expect(failed).not.toContain("<table");
    const stalled = renderToStaticMarkup(createElement(AnalysisView, { projectId: "7", analysis: { ...RUN, status: "stalled", requirements: [], rejected: [] }, earlier: [] }));
    expect(stalled).toContain("Run it again.");
  });

  it("once compared: the overall result, problems first, each with its evidence", () => {
    const base = RUN.requirements[0]!;
    const html = renderToStaticMarkup(
      createElement(AnalysisView, {
        projectId: "7",
        earlier: [],
        analysis: {
          ...RUN,
          status: "done",
          overallResult: "fail",
          rejected: [],
          requirements: [
            { ...base, ordinal: 1, text: "Run when hot.", result: "supported", reasoning: "Tstat drives EF-2 SS.", citations: [{ sheet: "S1", ref: "W1", label: "W1: Tstat.Out to EF-2 SS.In10" }] },
            {
              ...base,
              ordinal: 2,
              text: "Damper closes when off.",
              result: "potential_mismatch",
              severity: "high",
              reasoning: "The damper output follows the status, not the command.",
              citations: [{ sheet: "S1", ref: "W9", label: "W9: EF-2 Status.Out to Damper.In10" }],
              checkerNote: "Dropped a citation not on the sheet: S1:W77.",
            },
            { ...base, ordinal: 3, text: "High temp alarm.", result: "insufficient_evidence", severity: "medium", reasoning: "No alarm logic on the sheet.", evidenceNeeded: "An alarm extension on EF-2 Temp." },
          ],
        },
      }),
    );
    expect(html).toContain(">Fail<");
    expect(html).toContain("At least one requirement departs from what the wire sheets show.");
    expect(html).toContain("not a test of the running system");
    expect(html).toContain("1 potential mismatch · 1 insufficient evidence · 1 supported");
    // Problems first.
    expect(html.indexOf("Damper closes when off.")).toBeLessThan(html.indexOf("High temp alarm."));
    expect(html.indexOf("High temp alarm.")).toBeLessThan(html.indexOf("Run when hot."));
    expect(html).toContain("W1: Tstat.Out to EF-2 SS.In10");
    expect(html).toContain("Needed: An alarm extension on EF-2 Temp.");
    expect(html).toContain("Dropped a citation not on the sheet: S1:W77.");
    expect(html).toContain("Compare again");
  });

  it("the form offers each sheet's folder as an equipment name and lists every sheet", () => {
    const html = renderToStaticMarkup(
      createElement(AnalyzeForm, {
        projectId: "7",
        soos: [{ id: "5", label: "M500.pdf rev 9.2.25" }],
        sheets: [
          { id: "3", label: "EF2Logic.pdf", folder: "/Control Logic/EF-2" },
          { id: "4", label: "sheet.png", folder: null },
        ],
      }),
    );
    expect(html).toContain('<option value="EF-2">');
    expect(html).toContain("M500.pdf rev 9.2.25");
    expect(html).toContain("EF2Logic.pdf");
    expect(html).toContain("sheet.png");
  });
});
