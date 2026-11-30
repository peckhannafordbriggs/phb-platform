import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { extractDocument } from "@/lib/modules/knowledge-base/extract";
import { attachmentChunks, emailHeaderSection, htmlText, type KbEmail } from "@/lib/modules/knowledge-base/extract-email";
import { findSoffice, parseCsv } from "@/lib/modules/knowledge-base/extract-office";
import { classifyPath } from "@/lib/modules/knowledge-base/scope";
import { docxBytes, pdfBytes, writeDocx } from "./kb-fixtures";

/**
 * The file types added 2026-11-30 (csv, pptx, doc, msg, eml) and the cell-notes
 * fix for workbooks, on documents built at test time. A .doc needs LibreOffice:
 * that test runs where soffice is installed (the KB worker image, a developer
 * with it) and is skipped where it is not. No .msg is built here - nothing in
 * npm writes one - so .msg is the email path below with Outlook's reader in
 * front, proven on real files.
 */

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "zztest-kb-extract-more-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});
const file = (name: string) => path.join(dir, name);
const chunksOf = async (name: string, type: string) => {
  const result = await extractDocument(file(name), type);
  return result.empty ? [] : result.chunks;
};

describe("which types reach a reader", () => {
  it.each(["csv", "pptx", "doc", "msg", "eml"])("lets .%s through", (type) => {
    expect(classifyPath(`224070_X/12 - CORRESPONDENCE AND RFIS/224070_CORR_a.${type}`)).toMatchObject({
      include: true,
      fileType: type,
    });
  });
  it("still skips types with no reader", () => {
    expect(classifyPath("224070_X/11 - SUBMITTALS/bundle.zip")).toMatchObject({ include: false, reason: "unsupported_type" });
  });
});

describe("workbooks with cell notes", () => {
  it("reads a workbook whose cells carry notes (comments drawn in legacy VML)", async () => {
    // 75 change-order logs failed on 2026-11-16 with "Cannot read properties of
    // undefined (reading 'comments')": the VML was removed but the sheet still
    // pointed at it.
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("CO Log");
    sheet.addRow(["CO #", "Description", "Amount"]);
    sheet.addRow(["CO-12", "Relocate AHU-2 condensate drain", 4850]);
    sheet.getCell("C2").note = "Approved by owner 3/14, see RFI 88";
    await workbook.xlsx.writeFile(file("co-log.xlsx"));

    const chunks = await chunksOf("co-log.xlsx", "xlsx");
    expect(chunks[0]?.content).toContain("Description: Relocate AHU-2 condensate drain | Amount: 4850");
  });
});

describe("csv", () => {
  it("parses quotes, doubled quotes, newlines in quotes and a semicolon delimiter", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([["a", "b"], ["x, y", 'say "hi"'], ]);
    expect(parseCsv("﻿Tag;CFM\r\nAHU-1;12000")).toEqual([["Tag", "CFM"], ["AHU-1", "12000"]]);
    expect(parseCsv('note\n"two\nlines"')).toEqual([["note"], ["two\nlines"]]);
  });

  it("reads rows like a sheet, the first all-text row naming the columns, cited as cells", async () => {
    await writeFile(file("equip.csv"), "Tag,Description,CFM\nAHU-1,Lab supply unit,12000\nEF-2,Fume exhaust,4500\n");
    const chunks = await chunksOf("equip.csv", "csv");
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ sheet: "CSV", cellRange: "A1:C3" });
    expect(chunks[0]?.content).toContain("Tag: AHU-1 | Description: Lab supply unit | CFM: 12000");
  });
});

