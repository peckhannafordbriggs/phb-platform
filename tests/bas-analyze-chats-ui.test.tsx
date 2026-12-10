// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * The Analyze screen with saved chats (2026-12-07), in a browser that is
 * jsdom and against a server that is a fetch mock recording every request.
 *
 *  - the panel lists the person's chats newest first, dated simply, a page
 *    at a time; an empty list and a failed load each say so;
 *  - choosing a chat reopens it with ONE GET and no POST - no question is
 *    asked on the person's behalf - and shows every turn as stored, with
 *    only the newest unfolding its rows;
 *  - everything stored is drawn as text: a name, a question, an answer or a
 *    cell that holds markup produces no element;
 *  - a first question sends `{ question }`; a follow-up sends
 *    `{ question, chatId }`; neither ever sends an earlier turn;
 *  - New chat empties the thread and the next question carries no chat id;
 *  - Rename and Delete are on the open chat's row; Delete asks first;
 *  - the panel starts open on a wide window, remembers a choice made there,
 *    and starts closed on a narrow one whatever was remembered;
 *  - the thread scrolls as it did, and the ask box is locked while an
 *    answer is being worked on (ported from the test of the thread this
 *    replaced).
 *
 * MUTATION RECORD, 2026-12-07. Each was applied to the source by a script,
 * this file run, the failing tests read from the output, and the source
 * restored byte for byte. What is written is what failed.
 *   - analyze.tsx submit: `askInChat(trimmed, null)` -> "a first question
 *     sends the question alone ... a follow-up names its chat", "a follow-up
 *     after switching chats" and "a chat deleted elsewhere" fail.
 *   - analyze.tsx startNewChat: `showChat(null)` dropped -> "New chat empties
 *     the thread ... carries no chat id", "a chat deleted elsewhere" and
 *     "confirming deletes that chat ... leaves a new chat on screen" fail.
 *   - analyze.tsx openChat: an `askInChat` added after the GET -> nine tests
 *     fail, first among them "asks nothing: one GET for the chat, no POST"
 *     and "a reload reopens the chat the address bar names, with no question
 *     asked"; the other seven are tests that count requests after a reopen.
 *   - analyze-chats.tsx: the title drawn with dangerouslySetInnerHTML ->
 *     "stored markup is text" fails, and so does the source-text test
 *     "nothing on the client stores a conversation or sends an earlier turn".
 *   - analyze-chats-client.ts initialPanelOpen: `preference ?? wide` -> the
 *     pure-rule test and "starts closed on a narrow window whatever was
 *     remembered" fail.
 *   - analyze.tsx togglePanel: the choice written on a narrow window too ->
 *     SURVIVED the first run: the test opened the panel with "1" already
 *     remembered, so the write changed nothing. The test now also closes it
 *     with the same button and reads the key; with that, "starts closed on a
 *     narrow window ..." fails.
 */

import { Analyze } from "@/app/(modules)/bas/analyze";
import {
  CHATS_PANEL_KEY,
  CHAT_GONE_NOTICE,
  OLD_THREAD_KEY_PREFIX,
  UNSAVED_NOTICE,
  appendPage,
  chatDayLabel,
  chatMeta,
  deleteSentence,
  describeOmitted,
  describeRowsKept,
  forgetBrowserThreads,
  initialPanelOpen,
  positionOf,
  readPanelPreference,
  savedTurns,
  setChatInUrl,
  withChatFirst,
  withChatReplaced,
  writePanelPreference,
  type ChatDetail,
  type ChatSummary,
  type ChatTurn,
} from "@/app/(modules)/bas/analyze-chats-client";
import { BAS_TABS } from "@/app/(modules)/bas/tabs";
import type { AnalyzeResult, Provenance, SavedResult } from "@/lib/modules/bas/analyze/types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// ------------------------------------------------------------------ fixtures

/** 10 AM in Cincinnati on Monday 7 December 2026 (EST): 15:00Z. */
const NOW = new Date("2026-12-07T15:00:00.000Z");

const provenance: Provenance = {
  timeRange: { start: "2026-10-01T00:00:00.000Z", end: "2026-10-08T00:00:00.000Z" },
  scope: "declared",
  points: [{ id: "1", name: "Zone Temp", site: "PHBoffice", station: "JACE", collected: true }],
  gaps: { totalHours: 0, mergedRows: 0, items: [] },
  unknownHorizon: { count: 0, names: [] },
  coverage: {
    earliest: "2026-09-01T00:00:00.000Z",
    latest: "2026-10-08T00:00:00.000Z",
    readings: 1200,
    neverCollected: [],
  },
  unclassifiedExcluded: 0,
  periodUndeclared: false,
  coverageShortfall: null,
};

function answered(answer: string, cell: string | number = 71.5): SavedResult {
  return {
    kind: "answered",
    answer,
    interpretation: "Average over the week.",
    sql: "SELECT avg(value_num) FROM bas_readings",
    table: { columns: ["avg"], rows: [[cell]], rowCount: 1, truncated: false, rowCap: 200 },
    provenance,
    durationMs: 1200,
    retried: false,
  };
}

function summary(id: string, title: string, over: Partial<ChatSummary> = {}): ChatSummary {
  return {
    id,
    title,
    lastAskedAt: NOW.toISOString(),
    createdAt: NOW.toISOString(),
    turns: 1,
    about: null,
    ...over,
  };
}

function storedTurn(id: string, position: number, question: string, result: SavedResult, over: Partial<ChatTurn> = {}): ChatTurn {
  return {
    id,
    position,
    askedAt: NOW.toISOString(),
    question,
    result,
    rowsKept: null,
    context: { sent: position - 1, omitted: 0 },
    ...over,
  };
}

// --------------------------------------------------------------- the "server"

interface Call {
  method: string;
  path: string;
  body: unknown;
}

interface Server {
  calls: Call[];
  /** Pages of the chat list, by cursor ("" is the first page). A function is called per request. */
  lists: Map<string, { chats: ChatSummary[]; nextCursor: string | null } | (() => Response)>;
  chats: Map<string, ChatDetail>;
  /** Answers for POSTs, in order; a function returns a response the test controls. */
  answers: Array<Response | ((body: { question: string; chatId?: string }) => Response | Promise<Response>)>;
  configured: boolean;
}

let server: Server;

const posts = () => server.calls.filter((call) => call.method === "POST");
const gets = (suffix: string) => server.calls.filter((call) => call.method === "GET" && call.path === suffix);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const notFound = () => json({ error: { code: "chat_not_found", message: "That chat was not found." } }, 404);

/** What the route returns for a saved answer: the result, the chat it is in, the stored turn. */
function saved(chat: ChatSummary, turn: ChatTurn): Response {
  return json({ data: { result: turn.result, chat, turn, saved: true, context: turn.context } });
}

const BASE = "/api/modules/bas/analyze";

