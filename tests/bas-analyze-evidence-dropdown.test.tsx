// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import path from "node:path";

import { Result } from "@/app/(modules)/bas/analyze";
import { evidenceCaveats, sourceCaveats } from "@/app/(modules)/bas/analyze-client";
import { TONE_INK } from "@/app/(modules)/bas/tone";
import { SUMMARY_FALLBACK_ANSWER, isSummaryFallback } from "@/lib/modules/bas/analyze/types";
import type { AnalyzeResult, Provenance, ResultTable } from "@/lib/modules/bas/analyze/types";

/**
 * "What was actually queried" is a dropdown, closed by default (2026-12-10).
 *
 * Until this date the section under every answer was always open, by rule:
 * a wrong or partial answer must look different from a right one, and the
 * evidence was how. The owner asked for it folded. What is held here is the
 * fold AND the thing that makes it safe:
 *
 *   1. CLOSED BY DEFAULT, for every result that carries the section.
 *   2. THE HEADER IS A REAL BUTTON: a native <button>, `aria-expanded` that
 *      follows the state, `aria-controls` naming a region that exists, and an
 *      arrow that turns.
 *   3. IT OPENS AND CLOSES, each answer on its own.
 *   4. A CLOSED HEADER DOES NOT HIDE A WARNING: one line beside the heading,
 *      in the section's warning colour, with a fragment for every line the
 *      open section sets in that colour - and nothing extra when there is
 *      nothing to warn about.
 *   5. THE CONTENT IS WHAT IT WAS: the region holds the same markup open or
 *      closed; only whether it is shown changes.
 *   6. NOTHING IS REMEMBERED: a re-mount is closed again, and the browser's
 *      storage is not written.
 *   7. ONE ANSWER STARTS OPEN (2026-12-10, later the same day): the fixed
 *      sentence the platform writes when no summary could be written - "Read
 *      the table directly" - because the table is inside the section. Every
 *      other answer starts closed, including one that merely quotes it.
 *
 * An earlier answer in a reopened saved chat being closed too is held in
 * tests/bas-analyze-chats-ui.test.tsx, which has the chat server.
 *
 * MUTATION RECORD (2026-12-10). Eight changes, each made to the source, this
 * file run with bas-analyze-chats-ui and bas-analyze-ui, and the source
 * restored byte for byte. All eight were caught; the number is how many
 * tests failed across the three files:
 *
 *   1. the dropdown open by default                                 11  (this, chats-ui)
 *   2. the closed header without its summary line                    8  (this, chats-ui)
 *   3. the gaps fragment left out of the summary                     7  (this, chats-ui)
 *   4. the row-limit fragment left out of the summary                2
 *   5. the header a div with role="button", not a button             1
 *   6. aria-expanded fixed at false                                  4  (this, chats-ui)
 *   7. the summary line in the plain ink, not the warning colour     3
 *   8. the no-query label folded inside the section                  1
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// ------------------------------------------------------------------ fixtures

const clean: Provenance = {
  timeRange: { start: "2026-09-14T00:00:00.000Z", end: "2026-09-21T00:00:00.000Z" },
  scope: "declared",
  points: [{ id: "1", name: "Zone Temp", site: "PHBoffice", station: "JACE", collected: true }],
  gaps: { totalHours: 0, mergedRows: 0, items: [] },
  unknownHorizon: { count: 0, names: [] },
  coverage: {
    earliest: "2026-09-01T00:00:00.000Z",
    latest: "2026-09-21T00:00:00.000Z",
    readings: 1200,
    neverCollected: [],
  },
  unclassifiedExcluded: 0,
  periodUndeclared: false,
  coverageShortfall: null,
};

/** `count` gaps of equal length adding up to `totalHours`. */
function gaps(count: number, totalHours: number): NonNullable<Provenance["gaps"]> {
  return {
    totalHours,
    mergedRows: 0,
    items: Array.from({ length: count }, (_, i) => ({
      pointId: "1",
      pointName: "Zone Temp",
      start: new Date(Date.UTC(2026, 8, 14, i)).toISOString(),
      end: new Date(Date.UTC(2026, 8, 14, i + 1)).toISOString(),
      hours: totalHours / count,
      cause: "collector_down",
    })),
  };
}

