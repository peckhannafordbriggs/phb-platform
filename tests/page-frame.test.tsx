import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";

/**
 * The module page frame (2026-12-01): Freeze Protection's header and body
 * columns, lifted into the kit as PageFrame and used by Freeze Protection,
 * Change Orders and Building Automation.
 *
 * What is pinned, and why:
 *   - PageFrame's `body` frame is Freeze Protection's markup as it was on
 *     main, class for class: Freeze Protection was switched to it only
 *     because its captures came out byte-identical, and this keeps it so.
 *   - The `fill` and `page` frames carry the same columns: the header's
 *     padding inside the 88rem cap, the body's outside it, 1.5rem between.
 *   - Each module asks for the frame it was given: Freeze Protection `body`,
 *     Change Orders `fill` on the flat page, Building Automation `page` on the
 *     tinted ground (its screens scroll the window; Analyze measures against
 *     window.scrollY).
 *   - Cost Intelligence still draws the same values in its own copy, a
 *     reference this change does not touch; the drift guard holds the two
 *     copies to one geometry.
 *
 * next/navigation is stubbed because both module shells are client
 * components whose tab bars read the route.
 */
vi.mock("next/navigation", () => ({
  usePathname: () => "/change-orders",
  useSearchParams: () => new URLSearchParams(""),
}));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PageFrame } from "@/components/ui";
import { BasShell } from "@/app/(modules)/bas/bas-shell";
import { CoShell } from "@/app/(modules)/change-orders/co-shell";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

// Freeze Protection's frame on main at 12fc72a, before PageFrame existed.
const FP_OUTER = "-mx-8 -my-8 flex h-dvh flex-col";
const FP_HEADER_COLUMN = "relative mx-auto w-full max-w-[88rem] shrink-0 px-8 pt-8";
const FP_BODY = "min-h-0 flex-1 overflow-y-auto px-8 pb-8 pt-6";
const FP_BODY_COLUMN = "mx-auto flex min-h-full max-w-[88rem] flex-col";

describe("PageFrame", () => {
  it("draws Freeze Protection's frame, class for class, as `body`", () => {
    const markup = html(
      <PageFrame scroll="body" className="ground" style={{ color: "red" }} header={<header>H</header>}>
        <p>B</p>
      </PageFrame>,
    );
    expect(markup).toBe(
      `<div class="ground ${FP_OUTER}" style="color:red">` +
        `<div class="${FP_HEADER_COLUMN}"><header>H</header></div>` +
        `<div class="${FP_BODY}"><div class="${FP_BODY_COLUMN}"><p>B</p></div></div>` +
        `</div>`,
    );
  });

  it("is `body` when not told otherwise, and adds nothing when given no class or style", () => {
    const markup = html(<PageFrame header={<header>H</header>}>B</PageFrame>);
    expect(markup.startsWith(`<div class="${FP_OUTER}"><div class="${FP_HEADER_COLUMN}">`)).toBe(true);
    expect(markup).not.toContain("style=");
  });

  it("gives `fill` the same columns, with a body exactly the height left and no scroll of its own", () => {
    const markup = html(<PageFrame scroll="fill" header={<header>H</header>}>B</PageFrame>);
    expect(markup).toBe(
      `<div class="${FP_OUTER}">` +
        `<div class="${FP_HEADER_COLUMN}"><header>H</header></div>` +
        `<div class="min-h-0 flex-1 px-8 pb-8 pt-6"><div class="mx-auto h-full max-w-[88rem]">B</div></div>` +
        `</div>`,
    );
    expect(markup).not.toContain("overflow");
  });

  it("gives `page` the same columns in a document that scrolls, with no positioned header column", () => {
    const markup = html(<PageFrame scroll="page" className="ground" header={<header>H</header>}>B</PageFrame>);
    expect(markup).toBe(
      `<div class="ground -mx-8 -my-8 py-8">` +
        `<div class="mx-auto w-full max-w-[88rem] px-8"><header>H</header></div>` +
        `<div class="px-8 pt-6"><div class="mx-auto max-w-[88rem]">B</div></div>` +
        `</div>`,
    );
    expect(markup).not.toMatch(/h-dvh|overflow|relative/);
  });
});

describe("each module's frame", () => {
  it("Freeze Protection: `body`, on the tinted ground, with its accent scope and no focus outline", async () => {
    const source = await readFile("app/(modules)/freeze-protection/fp-shell.tsx", "utf8");
    expect(source).toMatch(/<PageFrame\s+scroll="body"\s+className="dashboard-ground \[&_:focus-visible\]:outline-none!"\s+style=\{moduleAccentStyle\(FREEZE_PROTECTION_MODULE_KEY\)\}/);
    expect(source).not.toContain("max-w-[88rem]");
  });

  it("Change Orders: `fill`, on the flat page, with the header in the 88rem column and the panes in the body column", () => {
    const markup = html(createElement(CoShell, { blurb: "One line." }, createElement("main", null, "panes")));
    expect(markup.startsWith(`<div class="${FP_OUTER}"><div class="${FP_HEADER_COLUMN}"><header`)).toBe(true);
    expect(markup).toContain(`<div class="min-h-0 flex-1 px-8 pb-8 pt-6"><div class="mx-auto h-full max-w-[88rem]"><main>panes</main></div></div>`);
    expect(markup).not.toContain("dashboard-ground");
  });

  it("Change Orders: the pages no longer size themselves to the viewport", async () => {
    for (const file of ["app/(modules)/change-orders/page.tsx", "app/(modules)/change-orders/review/page.tsx"]) {
      const source = await readFile(file, "utf8");
      expect(source, file).not.toMatch(/100vh|h-\[calc/);
      expect(source, file).toMatch(/<CoShell blurb=\{coTab\([A-Z_]+\)\.blurb\}>/);
    }
  });

  it("Building Automation: `page`, on the tinted ground, in 88rem columns where it had one 104rem column", () => {
    const Shell = BasShell as unknown as (props: { blurb: string }) => React.ReactNode;
    const markup = html(createElement(Shell, { blurb: "" }, "body"));
    expect(markup).toMatch(/^<div class="dashboard-ground -mx-8 -my-8 py-8" style="--module-accent:var\(--phb-cyan\)/);
    expect(markup).toContain(`<div class="mx-auto w-full max-w-[88rem] px-8"><header`);
    expect(markup).toContain(`<div class="px-8 pt-6"><div class="mx-auto max-w-[88rem]">body</div></div>`);
    expect(markup).not.toContain("104rem");
  });
});

describe("one geometry for every module that draws it", () => {
  it("Cost Intelligence's own copy holds the same values as the kit's frame", async () => {
    // Cost Intelligence is a reference here and keeps its own markup; if its
    // values move, the frame should move with them, or the difference should
    // be a decision.
    const cip = await readFile("app/(modules)/cost-intelligence/cip-shell.tsx", "utf8");
    const kit = await readFile("components/ui/PageFrame.tsx", "utf8");
    for (const classes of [FP_HEADER_COLUMN, FP_BODY, FP_BODY_COLUMN]) {
      expect(cip, classes).toContain(classes);
      expect(kit, classes).toContain(classes);
    }
    expect(cip).toContain(`dashboard-ground ${FP_OUTER}`);
  });
});