function installServer(): void {
  server = { calls: [], lists: new Map(), chats: new Map(), answers: [], configured: true };
  server.lists.set("", { chats: [], nextCursor: null });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const parsed = new URL(url, "http://localhost");
      const pathName = parsed.pathname.slice(BASE.length) + parsed.search;
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      server.calls.push({ method, path: pathName, body });

      if (method === "GET" && pathName === "") {
        return json({ data: server.configured ? { configured: true, missing: [] } : { configured: false, missing: ["ANTHROPIC_API_KEY"] } });
      }
      if (method === "GET" && (pathName === "/chats" || pathName.startsWith("/chats?"))) {
        const page = server.lists.get(parsed.searchParams.get("before") ?? "");
        if (page === undefined) return json({ data: { chats: [], nextCursor: null } });
        return typeof page === "function" ? page() : json({ data: page });
      }
      const one = /^\/chats\/([^/?]+)$/.exec(pathName);
      if (one !== null) {
        const id = decodeURIComponent(one[1]!);
        const detail = server.chats.get(id);
        if (detail === undefined) return notFound();
        if (method === "GET") return json({ data: detail });
        if (method === "PATCH") {
          const renamed = { ...detail.chat, title: (body as { title: string }).title };
          server.chats.set(id, { ...detail, chat: renamed });
          return json({ data: renamed });
        }
        if (method === "DELETE") {
          server.chats.delete(id);
          return json({ data: { deleted: true } });
        }
      }
      if (method === "POST" && pathName === "") {
        const next = server.answers.shift();
        if (next === undefined) throw new Error("no scripted answer left");
        return typeof next === "function" ? next(body as { question: string; chatId?: string }) : next;
      }
      throw new Error(`unexpected request: ${method} ${pathName}`);
    }),
  );
}

/** A saved chat on the "server", and in the first page of the list. */
function haveChat(chat: ChatSummary, turns: ChatTurn[]): void {
  server.chats.set(chat.id, { chat: { ...chat, turns: turns.length }, turns });
  const first = server.lists.get("") as { chats: ChatSummary[]; nextCursor: string | null };
  server.lists.set("", { ...first, chats: [...first.chats, { ...chat, turns: turns.length }] });
}

// --------------------------------------------------------------------- render

const roots: Array<{ root: Root; host: HTMLDivElement }> = [];

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(props: { initialChatId?: string | null } = {}): Promise<HTMLDivElement> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });
  await act(async () => {
    root.render(createElement(Analyze, { initialChatId: props.initialChatId ?? null, now: () => NOW }));
  });
  await settle();
  await settle();
  return host;
}

async function unmountAll(): Promise<void> {
  for (const { root, host } of roots.splice(0)) {
    await act(async () => root.unmount());
    host.remove();
  }
}

const q = <T extends Element = HTMLElement>(host: ParentNode, testId: string): T | null =>
  host.querySelector<T>(`[data-testid="${testId}"]`);
