// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

/** The router the screens see; a test sets the path, and reads what was pushed. */
const nav = vi.hoisted(() => {
  const pushed: string[] = [];
  return {
    pathname: "/bas/reports/scheduled",
    pushed,
    // ONE router and ONE set of search params for the whole file, as Next
    // gives a page: the lists reload when either changes identity, so a new
    // object per render is a reload per render, without end.
    search: new URLSearchParams(""),
    router: { push: (href: string) => void pushed.push(href), replace: () => undefined, refresh: () => undefined },
  };
});
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.search,
  useRouter: () => nav.router,
}));

import { BAS_LIBRARY_QUESTIONS, sectionLabel } from "@/lib/modules/bas/reports/library";
import type {
  LibraryQuestionView,
  ReportDetail,
  ReportOptions,
  ReportState,
  ReportsList,
  RunRequestOutcome,
  RunnableReport,
  RunnableReportsList,
} from "@/lib/modules/bas/reports/types";
import { ReportEditor, SavedReportActions } from "@/app/(modules)/bas/reports-editor";
import {
  activateSavedReport,
  describeRunNowOutcome,
  fieldForSaveError,
  offersActivation,
} from "@/app/(modules)/bas/reports-client";
import { RunNowList, RunNowMenu, RunNowNoticeBar, describeRunnable } from "@/app/(modules)/bas/reports-run-now";
import { ReportsRunsScreen, ScheduledReportsScreen } from "@/app/(modules)/bas/reports-screens";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * One Run now, and the two buttons after a save (2026-12-07), as a person
 * meets them: mounted in jsdom, with `fetch` answering as the routes do.
 *
 * The server's half - who may run what, that each report starts once, that
 * a refusal undoes nothing, that the ceiling still applies - is
 * tests/bas-reports-run-now.test.ts, against the real database. This file
 * is what the screen does with those answers: what the menu lists and
 * greys, what it sends, the one notice, the keyboard and the click outside,
 * where the buttons sit and in which style, and what each of the two
 * buttons after a save sends and shows.
 */

const NY = "America/New_York";
const BASE = "/api/modules/bas/reports";
const PRIMARY = "bg-[var(--phb-red-btn)]";
const SECONDARY = "border border-[var(--border)] bg-white text-[var(--foreground)]";

// ---------------------------------------------------------------------------
// The harness
// ---------------------------------------------------------------------------

interface Call {
  method: string;
  path: string;
  body: unknown;
}
type Answer = { data: unknown } | { status: number; error: { code: string; message: string } };
type Routes = Record<string, (body: unknown) => Answer>;

/** What the client reads of a response: the status and the JSON. Answered at once, so a test does not wait on a stream. */
const reply = (status: number, payload: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => structuredClone(payload) });

/** `fetch`, answering from a table keyed "METHOD /path" in the API's own envelope, and recording every call. */
function stubFetch(routes: Routes): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const path = String(input);
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, path, body });
      const handler = routes[`${method} ${path}`];
      if (handler === undefined) return reply(500, { error: { code: "no_stub", message: `No stub for ${method} ${path}` } });
      const answer = handler(body);
      return "error" in answer ? reply(answer.status, { error: answer.error }) : reply(200, { data: answer.data });
    }),
  );
  return calls;
}

const roots: Array<{ root: Root; host: HTMLElement }> = [];
async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });
  await act(async () => root.render(element));
  await settle();
  return host;
}

/** Let the requests in flight answer and the screen draw what they said. */
async function settle() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function click(el: Element | null | undefined) {
  if (el == null) throw new Error("nothing to click");
  await act(async () => (el as HTMLElement).click());
  await settle();
}

/** Types into a React-controlled input the way a person does. */
async function type(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const byTestId = (host: ParentNode, id: string) => host.querySelector<HTMLElement>(`[data-testid='${id}']`);
const allByTestId = (host: ParentNode, id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid='${id}']`)];
const buttonNamed = (host: ParentNode, words: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words) ?? null;
const posts = (calls: Call[]) => calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`);

beforeEach(() => {
  nav.pathname = "/bas/reports/scheduled";
  nav.pushed.length = 0;
  // jsdom implements neither; the editor calls both.
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  window.history.replaceState(null, "", "/");
});

