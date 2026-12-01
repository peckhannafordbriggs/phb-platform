import { describe, expect, it } from "vitest";
import { sanitizeEmailHtml } from "@/lib/modules/change-orders/mail/sanitize";
import {
  MAX_STYLESHEET_CHARS,
  readMessageStylesheet,
} from "@/lib/modules/change-orders/mail/message-styles";

/**
 * A thread should read in the pane the way it reads in Outlook (2026-12-01).
 *
 * Every fixture here is SYNTHETIC - written in the shapes Outlook for Windows,
 * Outlook on the web and Power Automate produce, as measured on 135 HTML
 * messages in the change-order mailbox - and none is a real message: a
 * committed fixture of real mail is persistence (CLAUDE.md prohibition 8).
 *
 * Two halves, both required. What Outlook draws survives: the divider above a
 * quoted header, the header's bold labels and font, paragraph spacing from the
 * message's own stylesheet, table colours, indents. And everything active is
 * still refused, including when it arrives through the newly honoured paths -
 * a stylesheet rule, a font tag, a border, a background.
 */

const clean = (html: string) => sanitizeEmailHtml(html).html;

/** The style attribute of the first element matching `tag`. */
function styleOf(html: string, tag: string): string {
  const match = new RegExp(`<${tag}\\b[^>]*\\sstyle="([^"]*)"`, "i").exec(html);
  return match?.[1] ?? "";
}

const OUTLOOK_WINDOWS_REPLY_HEADER =
  '<div style="border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0in 0in 0in">' +
  '<p class="MsoNormal"><b><span style="font-size:11.0pt;font-family:&quot;Calibri&quot;,sans-serif">From:</span></b>' +
  '<span style="font-size:11.0pt;font-family:&quot;Calibri&quot;,sans-serif"> A Sender &lt;a@example.invalid&gt;<br>' +
  "<b>Sent:</b> Thursday, October 1, 2026 9:00 AM<br><b>Subject:</b> RE: Test</span></p></div>";

const OUTLOOK_WEB_REPLY_HEADER =
  '<hr style="display:inline-block;width:98%" tabindex="-1">' +
  '<div id="divRplyFwdMsg" dir="ltr"><font face="Calibri, sans-serif" style="font-size:11pt" color="#000000">' +
  "<b>From:</b> A Sender &lt;a@example.invalid&gt;<br><b>Sent:</b> Thursday, October 1, 2026 9:00 AM</font></div>";

describe("the divider and header block above a quoted message", () => {
  it("keeps Outlook for Windows' divider, written style-colour-width, and its padding", () => {
    const out = clean(OUTLOOK_WINDOWS_REPLY_HEADER);
    const style = styleOf(out, "div");

    expect(style).toContain("border-top:solid #E1E1E1 1.0pt");
    expect(style).toContain("border:none");
    expect(style).toContain("padding:3.0pt 0in 0in 0in");
    expect(out).toContain("<b>");
    expect(styleOf(out, "span")).toContain("font-family:&quot;Calibri&quot;,sans-serif");
  });

  it("accepts a border's three parts in any order, and the per-side longhands", () => {
    for (const value of ["solid #E1E1E1 1.0pt", "1px solid #ccc", "#ccc 1px solid", "solid windowtext 1.0pt", "solid 10px #6c757d", "medium dashed red", "none", "0"]) {
      expect(styleOf(clean(`<div style="border-left:${value}">x</div>`), "div"), value).toContain(`border-left:${value}`);
    }
    const longhands = clean('<td style="border-bottom-color:#999999;border-bottom-width:1px;border-bottom-style:solid">x</td>');
    expect(longhands).toContain("border-bottom-color:#999999");
    expect(longhands).toContain("border-bottom-width:1px");
    expect(longhands).toContain("border-bottom-style:solid");
  });

  it("keeps Outlook on the web's rule and the font tag around its header", () => {
    const out = clean(OUTLOOK_WEB_REPLY_HEADER);

    expect(out).toMatch(/<hr style="display:inline-block;width:98%" \/?>/);
    expect(out).toContain('<font face="Calibri, sans-serif" style="font-size:11pt" color="#000000">');
    expect(out).not.toContain("tabindex");
    expect(out).not.toContain("divRplyFwdMsg");
  });

  it("keeps !important where the sender wrote it", () => {
    expect(clean('<div style="border-left:solid 10px #ffc107 !important">x</div>')).toContain(
      "border-left:solid 10px #ffc107 !important",
    );
  });
});

