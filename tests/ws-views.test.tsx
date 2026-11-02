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

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProjectList } from "@/app/(modules)/wire-sheets/shell";
import type { WsProjectSummary } from "@/lib/modules/wire-sheets/types";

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