afterEach(async () => {
  for (const { root, host } of roots.splice(0)) {
    await act(async () => root.unmount());
    host.remove();
  }
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const runnable = (over: Partial<RunnableReport> & Pick<RunnableReport, "reportId" | "name">): RunnableReport => ({
  siteName: "Steel Place",
  state: "active",
  ownerName: "Jim Schwarz",
  isOwner: true,
  blocked: null,
  ...over,
});

/** Four reports as the menu is given them: two that can start, one with a run queued, one with no question. */
const MENU: RunnableReportsList = {
  reports: [
    runnable({ reportId: "11", name: "Daily critical" }),
    runnable({ reportId: "12", name: "Lab weekly", siteName: "Research Lab", state: "paused" }),
    runnable({ reportId: "13", name: "Office weekly", blocked: "run_queued" }),
    runnable({ reportId: "14", name: "Unfinished", state: "draft", blocked: "no_questions" }),
  ],
  reportsInDatabase: 4,
};

const started = (reportId: string, runId: string): RunRequestOutcome => ({ reportId, started: true, runId, code: null, reason: null });
const refused = (reportId: string, code: string, reason: string): RunRequestOutcome => ({ reportId, started: false, runId: null, code, reason });
const IN_FLIGHT = "A run of this report is already queued. Wait for it to finish; it is on the Reports list.";

function scheduledList(): ReportsList {
  return {
    reports: [
      {
        reportId: "11",
        name: "Daily critical",
        description: null,
        ownerEmployeeId: "o",
        ownerName: "Jim Schwarz",
        ownerEmail: "jim@phb1899.com",
        isOwner: true,
        site: { siteId: "1", name: "Steel Place", timezone: NY },
        stationsSelected: 0,
        stationsOnSite: 1,
        presetKey: "health_daily",
        presetLabel: "Daily critical-site report",
        analysisWindow: "24h",
        schedule: { kind: "daily" },
        timeOfDay: "06:00",
        scheduleText: "Every day at 06:00 (America/New_York) · last 24 hours",
        nextRunAt: "2026-12-08T11:00:00.000Z",
        state: "active",
        questionCount: 5,
        recipientCount: 0,
        lastRun: null,
        runCount: 0,
        runRetentionMonths: null,
        pausedReason: null,
        createdAt: "2026-11-10T00:00:00.000Z",
        updatedAt: "2026-11-10T00:00:00.000Z",
      },
    ],
    reportsInDatabase: 1,
    page: 1,
    pageSize: 25,
    canAdminister: false,
    viewerEmployeeId: "o",
  };
}

// ---------------------------------------------------------------------------
// The menu
// ---------------------------------------------------------------------------

describe("the Run now menu", () => {
  it("is one red button that opens a list of the person's reports - name, building, state - with a tick box each", async () => {
    const calls = stubFetch({ [`GET ${BASE}/run-now`]: () => ({ data: MENU }) });
    const host = await mount(createElement(RunNowMenu, { onDone: () => {} }));

    const trigger = byTestId(host, "run-now")!;
    expect(trigger.textContent).toBe("Run now");
    expect(trigger.className).toContain(PRIMARY);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    // Nothing is asked for until it is opened.
    expect(calls).toEqual([]);
    expect(byTestId(host, "run-now-panel")).toBeNull();

    await click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${BASE}/run-now`]);
    const panel = byTestId(host, "run-now-panel")!;
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.getAttribute("aria-label")).toBe("Run reports now");

    const rows = allByTestId(panel, "run-now-row");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Daily criticalSteel Place · Active",
      "Lab weeklyResearch Lab · Paused",
      "Office weeklySteel Place · ActiveA run is queued",
      "UnfinishedSteel Place · DraftNo questions yet",
    ]);
    // A tick box each: free for the two that can start, greyed for the two that cannot.
    const boxes = rows.map((row) => row.querySelector<HTMLInputElement>("input[type='checkbox']")!);
    expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([
      [false, false],
      [false, false],
      [false, true],
      [false, true],
    ]);
    // The first box takes the focus, so the keyboard is already in the list.
    expect(document.activeElement).toBe(byTestId(panel, "run-now-select-all"));
  });

  it("keeps Run selected greyed until one is ticked, shows the count, and Select all ticks only what can start", async () => {
    stubFetch({ [`GET ${BASE}/run-now`]: () => ({ data: MENU }) });
    const host = await mount(createElement(RunNowMenu, { onDone: () => {} }));
    await click(byTestId(host, "run-now"));
    const panel = byTestId(host, "run-now-panel")!;
    const run = () => byTestId(panel, "run-now-selected") as HTMLButtonElement;
    const boxes = () => allByTestId(panel, "run-now-row").map((row) => row.querySelector<HTMLInputElement>("input[type='checkbox']")!);

    expect(run().textContent).toBe("Run selected (0)");
    expect(run().disabled).toBe(true);
    expect(run().className).toContain(PRIMARY);
    expect(panel.textContent).toContain("0 of 2 selected");

    await click(boxes()[1]);
    expect(run().textContent).toBe("Run selected (1)");
    expect(run().disabled).toBe(false);
    const all = byTestId(panel, "run-now-select-all") as HTMLInputElement;
    expect(all.indeterminate).toBe(true);

    await click(all);
    expect(boxes().map((box) => box.checked)).toEqual([true, true, false, false]);
    expect(run().textContent).toBe("Run selected (2)");
    expect(panel.textContent).toContain("2 of 2 selected");

    // And off again: nothing ticked, greyed again.
    await click(all);
    expect(boxes().map((box) => box.checked)).toEqual([false, false, false, false]);
    expect(run().disabled).toBe(true);
  });

  it("sends the ticked reports in one request, shows ONE notice saying how many started and which did not and why, and closes", async () => {
    const calls = stubFetch({
      [`GET ${BASE}/run-now`]: () => ({ data: MENU }),
      // The second was started in another tab since the menu opened: the server refuses it.
      [`POST ${BASE}/run-now`]: () => ({ data: { outcomes: [started("11", "501"), refused("12", "run_in_flight", IN_FLIGHT)] } }),
    });
    const done = vi.fn();
    const host = await mount(createElement(RunNowMenu, { onDone: done }));
    await click(byTestId(host, "run-now"));
    await click(byTestId(host, "run-now-select-all"));
    await click(byTestId(host, "run-now-selected"));

    // One request, the ticked ids in the list's order, and nothing else in the body.
    expect(posts(calls)).toEqual([`POST ${BASE}/run-now`]);
    expect(calls.at(-1)!.body).toEqual({ reportIds: ["11", "12"] });
    // One notice.
    expect(done).toHaveBeenCalledTimes(1);
    expect(done.mock.calls[0]![0]).toEqual({
      tone: "warn",
      headline: "1 report started. 1 did not start:",
      refusals: [{ reportId: "12", name: "Lab weekly", reason: IN_FLIGHT }],
    });
    // Closed, with the focus back on the button.
    expect(byTestId(host, "run-now-panel")).toBeNull();
    expect(document.activeElement).toBe(byTestId(host, "run-now"));
  });

  it("closes on Escape with the focus back on the button, closes on a click outside, and asks afresh each time it opens", async () => {
    const calls = stubFetch({ [`GET ${BASE}/run-now`]: () => ({ data: MENU }) });
    const host = await mount(createElement(RunNowMenu, { onDone: () => {} }));
    const trigger = byTestId(host, "run-now")!;

    await click(trigger);
    expect(byTestId(host, "run-now-panel")).not.toBeNull();
    await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(byTestId(host, "run-now-panel")).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await click(trigger);
    await click(allByTestId(host, "run-now-row")[0]!.querySelector("input"));
    // A press inside the panel does not close it...
    await act(async () => void byTestId(host, "run-now-panel")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(byTestId(host, "run-now-panel")).not.toBeNull();
    // ...a press anywhere else does.
    await act(async () => void document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(byTestId(host, "run-now-panel")).toBeNull();

    // Opened a third time: asked a third time, and nothing is still ticked.
    await click(trigger);
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(3);
    expect(byTestId(host, "run-now-selected")!.textContent).toBe("Run selected (0)");
    // Any other key leaves it open.
    await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })));
    expect(byTestId(host, "run-now-panel")).not.toBeNull();
  });

  it("stays open and says so when the request as a whole fails, and reports nothing as started", async () => {
    stubFetch({
      [`GET ${BASE}/run-now`]: () => ({ data: MENU }),
      [`POST ${BASE}/run-now`]: () => ({ status: 422, error: { code: "validation_failed", message: "Choose at least one report." } }),
    });
    const done = vi.fn();
    const host = await mount(createElement(RunNowMenu, { onDone: done }));
    await click(byTestId(host, "run-now"));
    await click(byTestId(host, "run-now-select-all"));
    await click(byTestId(host, "run-now-selected"));

    expect(done).not.toHaveBeenCalled();
    const panel = byTestId(host, "run-now-panel")!;
    expect(panel.querySelector("[role='alert']")!.textContent).toBe("Choose at least one report.");
    expect(byTestId(panel, "run-now-selected")!.textContent).toBe("Run selected (2)");
  });

  it("says there is nothing to run, names the owner on somebody else's report, and says when the list lost a row", () => {
    const empty = renderToStaticMarkup(createElement(RunNowList, { list: { reports: [], reportsInDatabase: 0 }, selected: new Set<string>() }));
    expect(empty).toContain("You have no reports to run.");
    expect(empty).not.toContain("Run selected");

    // A module admin's view: whose report it is, after its building and state.
    expect(describeRunnable(runnable({ reportId: "1", name: "x", isOwner: false, ownerName: "Karthik R", state: "paused_owner_disabled" }))).toBe(
      "Steel Place · Paused — owner disabled · Owner: Karthik R",
    );
    expect(describeRunnable(runnable({ reportId: "1", name: "x" }))).toBe("Steel Place · Active");

    const short = renderToStaticMarkup(createElement(RunNowList, { list: { ...MENU, reportsInDatabase: 6 }, selected: new Set<string>(["11"]) }));
    expect(short).toContain("This list shows 4 of the 6 reports you may run.");
    expect(short).toContain("Run selected (1)");
    // A ticked id the list greys is not counted and not checked.
    const stale = renderToStaticMarkup(createElement(RunNowList, { list: MENU, selected: new Set<string>(["13"]) }));
    expect(stale).toContain("Run selected (0)");
  });
});

// ---------------------------------------------------------------------------
// The notice
// ---------------------------------------------------------------------------

describe("the notice after a Run now", () => {
  const names = new Map([
    ["11", "Daily critical"],
    ["12", "Lab weekly"],
  ]);

  it("says how many started, and for each that did not, which and why", () => {
    expect(describeRunNowOutcome([started("11", "1"), started("12", "2")], names)).toEqual({ tone: "ok", headline: "2 reports started.", refusals: [] });
    expect(describeRunNowOutcome([started("11", "1")], names)).toEqual({ tone: "ok", headline: "1 report started.", refusals: [] });
    expect(describeRunNowOutcome([started("11", "1"), refused("12", "run_in_flight", IN_FLIGHT)], names)).toEqual({
      tone: "warn",
      headline: "1 report started. 1 did not start:",
      refusals: [{ reportId: "12", name: "Lab weekly", reason: IN_FLIGHT }],
    });
    expect(describeRunNowOutcome([refused("11", "report_not_ready", "Add at least one question before running the report."), refused("12", "run_in_flight", IN_FLIGHT)], names)).toMatchObject({
      tone: "bad",
      headline: "No report was started. 2 did not start:",
    });
    // A report the menu never listed is named by its id, never by a name the server did not send.
    expect(describeRunNowOutcome([refused("99", "report_not_found", "That report does not exist, or you do not have access to it.")], names).refusals[0]!.name).toBe("Report 99");
  });

  it("is one bar: the count, then a line per report that did not start, as text", () => {
    const notice = describeRunNowOutcome([started("11", "1"), refused("12", "run_in_flight", "<b>busy</b>")], names);
    const html = renderToStaticMarkup(createElement(RunNowNoticeBar, { notice }));
    expect(html.match(/data-testid="run-now-notice"/g)).toHaveLength(1);
    expect(html).toContain("1 report started. 1 did not start:");
    expect(html).toContain(">Lab weekly</span>");
    // The server's sentence is shown as text.
    expect(html).toContain("&lt;b&gt;busy&lt;/b&gt;");
    expect(html).toContain('role="alert"');
    expect(renderToStaticMarkup(createElement(RunNowNoticeBar, { notice: describeRunNowOutcome([started("11", "1")], names) }))).toContain('role="status"');
    expect(renderToStaticMarkup(createElement(RunNowNoticeBar, { notice: null }))).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Where the button is
// ---------------------------------------------------------------------------

describe("the header of the Reports tab and of the Scheduled tab", () => {
  it("puts one red Run now at the right of the Scheduled bar, after a secondary New report, and none on a row", async () => {
    nav.pathname = "/bas/reports/scheduled";
    const calls = stubFetch({
      [`GET ${BASE}`]: () => ({ data: scheduledList() }),
      [`GET ${BASE}/run-now`]: () => ({ data: MENU }),
      [`POST ${BASE}/run-now`]: () => ({ data: { outcomes: [started("11", "501")] } }),
    });
    const host = await mount(createElement(ScheduledReportsScreen, { blurb: "", canAdminister: false }));

    // In the bar's actions slot: the element beside the tabs, inside the nav.
    const bar = host.querySelector("nav[aria-label='Reports sections']") ?? byTestId(host, "run-now")!.closest("nav")!;
    const actions = byTestId(bar, "run-now")!.parentElement!.parentElement!;
    expect(actions.parentElement).toBe(bar);
    const inSlot = [...actions.querySelectorAll<HTMLElement>("[data-testid]")].map((el) => el.dataset.testid);
    expect(inSlot).toEqual(["new-report", "run-now"]);
    const newReport = byTestId(bar, "new-report")!;
    expect(newReport.getAttribute("href")).toBe("/bas/reports/new");
    expect(newReport.className).toContain(SECONDARY);
    expect(newReport.className).not.toContain(PRIMARY);
    expect(byTestId(bar, "run-now")!.className).toContain(PRIMARY);

    // The list is drawn, and no row has a Run now: the header's is the only one.
    expect(host.textContent).toContain("Daily critical");
    expect([...host.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Run now")).toHaveLength(1);
    expect(host.querySelectorAll("a[href='/bas/reports/new']")).toHaveLength(1);

    // Run one from the header: ONE notice above the list, and the list is read again.
    const listReads = () => calls.filter((c) => c.method === "GET" && c.path === BASE).length;
    const before = listReads();
    await click(byTestId(host, "run-now"));
    await click(byTestId(host, "run-now-select-all"));
    await click(byTestId(host, "run-now-selected"));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ reportIds: ["11", "12"] });
    expect(allByTestId(host, "run-now-notice")).toHaveLength(1);
    expect(byTestId(host, "run-now-notice")!.textContent).toContain("1 report started.");
    expect(listReads()).toBe(before + 1);

    // Dismissed, it is gone.
    await click(buttonNamed(byTestId(host, "run-now-notice")!, "Dismiss"));
    expect(byTestId(host, "run-now-notice")).toBeNull();
  });

  it("puts the same red Run now at the right of the Reports bar, with no New report beside it", () => {
    nav.pathname = "/bas/reports";
    const html = renderToStaticMarkup(createElement(ReportsRunsScreen, { blurb: "", canAdminister: false }));
    expect(html.match(/data-testid="run-now"/g)).toHaveLength(1);
    expect(html).toMatch(new RegExp(`data-testid="run-now"[^>]*class="[^"]*${PRIMARY.replace(/[[\]()]/g, "\\$&")}`));
    expect(html).not.toContain('data-testid="new-report"');
    // The sub-page carries no description line.
    expect(html).not.toContain('data-testid="module-blurb"');
  });
});

// ---------------------------------------------------------------------------
// After a save
// ---------------------------------------------------------------------------

const LIBRARY: LibraryQuestionView[] = [...BAS_LIBRARY_QUESTIONS]
  .sort((a, b) => a.position - b.position)
  .map((q, i) => ({
    libraryQuestionId: String(i + 1),
    key: q.key,
    section: q.section,
    sectionLabel: sectionLabel(q.section),
    position: q.position,
    text: q.text,
    kind: q.kind,
    analysisFn: q.analysisFn ?? null,
    appliesToLabel: q.appliesToLabel,
    appliesToEquipment: [...q.appliesToEquipment],
    requiredRoles: [],
    requiredRolesText: "",
    minCoverage: 0.8,
    enabled: true,
    addedBy: null,
    createdAt: "2026-11-10T00:00:00.000Z",
  }));

const OPTIONS: ReportOptions = {
  sites: [{ siteId: "1", name: "Steel Place", timezone: NY, projectName: "Office", stations: [] }],
  companyEmailDomain: "phb1899.com",
  canAdminister: false,
  owners: [],
};

const NEXT_RUN = "2026-12-14T11:00:00.000Z";
const NEXT_RUN_WORDS = "Mon, 14 Dec 2026, 06:00 America/New_York (11:00 UTC)";

function detail(state: ReportState): ReportDetail {
  const first = LIBRARY[0]!;
  return {
    reportId: "7",
    name: "Weekly health",
    description: null,
    ownerEmployeeId: "o",
    ownerName: "Jim Schwarz",
    ownerEmail: "jim@phb1899.com",
    isOwner: true,
    site: { siteId: "1", name: "Steel Place", timezone: NY },
    stationsSelected: 0,
    stationsOnSite: 1,
    presetKey: null,
    presetLabel: null,
    analysisWindow: "7d",
    schedule: { kind: "weekly", weekdays: [1] },
    timeOfDay: "06:00",
    scheduleText: "Every Monday at 06:00 (America/New_York) · last 7 days",
    nextRunAt: state === "active" ? NEXT_RUN : null,
    state,
    questionCount: 1,
    recipientCount: 0,
    lastRun: null,
    runCount: 0,
    runRetentionMonths: null,
    pausedReason: null,
    createdAt: "2026-11-10T00:00:00.000Z",
    updatedAt: "2026-11-10T00:00:00.000Z",
    stationIds: [],
    stations: [],
    questions: [
      {
        questionId: "70",
        position: 1,
        kind: "library",
        text: first.text,
        libraryQuestionId: first.libraryQuestionId,
        libraryKey: first.key,
        section: first.section,
        sectionLabel: first.sectionLabel,
        libraryKind: first.kind,
        appliesToLabel: first.appliesToLabel,
        personalQuestionId: null,
      },
    ],
    recipients: [],
  };
}

/**
 * The editor's server, for report 7 in `state`: the four reads, the save,
 * the state change (which makes the report active, as the service does) and
 * the Run now request. `over` replaces any of them.
 */
function editorServer(state: ReportState, over: Routes = {}): Call[] {
  let current = detail(state);
  return stubFetch({
    [`GET ${BASE}/options`]: () => ({ data: OPTIONS }),
    [`GET ${BASE}/library`]: () => ({ data: LIBRARY }),
    [`GET ${BASE}/personal`]: () => ({ data: [] }),
    [`GET ${BASE}/7`]: () => ({ data: current }),
    [`PATCH ${BASE}/7`]: () => ({ data: { changed: true, nextRunAt: current.nextRunAt } }),
    [`POST ${BASE}/7/state`]: () => {
      current = { ...current, state: "active", nextRunAt: NEXT_RUN };
      return { data: { state: "active", nextRunAt: NEXT_RUN } };
    },
    [`POST ${BASE}/run-now`]: () => ({ data: { outcomes: [started("7", "900")] } }),
    ...over,
  });
}

const editor = (justSaved = false) =>
  createElement(ReportEditor, { reportId: "7", viewer: { email: "jim@phb1899.com", name: "Jim Schwarz" }, shell: { blurb: "", canAdminister: false }, justSaved });
const save = (host: ParentNode) => click(buttonNamed(host, "Save changes"));
const nameInput = (host: ParentNode) => host.querySelector<HTMLInputElement>("input[required]")!;

describe("after saving a report", () => {
  it("offers the two buttons only after a save, and only for a report that is a draft or paused", () => {
    const states: Array<ReportState | null> = ["draft", "paused", "active", "paused_owner_disabled", null];
    expect(states.map((state) => [offersActivation(state, true), offersActivation(state, false)])).toEqual([
      [true, false],
      [true, false],
      [false, false], // active: nothing to activate
      [false, false], // only an admin's owner transfer brings it back
      [false, false], // not loaded
    ]);
  });

  it("draws Activate as the secondary button and Activate and run now as the red one, in that order", () => {
    const html = renderToStaticMarkup(createElement(SavedReportActions, {}));
    expect(html.indexOf('data-testid="report-activate"')).toBeLessThan(html.indexOf('data-testid="report-activate-run"'));
    const [activate, activateRun] = html.split("</button>");
    expect(activate).toContain(">Activate");
    expect(activate).toContain(SECONDARY);
    expect(activate).not.toContain(PRIMARY);
    expect(activateRun).toContain(">Activate and run now");
    expect(activateRun).toContain(PRIMARY);
  });

  it("shows neither button before a save; after saving a PAUSED report shows both in the header, and Activate makes it active and says when it next runs", async () => {
    const calls = editorServer("paused");
    const host = await mount(editor());
    expect(host.textContent).toContain("Paused");
    expect(byTestId(host, "report-activate")).toBeNull();
    expect(byTestId(host, "report-activate-run")).toBeNull();

    await save(host);
    expect(posts(calls)).toEqual([`PATCH ${BASE}/7`]);
    expect(host.querySelector("[role='status']")!.textContent).toBe("Saved.");
    // Both, in the bar's actions slot - beside the tabs, at the top right.
    const activate = byTestId(host, "report-activate")!;
    const activateRun = byTestId(host, "report-activate-run")!;
    expect(activate.parentElement).toBe(activateRun.parentElement);
    expect(activate.parentElement!.parentElement!.tagName).toBe("NAV");
    expect(activate.className).toContain(SECONDARY);
    expect(activateRun.className).toContain(PRIMARY);
    // The person is taken back up to them.
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0 });
    // Pressing neither has changed nothing but the save: no state change, no run.
    expect(posts(calls)).toEqual([`PATCH ${BASE}/7`]);

    await click(activate);
    // Activation, and nothing else: no run was asked for.
    expect(posts(calls)).toEqual([`PATCH ${BASE}/7`, `POST ${BASE}/7/state`]);
    expect(calls.find((c) => c.path === `${BASE}/7/state`)!.body).toEqual({ action: "activate" });
    expect(host.querySelector("[role='status']")!.textContent).toBe(`Activated. Next run: ${NEXT_RUN_WORDS}.`);
    expect(host.textContent).toContain("Active");
    // Active now: the two buttons have nothing left to offer, and nobody was sent anywhere.
    expect(byTestId(host, "report-activate")).toBeNull();
    expect(byTestId(host, "report-activate-run")).toBeNull();
    expect(nav.pushed).toEqual([]);
  });

  it("Activate and run now activates, starts ONE run through the Run now request, and goes to the Reports tab", async () => {
    const calls = editorServer("paused");
    const host = await mount(editor());
    await save(host);
    await click(byTestId(host, "report-activate-run"));

    // Activation first, then the menu's own request for this one report.
    expect(posts(calls)).toEqual([`PATCH ${BASE}/7`, `POST ${BASE}/7/state`, `POST ${BASE}/run-now`]);
    expect(calls.find((c) => c.path === `${BASE}/7/state`)!.body).toEqual({ action: "activate" });
    expect(calls.find((c) => c.method === "POST" && c.path === `${BASE}/run-now`)!.body).toEqual({ reportIds: ["7"] });
    // To the Reports tab, where the run appears.
    expect(nav.pushed).toEqual(["/bas/reports"]);
  });

  it("says both things when the report was activated and the run was refused, and stays on the page", async () => {
    const calls = editorServer("paused", {
      [`POST ${BASE}/run-now`]: () => ({ data: { outcomes: [refused("7", "run_in_flight", IN_FLIGHT)] } }),
    });
    const host = await mount(editor());
    await save(host);
    await click(byTestId(host, "report-activate-run"));

    expect(posts(calls)).toEqual([`PATCH ${BASE}/7`, `POST ${BASE}/7/state`, `POST ${BASE}/run-now`]);
    expect(nav.pushed).toEqual([]);
    expect(host.querySelector("[role='status']")!.textContent).toBe(`Activated. Next run: ${NEXT_RUN_WORDS}.`);
    expect(host.querySelector("#bas-report-error")!.textContent).toBe(`The run did not start. ${IN_FLIGHT}`);
    expect(byTestId(host, "report-activate")).toBeNull();
  });

  it("starts no run when the activation itself is refused", async () => {
    const calls = editorServer("paused", {
      [`POST ${BASE}/7/state`]: () => ({ status: 409, error: { code: "report_not_ready", message: "Add at least one question before activating the report." } }),
    });
    const host = await mount(editor());
    await save(host);
    await click(byTestId(host, "report-activate-run"));

    expect(posts(calls)).toEqual([`PATCH ${BASE}/7`, `POST ${BASE}/7/state`]);
    expect(nav.pushed).toEqual([]);
    // Said at the section it is about, which takes the focus.
    const questions = host.querySelector("#bas-report-section-questions")!;
    expect(questions.querySelector("[role='alert']")!.textContent).toBe("Add at least one question before activating the report.");
    expect(document.activeElement).toBe(questions);
    // Still paused, so the buttons are still offered.
    expect(byTestId(host, "report-activate")).not.toBeNull();
  });

  it("shows neither button after saving a report that is already ACTIVE", async () => {
    const calls = editorServer("active");
    const host = await mount(editor());
    await save(host);
    expect(posts(calls)).toEqual([`PATCH ${BASE}/7`]);
    expect(host.querySelector("[role='status']")!.textContent).toBe("Saved.");
    expect(byTestId(host, "report-activate")).toBeNull();
    expect(byTestId(host, "report-activate-run")).toBeNull();
  });

  it("offers both at once on the page a NEW report's save opens, and a reload does not offer them again", async () => {
    window.history.replaceState(null, "", "/bas/reports/7?saved=1");
    editorServer("draft");
    const host = await mount(editor(true));
    expect(host.querySelector("[role='status']")!.textContent).toBe("Draft saved.");
    expect(byTestId(host, "report-activate")).not.toBeNull();
    expect(byTestId(host, "report-activate-run")).not.toBeNull();
    // The marker has been read and removed from the address.
    expect(window.location.pathname).toBe("/bas/reports/7");
    expect(window.location.search).toBe("");
  });

  it("takes the person to the field when a save fails validation: an empty name is said at the Name field, which takes the focus, and nothing is sent", async () => {
    const calls = editorServer("paused");
    const host = await mount(editor());
    await type(nameInput(host), "   ");
    await save(host);

    expect(posts(calls)).toEqual([]);
    const input = nameInput(host);
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.closest("label")!.querySelector("[role='alert']")!.textContent).toBe("Enter a name for the report.");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    // Not at the top as well, and a refused save offers nothing to activate.
    expect(host.querySelector("#bas-report-error")).toBeNull();
    expect(byTestId(host, "report-activate")).toBeNull();
  });

  it("takes the person to the field the SERVER refused: a name already taken is said at the Name field", async () => {
    const calls = editorServer("paused", {
      [`PATCH ${BASE}/7`]: () => ({ status: 409, error: { code: "name_taken", message: "You already have a report with that name." } }),
    });
    const host = await mount(editor());
    await save(host);

    expect(posts(calls)).toEqual([`PATCH ${BASE}/7`]);
    const input = nameInput(host);
    expect(document.activeElement).toBe(input);
    expect(input.closest("label")!.querySelector("[role='alert']")!.textContent).toBe("You already have a report with that name.");
    expect(byTestId(host, "report-activate")).toBeNull();
  });

  it("knows which part of the editor each refusal is about", () => {
    expect(fieldForSaveError("name_taken", "x")).toBe("name");
    expect(fieldForSaveError("site_not_found", "x")).toBe("building");
    expect(fieldForSaveError("invalid_schedule", "x")).toBe("schedule");
    expect(fieldForSaveError("report_not_ready", "Add at least one question before activating the report.")).toBe("questions");
    expect(fieldForSaveError("report_not_ready", "The schedule could not be read. Set it again before activating.")).toBe("schedule");
    expect(fieldForSaveError("validation_failed", "Enter a name for the report.")).toBe("name");
    expect(fieldForSaveError("validation_failed", "Choose at least one weekday.")).toBe("schedule");
    // A refusal that names nothing stays at the top of the page.
    expect(fieldForSaveError("unexpected", "Something went wrong.")).toBeNull();
    expect(fieldForSaveError("invalid_state", "This report is already active.")).toBeNull();
  });
});

describe("the two requests behind the buttons", () => {
  it("Activate sends the state change alone; Activate and run now sends it and then one Run now for that report", async () => {
    const calls = stubFetch({
      [`POST ${BASE}/7/state`]: () => ({ data: { state: "active", nextRunAt: NEXT_RUN } }),
      [`POST ${BASE}/run-now`]: () => ({ data: { outcomes: [started("7", "900")] } }),
    });
    expect(await activateSavedReport("7", false)).toEqual({ state: "active", nextRunAt: NEXT_RUN, run: null });
    expect(posts(calls)).toEqual([`POST ${BASE}/7/state`]);

    calls.length = 0;
    expect(await activateSavedReport("7", true)).toEqual({ state: "active", nextRunAt: NEXT_RUN, run: started("7", "900") });
    expect(calls.map((c) => [c.path, c.body])).toEqual([
      [`${BASE}/7/state`, { action: "activate" }],
      [`${BASE}/run-now`, { reportIds: ["7"] }],
    ]);
  });

  it("throws a refused activation and asks for no run; returns a refused run, because by then the report is active", async () => {
    const calls = stubFetch({
      [`POST ${BASE}/7/state`]: () => ({ status: 409, error: { code: "invalid_state", message: "This report is already active." } }),
      [`POST ${BASE}/run-now`]: () => ({ data: { outcomes: [started("7", "900")] } }),
    });
    await expect(activateSavedReport("7", true)).rejects.toMatchObject({ code: "invalid_state", message: "This report is already active." });
    expect(posts(calls)).toEqual([`POST ${BASE}/7/state`]);

    const later = stubFetch({
      [`POST ${BASE}/7/state`]: () => ({ data: { state: "active", nextRunAt: NEXT_RUN } }),
      [`POST ${BASE}/run-now`]: () => ({ data: { outcomes: [refused("7", "run_in_flight", IN_FLIGHT)] } }),
    });
    expect(await activateSavedReport("7", true)).toEqual({ state: "active", nextRunAt: NEXT_RUN, run: refused("7", "run_in_flight", IN_FLIGHT) });
    expect(posts(later)).toEqual([`POST ${BASE}/7/state`, `POST ${BASE}/run-now`]);
  });
});