describe("pptx", () => {
  async function writePptx(name: string, slides: { file: string; title?: string; body: string[]; notes?: string }[], order: string[]) {
    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();
    const sp = (text: string, type?: string) =>
      `<p:sp><p:nvSpPr><p:nvPr>${type ? `<p:ph type="${type}"/>` : ""}</p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
    for (const s of slides) {
      zip.file(
        `ppt/slides/${s.file}`,
        `<p:sld><p:cSld><p:spTree>${s.title ? sp(s.title, "title") : ""}${s.body.map((b) => sp(b)).join("")}${sp("7", "sldNum")}</p:spTree></p:cSld></p:sld>`,
      );
      if (s.notes) {
        zip.file(`ppt/slides/_rels/${s.file}.rels`, `<Relationships><Relationship Id="rId2" Type="x/notesSlide" Target="../notesSlides/n-${s.file}"/></Relationships>`);
        zip.file(`ppt/notesSlides/n-${s.file}`, `<p:notes><p:cSld><p:spTree>${sp("slide image", "sldImg")}${sp(s.notes, "body")}</p:spTree></p:cSld></p:notes>`);
      }
    }
    zip.file(
      "ppt/_rels/presentation.xml.rels",
      `<Relationships>${order.map((f, i) => `<Relationship Id="rId${i + 10}" Type="x/slide" Target="slides/${f}"/>`).join("")}</Relationships>`,
    );
    zip.file("ppt/presentation.xml", `<p:presentation><p:sldIdLst>${order.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 10}"/>`).join("")}</p:sldIdLst></p:presentation>`);
    await writeFile(file(name), await zip.generateAsync({ type: "nodebuffer" }));
  }

  it("reads slides in the deck's order with their titles and speaker notes, not the slide numbers", async () => {
    await writePptx(
      "kickoff.pptx",
      [
        { file: "slide1.xml", title: "Schedule", body: ["Substantial completion May 2025"] },
        { file: "slide2.xml", title: "Project team & scope", body: ["Mechanical scope: AHU-1 to AHU-4"], notes: "Confirm the chiller lead time with the owner" },
      ],
      ["slide2.xml", "slide1.xml"],
    );
    const chunks = await chunksOf("kickoff.pptx", "pptx");
    expect(chunks.map((c) => c.section)).toEqual(["Slide 1: Project team & scope", "Slide 2: Schedule"]);
    expect(chunks[0]?.content).toContain("Mechanical scope: AHU-1 to AHU-4");
    expect(chunks[0]?.content).toContain("Notes: Confirm the chiller lead time with the owner");
    expect(chunks[0]?.content).not.toContain("slide image");
    expect(chunks.map((c) => c.content).join(" ")).not.toMatch(/\b7\b/); // slide number placeholder
  });
});

describe("doc (through LibreOffice)", () => {
  it.skipIf(!findSoffice())("converts a .doc to .docx and reads it by heading", async () => {
    await writeDocx(file("spec.docx"), [
      { heading: 1, text: "Section 23 31 13 - Ductwork" },
      { text: "Galvanized steel ductwork for supply air, sealed to SMACNA class A." },
    ]);
    // Make the .doc the way an old project file would be: Word 97 binary.
    const profile = await mkdtemp(path.join(tmpdir(), "zztest-soffice-"));
    execFileSync(findSoffice()!, [
      `-env:UserInstallation=${pathToFileURL(profile).href}`,
      "--headless",
      "--convert-to",
      "doc:MS Word 97",
      "--outdir",
      dir,
      file("spec.docx"),
    ]);
    await rm(profile, { recursive: true, force: true });
    expect(await readdir(dir)).toContain("spec.doc");

    const chunks = await chunksOf("spec.doc", "doc");
    expect(chunks[0]?.section).toBe("Section 23 31 13 - Ductwork");
    expect(chunks[0]?.content).toContain("sealed to SMACNA class A");
  }, 120_000);
});

