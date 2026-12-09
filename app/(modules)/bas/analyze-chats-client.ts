import { APP_TIME_ZONE, calendarDay } from "@/lib/activity/rollover";
import type { ChatDetail, ChatList, ChatSummary, ChatTurn } from "@/lib/modules/bas/analyze/chats";
import type { AnalyzeResult } from "@/lib/modules/bas/analyze/types";
import { analyzeRequest } from "./analyze-client";

/**
 * The browser's side of saved Analyze chats (2026-12-07): the requests the
 * panel makes, and the small pure rules beside them - how a chat is dated,
 * whether the panel starts open, what a turn on screen is.
 *
 * No DOM and no React, for the reason analyze-client.ts gives: the rules are
 * proved in tests/bas-analyze-chats-ui.test.tsx without rendering anything.
 *
 * WHAT REPLACED WHAT. Until this date the conversation was a `sessionStorage`
 * thread kept by this tab for one calendar day (analyze-thread.ts, deleted),
 * and a follow-up sent the earlier turns - sample rows included - in its
 * request body. Now a chat is the server's: the list, a chat's turns and the
 * earlier turns a follow-up is read against all come from the database, for
 * the signed-in person only. The browser keeps one thing, and it is not a
 * conversation: whether the panel was open.
 */

export type { ChatDetail, ChatList, ChatSummary, ChatTurn };

/** The person's own chats, newest first. `before` is the previous page's `nextCursor`. */
export async function fetchChats(before: string | null, signal?: AbortSignal): Promise<ChatList> {
  return analyzeRequest<ChatList>(
    before === null ? "/chats" : `/chats?before=${encodeURIComponent(before)}`,
    {},
    signal,
  );
}

/** One chat with every turn as it was shown. Rows from the database: no model call, no query re-run. */
export async function fetchChat(id: string, signal?: AbortSignal): Promise<ChatDetail> {
  return analyzeRequest<ChatDetail>(`/chats/${encodeURIComponent(id)}`, {}, signal);
}

export async function renameChat(id: string, title: string, signal?: AbortSignal): Promise<ChatSummary> {
  return analyzeRequest<ChatSummary>(`/chats/${encodeURIComponent(id)}`, { method: "PATCH", body: { title } }, signal);
}

export async function deleteChat(id: string, signal?: AbortSignal): Promise<{ deleted: true }> {
  return analyzeRequest<{ deleted: true }>(`/chats/${encodeURIComponent(id)}`, { method: "DELETE" }, signal);
}

// ------------------------------------------------------------ what is on screen

/**
 * One turn of the open chat as the screen holds it.
 *
 *   saved    what the server stored and will show again on reopening
 *   unsaved  an answer that came back and could not be kept - shown, and said
 *            to be unsaved, because it was paid for
 *   error    a request that returned no answer at all; never part of the chat
 */
export type ScreenTurn =
  | { key: string; kind: "saved"; turn: ChatTurn }
  | { key: string; kind: "unsaved"; question: string; result: AnalyzeResult }
  | { key: string; kind: "error"; question: string; message: string };

export function savedTurns(detail: ChatDetail): ScreenTurn[] {
  return detail.turns.map((turn) => ({ key: `saved-${turn.id}`, kind: "saved" as const, turn }));
}

/** Where a stored turn sits in its chat, 1-based, or null when the screen does not hold it. */
export function positionOf(turns: readonly ScreenTurn[], turnId: string): number | null {
  for (const entry of turns) {
    if (entry.kind === "saved" && entry.turn.id === turnId) return entry.turn.position;
  }
  return null;
}

/** The chat list after a turn was saved in `chat`: that chat first, every other in its place. */
export function withChatFirst(chats: readonly ChatSummary[], chat: ChatSummary): ChatSummary[] {
  return [chat, ...chats.filter((other) => other.id !== chat.id)];
}

/** The chat list with one entry replaced where it stands (a rename does not reorder). */
export function withChatReplaced(chats: readonly ChatSummary[], chat: ChatSummary): ChatSummary[] {
  return chats.map((other) => (other.id === chat.id ? chat : other));
}

/** Two pages joined, a chat that appears in both kept once: a chat asked in between pages moves up a page. */
export function appendPage(chats: readonly ChatSummary[], page: readonly ChatSummary[]): ChatSummary[] {
  const seen = new Set(chats.map((chat) => chat.id));
  return [...chats, ...page.filter((chat) => !seen.has(chat.id))];
}

// ------------------------------------------------------------------- wording

function dayBefore(day: string): string {
  // Noon UTC of the calendar day, less a day: never across a DST edge.
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() - 1);
  return at.toISOString().slice(0, 10);
}