const all = (host: ParentNode, testId: string): HTMLElement[] => [
  ...host.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`),
];

async function click(element: Element | null): Promise<void> {
  if (element === null) throw new Error("nothing to click");
  await act(async () => {
    (element as HTMLElement).click();
  });
  await settle();
}

async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Type into the ask box the way React sees it, then press Enter. */
async function ask(host: HTMLElement, question: string): Promise<void> {
  const textarea = host.querySelector("textarea") as HTMLTextAreaElement;
  await type(textarea, question);
  await act(async () => {
    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await settle();
}

const askedTexts = (host: HTMLElement) =>
  all(host, "bas-analyze-turn").map((turn) => q(turn, "bas-analyze-question")?.textContent);
const chatRows = (host: HTMLElement) => all(host, "bas-analyze-chat");
/** A row's name is the span that carries the full name as its title; the open row has a rule before it. */
const chatTitles = (host: HTMLElement) =>
  chatRows(host).map((row) => row.querySelector("button span[title]")?.textContent);
const openRow = (host: HTMLElement, id: string) =>
  chatRows(host).find((row) => row.getAttribute("data-chat-id") === id)!.querySelector("button")!;

/** A Storage of its own. */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => void items.set(k, v),
    removeItem: (k) => void items.delete(k),
    clear: () => items.clear(),
  };
}

/** The window is narrow (or wide) as far as `matchMedia` says; returns a way to cross the breakpoint. */
function windowIs(wide: boolean): (nowWide: boolean) => Promise<void> {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const state = { matches: wide };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      get matches() {
        return state.matches;
      },
      addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
    })),
  );
  return async (nowWide: boolean) => {
    state.matches = nowWide;
    await act(async () => {
      for (const listener of listeners) listener({ matches: nowWide } as MediaQueryListEvent);
    });
  };
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/bas/analyze");
  installServer();
});

afterEach(async () => {
  await unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ------------------------------------------------------------- the pure rules

describe("the rules beside the screen, without rendering", () => {
  it("dates a chat simply, on the company's calendar day", () => {
    expect(chatDayLabel("2026-12-07T14:00:00.000Z", NOW)).toBe("Today");
    expect(chatDayLabel("2026-12-06T20:00:00.000Z", NOW)).toBe("Yesterday");
    expect(chatDayLabel("2026-12-03T20:00:00.000Z", NOW)).toBe("Dec 3");
    expect(chatDayLabel("2025-12-03T20:00:00.000Z", NOW)).toBe("Dec 3, 2025");
    expect(chatDayLabel("not a date", NOW)).toBe("");
    // 9 PM on the 7th in Cincinnati is already the 8th in UTC. A chat from
    // 6:30 PM the same evening is still Today, and one from 10 PM the night
    // before is Yesterday - not "Today" and "Yesterday" shifted by five hours.
    const evening = new Date("2026-12-08T02:00:00.000Z");
    expect(chatDayLabel("2026-12-07T23:30:00.000Z", evening)).toBe("Today");
    expect(chatDayLabel("2026-12-07T03:00:00.000Z", evening)).toBe("Yesterday");
    // 1 January: yesterday was last year, and still reads Yesterday.
    expect(chatDayLabel("2026-12-31T18:00:00.000Z", new Date("2027-01-01T15:00:00.000Z"))).toBe("Yesterday");
  });

  it("puts the building or project beside the date when one is known", () => {
    expect(chatMeta(summary("1", "x"), NOW)).toBe("Today");
    expect(chatMeta(summary("1", "x", { about: { kind: "building", name: "PHBoffice" } }), NOW)).toBe("Today · PHBoffice");
    expect(chatMeta(summary("1", "x", { about: { kind: "project", name: "CEI" }, lastAskedAt: "2026-11-03T15:00:00.000Z" }), NOW)).toBe("Nov 3 · CEI");
  });

  it("opens the panel on a wide window unless the person closed it, and never on a narrow one", () => {
    expect(initialPanelOpen(true, null)).toBe(true);
    expect(initialPanelOpen(true, true)).toBe(true);
    expect(initialPanelOpen(true, false)).toBe(false);
    expect(initialPanelOpen(false, null)).toBe(false);
    expect(initialPanelOpen(false, true)).toBe(false);
  });

  it("remembers open or closed in the store it is given, and survives a store that refuses", () => {
    const store = memoryStorage();
    expect(readPanelPreference(store)).toBeNull();
    writePanelPreference(store, false);
    expect(store.getItem(CHATS_PANEL_KEY)).toBe("0");
    expect(readPanelPreference(store)).toBe(false);
    writePanelPreference(store, true);
    expect(readPanelPreference(store)).toBe(true);
    store.setItem(CHATS_PANEL_KEY, "garbage");
    expect(readPanelPreference(store)).toBeNull();
    expect(readPanelPreference(null)).toBeNull();
    const refusing = {
      ...memoryStorage(),
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("full");
      },
    } as Storage;
    expect(readPanelPreference(refusing)).toBeNull();
    expect(() => writePanelPreference(refusing, true)).not.toThrow();
    expect(() => writePanelPreference(null, true)).not.toThrow();
  });

  it("sweeps what the earlier mechanism left in the browser, and nothing else", () => {
    const store = memoryStorage();
    store.setItem(`${OLD_THREAD_KEY_PREFIX}:v1:someone:2026-12-06`, "{}");
    store.setItem(`${OLD_THREAD_KEY_PREFIX}:v1:someone:2026-12-07`, "{}");
    store.setItem(CHATS_PANEL_KEY, "0");
    store.setItem("phb.other", "kept");
    forgetBrowserThreads(store);
    expect([...Array(store.length).keys()].map((i) => store.key(i)).sort()).toEqual([CHATS_PANEL_KEY, "phb.other"].sort());
    expect(() => forgetBrowserThreads(null)).not.toThrow();
  });

  it("keeps the list in order: an asked-in chat first, a renamed one in place, a second page without repeats", () => {
    const a = summary("1", "a");
    const b = summary("2", "b");
    const c = summary("3", "c");
    expect(withChatFirst([a, b, c], { ...c, turns: 2 }).map((chat) => [chat.id, chat.turns])).toEqual([["3", 2], ["1", 1], ["2", 1]]);
    expect(withChatFirst([a, b], c).map((chat) => chat.id)).toEqual(["3", "1", "2"]);
    expect(withChatReplaced([a, b, c], { ...b, title: "B!" }).map((chat) => chat.title)).toEqual(["a", "B!", "c"]);
    expect(appendPage([a, b], [b, c]).map((chat) => chat.id)).toEqual(["1", "2", "3"]);
  });

  it("says what is true of a reopened turn, and nothing when nothing is", () => {
    expect(describeOmitted(0)).toBe("");
    expect(describeOmitted(1)).toBe("The first question of this chat was too far back to be given to this answer.");
    expect(describeOmitted(4)).toBe("The first 4 questions of this chat were too far back to be given to this answer.");
    expect(describeRowsKept(null)).toBe("");
    expect(describeRowsKept({ kept: 62, of: 200 })).toBe("The first 62 of the 200 rows shown at the time were kept with this chat.");
    expect(deleteSentence(summary("1", "x", { turns: 1 }))).toBe(
      "The chat and its 1 saved answer are removed for good. The audit log keeps its record that each question was asked.",
    );
    expect(deleteSentence(summary("1", "x", { turns: 7 }))).toContain("its 7 saved answers");
  });

  it("finds a stored turn's place in the chat on screen, by its id", () => {
    const detail: ChatDetail = {
      chat: summary("9", "x"),
      turns: [storedTurn("41", 1, "q1", answered("a1")), storedTurn("44", 2, "q2", answered("a2"))],
    };
    const turns = savedTurns(detail);
    expect(turns.map((entry) => entry.key)).toEqual(["saved-41", "saved-44"]);
    expect(positionOf(turns, "44")).toBe(2);
    expect(positionOf(turns, "999")).toBeNull();
  });

  it("keeps the open chat's id in the address bar and nothing else about it", () => {
    window.history.replaceState(null, "", "/bas/analyze?site=3#x");
    setChatInUrl("42");
    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/bas/analyze?site=3&chat=42#x");
    setChatInUrl(null);
    expect(window.location.search).toBe("?site=3");
  });
});

// ------------------------------------------------------------------ the panel

describe("the chats panel", () => {
  it("lists the person's chats in the order the server gave, dated simply, with the building where known", async () => {
    server.lists.set("", {
      chats: [
        summary("3", "Office zone temperatures", { about: { kind: "building", name: "PHBoffice" } }),
        summary("2", "Stale points at the lab", { lastAskedAt: "2026-12-06T20:00:00.000Z" }),
        summary("1", "Collector runs in November", { lastAskedAt: "2026-11-20T20:00:00.000Z", about: { kind: "project", name: "CEI" } }),
      ],
      nextCursor: null,
    });
    const host = await render();

    expect(gets("/chats")).toHaveLength(1);
    expect(chatTitles(host)).toEqual(["Office zone temperatures", "Stale points at the lab", "Collector runs in November"]);
    expect(chatRows(host).map((row) => row.querySelector("button span[title] + span")?.textContent)).toEqual([
      "Today · PHBoffice",
      "Yesterday",
      "Nov 20 · CEI",
    ]);
    // No chat is open, so no row offers Rename or Delete.
    expect(q(host, "bas-analyze-chat-rename")).toBeNull();
    expect(q(host, "bas-analyze-chat-delete")).toBeNull();
    expect(q(host, "bas-analyze-chats-more")).toBeNull();
    // Listing asked nothing on the person's behalf.
    expect(posts()).toHaveLength(0);
  });

  it("says so when there are none, and when the list could not be loaded - and tries again", async () => {
    const host = await render();
    expect(q(host, "bas-analyze-chats-list")!.textContent).toContain("No saved chats yet.");
    await unmountAll();

    let fail = true;
    server.lists.set("", () =>
      fail ? json({ error: { code: "unexpected", message: "boom" } }, 500) : json({ data: { chats: [summary("1", "Back again")], nextCursor: null } }),
    );
    const second = await render();
    expect(q(second, "bas-analyze-chats-list")!.textContent).toContain("Your chats could not be loaded.");
    expect(chatRows(second)).toHaveLength(0);
    fail = false;
    await click(q(second, "bas-analyze-chats-retry"));
    expect(chatTitles(second)).toEqual(["Back again"]);
    expect(q(second, "bas-analyze-chats-list")!.textContent).not.toContain("could not be loaded");
  });

  it("loads more on demand, with the cursor the last page gave, and never shows a chat twice", async () => {
    server.lists.set("", { chats: [summary("5", "five"), summary("4", "four")], nextCursor: "1700:4" });
    // Chat 4 was asked in between the two requests and is on both pages.
    server.lists.set("1700:4", { chats: [summary("4", "four"), summary("3", "three")], nextCursor: null });
    const host = await render();
    expect(chatTitles(host)).toEqual(["five", "four"]);

    await click(q(host, "bas-analyze-chats-more"));

    expect(gets(`/chats?before=${encodeURIComponent("1700:4")}`)).toHaveLength(1);
    expect(chatTitles(host)).toEqual(["five", "four", "three"]);
    expect(q(host, "bas-analyze-chats-more")).toBeNull();
  });
});

// ------------------------------------------------------------------ reopening

describe("reopening a chat", () => {
  const first = storedTurn("41", 1, "first question?", answered("First answer."));
  const second = storedTurn("44", 2, "second question?", answered("Second answer.", 68));

  it("asks nothing: one GET for the chat, no POST, and every turn as stored - only the newest unfolds its rows", async () => {
    haveChat(summary("7", "A saved chat"), [first, second]);
    haveChat(summary("8", "Another"), [storedTurn("50", 1, "other?", answered("Other."))]);
    const host = await render();
    expect(q(host, "bas-analyze-thread")).toBeNull();

    await click(openRow(host, "7"));

    expect(gets("/chats/7")).toHaveLength(1);
    expect(posts()).toHaveLength(0);
    expect(askedTexts(host)).toEqual(["first question?", "second question?"]);
    const turns = all(host, "bas-analyze-turn");
    expect(turns[0]!.textContent).toContain("First answer.");
    expect(turns[0]!.textContent).toContain("What was actually queried");
    expect(turns[1]!.textContent).toContain("Second answer.");
    const rows = all(host, "bas-analyze-rows");
    expect(rows.map((row) => [row.tagName, row.getAttribute("data-folded")])).toEqual([
      ["DETAILS", "true"],
      ["DIV", "false"],
    ]);
    expect(rows[1]!.querySelector("table")!.textContent).toContain("68");

    // The open chat is marked, named in the address bar, and its row - only
    // its row - offers Rename and Delete.
    expect(openRow(host, "7").getAttribute("aria-current")).toBe("true");
    expect(openRow(host, "8").getAttribute("aria-current")).toBeNull();
    expect(window.location.search).toBe("?chat=7");
    expect(all(host, "bas-analyze-chat-rename")).toHaveLength(1);
    expect(chatRows(host)[0]!.contains(q(host, "bas-analyze-chat-rename"))).toBe(true);

    // Choosing the chat that is already open does not fetch it again.
    await click(openRow(host, "7"));
    expect(gets("/chats/7")).toHaveLength(1);
    // Nothing was kept in the browser: the chat is the server's.
    expect(Object.keys(window.sessionStorage)).toEqual([]);
    expect(Object.keys(window.localStorage)).toEqual([]);
  });

  /**
   * 2026-12-10: "What was actually queried" is a dropdown, closed by default.
   * The earlier answers of a saved chat are closed with the newest, and what
   * a person opened is not kept: leaving the chat and coming back, or a
   * reload, shows every one closed again. The dropdown's own rules are in
   * tests/bas-analyze-evidence-dropdown.test.tsx; this is the chat's half.
   */
  it("every answer's 'What was actually queried' is closed, the earlier ones too, and closed again when the chat is reopened", async () => {
    const withGaps: SavedResult = {
      ...answered("First answer."),
      provenance: {
        ...(answered("x") as Extract<SavedResult, { kind: "answered" }>).provenance,
        gaps: {
          totalHours: 971.8,
          mergedRows: 0,
          items: Array.from({ length: 18 }, (_, i) => ({
            pointId: "1",
            pointName: "Zone Temp",
            start: new Date(Date.UTC(2026, 8, 14, i)).toISOString(),
            end: new Date(Date.UTC(2026, 8, 14, i + 1)).toISOString(),
            hours: 971.8 / 18,
            cause: "collector_down",
          })),
        },
      },
    } as SavedResult;
    haveChat(summary("7", "A saved chat"), [storedTurn("41", 1, "first question?", withGaps), second]);
    haveChat(summary("8", "Another"), [storedTurn("50", 1, "other?", answered("Other."))]);
    const host = await render();
    await click(openRow(host, "7"));

    const toggles = () => all(host, "bas-analyze-evidence-toggle");
    const regions = () => all(host, "bas-analyze-evidence-region") as HTMLElement[];
    expect(toggles()).toHaveLength(2);
    expect(toggles().map((t) => t.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
    expect(regions().map((r) => r.hidden)).toEqual([true, true]);
    // The earlier answer's warning is on its closed header; the newest has none.
    expect(toggles()[0]!.textContent).toBe("What was actually queried18 gaps, 971.8 hours with no readings");
    expect(toggles()[1]!.textContent).toBe("What was actually queried");
    // The answers themselves are not folded.
    expect(all(host, "bas-analyze-turn")[0]!.textContent).toContain("First answer.");

    // Open the earlier one: it alone opens.
    await click(toggles()[0]!);
    expect(toggles().map((t) => t.getAttribute("aria-expanded"))).toEqual(["true", "false"]);
    expect(regions().map((r) => r.hidden)).toEqual([false, true]);

    // Leave for another chat and come back: closed again, and nothing was kept.
    await click(openRow(host, "8"));
    await click(openRow(host, "7"));
    expect(toggles().map((t) => t.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
    expect(Object.keys(window.sessionStorage)).toEqual([]);
    expect(Object.keys(window.localStorage)).toEqual([]);
    expect(posts()).toHaveLength(0);

    // A reload of the same chat: closed.
    await click(toggles()[1]!);
    expect(toggles()[1]!.getAttribute("aria-expanded")).toBe("true");
    await unmountAll();
    const reloaded = await render({ initialChatId: "7" });
    expect(all(reloaded, "bas-analyze-evidence-toggle").map((t) => t.getAttribute("aria-expanded"))).toEqual([
      "false",
      "false",
    ]);
  });

  /**
   * 2026-12-10, later the same day: one answer starts OPEN. When no summary
   * could be written the answer is a fixed sentence ending "Read the table
   * directly", and the table is inside the section. A saved chat holds that
   * sentence as the turn's answer, so a reopened chat opens that turn's
   * section and no other's.
   */
  it("a saved turn whose answer is 'read the table directly' is reopened with its section open; the others stay closed", async () => {
    const fallback = answered(
      "The rows below were retrieved, but no summary could be written for them. Read the table directly.",
      68.2,
    );
    haveChat(summary("7", "A saved chat"), [
      storedTurn("41", 1, "first question?", answered("First answer.")),
      storedTurn("42", 2, "second question?", fallback),
      storedTurn("43", 3, "third question?", answered("Third answer.")),
    ]);
    haveChat(summary("8", "Another"), [storedTurn("50", 1, "other?", answered("Other."))]);
    const host = await render();
    await click(openRow(host, "7"));

    const expanded = () => all(host, "bas-analyze-evidence-toggle").map((t) => t.getAttribute("aria-expanded"));
    const regions = () => all(host, "bas-analyze-evidence-region") as HTMLElement[];
    expect(expanded()).toEqual(["false", "true", "false"]);
    expect(regions().map((r) => r.hidden)).toEqual([true, false, true]);
    // What it points to is there to read: the stored row, inside the open region.
    expect(regions()[1]!.textContent).toContain("68.2");

    // Closed by hand, then the chat left and reopened: open again, by the
    // answer's own rule. Nothing was kept, and nothing was asked.
    await click(all(host, "bas-analyze-evidence-toggle")[1]!);
    expect(expanded()).toEqual(["false", "false", "false"]);
    await click(openRow(host, "8"));
    await click(openRow(host, "7"));
    expect(expanded()).toEqual(["false", "true", "false"]);
    expect(Object.keys(window.sessionStorage)).toEqual([]);
    expect(Object.keys(window.localStorage)).toEqual([]);
    expect(posts()).toHaveLength(0);
  });

  it("a reload reopens the chat the address bar names, with no question asked", async () => {
    haveChat(summary("7", "A saved chat"), [first, second]);
    const host = await render({ initialChatId: "7" });
    expect(gets("/chats/7")).toHaveLength(1);
    expect(posts()).toHaveLength(0);
    expect(askedTexts(host)).toEqual(["first question?", "second question?"]);
    expect(window.location.search).toBe("?chat=7");
  });

  it("an id in the address bar that is not a number is dropped without a request; one that is gone says so", async () => {
    window.history.replaceState(null, "", "/bas/analyze?chat=abc");
    const host = await render({ initialChatId: "abc" });
    expect(server.calls.filter((call) => call.path.startsWith("/chats/"))).toEqual([]);
    expect(window.location.search).toBe("");
    expect(q(host, "bas-analyze-notice")).toBeNull();
    await unmountAll();

    const gone = await render({ initialChatId: "999" });
    expect(gets("/chats/999")).toHaveLength(1);
    expect(q(gone, "bas-analyze-notice")!.textContent).toBe(CHAT_GONE_NOTICE);
    expect(q(gone, "bas-analyze-thread")).toBeNull();
    expect(window.location.search).toBe("");
    // The screen is a new chat: the ask box works.
    expect((gone.querySelector("textarea") as HTMLTextAreaElement).disabled).toBe(false);
  });

  it("stored markup is text: a name, a question, an answer and a cell that hold HTML produce no element", async () => {
    const payload = `<img src=x onerror="window.__pwned = 1"><script>window.__pwned = 2</script><b>bold</b>`;
    haveChat(summary("7", payload, { about: { kind: "building", name: payload } }), [
      storedTurn("41", 1, payload, answered(payload, payload)),
      storedTurn("42", 2, payload, { kind: "clarify", question: payload, interpretation: payload }),
      storedTurn("43", 3, payload, {
        kind: "cannot_answer",
        reason: payload,
        attempts: [{ sql: payload, error: payload, ran: true }],
        retried: true,
      }),
      storedTurn("44", 4, payload, {
        kind: "from_prior",
        answer: payload,
        interpretation: payload,
        source: { id: "41", question: payload, kind: "answered" },
        durationMs: 1,
        retried: false,
      }),
    ]);
    const host = await render({ initialChatId: "7" });

    expect(all(host, "bas-analyze-turn")).toHaveLength(4);
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("b")).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    // It is all there, as the characters that were stored.
    expect(chatTitles(host)).toEqual([payload]);
    expect(askedTexts(host)).toEqual([payload, payload, payload, payload]);
    expect(host.textContent!.split(payload).length - 1).toBeGreaterThanOrEqual(10);

    // The same in the delete confirmation, which names the chat.
    await click(q(host, "bas-analyze-chat-delete"));
    const dialog = q(document.body, "bas-analyze-chat-delete-dialog")!;
    expect(dialog.textContent).toContain(payload);
    expect(dialog.querySelector("img")).toBeNull();
  });

  it("says, under a reopened turn, when older turns were not given to it and when fewer rows were kept", async () => {
    haveChat(summary("7", "Long chat"), [
      storedTurn("41", 1, "plain?", answered("Plain.")),
      storedTurn("44", 2, "late?", answered("Late."), { context: { sent: 6, omitted: 3 }, rowsKept: { kept: 62, of: 200 } }),
    ]);
    const host = await render({ initialChatId: "7" });
    const turns = all(host, "bas-analyze-turn");
    expect(q(turns[0]!, "bas-analyze-turn-notes")).toBeNull();
    const notes = q(turns[1]!, "bas-analyze-turn-notes")!;
    expect(notes.textContent).toContain("The first 3 questions of this chat were too far back to be given to this answer.");
    expect(notes.textContent).toContain("The first 62 of the 200 rows shown at the time were kept with this chat.");
  });
});

// --------------------------------------------------------------------- asking

describe("asking: a chat id is all the browser says about what came before", () => {
  const chat = summary("12", "first question?");
  const turn1 = storedTurn("101", 1, "first question?", answered("First answer."));
  const turn2 = storedTurn("102", 2, "second question?", answered("Second answer."));

  it("a first question sends the question alone; its chat appears in the list and becomes the open one; a follow-up names its chat", async () => {
    server.answers = [saved(chat, turn1), saved({ ...chat, turns: 2 }, turn2)];
    const host = await render();
    expect(chatRows(host)).toHaveLength(0);

    await ask(host, "first question?");

    expect(posts()[0]!.body).toEqual({ question: "first question?" });
    expect(chatTitles(host)).toEqual(["first question?"]);
    expect(openRow(host, "12").getAttribute("aria-current")).toBe("true");
    expect(window.location.search).toBe("?chat=12");
    expect(askedTexts(host)).toEqual(["first question?"]);

    await ask(host, "second question?");

    // The whole body: the question and the chat it belongs to. No earlier
    // turn, no rows, no answer text - the server reads those from its own tables.
    expect(posts()[1]!.body).toEqual({ question: "second question?", chatId: "12" });
    expect(JSON.stringify(posts()[1]!.body)).not.toContain("First answer.");
    expect(askedTexts(host)).toEqual(["first question?", "second question?"]);
    // Asking never re-reads the chat: the answer carried its own stored turn.
    expect(server.calls.filter((call) => call.path.startsWith("/chats/"))).toEqual([]);
  });

  it("New chat empties the thread, clears the address bar, and the next question carries no chat id", async () => {
    haveChat(chat, [turn1]);
    const fresh = summary("13", "a new subject?");
    server.answers = [saved(fresh, storedTurn("110", 1, "a new subject?", answered("Fresh.")))];
    const host = await render({ initialChatId: "12" });
    expect(askedTexts(host)).toEqual(["first question?"]);

    await click(q(host, "bas-analyze-new-chat"));

    expect(q(host, "bas-analyze-thread")).toBeNull();
    expect(window.location.search).toBe("");
    expect(chatRows(host).every((row) => row.querySelector("button")!.getAttribute("aria-current") === null)).toBe(true);
    // The examples are back where the thread was.
    expect(host.textContent).toContain("Things people ask:");

    await ask(host, "a new subject?");

    expect(posts()).toHaveLength(1);
    expect(posts()[0]!.body).toEqual({ question: "a new subject?" });
    // The new chat is first; the earlier one is still there, untouched.
    expect(chatTitles(host)).toEqual(["a new subject?", "first question?"]);
    expect(openRow(host, "13").getAttribute("aria-current")).toBe("true");
    expect(askedTexts(host)).toEqual(["a new subject?"]);
  });

  it("a follow-up after switching chats names the chat on screen, not the one asked in before", async () => {
    haveChat(chat, [turn1]);
    const other = summary("20", "Another chat");
    haveChat(other, [storedTurn("200", 1, "other first?", answered("Other."))]);
    server.answers = [
      saved({ ...chat, turns: 2 }, turn2),
      saved({ ...other, turns: 2 }, storedTurn("201", 2, "and here?", answered("Here."))),
    ];
    const host = await render({ initialChatId: "12" });
    await ask(host, "second question?");
    await click(openRow(host, "20"));
    await ask(host, "and here?");

    expect(posts().map((call) => call.body)).toEqual([
      { question: "second question?", chatId: "12" },
      { question: "and here?", chatId: "20" },
    ]);
    expect(askedTexts(host)).toEqual(["other first?", "and here?"]);
    // The chat asked in last is first in the list.
    expect(chatRows(host).map((row) => row.getAttribute("data-chat-id"))).toEqual(["20", "12"]);
  });

  it("an answer that arrives after the person moved to another chat is not put in the chat now on screen", async () => {
    haveChat(chat, [turn1]);
    const other = summary("20", "Another chat");
    haveChat(other, [storedTurn("200", 1, "other first?", answered("Other."))]);
    let release: (response: Response) => void = () => {};
    server.answers = [() => new Promise<Response>((resolve) => (release = resolve))];
    const host = await render({ initialChatId: "12" });

    await ask(host, "slow question?");
    expect(q(host, "bas-analyze-pending")).not.toBeNull();
    await click(openRow(host, "20"));
    expect(askedTexts(host)).toEqual(["other first?"]);
    expect(q(host, "bas-analyze-pending")).toBeNull();

    await act(async () => release(saved({ ...chat, turns: 2 }, storedTurn("102", 2, "slow question?", answered("Late.")))));
    await settle();

    // Chat 20 is still what is on screen, exactly as it was...
    expect(askedTexts(host)).toEqual(["other first?"]);
    expect(host.textContent).not.toContain("Late.");
    // ...and the list knows chat 12 was asked in: it moved to the top.
    expect(chatRows(host).map((row) => row.getAttribute("data-chat-id"))).toEqual(["12", "20"]);
    expect((host.querySelector("textarea") as HTMLTextAreaElement).disabled).toBe(false);
  });

  it("an answer that could not be saved is shown, and said to be unsaved", async () => {
    server.answers = [json({ data: { result: answered("Paid for."), chat: null, turn: null, saved: false, context: { sent: 0, omitted: 0 } } })];
    const host = await render();
    await ask(host, "will this keep?");

    expect(askedTexts(host)).toEqual(["will this keep?"]);
    expect(host.textContent).toContain("Paid for.");
    expect(q(host, "bas-analyze-unsaved")!.textContent).toBe(UNSAVED_NOTICE);
    // No chat was made of it: nothing in the list, nothing in the address bar.
    expect(chatRows(host)).toHaveLength(0);
    expect(window.location.search).toBe("");
  });

  it("a chat deleted elsewhere: the question is handed back, the screen is a new chat, and a sentence says why", async () => {
    haveChat(chat, [turn1]);
    server.answers = [notFound()];
    const host = await render({ initialChatId: "12" });

    await ask(host, "is it still there?");

    expect(posts()[0]!.body).toEqual({ question: "is it still there?", chatId: "12" });
    expect(q(host, "bas-analyze-notice")!.textContent).toBe(CHAT_GONE_NOTICE);
    expect(q(host, "bas-analyze-thread")).toBeNull();
    expect(chatRows(host)).toHaveLength(0);
    expect(window.location.search).toBe("");
    // Not asked without its context, and not lost: it is back in the box.
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("is it still there?");
    expect(posts()).toHaveLength(1);
  });

  it("a tab from before chats were saved is told to reload, in the server's words", async () => {
    server.answers = [
      json({ error: { code: "validation_failed", message: "This tab is from before chats were saved. Reload the page and ask again." } }, 422),
    ];
    const host = await render();
    await ask(host, "anything?");
    const turns = all(host, "bas-analyze-turn");
    expect(turns).toHaveLength(1);
    expect(turns[0]!.querySelector('[role="alert"]')!.textContent).toBe(
      "This tab is from before chats were saved. Reload the page and ask again.",
    );
  });

  it("while an answer is being worked on, the question sits in the thread and nothing else can be sent", async () => {
    let release: (response: Response) => void = () => {};
    server.answers = [() => new Promise<Response>((resolve) => (release = resolve))];
    const host = await render();

    await ask(host, "slow question?");
    const pending = q(host, "bas-analyze-pending")!;
    expect(pending.textContent).toContain("slow question?");
    expect(pending.textContent).toContain("Working…");
    expect(pending.querySelector('[aria-busy="true"]')).not.toBeNull();
    const textarea = host.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea.disabled).toBe(true);
    expect((host.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);

    await ask(host, "second question?");
    expect(posts()).toHaveLength(1);
    expect(all(host, "bas-analyze-pending")).toHaveLength(1);

    await act(async () => release(saved(summary("30", "slow question?"), storedTurn("300", 1, "slow question?", answered("Done.")))));
    await settle();
    expect(q(host, "bas-analyze-pending")).toBeNull();
    expect(askedTexts(host)).toEqual(["slow question?"]);
    expect(textarea.disabled).toBe(false);
  });

  it("a request that fails is a turn on screen with the server's message, and is not part of the chat", async () => {
    server.answers = [
      json({ error: { code: "rate_limited", message: "slow down" } }, 429),
      saved(chat, turn1),
    ];
    const host = await render();
    await ask(host, "too fast?");
    await ask(host, "first question?");

    const turns = all(host, "bas-analyze-turn");
    expect(turns).toHaveLength(2);
    expect(turns[0]!.querySelector('[role="alert"]')).not.toBeNull();
    expect(turns[0]!.textContent).toContain("too fast?");
    expect(turns[1]!.textContent).toContain("First answer.");
    // The failed question started no chat: the next one was still a first question.
    expect(posts().map((call) => call.body)).toEqual([{ question: "too fast?" }, { question: "first question?" }]);
  });

  it("not configured: the box is locked and says why, and the chats can still be read", async () => {
    server.configured = false;
    haveChat(chat, [turn1]);
    const host = await render();
    expect((host.querySelector("textarea") as HTMLTextAreaElement).disabled).toBe(true);
    expect(host.textContent).toContain("Analyze is not configured on this server.");
    await click(openRow(host, "12"));
    expect(askedTexts(host)).toEqual(["first question?"]);
    expect(posts()).toHaveLength(0);
  });
});

// ---------------------------------------------------------- rename and delete

describe("rename and delete, on the open chat's row", () => {
  const chat = summary("12", "first question?");
  const other = summary("20", "Another chat");
  const turn1 = storedTurn("101", 1, "first question?", answered("First answer."));

  beforeEach(() => {
    haveChat(chat, [turn1, storedTurn("102", 2, "second?", answered("Second."))]);
    haveChat(other, [storedTurn("200", 1, "other?", answered("Other."))]);
  });

  it("renames in place: one PATCH with the name, the row keeps its position, and the thread is untouched", async () => {
    const host = await render({ initialChatId: "20" });
    expect(chatRows(host).map((row) => row.getAttribute("data-chat-id"))).toEqual(["12", "20"]);

    await click(q(host, "bas-analyze-chat-rename"));
    const input = q<HTMLInputElement>(host, "bas-analyze-chat-name")!;
    expect(input.value).toBe("Another chat");
    expect(input.maxLength).toBe(120);
    await type(input, "  Lab,   stale points ");
    await click(q(host, "bas-analyze-chat-name-save"));

    const patches = server.calls.filter((call) => call.method === "PATCH");
    expect(patches).toEqual([{ method: "PATCH", path: "/chats/20", body: { title: "Lab, stale points" } }]);
    expect(chatTitles(host)).toEqual(["first question?", "Lab, stale points"]);
    expect(q(host, "bas-analyze-chat-name")).toBeNull();
    expect(askedTexts(host)).toEqual(["other?"]);
    expect(posts()).toHaveLength(0);
  });

  it("Escape and Cancel leave the name alone; an unchanged or empty name sends nothing; a refusal shows its sentence", async () => {
    const host = await render({ initialChatId: "12" });
    await click(q(host, "bas-analyze-chat-rename"));
    const input = () => q<HTMLInputElement>(host, "bas-analyze-chat-name")!;
    await act(async () => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(q(host, "bas-analyze-chat-name")).toBeNull();

    await click(q(host, "bas-analyze-chat-rename"));
    await click(q(host, "bas-analyze-chat-name-cancel"));
    expect(q(host, "bas-analyze-chat-name")).toBeNull();

    await click(q(host, "bas-analyze-chat-rename"));
    await click(q(host, "bas-analyze-chat-name-save"));
    expect(q(host, "bas-analyze-chat-name")).toBeNull();

    await click(q(host, "bas-analyze-chat-rename"));
    await type(input(), "   ");
    expect(q<HTMLButtonElement>(host, "bas-analyze-chat-name-save")!.disabled).toBe(true);
    expect(server.calls.filter((call) => call.method === "PATCH")).toEqual([]);

    // The server says no: the form stays, with the sentence.
    server.chats.delete("12");
    await type(input(), "A new name");
    await click(q(host, "bas-analyze-chat-name-save"));
    expect(q(host, "bas-analyze-chat-name")).not.toBeNull();
    expect(host.querySelector('form [role="alert"]')!.textContent).toBe("That chat was not found.");
    expect(chatTitles(host)).toEqual(["first question?", "Another chat"]);
  });

  it("Delete asks first, naming the chat and what goes; Cancel sends nothing", async () => {
    const host = await render({ initialChatId: "12" });
    await click(q(host, "bas-analyze-chat-delete"));

    const dialog = q(document.body, "bas-analyze-chat-delete-dialog")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.querySelector("h2")!.textContent).toBe("Delete “first question?”?");
    expect(dialog.textContent).toContain("The chat and its 2 saved answers are removed for good.");
    expect(dialog.textContent).toContain("The audit log keeps its record that each question was asked.");
    expect(q(dialog, "bas-analyze-chat-delete-confirm")!.textContent).toBe("Delete chat");
    // Cancel has the focus, so Enter on the open dialog never deletes.
    expect(document.activeElement).toBe(q(dialog, "bas-analyze-chat-delete-cancel"));

    await click(q(dialog, "bas-analyze-chat-delete-cancel"));
    expect(q(document.body, "bas-analyze-chat-delete-dialog")).toBeNull();
    expect(server.calls.filter((call) => call.method === "DELETE")).toEqual([]);
    expect(chatRows(host)).toHaveLength(2);
    expect(askedTexts(host)).toEqual(["first question?", "second?"]);
  });

  it("confirming deletes that chat, takes it off the list, and leaves a new chat on screen", async () => {
    const host = await render({ initialChatId: "12" });
    await click(q(host, "bas-analyze-chat-delete"));
    await click(q(document.body, "bas-analyze-chat-delete-confirm"));

    expect(server.calls.filter((call) => call.method === "DELETE")).toEqual([
      { method: "DELETE", path: "/chats/12", body: undefined },
    ]);
    expect(q(document.body, "bas-analyze-chat-delete-dialog")).toBeNull();
    expect(chatRows(host).map((row) => row.getAttribute("data-chat-id"))).toEqual(["20"]);
    expect(q(host, "bas-analyze-thread")).toBeNull();
    expect(window.location.search).toBe("");
    expect(posts()).toHaveLength(0);

    // The next question is a first question, not a follow-up to what was deleted.
    server.answers = [saved(summary("31", "after the delete?"), storedTurn("310", 1, "after the delete?", answered("New.")))];
    await ask(host, "after the delete?");
    expect(posts()[0]!.body).toEqual({ question: "after the delete?" });
  });
});

// ------------------------------------------------------- open, closed, narrow

describe("the panel collapses on a narrow window and remembers a choice made on a wide one", () => {
  const panel = (host: HTMLElement) => q(host, "bas-analyze-chats")!;
  const toggle = (host: HTMLElement) => q<HTMLButtonElement>(host, "bas-analyze-chats-toggle")!;

  it("is open on a wide window until the person closes it, and that choice survives a reload", async () => {
    windowIs(true);
    const host = await render();
    expect(panel(host).getAttribute("data-open")).toBe("true");
    expect(toggle(host).getAttribute("aria-expanded")).toBe("true");

    await click(toggle(host));
    expect(panel(host).getAttribute("data-open")).toBe("false");
    expect(panel(host).className).toContain("hidden");
    expect(toggle(host).getAttribute("aria-expanded")).toBe("false");
    expect(window.localStorage.getItem(CHATS_PANEL_KEY)).toBe("0");
    // The whole of what the browser keeps: one key, and it is not a conversation.
    expect(Object.keys(window.localStorage)).toEqual([CHATS_PANEL_KEY]);

    await unmountAll();
    const reloaded = await render();
    expect(panel(reloaded).getAttribute("data-open")).toBe("false");
    await click(toggle(reloaded));
    expect(panel(reloaded).getAttribute("data-open")).toBe("true");
    expect(window.localStorage.getItem(CHATS_PANEL_KEY)).toBe("1");
  });

  it("starts closed on a narrow window whatever was remembered, lies over the conversation when opened, and choosing a chat puts it away", async () => {
    window.localStorage.setItem(CHATS_PANEL_KEY, "1");
    windowIs(false);
    haveChat(summary("12", "first question?"), [storedTurn("101", 1, "first question?", answered("First answer."))]);
    const host = await render();

    expect(panel(host).getAttribute("data-open")).toBe("false");
    expect(host.querySelector('[aria-label="Close the chats panel"]')).toBeNull();

    await click(toggle(host));
    expect(panel(host).getAttribute("data-open")).toBe("true");
    // Laid over the conversation, not beside it, below the breakpoint; beside it above.
    expect(panel(host).className).toContain("absolute");
    expect(panel(host).className).toContain("lg:static");
    expect(host.querySelector('[aria-label="Close the chats panel"]')).not.toBeNull();
    expect(q(host, "bas-analyze-chats-close")).not.toBeNull();
    // Opening it on a narrow window is not a preference: what was remembered is untouched.
    expect(window.localStorage.getItem(CHATS_PANEL_KEY)).toBe("1");
    // Nor is closing it there with the same button: a narrow window never writes the choice.
    await click(toggle(host));
    expect(panel(host).getAttribute("data-open")).toBe("false");
    expect(window.localStorage.getItem(CHATS_PANEL_KEY)).toBe("1");
    await click(toggle(host));
    expect(panel(host).getAttribute("data-open")).toBe("true");

    await click(openRow(host, "12"));
    expect(panel(host).getAttribute("data-open")).toBe("false");
    expect(askedTexts(host)).toEqual(["first question?"]);

    // The backdrop and the panel's own Close both put it away.
    await click(toggle(host));
    await click(host.querySelector('[aria-label="Close the chats panel"]'));
    expect(panel(host).getAttribute("data-open")).toBe("false");
    await click(toggle(host));
    await click(q(host, "bas-analyze-chats-close"));
    expect(panel(host).getAttribute("data-open")).toBe("false");
  });

  it("follows the window across the breakpoint: closed when it narrows, the remembered choice when it widens", async () => {
    const cross = windowIs(true);
    const host = await render();
    expect(panel(host).getAttribute("data-open")).toBe("true");
    await cross(false);
    expect(panel(host).getAttribute("data-open")).toBe("false");
    await cross(true);
    expect(panel(host).getAttribute("data-open")).toBe("true");
  });

  it("sweeps the conversation the earlier mechanism left in this browser, on load", async () => {
    window.sessionStorage.setItem(`${OLD_THREAD_KEY_PREFIX}:v2:someone:2026-12-07`, '{"turns":[]}');
    window.localStorage.setItem(`${OLD_THREAD_KEY_PREFIX}:someone:2026-10-09`, '{"turns":[]}');
    const host = await render();
    expect(Object.keys(window.sessionStorage)).toEqual([]);
    expect(Object.keys(window.localStorage)).toEqual([]);
    // And none of it was shown.
    expect(q(host, "bas-analyze-thread")).toBeNull();
  });
});

// --------------------------------------------------------------------- layout

describe("the thread scrolls inside the conversation, beside the panel", () => {
  const chat = summary("12", "first?");

  /**
   * jsdom lays nothing out, so the region's metrics are set by hand and the
   * scroll event is dispatched by hand; what is asserted is the decision -
   * a new turn follows a reader who was at the end and leaves one who had
   * scrolled up where they were.
   */
  async function regionWith(host: HTMLElement, scrollTop: number) {
    const el = q<HTMLDivElement>(host, "bas-analyze-scroll")!;
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 2000 });
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 500 });
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => scrollTop, set: () => {} });
    const scrollTo = vi.fn();
    (el as unknown as { scrollTo: unknown }).scrollTo = scrollTo;
    await act(async () => {
      el.dispatchEvent(new Event("scroll"));
    });
    return scrollTo;
  }

  const twoAnswers = () => [
    saved(chat, storedTurn("101", 1, "first?", answered("First."))),
    saved({ ...chat, turns: 2 }, storedTurn("102", 2, "second?", answered("Second."))),
  ];

  it("a new question and its answer scroll the thread to its end when the reader was at the end", async () => {
    server.answers = twoAnswers();
    const host = await render();
    await ask(host, "first?");
    const scrollTo = await regionWith(host, 1500);
    await ask(host, "second?");
    // Once for the pending question, once for the answer that replaced it.
    expect(scrollTo).toHaveBeenCalledTimes(2);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 2000, behavior: "smooth" });
  });

  it("leaves a reader who scrolled up where they are when a new turn arrives", async () => {
    server.answers = twoAnswers();
    const host = await render();
    await ask(host, "first?");
    const scrollTo = await regionWith(host, 200);
    await ask(host, "second?");
    expect(scrollTo).not.toHaveBeenCalled();
    expect(askedTexts(host)).toEqual(["first?", "second?"]);
  });

  it("the panel, the thread and the ask bar are three places: the bar is below the scrolling region, the list scrolls in its own card", async () => {
    server.answers = twoAnswers();
    haveChat(summary("5", "An older chat"), [storedTurn("50", 1, "old?", answered("Old."))]);
    const host = await render();
    await ask(host, "first?");

    const frame = q(host, "bas-analyze-frame")!;
    const panel = q(host, "bas-analyze-chats")!;
    const region = q(host, "bas-analyze-scroll")!;
    const form = host.querySelector("form")!;
    expect(frame.contains(panel)).toBe(true);
    expect(frame.contains(region)).toBe(true);
    expect(panel.contains(region)).toBe(false);
    expect(region.contains(form)).toBe(false);
    expect(region.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q(region, "bas-analyze-thread")).not.toBeNull();
    // The panel comes first in the frame, and its list has its own scroll box.
    expect(panel.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q(panel, "bas-analyze-chats-list")!.className).toContain("overflow-y-auto");
    // The panel is the kit's card, and the two header controls are the kit's secondary button.
    expect(panel.querySelector(".card")).not.toBeNull();
    for (const id of ["bas-analyze-chats-toggle", "bas-analyze-new-chat"]) {
      expect(q(host, id)!.className).toContain("bg-white");
      expect(q(host, id)!.className).toContain("border-[var(--border)]");
      expect(q(host, id)!.className).not.toContain("--phb-red-btn");
    }
  });
});

// ------------------------------------------------------ what was taken away

describe("what the page no longer says or keeps", () => {
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

  it("the Analyze tab has no line of helper text under its title, and the two lines the thread carried are gone", async () => {
    expect(BAS_TABS.find((tab) => tab.href === "/bas/analyze")!.blurb).toBe("");
    const host = await render();
    expect(host.textContent).not.toContain("New conversation");
    expect(host.textContent).not.toContain("Ask again with the detail filled in.");
    const source = read("app/(modules)/bas/analyze.tsx");
    expect(source).not.toContain("New conversation");
    expect(source).not.toContain("Ask again with the detail filled in");
  });

  it("nothing on the client stores a conversation or sends an earlier turn", () => {
    for (const file of [
      "app/(modules)/bas/analyze.tsx",
      "app/(modules)/bas/analyze-chats.tsx",
      "app/(modules)/bas/analyze-chats-client.ts",
      "app/(modules)/bas/analyze-client.ts",
      "app/(modules)/bas/analyze-tab.tsx",
    ]) {
      const code = read(file)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/priorTurns/);
      expect(code, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(/);
      // The only storage write is the panel's open-or-closed flag.
      for (const write of code.matchAll(/\.setItem\(([^,]+),/g)) {
        expect(write[1]!.trim(), file).toBe("CHATS_PANEL_KEY");
      }
    }
    // The thread store is gone, not merely unused.
    expect(() => read("app/(modules)/bas/analyze-thread.ts")).toThrow();
  });

  it("an answer's result is typed for the screen and the stored turn alike", () => {
    // A stored turn's result is rendered by the same component as a live one:
    // SavedResult is AnalyzeResult less the not-configured case.
    const live: AnalyzeResult = answered("x");
    expect(live.kind).toBe("answered");
  });
});