const table = (over: Partial<ResultTable> = {}): ResultTable => ({
  columns: ["avg_temp"],
  rows: [[71.5]],
  rowCount: 1,
  truncated: false,
  rowCap: 200,
  ...over,
});

const answered = (provenance: Provenance = clean, t: ResultTable = table()): AnalyzeResult => ({
  kind: "answered",
  answer: "About 71.5 °F.",
  interpretation: "Average of Zone Temp over the week.",
  sql: "SELECT avg(value_num) AS avg_temp FROM bas_readings WHERE point_id = 1",
  table: t,
  provenance,
  durationMs: 1300,
  retried: false,
});

const noData: AnalyzeResult = {
  kind: "no_data",
  reason: "no_rows",
  explanation: "The query returned no rows. That is not an answer of zero: no data matched.",
  sql: "SELECT 1 WHERE false",
  interpretation: "Nothing.",
  table: table({ rows: [], rowCount: 0 }),
  provenance: { ...clean, gaps: gaps(2, 5) },
  durationMs: 900,
  retried: false,
};

const fromPrior: AnalyzeResult = {
  kind: "from_prior",
  answer: "The lab's zone sensor is the worst.",
  interpretation: "Read the earlier answer.",
  source: { id: "41", question: "Which points are stale?", kind: "answered" },
  durationMs: 600,
  retried: false,
};

// --------------------------------------------------------------------- render

const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];

async function mount(result: AnalyzeResult, props: { compact?: boolean } = {}): Promise<HTMLDivElement> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => {
    root.render(createElement(Result, { result, asked: "average?", ...props }));
  });
  return host;
}

async function unmount(host: HTMLDivElement): Promise<void> {
  const index = mounted.findIndex((entry) => entry.host === host);
  const [entry] = mounted.splice(index, 1);
  await act(async () => entry!.root.unmount());
  entry!.host.remove();
}