/**
 * When a chat was last asked in, dated simply: Today, Yesterday, "Dec 3", and
 * "Dec 3, 2025" once the year differs. The day is the company's
 * (America/New_York), the same boundary Home uses, so a chat from 9 PM does
 * not become "Yesterday" three hours later for a reader whose laptop is set
 * to UTC.
 */
export function chatDayLabel(iso: string, now: Date): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const day = calendarDay(at, APP_TIME_ZONE);
  const today = calendarDay(now, APP_TIME_ZONE);
  if (day === today) return "Today";
  if (day === dayBefore(today)) return "Yesterday";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: APP_TIME_ZONE,
    month: "short",
    day: "numeric",
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  }).format(at);
}

/** The line under a chat's name: when, and the building or project it is about when one is known. */
export function chatMeta(chat: ChatSummary, now: Date): string {
  const day = chatDayLabel(chat.lastAskedAt, now);
  return chat.about === null ? day : `${day} · ${chat.about.name}`;
}

/** Said under a turn whose answer was written without the chat's oldest turns. */
export function describeOmitted(omitted: number): string {
  if (omitted <= 0) return "";
  return omitted === 1
    ? "The first question of this chat was too far back to be given to this answer."
    : `The first ${omitted} questions of this chat were too far back to be given to this answer.`;
}

/** Said under a reopened turn whose table was larger than what is kept with a chat. */
export function describeRowsKept(rowsKept: { kept: number; of: number } | null): string {
  if (rowsKept === null) return "";
  return `The first ${rowsKept.kept} of the ${rowsKept.of} rows shown at the time were kept with this chat.`;
}

export const UNSAVED_NOTICE = "This answer could not be saved to the chat. It will be gone when you leave the page.";
export const CHAT_GONE_NOTICE = "That chat is not available. It may have been deleted.";

/** What the delete confirmation says follows. The audit log is named because it is the one thing that stays. */
export function deleteSentence(chat: ChatSummary): string {
  const count = chat.turns === 1 ? "its 1 saved answer" : `its ${chat.turns} saved answers`;
  return `The chat and ${count} are removed for good. The audit log keeps its record that each question was asked.`;
}

// --------------------------------------------------------- the panel, open or not

export const CHATS_PANEL_KEY = "phb.bas.analyze.chats-open";
/** The Tailwind `lg` breakpoint: below it the panel is an overlay and starts closed. */
export const WIDE_QUERY = "(min-width: 1024px)";

/** `localStorage`, or null where there is none (a private window, blocked site data, a server render). */
export function panelStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** What the person last chose on a wide screen: true, false, or null when they never chose. */
export function readPanelPreference(storage: Storage | null): boolean | null {
  if (storage === null) return null;
  try {
    const value = storage.getItem(CHATS_PANEL_KEY);
    return value === "1" ? true : value === "0" ? false : null;
  } catch {
    return null;
  }
}

export function writePanelPreference(storage: Storage | null, open: boolean): void {
  if (storage === null) return;
  try {
    storage.setItem(CHATS_PANEL_KEY, open ? "1" : "0");
  } catch {
    // Storage full or refused: the panel still opens and closes, it just
    // will not be remembered.
  }
}

/**
 * Whether the panel starts open. On a wide screen: what the person last
 * chose, and open when they never chose. On a narrow one: closed, always -
 * there the panel covers the conversation, and a page that opened with its
 * content covered would be a page that opened on the wrong thing.
 */
export function initialPanelOpen(wide: boolean, preference: boolean | null): boolean {
  return wide ? (preference ?? true) : false;
}

/** Whether the window is wide. True where the question cannot be asked (jsdom, an old browser). */
export function isWide(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia(WIDE_QUERY).matches;
}

/**
 * What the earlier mechanism left in this browser: a day's thread per
 * employee under this prefix, in sessionStorage (and in localStorage before
 * 2026-10-12). Nothing reads them now; this removes them, once, on load.
 */
export const OLD_THREAD_KEY_PREFIX = "phb.bas.analyze.thread";

export function forgetBrowserThreads(storage: Storage | null): void {
  if (storage === null) return;
  try {
    const stale: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key !== null && key.startsWith(OLD_THREAD_KEY_PREFIX)) stale.push(key);
    }
    for (const key of stale) storage.removeItem(key);
  } catch {
    // Nothing to clean where storage cannot be read.
  }
}

export function sessionStore(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** The open chat's id in the address bar, so a reload reopens it. Null removes it. */
export function setChatInUrl(chatId: string | null): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (chatId === null) url.searchParams.delete("chat");
  else url.searchParams.set("chat", chatId);
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}