describe("Outlook's spellings of a length", () => {
  it("keeps a leading dot and up to four decimals", () => {
    const out = clean('<p style="margin-left:.5in;margin-bottom:.0001pt;text-indent:-.25in;font-size:14.6667px;padding:.05in .05in .05in .05in;width:.9166in">x</p>');
    for (const kept of ["margin-left:.5in", "margin-bottom:.0001pt", "text-indent:-.25in", "font-size:14.6667px", "padding:.05in .05in .05in .05in", "width:.9166in"]) {
      expect(out, kept).toContain(kept);
    }
  });

  it("keeps the CSS-wide keywords, which name no value of their own", () => {
    const out = clean('<span style="line-height:initial;color:inherit;font-size:unset">x</span>');
    expect(out).toContain("line-height:initial");
    expect(out).toContain("color:inherit");
    expect(out).toContain("font-size:unset");
  });
});

describe("tables and their colours", () => {
  it("keeps a header row's colour as the background shorthand, and the presentational attributes", () => {
    const out = clean(
      '<table class="MsoNormalTable" border="1" cellpadding="0" bgcolor="#FFFFFF"><tr height="20">' +
        '<td width="638" valign="top" bgcolor="#D9D9D9" style="background:#D9D9D9;padding:0in 5.4pt 0in 5.4pt">x</td></tr></table>',
    );
    expect(out).toContain("background:#D9D9D9");
    expect(out).toContain('bgcolor="#D9D9D9"');
    expect(out).toContain('width="638"');
    expect(out).toContain('valign="top"');
    expect(out).toContain('height="20"');
  });

  it("checks each presentational attribute by value and drops a bad one", () => {
    const out = clean(
      '<table bgcolor="url(https://evil.example/t.png)"><tr><td width="javascript:alert(1)" height="100%" align="evil" valign="top">x</td></tr></table>' +
        '<font face="x;}body{background:url(https://evil.example/t)" color="expression(alert(1))" size="99">y</font>',
    );
    expect(out).not.toContain("evil.example");
    expect(out).not.toContain("expression");
    expect(out).not.toContain("javascript");
    expect(out).not.toMatch(/align="evil"/);
    expect(out).not.toMatch(/size="99"/);
    expect(out).toContain('height="100%"');
    expect(out).toContain('valign="top"');
  });
});