const q = (host: ParentNode, testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const toggle = (host: ParentNode) => q(host, "bas-analyze-evidence-toggle") as HTMLButtonElement;
const region = (host: ParentNode) => q(host, "bas-analyze-evidence-region")!;
const summary = (host: ParentNode) => q(host, "bas-analyze-evidence-summary");
const isOpen = (host: ParentNode) => toggle(host).getAttribute("aria-expanded") === "true";

async function press(button: HTMLElement): Promise<void> {
  await act(async () => {
    button.click();
  });
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(async () => {
  for (const { host } of [...mounted]) await unmount(host);
});

// =============================================================================
// 1. Closed by default
// =============================================================================

describe("1. the section is closed by default", () => {
  it("a new answer: the header is there, the content is not shown", async () => {
    const host = await mount(answered());

    expect(toggle(host).textContent).toContain("What was actually queried");
    expect(toggle(host).getAttribute("aria-expanded")).toBe("false");
    expect(region(host).hidden).toBe(true);
    expect(q(host, "bas-analyze-evidence")!.getAttribute("data-open")).toBe("false");
    // The answer itself is not folded: it is above the section, in the open.
    expect(host.textContent).toContain("About 71.5 °F.");
    expect(region(host).contains(host.querySelector("section > div"))).toBe(false);
  });

  it("an earlier turn in the thread (compact) is closed too", async () => {
    const host = await mount(answered(), { compact: true });
    expect(isOpen(host)).toBe(false);
    expect(region(host).hidden).toBe(true);
  });

  it("a no-data result and an answer read from an earlier answer are closed too", async () => {
    for (const result of [noData, fromPrior]) {
      const host = await mount(result);
      expect(isOpen(host), result.kind).toBe(false);
      expect(region(host).hidden, result.kind).toBe(true);
    }
  });

  it("results with no such section have no dropdown: a question back, a decline, not configured", async () => {
    const others: AnalyzeResult[] = [
      { kind: "clarify", question: "Which building?", interpretation: "x" },
      { kind: "cannot_answer", reason: "That is not in the data.", attempts: [], retried: false },
      { kind: "not_configured", missing: ["ANTHROPIC_API_KEY"] },
    ];
    for (const result of others) {
      const host = await mount(result);
      expect(q(host, "bas-analyze-evidence"), result.kind).toBeNull();
      expect(host.textContent, result.kind).not.toContain("What was actually queried");
    }
  });
});

// =============================================================================
// 2. A real button
// =============================================================================

describe("2. the header is a real button", () => {
  it("is a native button a keyboard can reach and press, wired to the region it opens", async () => {
    const host = await mount(answered());
    const button = toggle(host);

    // Native: Enter and Space are the browser's, not a handler's.
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("type")).toBe("button");
    expect(button.disabled).toBe(false);
    expect(button.hasAttribute("tabindex")).toBe(false);
    button.focus();
    expect(document.activeElement).toBe(button);

    // It names the region, and the region is in the document.
    const controls = button.getAttribute("aria-controls");
    expect(controls).toBeTruthy();
    expect(document.getElementById(controls!)).toBe(region(host));
  });

  it("aria-expanded follows the state, and the arrow turns when open", async () => {
    const host = await mount(answered());
    const arrow = () => toggle(host).querySelector("svg")!;

    expect(toggle(host).getAttribute("aria-expanded")).toBe("false");
    expect(arrow().getAttribute("class")).not.toContain("rotate-90");
    expect(arrow().getAttribute("aria-hidden")).toBe("true");

    await press(toggle(host));
    expect(toggle(host).getAttribute("aria-expanded")).toBe("true");
    expect(arrow().getAttribute("class")).toContain("rotate-90");

    await press(toggle(host));
    expect(toggle(host).getAttribute("aria-expanded")).toBe("false");
    expect(arrow().getAttribute("class")).not.toContain("rotate-90");
  });

  it("no library was added for it: the screen imports React, the kit and the icon set it already used", () => {
    const source = readFileSync(path.join(process.cwd(), "app/(modules)/bas/analyze.tsx"), "utf8");
    const imported = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]!);
    for (const from of imported) {
      expect(from === "react" || from === "lucide-react" || from.startsWith("@/") || from.startsWith("./"), from).toBe(true);
    }
    const pkg = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies).filter((name) => /disclosure|accordion|collaps|radix|headless/i.test(name))).toEqual([]);
  });
});

// =============================================================================
// 3. Opens and closes
// =============================================================================

describe("3. it opens and closes", () => {
  it("one press shows the content, a second hides it", async () => {
    const host = await mount(answered({ ...clean, gaps: gaps(1, 64) }));
    expect(region(host).hidden).toBe(true);

    await press(toggle(host));
    expect(region(host).hidden).toBe(false);
    expect(q(host, "bas-analyze-evidence")!.getAttribute("data-open")).toBe("true");
    expect(region(host).textContent).toContain("Gaps in the period");
    expect(region(host).textContent).toContain("64 hours of this period has no readings");
    expect(region(host).querySelector('[data-testid="bas-analyze-rows"]')).not.toBeNull();

    await press(toggle(host));
    expect(region(host).hidden).toBe(true);
  });

  it("each answer is its own: opening one leaves another closed", async () => {
    const first = await mount(answered());
    const second = await mount(answered());

    await press(toggle(first));
    expect(isOpen(first)).toBe(true);
    expect(isOpen(second)).toBe(false);
    // And each button names its own region.
    expect(toggle(first).getAttribute("aria-controls")).not.toBe(toggle(second).getAttribute("aria-controls"));
  });
});

// =============================================================================
// 4. The closed header does not hide a warning
// =============================================================================

