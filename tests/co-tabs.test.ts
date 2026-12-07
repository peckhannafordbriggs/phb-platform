import { describe, expect, it, vi } from "vitest";

/**
 * The Change Orders tab bar (2026-10-21): the list as pure data, and the bar
 * as it is actually rendered.
 *
 * next/navigation is stubbed because CoShell is a client component and the
 * hook needs a router. Nothing else is mocked - the real CoShell, the real
 * ModuleHeader, the real tab list. `renderToStaticMarkup` runs no effects, so
 * the count fetch never fires and the label renders without a number, which
 * is also the exact state the bar is in before the first poll answers.
 */
vi.mock("next/navigation", () => ({
  usePathname: () => "/change-orders/review",
}));

import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CoShell } from "@/app/(modules)/change-orders/co-shell";
import {
  BLURB_MAX_CHARS,
  CO_TABS,
  MAILBOX_TAB_HREF,
  REVIEW_TAB_HREF,
  activeTabHref,
  coTab,
} from "@/app/(modules)/change-orders/tabs";

describe("the tabs are real routes", () => {
  it("registers Mailbox and Needs Review, in that order, and nothing else", () => {
    expect(CO_TABS.map((tab) => tab.href)).toEqual([MAILBOX_TAB_HREF, REVIEW_TAB_HREF]);
    expect(CO_TABS.map((tab) => tab.label)).toEqual(["Mailbox", "Needs Review"]);
  });

  it("opens on the mailbox: the module root is the Mailbox tab", () => {
    expect(coTab("/change-orders").label).toBe("Mailbox");
  });

  it("keeps one short line on the landing page and none on a sub-page (2026-12-07)", () => {
    // The module's landing page - Mailbox - says which mailbox and that it
    // is live, and nothing else. Needs Review is a sub-page and carries no
    // description line at all.
    expect(coTab(MAILBOX_TAB_HREF).blurb).toBe("Reading changeorder@phb1899.com live.");
    expect(coTab(REVIEW_TAB_HREF).blurb).toBe("");
  });

  it("still says a reply from Needs Review is real email, where the reply is written and sent", async () => {
    // The header line that said so is gone with every sub-page's line. What
    // it warned of is said at the two places a person acts on it: the strip
    // above a reply, and the confirmation before a send.
    const review = await readFile("app/(modules)/change-orders/review-workspace.tsx", "utf8");
    expect(review).toContain("Nothing is sent until you confirm the recipients.");
    expect(review).toContain("Sending this moves the note to Trash, labelled Replied.");
    const editor = await readFile("app/(modules)/change-orders/draft-editor.tsx", "utf8");
    expect(editor).toContain("The message is sent from changeorder@phb1899.com");
    // The sentence the 2026-12-01 change made false must not come back.
    expect(review).not.toMatch(/nothing here moves or changes anything/i);
  });

  it("keeps every blurb to the compact header's one line at a 1366-wide laptop", () => {
    for (const tab of CO_TABS) {
      expect(tab.blurb.length, tab.label).toBeLessThanOrEqual(BLURB_MAX_CHARS);
    }
  });

  it("throws on an unregistered href rather than returning a blank tab", () => {
    expect(() => coTab("/change-orders/nope")).toThrow(/No Change Orders tab/);
  });

  it("resolves the active tab by longest prefix, so the review tab does not light up Mailbox", () => {
    expect(activeTabHref("/change-orders")).toBe(MAILBOX_TAB_HREF);
    expect(activeTabHref("/change-orders/review")).toBe(REVIEW_TAB_HREF);
    expect(activeTabHref("/change-orders/review/anything")).toBe(REVIEW_TAB_HREF);
    expect(activeTabHref("/bas")).toBeNull();
  });
});

describe("the rendered tab bar", () => {
  const html = renderToStaticMarkup(createElement(CoShell, { blurb: "" }));

  function renderedTabs(markup: string): string[] {
    const nav = /<nav[^>]*aria-label="Change Orders sections"[\s\S]*?<\/nav>/.exec(markup);
    if (nav === null) throw new Error("no tab bar in the rendered output");
    return [...nav[0].matchAll(/<a[^>]*>([^<]+)<\/a>/g)].map((m) => m[1]!.trim());
  }

  it("renders both tabs as links to their routes", () => {
    expect(renderedTabs(html)).toEqual(["Mailbox", "Needs Review"]);
    expect(html).toContain('href="/change-orders"');
    expect(html).toContain('href="/change-orders/review"');
  });

  it("marks the current tab, and only the current tab, with aria-current", () => {
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*>Needs Review</);
  });
});

describe("the header is compact (2026-12-01)", () => {
  // Measured in Chromium at 1366x657: the tabs' bottom edge moved from 188 px
  // to 106 px on Needs Review, and the reading pane grew by 82 px.
  // The landing page's line (2026-12-07): the one tab that still has one.
  const blurb = coTab(MAILBOX_TAB_HREF).blurb;
  const html = renderToStaticMarkup(createElement(CoShell, { blurb }));

  it("draws no description line at all for a tab that has none", () => {
    const bare = renderToStaticMarkup(createElement(CoShell, { blurb: coTab(REVIEW_TAB_HREF).blurb }));
    expect(bare).not.toContain('data-testid="module-blurb"');
    expect(bare).toContain(">Change Orders</h1>");
  });

  it("puts the tab's blurb on the title's row, whole in its title attribute", () => {
    const line = /<p data-testid="module-blurb" class="([^"]*)" title="([^"]*)">([^<]*)<\/p>/.exec(html);
    expect(line).not.toBeNull();
    expect(line![1]).toMatch(/\btruncate\b/);
    expect(line![2]).toBe(blurb);
    expect(line![3]).toBe(blurb);
    // On the row with the title, not under the hairline.
    expect(html).toMatch(/>Change Orders<\/h1><p data-testid="module-blurb"/);
    expect(html).not.toContain("max-w-3xl");
  });

  it("draws the tab bar close under the hairline", () => {
    expect(html).toContain('<nav aria-label="Change Orders sections" class="mt-1 ');
  });
});