describe("the message's own stylesheet, applied as inline style", () => {
  const head = (css: string) => `<html><head><style><!--\n${css}\n--></style></head><body>`;

  it("gives Outlook's MsoNormal paragraphs their zero margins and font, and drops the class", () => {
    const out = clean(
      head('p.MsoNormal, li.MsoNormal, div.MsoNormal {margin:0in; font-size:11.0pt; font-family:"Calibri",sans-serif;}') +
        '<p class="MsoNormal">One line</p><p class="MsoNormal">Next line</p></body></html>',
    );
    expect(styleOf(out, "p")).toBe("margin:0in;font-size:11.0pt;font-family:&quot;Calibri&quot;,sans-serif");
    expect(out).not.toContain("class=");
    expect(out).not.toContain("MsoNormal");
  });

  it("applies Outlook on the web's bare `P {margin:0}` to every paragraph", () => {
    const out = clean(head("P {margin-top:0;margin-bottom:0;}") + "<p>a</p><p>b</p>");
    expect(out).toBe('<p style="margin-top:0;margin-bottom:0">a</p><p style="margin-top:0;margin-bottom:0">b</p>');
  });

  it("puts the sender's inline style after the sheet's, so inline wins as it does in CSS", () => {
    const out = clean(head("p.MsoNormal {margin:0in}") + '<p class="MsoNormal" style="margin-bottom:12.0pt">x</p>');
    expect(styleOf(out, "p")).toBe("margin:0in;margin-bottom:12.0pt");
  });

  it("orders tag, then class, then tag.class, whatever the order in the sheet", () => {
    const sheet = readMessageStylesheet(head("p.k {color:blue} .k {color:green} p {color:red}"));
    expect(sheet.stylesFor("p", "k")).toBe("color:red; color:green; color:blue");
    // Quirks-mode class matching, as Outlook's HTML renders.
    expect(sheet.stylesFor("p", "K")).toBe("color:red; color:green; color:blue");
    expect(sheet.stylesFor("div", "k")).toBe("color:green");
  });

  it("treats a:link as a rule for anchors", () => {
    const out = clean(head("a:link, span.MsoHyperlink {color:#0563C1; text-decoration:underline}") + '<a href="https://example.invalid">x</a>');
    expect(styleOf(out, "a")).toBe("color:#0563C1;text-decoration:underline");
  });

  it("ignores every selector that is not a tag, a class or both", () => {
    const sheet = readMessageStylesheet(
      head(
        "table.body .columns {color:red} p > span {color:red} #id {color:red} [x] {color:red} * {color:red} " +
          "a:hover {color:red} p:first-child {color:red} body {color:red} html {color:red} p span {color:red}",
      ),
    );
    expect(sheet.ruleCount).toBe(0);
    expect(clean(head("body {background:#000}") + "<p>x</p>")).toBe("<p>x</p>");
  });

  it("skips at-rules whole, nested blocks included", () => {
    const sheet = readMessageStylesheet(
      head(
        '@font-face {font-family:"X"; src:url(https://evil.example/f.woff)} ' +
          "@media (max-width:600px) { p {color:red} } " +
          "@page WordSection1 {size:8.5in 11.0in} " +
          '@import url("https://evil.example/s.css"); ' +
          "p.ok {color:green}",
      ),
    );
    expect(sheet.stylesFor("p", "ok")).toBe("color:green");
    expect(sheet.stylesFor("p", undefined)).toBe("");
  });

  it("filters a rule's declarations exactly as inline ones: no URL, no position, no opacity", () => {
    const out = clean(
      head(
        ".MsoNormal {background-image:url(https://evil.example/t.png); background:url(https://evil.example/u.png); " +
          "position:fixed; top:0; z-index:9; opacity:0; color:red}",
      ) + '<p class="MsoNormal">x</p>',
    );
    expect(out).toBe('<p style="color:red">x</p>');
  });

  it("is not fooled by comments, unbalanced braces or a style element that ends early", () => {
    expect(readMessageStylesheet(head("/* } p {color:red} */ p.ok {color:green}")).stylesFor("p", "ok")).toBe("color:green");
    expect(readMessageStylesheet(head("p.a {color:green} p.b {color:red")).stylesFor("p", "b")).toBe("");
    expect(readMessageStylesheet(head("p.a {color:green} p.b {color:red")).stylesFor("p", "a")).toBe("color:green");

    const out = clean("<style>p {color:green}</style><script>alert(1)</script><p>x</p>");
    expect(out).toBe('<p style="color:green">x</p>');
  });

  it("reads no stylesheet text after </html>, where the sanitizer stops too", () => {
    expect(clean("<html><body><p>x</p></body></html><style>p {color:red}</style>")).toBe("<p>x</p>");
  });

  it("reads a bounded amount of stylesheet, and stays fast on a hostile one", () => {
    const filler = "p.f {color:red} ".repeat(Math.ceil(MAX_STYLESHEET_CHARS / 16) + 100);
    const sheet = readMessageStylesheet(head(`${filler} p.late {color:green}`));
    expect(sheet.stylesFor("p", "late")).toBe("");

    const started = Date.now();
    readMessageStylesheet(head("{".repeat(150_000) + "}".repeat(150_000)));
    readMessageStylesheet(head("p".repeat(150_000) + "{"));
    clean(head("/*".repeat(50_000)) + "<p>x</p>");
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe("what is still refused", () => {
  it("keeps refusing opacity, positioning, floats and anything that can name a URL", () => {
    const out = clean(
      '<a href="https://example.invalid" style="opacity:0;position:absolute;top:0;left:0;z-index:99;float:left;' +
        "background-image:url(https://evil.example/a.png);background:#fff url(https://evil.example/b.png);" +
        "list-style-image:url(https://evil.example/c.png);border-image:url(https://evil.example/d.png) 30;" +
        'cursor:url(https://evil.example/e.cur),auto;color:red">x</a>',
    );
    expect(out).not.toContain("evil.example");
    for (const property of ["opacity", "position", "top:", "left:", "z-index", "float", "background-image", "list-style-image", "border-image", "cursor"]) {
      expect(out, property).not.toContain(property);
    }
    expect(out).toContain("color:red");
  });

  it("keeps remote images behind Show images, whatever stylesheet came with them", () => {
    const result = sanitizeEmailHtml(
      "<style>img {width:120px}</style><img src=\"https://tracker.example/pixel.png\" alt=\"logo\">",
    );
    expect(result.remoteImagesBlocked).toBe(1);
    expect(result.html).not.toContain("tracker.example");
    expect(result.html).toContain('data-remote-blocked="true"');
  });

  it("still drops scripts, forms and event handlers that arrive beside a stylesheet", () => {
    const out = clean(
      '<style>p {color:green}</style><form action="https://evil.example"><input name="x"></form>' +
        '<p onclick="alert(1)" style="color:blue">x</p><font onmouseover="alert(1)" face="Arial">y</font>',
    );
    expect(out).not.toMatch(/<form|<input|onclick|onmouseover|alert/);
    expect(out).toContain('<p style="color:green;color:blue">x</p>');
    expect(out).toContain('<font face="Arial">y</font>');
  });
});
