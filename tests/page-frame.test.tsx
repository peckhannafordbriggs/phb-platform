// @vitest-environment jsdom
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The page frame (components/ui/PageFrame, 2026-12-01): one header column and
 * one body column for Change Orders, Building Automation and Freeze
 * Protection, so a title, its rule and the body below it stand in the same
 * place whichever module is open.
 *
 * Three things are held here:
 *
 *   1. Freeze Protection did not move. Its frame was lifted into the kit, and
 *      what it renders through the kit is pinned to the class strings its own
 *      shell carried, and to Cost Intelligence's hand-written copy, which
 *      nothing in this change touched. The before/after screenshots in the PR
 *      are the pixel record; this is what keeps it true.
 *   2. The geometry is one geometry: the header's 2rem padding inside the
 *      88rem cap, the body's outside it, in every shell.
 *   3. Each shell's own choice survives: Change Orders fills one screen with
 *      no tint and no page-wide accent; Building Automation scrolls the
 *      document, as Analyze needs.
 *
 * next/navigation is stubbed because every shell's tab bar is a client
 * component that asks for the pathname. Nothing else is mocked.
 */

let pathname = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(""),
}));

import { BasShell } from "@/app/(modules)/bas/bas-shell";
import { CoShell } from "@/app/(modules)/change-orders/co-shell";
import { CipShell } from "@/app/(modules)/cost-intelligence/cip-shell";
import { FpShell } from "@/app/(modules)/freeze-protection/fp-shell";
import { PageFrame } from "@/components/ui";

const ROOT = path.resolve(__dirname, "..");

beforeEach(() => {
  pathname = "/";
});

/** The four boxes of a frame, found from the module header inward and outward. */
function frameOf(markup: string) {
  const host = document.createElement("div");
  host.innerHTML = markup;
  const header = host.querySelector("header");
  if (header === null) throw new Error("no module header in the rendered output");
  const headerColumn = header.parentElement!;
  const frame = headerColumn.parentElement!;
  const bodyWrapper = headerColumn.nextElementSibling!;
  const bodyColumn = bodyWrapper.firstElementChild!;
  return { header, frame, headerColumn, bodyWrapper, bodyColumn };
}

function classes(el: Element): Set<string> {
  return new Set((el.getAttribute("class") ?? "").split(/\s+/).filter((c) => c.length > 0));
}

function set(value: string): Set<string> {
  return new Set(value.split(/\s+/).filter((c) => c.length > 0));
}

/** The frame's class sets, level by level, for comparing two frames whole. */
function classSets(markup: string) {
  const { frame, headerColumn, bodyWrapper, bodyColumn } = frameOf(markup);
  return [frame, headerColumn, bodyWrapper, bodyColumn].map((el) => [...classes(el)].sort());
}

const render = (node: ReactNode) => renderToStaticMarkup(<>{node}</>);

describe("Freeze Protection draws the frame it drew before", () => {
  it("renders the class strings its own shell carried until 2026-12-01", () => {
    pathname = "/freeze-protection";
    const { frame, headerColumn, bodyWrapper, bodyColumn } = frameOf(render(<FpShell>body</FpShell>));

    expect(classes(frame)).toEqual(set("dashboard-ground -mx-8 -my-8 flex h-dvh flex-col [&_:focus-visible]:outline-none!"));
    expect(classes(headerColumn)).toEqual(set("relative mx-auto w-full max-w-[88rem] shrink-0 px-8 pt-8"));
    expect(classes(bodyWrapper)).toEqual(set("min-h-0 flex-1 overflow-y-auto px-8 pb-8 pt-6"));
    expect(classes(bodyColumn)).toEqual(set("mx-auto flex min-h-full max-w-[88rem] flex-col"));
    // The accent scope still wraps the whole module.
    expect(frame.getAttribute("style")).toContain("--module-accent");
  });

  it("is Cost Intelligence's hand-written frame, box for box", () => {
    pathname = "/freeze-protection";
    const fp = classSets(render(<FpShell>body</FpShell>));
    pathname = "/cost-intelligence";
    const cip = classSets(render(<CipShell>body</CipShell>));

    expect(fp).toEqual(cip);
  });

  it("is the kit's one-screen frame, with only the focus rule added by the module", () => {
    const kit = classSets(
      render(
        <PageFrame header={<header />} className="[&_:focus-visible]:outline-none!">
          body
        </PageFrame>,
      ),
    );
    pathname = "/freeze-protection";

    expect(classSets(render(<FpShell>body</FpShell>))).toEqual(kit);
  });
});