describe("emails (.eml, and the path .msg shares)", () => {
  function eml(parts: { headers: string; body: string }[]): string {
    const b = "zzboundary";
    return [
      "From: Josh Vendor <josh@vendor.example>",
      "To: PM One <pm@phb1899.com>",
      "Cc: Estimator <est@phb1899.com>",
      "Subject: RE: [CCHMC RFI 229] Chiller pad elevation",
      "Date: Tue, 14 Jan 2025 10:12:00 -0500",
      "MIME-Version: 1.0",
      `Content-Type: multipart/mixed; boundary="${b}"`,
      "",
      ...parts.flatMap((p) => [`--${b}`, p.headers, "", p.body]),
      `--${b}--`,
      "",
    ].join("\r\n");
  }

  it("reads the headers and body as one section, and each readable attachment under its name", async () => {
    const pdf = pdfBytes(["Chiller CH-1 pad shall be raised 6 inches above finished floor.", "Page two of the response."]).toString("base64");
    const docx = docxBytes([{ heading: 1, text: "Response" }, { text: "The pad detail on M-501 governs." }]).toString("base64");
    await writeFile(
      file("rfi.eml"),
      eml([
        { headers: "Content-Type: text/plain; charset=utf-8", body: "See attached. The structural engineer confirmed the elevation." },
        { headers: 'Content-Type: application/pdf; name="RFI 229 Response.pdf"\r\nContent-Disposition: attachment; filename="RFI 229 Response.pdf"\r\nContent-Transfer-Encoding: base64', body: pdf },
        { headers: 'Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\nContent-Disposition: attachment; filename="Detail.docx"\r\nContent-Transfer-Encoding: base64', body: docx },
        { headers: 'Content-Type: image/png\r\nContent-Disposition: inline; filename="logo.png"\r\nContent-ID: <logo>\r\nContent-Transfer-Encoding: base64', body: "iVBORw0KGgo=" },
        { headers: 'Content-Type: message/rfc822\r\nContent-Disposition: attachment; filename="earlier.eml"', body: "Subject: earlier\r\n\r\nolder thread" },
      ]),
    );
    const chunks = await chunksOf("rfi.eml", "eml");

    expect(chunks[0]).toMatchObject({ section: "Email" });
    expect(chunks[0]?.content).toContain("Subject: RE: [CCHMC RFI 229] Chiller pad elevation");
    expect(chunks[0]?.content).toContain("From: Josh Vendor <josh@vendor.example>");
    expect(chunks[0]?.content).toContain("Cc: Estimator <est@phb1899.com>");
    expect(chunks[0]?.content).toContain("Date: 2025-01-14");
    expect(chunks[0]?.content).toContain("The structural engineer confirmed the elevation.");
    expect(chunks[0]?.content).toContain("Not read: earlier.eml (an attached email)");
    expect(chunks[0]?.content).not.toContain("logo.png");

    const pdfChunk = chunks.find((c) => c.section === "Attachment: RFI 229 Response.pdf");
    expect(pdfChunk).toMatchObject({ pageStart: 1 });
    expect(pdfChunk?.content).toContain("raised 6 inches");
    expect(chunks.find((c) => c.section === "Attachment: Detail.docx > Response")?.content).toContain("M-501 governs");
  });

  it("falls back to the HTML body when there is no plain text", async () => {
    await writeFile(
      file("html.eml"),
      eml([{ headers: "Content-Type: text/html; charset=utf-8", body: "<p>Pump P-3 is <b>approved</b> as noted.</p><table><tr><td>Tag</td><td>P-3</td></tr></table>" }]),
    );
    const chunks = await chunksOf("html.eml", "eml");
    expect(chunks[0]?.content).toContain("Pump P-3 is approved as noted.");
    expect(chunks[0]?.content).toContain("Tag | P-3");
  });

  it("never fails an email over an attachment it cannot read, and names it instead", async () => {
    const email: KbEmail = {
      subject: "Submittal",
      from: "a@b.example",
      to: [],
      cc: [],
      date: null,
      body: "body",
      attachments: [
        { fileName: "broken.pdf", bytes: new Uint8Array([1, 2, 3]) },
        { fileName: "photo.jpg", bytes: new Uint8Array([1]) },
      ],
    };
    const { chunks, unread } = await attachmentChunks(email, extractDocument);
    expect(chunks).toEqual([]);
    expect(unread).toHaveLength(1);
    expect(unread[0]).toMatch(/^broken\.pdf \(/);
    expect(emailHeaderSection(email, unread).text).toContain("Attachments: broken.pdf; photo.jpg");
  });

  it("turns an HTML body into text", () => {
    expect(htmlText("<style>p{}</style><p>One&nbsp;&amp; two</p><br>three").replace(/\s+/g, " ").trim()).toBe("One & two three");
  });
});