describe("4. the closed header says what the section warns about", () => {
  it("with gaps: '18 gaps, 971.8 hours with no readings', beside the heading, in the warning colour", async () => {
    const host = await mount(answered({ ...clean, gaps: gaps(18, 971.8) }));

    expect(isOpen(host)).toBe(false);
    expect(summary(host)).not.toBeNull();
    expect(summary(host)!.textContent).toBe("18 gaps, 971.8 hours with no readings");
    // Inside the button, so it is read with the heading.
    expect(toggle(host).contains(summary(host))).toBe(true);
    // The colour the open section sets the gap line in.
    expect(summary(host)!.getAttribute("style")).toContain(TONE_INK.warn);

    // The figures are the section's own: open it and they are the ones printed.
    await press(toggle(host));
    expect(region(host).textContent).toContain("971.8 hours of this period have no readings - 18 gaps");
  });

  it("without gaps and with nothing else to warn about: the heading alone", async () => {
    const host = await mount(answered());

    expect(summary(host)).toBeNull();
    expect(toggle(host).textContent).toBe("What was actually queried");
    expect(toggle(host).innerHTML).not.toContain(TONE_INK.warn);
  });

  it("one gap is singular, and under an hour is said in minutes, as the section says it", async () => {
    expect(evidenceCaveats({ ...clean, gaps: gaps(1, 64) }, table())).toEqual(["1 gap, 64 hours with no readings"]);
    expect(evidenceCaveats({ ...clean, gaps: gaps(1, 0.5) }, table())).toEqual(["1 gap, 30 min with no readings"]);
  });

  it("a result cut off at the row limit says so", async () => {
    const cut = table({ rows: Array.from({ length: 200 }, (_, i) => [i]), rowCount: 200, truncated: true });
    const host = await mount(answered(clean, cut));

    expect(summary(host)!.textContent).toBe("results cut off at 200 rows");
    expect(summary(host)!.getAttribute("style")).toContain(TONE_INK.warn);
    // And the section's own note is still inside, unchanged.
    expect(region(host).textContent).toContain("Capped at 200 rows.");
  });

  it("every line the open section sets in its warning colour has a fragment in the closed header", async () => {
    const cases: Array<{ name: string; provenance: Provenance; table?: ResultTable; says: string; inside: string }> = [
      {
        name: "recorded gaps",
        provenance: { ...clean, gaps: gaps(3, 12) },
        says: "3 gaps, 12 hours with no readings",
        inside: "12 hours of this period have no readings",
      },
      {
        name: "the period was not stated, so gaps could not be checked",
        provenance: { ...clean, timeRange: null, gaps: null, periodUndeclared: true },
        says: "period not stated, gaps not checked",
        inside: "Gap overlap could not be computed",
      },
      {
        name: "readings read with no time range",
        provenance: { ...clean, timeRange: null, gaps: null },
        says: "no time range, gaps not checked",
        inside: "no time range was stated",
      },
      {
        name: "the readings do not cover the period",
        provenance: { ...clean, coverageShortfall: "The period asked about is only partly covered: any figure above describes 10 days of the 30 days asked about." },
        says: "readings do not cover the whole period",
        inside: "10 days of the 30 days asked about",
      },
      {
        name: "an unknown roll horizon",
        provenance: { ...clean, unknownHorizon: { count: 2, names: ["A", "B"] } },
        says: "2 points with an unknown roll horizon",
        inside: "2 points in scope have an unknown roll horizon",
      },
      {
        name: "a point that is not collected",
        provenance: { ...clean, points: [{ ...clean.points[0]!, collected: false }] },
        says: "1 point not collected",
        inside: "not collected",
      },
      {
        name: "points with no role left out",
        provenance: { ...clean, unclassifiedExcluded: 4 },
        says: "4 points with no role left out",
        inside: "4 collected points have no role",
      },
      {
        name: "a hidden point was read",
        provenance: { ...clean, points: [{ ...clean.points[0]!, hidden: true }] },
        says: "1 hidden point read",
        inside: "This answer read 1 point hidden in Settings",
      },
    ];

    for (const c of cases) {
      const host = await mount(answered(c.provenance, c.table ?? table()));
      expect(isOpen(host), c.name).toBe(false);
      expect(summary(host)?.textContent, c.name).toBe(c.says);
      // The fragment stands for a line that really is inside, in amber.
      expect(region(host).textContent, c.name).toContain(c.inside);
      expect(region(host).innerHTML, c.name).toContain(TONE_INK.warn);
      await unmount(host);
    }
  });

  it("the converse: a section with nothing in the warning colour has no line, and one with something has one", async () => {
    // The clean section sets nothing amber...
    const calm = await mount(answered());
    expect(region(calm).innerHTML).not.toContain(TONE_INK.warn);
    expect(summary(calm)).toBeNull();

    // ...and a query that reads no readings at all is neutral too, not a warning.
    const noReadings = await mount(
      answered({ ...clean, scope: "none", points: [], timeRange: null, gaps: null, coverage: null }),
    );
    expect(region(noReadings).innerHTML).not.toContain(TONE_INK.warn);
    expect(summary(noReadings)).toBeNull();
  });

  it("several caveats are one line, in the order the section lists them", async () => {
    const provenance: Provenance = {
      ...clean,
      gaps: gaps(18, 971.8),
      coverageShortfall: "The period asked about is only partly covered.",
      unknownHorizon: { count: 1, names: ["A"] },
    };
    const cut = table({ truncated: true, rowCount: 200, rows: [[1]] });
    expect(evidenceCaveats(provenance, cut)).toEqual([
      "18 gaps, 971.8 hours with no readings",
      "readings do not cover the whole period",
      "1 point with an unknown roll horizon",
      "results cut off at 200 rows",
    ]);

    const host = await mount(answered(provenance, cut));
    expect(summary(host)!.textContent).toBe(
      "18 gaps, 971.8 hours with no readings · readings do not cover the whole period · 1 point with an unknown roll horizon · results cut off at 200 rows",
    );
  });

  it("the line is the same open and closed: the header does not change under the pointer", async () => {
    const host = await mount(answered({ ...clean, gaps: gaps(18, 971.8) }));
    const closed = summary(host)!.textContent;
    await press(toggle(host));
    expect(summary(host)!.textContent).toBe(closed);
  });

  it("an answer read from an earlier answer always carries its one caveat, and the no-query label stays outside the fold", async () => {
    const host = await mount(fromPrior);

    expect(sourceCaveats()).toEqual(["not read again, no new figure worked out"]);
    expect(summary(host)!.textContent).toBe("not read again, no new figure worked out");
    expect(summary(host)!.getAttribute("style")).toContain(TONE_INK.warn);

    // Whether the database was consulted is said with the section closed.
    const label = q(host, "bas-analyze-no-query")!;
    expect(label.textContent).toBe("No database query was run for this answer.");
    expect(region(host).contains(label)).toBe(false);
    expect(region(host).hidden).toBe(true);
    // The long form is inside, as it was.
    expect(region(host).textContent).toContain("Not read again.");
    expect(region(host).textContent).toContain("“Which points are stale?”");
  });

  it("a no-data result's header carries its gaps too", async () => {
    const host = await mount(noData);
    expect(summary(host)!.textContent).toBe("2 gaps, 5 hours with no readings");
    // What kind of result it is is said above the section, in the open.
    expect(host.textContent).toContain("No data matched");
  });

  it("the summary takes its figures from what the section is given and computes nothing", () => {
    const source = readFileSync(path.join(process.cwd(), "app/(modules)/bas/analyze-client.ts"), "utf8");
    const start = source.indexOf("export function evidenceCaveats(");
    const end = source.indexOf("export function sourceCaveats(");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = source.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, "");
    // No arithmetic over the gaps, no fetch, no date maths: counts and the section's own formatter.
    expect(body).not.toMatch(/reduce\(|Date\.|fetch\(|Math\./);
    expect(body).toContain("provenance.gaps.totalHours");
    expect(body).toContain("table.rowCap");
  });
});

// =============================================================================
// 5. The content is what it was
// =============================================================================

describe("5. what is inside did not change", () => {
  it("the region holds the same markup closed and open", async () => {
    const host = await mount(answered({ ...clean, gaps: gaps(18, 971.8), unknownHorizon: { count: 1, names: ["A"] } }));
    const closed = region(host).innerHTML;

    await press(toggle(host));
    expect(region(host).innerHTML).toBe(closed);
  });

  it("holds every row of the panel and the rows table, in the order they always had", async () => {
    const host = await mount(answered({ ...clean, gaps: gaps(1, 64) }));
    const labels = [...region(host).querySelectorAll("dt")].map((dt) => dt.textContent);
    expect(labels).toEqual(["Gaps in the period", "Time range", "Points and sites", "Rows"]);

    const text = region(host).textContent!;
    expect(text).toContain("1 point in scope, as declared by the plan and confirmed to exist.");
    expect(text).toContain("Readings held for these points: 1,200");
    expect(text).toContain("1 row");
    expect(text).toContain("Rows the database returned (1)");
    expect(text).toContain("71.5");
    // The heading is the button's now, and is said once.
    expect(host.textContent!.match(/What was actually queried/g)).toHaveLength(1);
  });

  it("an older turn still folds its rows table behind its own line, inside the section", async () => {
    const host = await mount(answered(), { compact: true });
    const rows = region(host).querySelector('[data-testid="bas-analyze-rows"]')!;
    expect(rows.tagName).toBe("DETAILS");
    expect(rows.getAttribute("data-folded")).toBe("true");
  });
});

// =============================================================================
// 6. Nothing is remembered
// =============================================================================

describe("6. open or closed is not remembered", () => {
  it("the same answer mounted again is closed again", async () => {
    const result = answered({ ...clean, gaps: gaps(18, 971.8) });
    const host = await mount(result);
    await press(toggle(host));
    expect(isOpen(host)).toBe(true);
    await unmount(host);

    const again = await mount(result);
    expect(isOpen(again)).toBe(false);
    expect(region(again).hidden).toBe(true);
  });

  it("opening writes nothing to the browser's storage or the address bar", async () => {
    const before = window.location.href;
    const host = await mount(answered());
    await press(toggle(host));

    expect(Object.keys(window.sessionStorage)).toEqual([]);
    expect(Object.keys(window.localStorage)).toEqual([]);
    expect(window.location.href).toBe(before);
  });
});

// =============================================================================
// 7. The one answer that starts open
// =============================================================================

describe("7. the answer that says 'read the table directly' starts open; every other answer starts closed", () => {
  /** What core.ts returns when the summariser fails: real rows, the fixed sentence. */
  const fallback = (provenance: Provenance = clean, t: ResultTable = table()): AnalyzeResult => ({
    ...(answered(provenance, t) as Extract<AnalyzeResult, { kind: "answered" }>),
    answer: SUMMARY_FALLBACK_ANSWER,
  });

  it("is the sentence the platform writes, word for word", () => {
    // Pinned: saved chats hold this text, and it is how a reopened turn is
    // recognised. A reworded constant would leave those turns closed.
    expect(SUMMARY_FALLBACK_ANSWER).toBe(
      "The rows below were retrieved, but no summary could be written for them. Read the table directly.",
    );

    // One place writes it and one place recognises it, both from the constant.
    const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
    const core = read("lib/modules/bas/analyze/core.ts");
    expect(core).toContain("answer = SUMMARY_FALLBACK_ANSWER;");
    expect(core).not.toContain("no summary could be written");
    const screen = read("app/(modules)/bas/analyze.tsx");
    expect(screen.match(/startOpen=/g)).toHaveLength(1);
    expect(screen).toContain("startOpen={isSummaryFallback(result)}");
  });

  it("starts open, with the table it points to on screen", async () => {
    const host = await mount(fallback());

    expect(host.textContent).toContain("Read the table directly.");
    expect(toggle(host).getAttribute("aria-expanded")).toBe("true");
    expect(region(host).hidden).toBe(false);
    expect(q(host, "bas-analyze-evidence")!.getAttribute("data-open")).toBe("true");
    expect(toggle(host).querySelector("svg")!.getAttribute("class")).toContain("rotate-90");

    // The table is inside the open region, unfolded, with its row.
    const rows = region(host).querySelector<HTMLElement>('[data-testid="bas-analyze-rows"]')!;
    expect(rows).not.toBeNull();
    expect(rows.getAttribute("data-folded")).toBe("false");
    expect(rows.textContent).toContain("Rows the database returned (1)");
    expect(rows.textContent).toContain("71.5");
  });

  it("is still a dropdown: it closes and opens, and its warnings are on the header either way", async () => {
    const host = await mount(fallback({ ...clean, gaps: gaps(18, 971.8) }));

    expect(isOpen(host)).toBe(true);
    expect(summary(host)!.textContent).toBe("18 gaps, 971.8 hours with no readings");

    await press(toggle(host));
    expect(isOpen(host)).toBe(false);
    expect(region(host).hidden).toBe(true);
    expect(summary(host)!.textContent).toBe("18 gaps, 971.8 hours with no readings");

    await press(toggle(host));
    expect(isOpen(host)).toBe(true);
    expect(region(host).hidden).toBe(false);
  });

  it("starts open again when shown again: the rule is the answer's, and nothing was remembered", async () => {
    const result = fallback();
    const host = await mount(result);
    await press(toggle(host));
    expect(isOpen(host)).toBe(false);
    await unmount(host);

    const again = await mount(result);
    expect(isOpen(again)).toBe(true);
    expect(Object.keys(window.sessionStorage)).toEqual([]);
    expect(Object.keys(window.localStorage)).toEqual([]);
  });

  it("an earlier turn in the thread starts open too, its rows behind the one line every earlier turn has", async () => {
    const host = await mount(fallback(), { compact: true });

    expect(isOpen(host)).toBe(true);
    const rows = region(host).querySelector('[data-testid="bas-analyze-rows"]')!;
    expect(rows.tagName).toBe("DETAILS");
    expect(rows.getAttribute("data-folded")).toBe("true");
  });

  it("every other answer starts closed", async () => {
    const answeredWith = (answer: string): AnalyzeResult => ({
      ...(answered() as Extract<AnalyzeResult, { kind: "answered" }>),
      answer,
    });
    const others: Array<[string, AnalyzeResult]> = [
      ["an ordinary answer", answered()],
      ["an ordinary answer with warnings", answered({ ...clean, gaps: gaps(18, 971.8) })],
      ["an answer that quotes the sentence", answeredWith(`The earlier turn said: "${SUMMARY_FALLBACK_ANSWER}" It has 3 rows.`)],
      ["an answer that only sounds like it", answeredWith("No summary could be written. Read the table directly.")],
      ["an answer about reading a table", answeredWith("Read the table directly: VAV-8 is the highest.")],
      ["no data", noData],
      ["an answer from an earlier answer, whatever its words", { ...fromPrior, answer: SUMMARY_FALLBACK_ANSWER } as AnalyzeResult],
    ];

    for (const [name, result] of others) {
      expect(isSummaryFallback(result), name).toBe(false);
      const host = await mount(result);
      expect(isOpen(host), name).toBe(false);
      expect(region(host).hidden, name).toBe(true);
      await unmount(host);
    }
  });

  it("is recognised with stray white space around it, as a stored turn might carry", () => {
    expect(isSummaryFallback(fallback())).toBe(true);
    expect(
      isSummaryFallback({ ...(fallback() as Extract<AnalyzeResult, { kind: "answered" }>), answer: `${SUMMARY_FALLBACK_ANSWER}\n` }),
    ).toBe(true);
  });
});