describe("one geometry for every module", () => {
  const shells: Array<[string, () => ReactNode]> = [
    ["Freeze Protection", () => { pathname = "/freeze-protection"; return <FpShell>body</FpShell>; }],
    ["Change Orders", () => { pathname = "/change-orders"; return <CoShell blurb="b">body</CoShell>; }],
    ["Building Automation", () => { pathname = "/bas"; return <BasShell blurb="b">body</BasShell>; }],
  ];

  it.each(shells)("%s: the header's padding is inside the 88rem cap and the body's outside it", (_, shell) => {
    const { frame, headerColumn, bodyWrapper, bodyColumn } = frameOf(render(shell()));
    const header = classes(headerColumn);
    const wrapper = classes(bodyWrapper);
    const column = classes(bodyColumn);

    // Bled into <main>'s 2rem padding, tinted or not, so the columns land in the same place.
    expect([...classes(frame)]).toEqual(expect.arrayContaining(["-mx-8", "-my-8"]));

    // Header: centred, capped, padded inside the cap - the rule stops 2rem in.
    expect([...header]).toEqual(expect.arrayContaining(["mx-auto", "w-full", "max-w-[88rem]", "px-8"]));

    // Body: padded outside the cap, capped inside - 2rem wider a side once the cap bites.
    expect([...wrapper]).toEqual(expect.arrayContaining(["px-8", "pt-6"]));
    expect([...wrapper].some((c) => c.startsWith("max-w-"))).toBe(false);
    expect([...column]).toEqual(expect.arrayContaining(["mx-auto", "max-w-[88rem]"]));
    expect([...column].some((c) => /^p[xlr]?-/.test(c))).toBe(false);
  });

  it("puts every shell's title the same distance from the top and the body the same distance under the header", () => {
    // 2rem above the header: the screen frames pad the column, the page frame pads itself.
    for (const [name, shell] of shells) {
      const { frame, headerColumn } = frameOf(render(shell()));
      const top = classes(headerColumn).has("pt-8") || classes(frame).has("py-8");
      expect(top, name).toBe(true);
    }
  });
});

describe("Change Orders fills one screen and keeps its flat page", () => {
  it("gives the workspace a body of definite height, so its panes scroll on their own", () => {
    pathname = "/change-orders";
    const { frame, bodyWrapper, bodyColumn } = frameOf(render(<CoShell blurb="b">body</CoShell>));

    expect(classes(frame).has("h-dvh")).toBe(true);
    expect(classes(bodyWrapper).has("flex-1")).toBe(true);
    expect(classes(bodyWrapper).has("min-h-0")).toBe(true);
    // h-full, not min-h-full: a minimum is not a height, and the workspace is h-full.
    expect(classes(bodyColumn).has("h-full")).toBe(true);
    expect(classes(bodyColumn).has("min-h-full")).toBe(false);
  });

  it("puts no tint and no page-wide accent on the frame: the panes' purple marks stay purple", () => {
    pathname = "/change-orders";
    const { frame, header } = frameOf(render(<CoShell blurb="b">body</CoShell>));

    expect(classes(frame).has("dashboard-ground")).toBe(false);
    expect(frame.getAttribute("style") ?? "").not.toContain("--module-accent");
    // The header sets its own, as it always has.
    expect(header.getAttribute("style")).toContain("--module-accent");
  });

  it("renders each tab's workspace inside the shell, with no viewport arithmetic of its own", async () => {
    for (const page of ["app/(modules)/change-orders/page.tsx", "app/(modules)/change-orders/review/page.tsx"]) {
      const source = await readFile(path.join(ROOT, page), "utf8");
      expect(source, page).toMatch(/<CoShell blurb=\{[^}]+\}>\s*<(Mailbox|Review)Workspace \/>\s*<\/CoShell>/);
      expect(source, page).not.toMatch(/100vh|100dvh/);
    }
  });
});

describe("Building Automation scrolls the document", () => {
  it("has no one-screen height and no scroller of its own, because Analyze scrolls the window", () => {
    pathname = "/bas/analyze";
    const { frame, bodyWrapper, headerColumn } = frameOf(render(<BasShell blurb="b">body</BasShell>));

    expect(classes(frame).has("h-dvh")).toBe(false);
    expect([...classes(bodyWrapper)].some((c) => c.startsWith("overflow-"))).toBe(false);
    // The tint and the accent scope, as before.
    expect(classes(frame).has("dashboard-ground")).toBe(true);
    expect(frame.getAttribute("style")).toContain("--module-accent");
    // Not positioned: measured to cost the header its subpixel text (PageFrame.tsx).
    expect(classes(headerColumn).has("relative")).toBe(false);
  });

  it.each([
    ["/bas/reports", "Reports sections"],
    ["/bas/settings", "Settings sections"],
  ])("draws the %s sub-bar inside the header column", (route, label) => {
    pathname = route;
    const { headerColumn } = frameOf(render(<BasShell blurb="b" canAdminister>body</BasShell>));

    expect(headerColumn.querySelector(`nav[aria-label="${label}"]`)).not.toBeNull();
  });
});
