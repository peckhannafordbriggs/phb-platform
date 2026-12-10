"use client";

import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui";
import type {
  AnalyzeResult,
  Provenance,
  ResultTable,
} from "@/lib/modules/bas/analyze/types";
import {
  askInChat,
  cellText,
  describeGaps,
  describeRowCount,
  describeScope,
  describeSource,
  describeSourceRows,
  describeTimeRange,
  describeUnclassified,
  describeHiddenInScope,
  describeUnknownHorizon,
  evidenceCaveats,
  fetchAnalyzeStatus,
  gapsTone,
  isAbortError,
  rateLimitMessage,
  resultHeading,
  resultTone,
  sourceCaveats,
  type AnalyzeStatus,
} from "./analyze-client";
import {
  CHAT_GONE_NOTICE,
  UNSAVED_NOTICE,
  WIDE_QUERY,
  appendPage,
  deleteChat,
  describeOmitted,
  describeRowsKept,
  fetchChat,
  fetchChats,
  forgetBrowserThreads,
  initialPanelOpen,
  isWide,
  panelStorage,
  positionOf,
  readPanelPreference,
  renameChat,
  savedTurns,
  sessionStore,
  setChatInUrl,
  withChatFirst,
  withChatReplaced,
  writePanelPreference,
  type ChatSummary,
  type ScreenTurn,
} from "./analyze-chats-client";
import { ChatsPanel, type ChatListState } from "./analyze-chats";
import { databaseQueried, isSummaryFallback } from "@/lib/modules/bas/analyze/types";
import { ApiError, formatTimestamp } from "./health-client";
import { isNearBottom, metricsOf, scrollToBottom } from "./analyze-scroll";
import { TONE_INK, TONE_STYLE } from "./tone";

/**
 * Analyze - a question box over the sensor data (B5).
 *
 * The design rule is the one docs/BAS-B5.md opens with: a wrong or partial
 * answer must LOOK DIFFERENT from a right one. So the result is rendered from
 * its `kind`, not from an `answer` string with decorations, and the provenance
 * panel - what was queried, how many rows, which points, how many hours of the
 * period nobody was watching - is not optional.
 *
 * IT IS A DROPDOWN, CLOSED BY DEFAULT (2026-12-10, by the owner's request;
 * until then "not collapsible"). What the old rule protected is protected
 * another way: a closed section must not hide a warning, so its header
 * carries one line naming every caveat the section holds, in the section's
 * own warning colour - see `EvidenceDisclosure` and `evidenceCaveats`. Open
 * or closed is each answer's own and is remembered nowhere. One answer
 * starts open: the fixed sentence that says no summary could be written and
 * to read the table, because the table is inside the section.
 *
 * The SQL of a SUCCESSFUL answer is not rendered, by decision on 2026-09-21.
 * It is in the `bas.question_asked` audit row and the `bas.analyze.question`
 * log line, and stays in the API payload for both; the screen shows what was
 * queried in words - points, period, gaps, coverage, rows. A FAILED answer
 * does show each SQL that was tried, beside the reason it failed: there,
 * what was tried is the diagnosis rather than noise.
 *
 * There is no confidence score, on purpose. There is no chart, on purpose: a
 * question that wants a picture is answered with a link to the Point Explorer.
 *
 * THE SCREEN IS A THREAD (2026-10-09). Each question and what came back is a
 * turn, in the order asked, newest at the bottom, with the ask box under
 * them; a new question appends and earlier turns stay as they were. Every
 * turn is rendered by the same `Result`; an older turn folds its rows table
 * behind the one line it already carried, and nothing else about a result
 * changes with its position.
 *
 * THE THREAD IS A SAVED CHAT (2026-12-07). Until this date the thread was
 * this tab's, kept in sessionStorage for one calendar day, and a follow-up
 * sent the earlier turns - sample rows included - in its request. Now a chat
 * is the server's (lib/modules/bas/analyze/chats.ts): a question is saved
 * with what the screen showed for it, the panel on the left lists the
 * signed-in person's own chats, and clicking one reopens it from stored rows
 * - no model call, no query re-run, rendered by the same `Result` as a live
 * answer. A follow-up sends the question and the chat's id; the earlier
 * turns it is read against are the server's, from that chat only, as
 * question, answer text and query (never rows). The open chat's id is in the
 * address bar (`?chat=`), so a reload reopens it. The browser keeps one
 * thing, in localStorage: whether the panel was open. A follow-up the model
 * answers from an earlier answer's words comes back as `from_prior`,
 * rendered with the no-query label AND a panel naming the question it read
 * from. See analyze-chats-client.ts for what replaced what.
 *
 * IT READS LIKE A MESSAGING APP (2026-10-12), and that is the whole of that
 * change: a question is a bubble on the right, what came back is plain text
 * on the left, the evidence is an inset block under it, and the ask box is
 * one rounded bar at the bottom. See `Result` for how a wrong answer still
 * looks different from a right one.
 *
 * THE THREAD SCROLLS INSIDE THE PANEL (2026-10-13). The frame - the chats
 * panel and the conversation beside it - takes the viewport below the module
 * header and tabs and no more; the thread is the one scrolling region inside
 * the conversation, and the ask bar sits under that region, always visible
 * and never over it. A new question or answer scrolls the thread to its end
 * only when the person was already near the end - see analyze-scroll.ts for
 * the rule and the slack. A rows table keeps its own inner scroll box, which
 * is the one place a scrollbar sits inside the thread's. The chats list
 * scrolls inside its card. The page itself has nothing left to scroll on
 * this tab.
 *
 * IN THE BRAND COLOURS (later the same day; docs/design/analyze-chat-mockup.png
 * is the chosen mock, recoloured once more that day). The conversation sits
 * in ONE panel of --phb-teal, the rightmost stripe of the brand bar under the
 * sidebar logo; a question is a gold bubble; the answer and the evidence are
 * cards tinted from the panel's teal; purple carries what is pressable or
 * navigational inside it - the evidence label, the rows expand link, the
 * Analyze tab's underline and the Ask button, which is a diamond echoing the
 * mark. Every colour is a token from app/globals.css, and the two ink values
 * that sit at the AA line on the tint are deepened on the cards by the
 * `.analyze-panel` rule there, in place, so tone.ts is untouched. Maroon
 * appears only where it always has: a failed request and the config error.
 * The chats panel is the kit's card, and Chats and New chat in the header
 * are the kit's secondary button: nothing new was drawn for them.
 */

const EXAMPLES = [
  "What was the average room temperature last week?",
  "Which points have had no reading in the last 24 hours?",
  "How many hours of data gaps were recorded this month, by point?",
  "When did the collector last run, and did it succeed?",
];

/** Where the header controls go when nothing is said: above the frame. The page passes the module shell. */
function plainFrame(actions: React.ReactNode, body: React.ReactNode): React.ReactNode {
  return (
    <>
      <div className="mb-3 flex justify-end gap-2">{actions}</div>
      {body}
    </>
  );
}

export function Analyze({
  initialChatId = null,
  now = () => new Date(),
  frame = plainFrame,
}: {
  /** The chat named in the address bar (`?chat=`), reopened on load. */
  initialChatId?: string | null;
  /** Test seam: the clock a chat's "Today" and "Yesterday" are read from. */
  now?: () => Date;
  /**
   * Where the header controls (Chats, New chat) and the body are drawn.
   * analyze-tab.tsx passes the module shell, whose bar has the kit's
   * `actions` slot; a test passes nothing and gets both in a plain block.
   */
  frame?: (actions: React.ReactNode, body: React.ReactNode) => React.ReactNode;
}) {
  const [status, setStatus] = useState<AnalyzeStatus | null>(null);
  const [question, setQuestion] = useState("");
  /** The chat on screen. Null is a new chat: nothing is saved until its first answer. */
  const [chatId, setChatId] = useState<string | null>(null);
  const [turns, setTurns] = useState<ScreenTurn[]>([]);
  const [pending, setPending] = useState<{ key: string; question: string } | null>(null);
  /** A saved chat is being read back. */
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** One sentence about the chat itself: it is gone, it could not be opened, it could not be deleted. */
  const [notice, setNotice] = useState<string | null>(null);

  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [listState, setListState] = useState<ChatListState>("loading");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyChatId, setBusyChatId] = useState<string | null>(null);

  /** Null until the window has been measured: CSS decides until then (shown when wide). */
  const [panelOpen, setPanelOpen] = useState<boolean | null>(null);

  /**
   * Bumped whenever the chat on screen changes. A request that began under
   * an earlier value belongs to a chat the person has left: its answer is
   * still saved by the server and still reaches the list, but it is not
   * appended to the thread now on screen.
   */
  const view = useRef(0);
  const openChatId = useRef<string | null>(null);
  const turnKeys = useRef(0);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const questionRef = useRef<HTMLTextAreaElement | null>(null);
  /** Whether the person is at (or near) the end of the thread; read when a turn arrives. */
  const stickToEnd = useRef(true);

  function showChat(id: string | null): void {
    openChatId.current = id;
    setChatId(id);
    setChatInUrl(id);
  }

  useEffect(() => {
    const controller = new AbortController();
    fetchAnalyzeStatus(controller.signal)
      .then(setStatus)
      .catch((err: unknown) => {
        if (isAbortError(err)) return;
        setStatus({ configured: false, missing: [] });
        setError(err instanceof ApiError ? err.message : "Could not check the configuration.");
      });
    return () => controller.abort();
  }, []);

  /** The first page of the person's chats. Also the Try again of a failed load. */
  function loadChats(signal?: AbortSignal): void {
    setListState("loading");
    fetchChats(null, signal)
      .then((page) => {
        setChats(page.chats);
        setNextCursor(page.nextCursor);
        setListState("ready");
      })
      .catch((err: unknown) => {
        if (isAbortError(err)) return;
        setListState("error");
      });
  }

  useEffect(() => {
    const controller = new AbortController();
    loadChats(controller.signal);
    // What the earlier mechanism left in this browser; nothing reads it now.
    forgetBrowserThreads(sessionStore());
    forgetBrowserThreads(panelStorage());
    return () => controller.abort();
  }, []);

  // The chat the address bar names is reopened on load - after mount, so the
  // server-rendered page and the first client render agree.
  useEffect(() => {
    if (initialChatId === null || !/^[0-9]{1,18}$/.test(initialChatId)) {
      if (initialChatId !== null) setChatInUrl(null);
      return;
    }
    const controller = new AbortController();
    void openChat(initialChatId, controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the id the page was loaded with
  }, [initialChatId]);

  // Open or closed: what the person last chose on a wide window, closed on a
  // narrow one, decided before the first paint the browser makes of this
  // component and again whenever the window crosses the breakpoint.
  useLayoutEffect(() => {
    setPanelOpen(initialPanelOpen(isWide(), readPanelPreference(panelStorage())));
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(WIDE_QUERY);
    const onChange = (event: MediaQueryListEvent) => {
      setPanelOpen(initialPanelOpen(event.matches, readPanelPreference(panelStorage())));
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  /**
   * The frame's height is the viewport below its own top edge, less the
   * shell's bottom padding, so the page does not scroll on this tab and the
   * thread scrolls inside the conversation instead. The top edge is measured
   * rather than assumed, once on mount and again on every resize, and handed
   * to the stylesheet as a custom property. Before the first measurement the
   * property is unset and the frame is briefly too tall, which the layout
   * effect fixes before paint.
   */
  useLayoutEffect(() => {
    const el = frameRef.current;
    if (el === null) return;
    const measure = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.setProperty("--analyze-top", `${Math.max(0, Math.round(top))}px`);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // The newest turn - or the pending question - is brought into view, but
  // only for a person who was already at the end of the thread. Someone
  // reading an older answer keeps their place.
  useEffect(() => {
    const el = scrollRef.current;
    if (el === null || !stickToEnd.current) return;
    scrollToBottom(el);
  }, [turns.length, pending]);

  const busy = pending !== null;

  async function submit(text: string) {
    const trimmed = text.trim();
    if (trimmed.length < 3 || busy || opening) return;

    const mine = view.current;
    const askedIn = openChatId.current;
    turnKeys.current += 1;
    const key = `asked-${turnKeys.current}`;
    setPending({ key, question: trimmed });
    setQuestion("");
    setNotice(null);

    try {
      // The chat id is everything the request says about what came before.
      const outcome = await askInChat(trimmed, askedIn);
      const { chat, turn } = outcome;
      // The list is all of the person's chats: it learns of the saved turn
      // whichever chat is on screen by now.
      if (outcome.saved && chat !== null) setChats((prev) => withChatFirst(prev, chat));
      if (view.current !== mine) return;
      if (outcome.saved && chat !== null && turn !== null) {
        setTurns((prev) => [...prev, { key, kind: "saved", turn }]);
        if (askedIn === null) showChat(chat.id);
      } else {
        setTurns((prev) => [...prev, { key, kind: "unsaved", question: trimmed, result: outcome.result }]);
      }
    } catch (err) {
      if (isAbortError(err) || view.current !== mine) return;
      if (err instanceof ApiError && err.code === "chat_not_found") {
        // Deleted from another tab while this one had it open. The turns on
        // screen belong to nothing now, so the screen starts a new chat and
        // hands the question back rather than asking it without its context.
        if (askedIn !== null) setChats((prev) => prev.filter((other) => other.id !== askedIn));
        startNewChat();
        setNotice(CHAT_GONE_NOTICE);
        setQuestion(trimmed);
        return;
      }
      const message =
        err instanceof ApiError
          ? err.code === "rate_limited"
            ? rateLimitMessage()
            : err.message
          : "Something went wrong. Try again.";
      setTurns((prev) => [...prev, { key, kind: "error", question: trimmed, message }]);
    } finally {
      if (view.current === mine) setPending(null);
    }
  }

  /**
   * Reopen a saved chat: one GET, rows from the platform's own tables. No
   * model is called and no query is run until the person asks something new.
   */
  async function openChat(id: string, signal?: AbortSignal): Promise<void> {
    view.current += 1;
    const mine = view.current;
    setPending(null);
    setNotice(null);
    setTurns([]);
    setOpening(true);
    showChat(id);
    stickToEnd.current = true;
    // Where the panel covers the conversation, choosing a chat puts it away.
    if (!isWide()) setPanelOpen(false);
    try {
      const detail = await fetchChat(id, signal);
      if (view.current !== mine) return;
      setTurns(savedTurns(detail));
      setChats((prev) => withChatReplaced(prev, detail.chat));
    } catch (err) {
      if (isAbortError(err) || view.current !== mine) return;
      showChat(null);
      if (err instanceof ApiError && err.code === "chat_not_found") {
        setChats((prev) => prev.filter((other) => other.id !== id));
        setNotice(CHAT_GONE_NOTICE);
      } else {
        setNotice(err instanceof ApiError ? err.message : "That chat could not be opened. Try again.");
      }
    } finally {
      if (view.current === mine) setOpening(false);
    }
  }

  /** A new chat: an empty thread. Nothing is saved, and nothing earlier is sent, until it is asked in. */
  function startNewChat(): void {
    view.current += 1;
    setPending(null);
    setNotice(null);
    setTurns([]);
    setOpening(false);
    showChat(null);
    questionRef.current?.focus();
  }

  async function rename(id: string, title: string): Promise<void> {
    setBusyChatId(id);
    try {
      const chat = await renameChat(id, title);
      setChats((prev) => withChatReplaced(prev, chat));
    } catch (err) {
      throw new Error(err instanceof ApiError ? err.message : "The name could not be saved.");
    } finally {
      setBusyChatId(null);
    }
  }

  async function remove(chat: ChatSummary): Promise<void> {
    setBusyChatId(chat.id);
    try {
      await deleteChat(chat.id);
    } catch (err) {
      // Already gone is the end state that was asked for.
      if (!(err instanceof ApiError && err.code === "chat_not_found")) {
        setNotice(err instanceof ApiError ? err.message : "The chat could not be deleted. Try again.");
        return;
      }
    } finally {
      setBusyChatId(null);
    }
    setChats((prev) => prev.filter((other) => other.id !== chat.id));
    if (openChatId.current === chat.id) startNewChat();
  }

  function loadMore(): void {
    if (nextCursor === null || loadingMore) return;
    setLoadingMore(true);
    fetchChats(nextCursor)
      .then((page) => {
        setChats((prev) => appendPage(prev, page.chats));
        setNextCursor(page.nextCursor);
      })
      .catch(() => setListState("error"))
      .finally(() => setLoadingMore(false));
  }

  function togglePanel(): void {
    const next = !(panelOpen ?? isWide());
    setPanelOpen(next);
    // Remembered for wide windows only: on a narrow one the panel always
    // starts closed, so there is nothing to remember.
    if (isWide()) writePanelPreference(panelStorage(), next);
  }

  const notConfigured = status !== null && !status.configured;
  const empty = turns.length === 0 && pending === null && !opening;

  const actions = (
    <>
      <Button
        onClick={togglePanel}
        ariaExpanded={panelOpen ?? undefined}
        testId="bas-analyze-chats-toggle"
      >
        Chats
      </Button>
      <Button onClick={startNewChat} testId="bas-analyze-new-chat">
        New chat
      </Button>
    </>
  );

  const body = (
    /*
      The frame: the chats panel and the conversation, side by side on a
      wide window. On a narrow one the conversation takes the frame and the
      panel is laid over it when open.
    */
    <div
      ref={frameRef}
      data-testid="bas-analyze-frame"
      className="relative mx-auto flex h-[calc(100dvh-var(--analyze-top,0px)-2rem)] min-h-[24rem] w-full max-w-[94rem] gap-4"
    >
      <aside
        aria-label="Your chats"
        data-testid="bas-analyze-chats"
        data-open={panelOpen === null ? "auto" : panelOpen ? "true" : "false"}
        className={
          "absolute inset-y-0 left-0 z-20 w-[min(20rem,88%)] shrink-0 lg:static lg:z-auto lg:w-72 " +
          (panelOpen === null ? "hidden lg:block" : panelOpen ? "block" : "hidden")
        }
      >
        <ChatsPanel
          chats={chats}
          state={listState}
          activeId={chatId}
          hasMore={nextCursor !== null}
          loadingMore={loadingMore}
          busyId={busyChatId}
          now={now()}
          onOpen={(id) => {
            if (id !== openChatId.current) void openChat(id);
            else if (!isWide()) setPanelOpen(false);
          }}
          onRename={rename}
          onDelete={remove}
          onLoadMore={loadMore}
          onRetry={() => loadChats()}
          onClose={() => setPanelOpen(false)}
        />
      </aside>
      {/* Narrow only: the dimmed conversation behind the open panel closes it. */}
      {panelOpen === true && (
        <button
          type="button"
          aria-label="Close the chats panel"
          onClick={() => setPanelOpen(false)}
          className="absolute inset-0 z-10 rounded-[36px] bg-black/30 lg:hidden"
        />
      )}

      {/*
        The one coloured area on the page: a teal panel holding the thread
        and the ask bar, with the bar kept at its foot. Beside the chats
        panel it takes the rest of the frame; alone it keeps the width it
        always had, centred.
      */}
      <div
        className={
          "analyze-panel flex min-w-0 flex-1 flex-col gap-4 overflow-hidden rounded-[36px] bg-[var(--phb-teal)] p-4 shadow-[var(--shadow-soft)] sm:p-7 " +
          (panelOpen === false ? "mx-auto max-w-[75rem]" : "")
        }
      >
        {error !== null && (
          <section className="shrink-0 rounded-[24px] bg-[var(--phb-teal-tint)] px-5 py-4" role="alert">
            <p className="text-sm" style={{ color: TONE_INK.bad }}>
              {error}
            </p>
          </section>
        )}

        {notice !== null && (
          <section
            className="shrink-0 rounded-[24px] bg-[var(--phb-teal-tint)] px-5 py-4"
            role="status"
            data-testid="bas-analyze-notice"
          >
            <p className="text-sm" style={{ color: TONE_INK.warn }}>
              {notice}
            </p>
          </section>
        )}

        {/* ------------------------------------------ the scrolling region
            The thread, or the empty state, and nothing else: the ask bar is
            the next flex child, below it, so the region ends above the bar
            and nothing is ever hidden under it. The negative right margin
            and matching padding put the scrollbar in the panel's own padding
            rather than against the cards. */}
        <div
          ref={scrollRef}
          data-testid="bas-analyze-scroll"
          onScroll={(event) => {
            stickToEnd.current = isNearBottom(metricsOf(event.currentTarget));
          }}
          className="analyze-scroll -mr-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-3"
        >
          {opening && (
            <p className="animate-pulse text-sm text-[var(--neutral-800)]" aria-live="polite" data-testid="bas-analyze-opening">
              Opening…
            </p>
          )}

          {!empty && !opening && (
            <ol className="space-y-8 pb-2" aria-label="Conversation" data-testid="bas-analyze-thread">
              {turns.map((entry, index) => (
                <li key={entry.key} data-testid="bas-analyze-turn">
                  {entry.kind === "error" ? (
                    <ErrorTurn asked={entry.question} message={entry.message} />
                  ) : (
                    <>
                      <Result
                        result={entry.kind === "saved" ? entry.turn.result : entry.result}
                        asked={entry.kind === "saved" ? entry.turn.question : entry.question}
                        // Only the newest turn shows its rows unfolded.
                        compact={index < turns.length - 1}
                        sourceOrdinal={sourceOrdinalOf(turns, entry)}
                      />
                      <TurnNotes entry={entry} />
                    </>
                  )}
                </li>
              ))}
              {pending !== null && (
                <li data-testid="bas-analyze-pending">
                  <PendingTurn asked={pending.question} />
                </li>
              )}
            </ol>
          )}

          {/* The examples sit where the thread will be, centred in the empty
              panel above the bar, so the bar itself is only ever the field and
              its button. Only the empty panel is laid out this way: once a
              conversation starts the thread flows from the top as before. */}
          {!notConfigured && empty && !error && (
            <div className="flex h-full min-h-full flex-col items-center justify-center text-center">
              <p className="text-xs text-[var(--neutral-800)]">Things people ask:</p>
              <ul className="mt-1.5 flex flex-wrap justify-center gap-2">
                {EXAMPLES.map((example) => (
                  <li key={example}>
                    <button
                      type="button"
                      onClick={() => {
                        setQuestion(example);
                        void submit(example);
                      }}
                      className="rounded-full bg-[var(--phb-teal-tint)] px-3 py-1 text-xs hover:bg-[var(--neutral-0)]"
                    >
                      {example}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* ----------------------------------------------------- the ask bar */}
        <section className="shrink-0">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit(question);
            }}
            className="flex items-center gap-3"
          >
            {/* The label is for assistive technology; on screen the field's
                own placeholder and the thread above it say what it is for. */}
            <label htmlFor="bas-analyze-question" className="sr-only">
              Ask a question
            </label>
            {/* One capsule holds the field and its hint; the Ask diamond
                sits beside it, on the panel. The bar is a flex child under
                the scrolling region, so the thread can never run under it. */}
            <div className="min-w-0 flex-1 rounded-[28px] bg-white px-5 pb-3 pt-2.5 shadow-[var(--shadow-soft)] transition-shadow focus-within:ring-2 focus-within:ring-[var(--phb-purple)]">
              <div className="flex items-end gap-2">
                <textarea
                  ref={questionRef}
                  id="bas-analyze-question"
                  name="question"
                  rows={2}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void submit(question);
                    }
                  }}
                  disabled={notConfigured || busy || opening}
                  placeholder="What was the average room temperature last week?"
                  maxLength={1000}
                  className="min-w-0 flex-1 resize-none bg-transparent py-2 text-sm leading-relaxed placeholder:text-[var(--neutral-500)] focus:outline-none disabled:cursor-not-allowed disabled:text-[var(--muted)]"
                />
              </div>
              <p className="mt-1 text-xs text-[var(--muted)]">Enter asks · Shift+Enter for a new line</p>
            </div>
            {/* The Ask diamond: the mark's shape, in brand purple. The
                button is the 72px square (the hit area); the rotated square
                inside it is the picture, and the word stays upright because
                only the picture is rotated. Same disabled and working rules as
                before - the word changes, the shape does not. */}
            <button
              type="submit"
              disabled={notConfigured || busy || opening || question.trim().length < 3}
              className="relative flex h-[4.5rem] w-[4.5rem] shrink-0 items-center justify-center rounded-[16px] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span
                aria-hidden="true"
                className="absolute h-[52px] w-[52px] rotate-45 rounded-[16px] bg-[var(--phb-purple)] shadow-[var(--shadow-soft)]"
              />
              <span
                className={
                  "relative font-display font-semibold text-white " +
                  (busy ? "text-[0.625rem]" : "text-sm")
                }
              >
                {busy ? "Working…" : "Ask"}
              </span>
            </button>
          </form>

          {status === null && !error && (
            <p className="mt-3 px-1 text-xs text-[var(--neutral-800)]">Checking configuration…</p>
          )}

          {notConfigured && (
            <NotConfigured missing={status.missing} />
          )}
        </section>
      </div>
    </div>
  );

  return <>{frame(actions, body)}</>;
}

/** For a from-memory answer: where its source turn sits in the chat on screen, if it does. */
function sourceOrdinalOf(turns: readonly ScreenTurn[], entry: ScreenTurn): number | null {
  if (entry.kind === "error") return null;
  const result = entry.kind === "saved" ? entry.turn.result : entry.result;
  return result.kind === "from_prior" ? positionOf(turns, result.source.id) : null;
}

/**
 * What is true of this turn and not of the answer inside it: older turns of
 * the chat were not available to it, fewer rows were kept than it showed, or
 * it could not be saved. Each is said only when it is so; a turn with none
 * of them renders nothing here.
 */
function TurnNotes({ entry }: { entry: Exclude<ScreenTurn, { kind: "error" }> }) {
  if (entry.kind === "unsaved") {
    return (
      <p
        className="ml-4 mt-3 rounded-[24px] bg-[var(--phb-teal-tint)] px-5 py-3 text-xs font-medium"
        role="status"
        style={{ color: TONE_INK.warn }}
        data-testid="bas-analyze-unsaved"
      >
        {UNSAVED_NOTICE}
      </p>
    );
  }
  const lines = [describeOmitted(entry.turn.context.omitted), describeRowsKept(entry.turn.rowsKept)].filter(
    (line) => line.length > 0,
  );
  if (lines.length === 0) return null;
  return (
    <div className="ml-4 mt-2 space-y-1 px-5" data-testid="bas-analyze-turn-notes">
      {lines.map((line) => (
        <p key={line} className="text-xs text-[var(--neutral-800)]">
          {line}
        </p>
      ))}
    </div>
  );
}

/**
 * The question, as the person's own bubble: right-aligned and sized to its
 * text, which is what says who is speaking. The words "You asked" are kept
 * for a screen reader, which cannot see the alignment.
 */
function QuestionBubble({ children }: { children: string }) {
  return (
    <div className="flex justify-end">
      <span className="sr-only">You asked</span>
      <p
        data-testid="bas-analyze-question"
        className="max-w-[min(85%,40rem)] whitespace-pre-wrap break-words rounded-[24px] rounded-br-[8px] bg-[var(--phb-gold)] px-4 py-2.5 text-sm font-medium leading-relaxed text-[var(--foreground)]"
      >
        {children}
      </p>
    </div>
  );
}

/** A question the server has not answered yet. The indicator is the button's own word. */
function PendingTurn({ asked }: { asked: string }) {
  return (
    <>
      <QuestionBubble>{asked}</QuestionBubble>
      <div className="mt-3" aria-live="polite" aria-busy="true">
        <p className="animate-pulse text-sm text-[var(--neutral-800)]">Working…</p>
      </div>
    </>
  );
}

/** A question the request itself failed on: no result to render, the message as before. */
function ErrorTurn({ asked, message }: { asked: string; message: string }) {
  return (
    <>
      <QuestionBubble>{asked}</QuestionBubble>
      <p
        className="mt-3 rounded-[24px] bg-[var(--phb-teal-tint)] px-5 py-4 text-sm leading-relaxed"
        role="alert"
        style={{ color: TONE_INK.bad }}
      >
        {message}
      </p>
    </>
  );
}

function NotConfigured({ missing }: { missing: string[] }) {
  return (
    <div className="mt-4 rounded-[var(--radius-row)] border p-4" style={TONE_STYLE.neutral}>
      <p className="text-sm font-medium">Analyze is not configured on this server.</p>
      <p className="mt-1 text-xs text-[var(--muted)]">
        The rest of Building Automation is unaffected.{" "}
        {missing.length > 0 ? (
          <>
            Missing: <code className="text-[0.75rem]">{missing.join(", ")}</code>. See
            runbook.md, <em>Analyze says it is not configured</em>.
          </>
        ) : (
          <>The configuration check itself failed. See runbook.md.</>
        )}
      </p>
    </div>
  );
}

/**
 * Exported for tests/bas-analyze-ui.test.tsx, which renders a `no_data` result
 * and an `answered` result whose value is 0 and asserts the markup differs.
 */
export function Result({
  result,
  asked,
  compact = false,
  sourceOrdinal = null,
}: {
  result: AnalyzeResult;
  asked: string;
  /**
   * An older turn in the thread: the rows table is folded behind its own
   * one-line label. Nothing else changes - the answer, the provenance
   * panel and every warning render exactly as on the newest.
   */
  compact?: boolean;
  /** For a from-memory answer: where its source turn sits in the chat, when the screen holds it. */
  sourceOrdinal?: number | null;
}) {
  const tone = resultTone(result);

  /*
    THE CHAT LOOK (2026-10-12). The question is a bubble on the right; what
    came back is plain text on the left, on the page itself, with no card
    around it. The heading a result carries is still rendered from its kind
    - "No data matched", "Could not answer", "One question first", "Answer,
    read from an earlier answer" - in its tone's ink, because that heading is
    how a wrong or partial answer looks different from a right one. The one
    heading that says nothing the alignment does not, "Answer", is kept for
    a screen reader and hidden from sight: the answer's own first sentence
    is the headline.

    Below the headline, everything that is evidence rather than answer - the
    provenance panel, the rows, the no-query label - is one inset block,
    quieter than the answer. The footnote, not the headline. Where that
    block is headed "What was actually queried" it is a dropdown, closed
    until its header is pressed (2026-12-10); the header names its caveats.

    THREE LINES OF META TEXT WERE REMOVED ON 2026-10-12, by decision: the
    plan's interpretation ("How the question was read"), the caveat that the
    paragraph is the model's reading of the rows and the rows win where they
    disagree, and the note that a first attempt was retried. Nothing was
    relocated: the answer paragraph is followed directly by "What was
    actually queried". The interpretation and `retried` are still in the
    payload and the audit row; the screen no longer shows them.
  */
  const plainAnswer = result.kind === "answered";

  return (
    <>
      <QuestionBubble>{asked}</QuestionBubble>
      <section className="mt-3" aria-live="polite">
        {/* The answer card: the heading (where one is shown) and the one
            paragraph that is the answer. Everything else is the evidence
            card below it. */}
        <div className="rounded-[24px] bg-[var(--phb-teal-tint)] px-5 py-4">
          <h2
            className={
              plainAnswer
                ? "sr-only"
                : "font-display text-[0.8125rem] font-semibold uppercase tracking-[0.07em]"
            }
            style={plainAnswer ? undefined : { color: TONE_INK[tone] }}
          >
            {resultHeading(result)}
          </h2>
          {result.kind === "not_configured" && <NotConfigured missing={result.missing} />}
          {result.kind === "clarify" && (
            <AnswerText text={result.question} className="mt-2 text-[0.9375rem] leading-relaxed" />
          )}
          {result.kind === "cannot_answer" && (
            <AnswerText text={result.reason} className="mt-2 text-[0.9375rem] leading-relaxed" />
          )}
          {result.kind === "no_data" && (
            <p className="mt-2 text-[0.9375rem] leading-relaxed" style={{ color: TONE_INK.warn }}>
              {result.explanation}
            </p>
          )}
          {result.kind === "from_prior" && (
            <AnswerText text={result.answer} className="mt-2 text-[0.9375rem] leading-relaxed" />
          )}
          {result.kind === "answered" && (
            <AnswerText text={result.answer} className="text-[0.9375rem] leading-relaxed" />
          )}
        </div>

        {result.kind === "not_configured" && (
          <Footnote>
            <NoQueryLabel result={result} />
          </Footnote>
        )}

        {result.kind === "clarify" && (
          <>
            <Footnote>
              <NoQueryLabel result={result} />
            </Footnote>
          </>
        )}

        {result.kind === "cannot_answer" && (
          <>
            <Footnote>
              {result.attempts.length > 0 && (
                <div>
                  <p className="text-xs font-medium">
                    {result.attempts.length === 1 ? "What was tried" : "What was tried, in order"}
                  </p>
                  <ol className="mt-1.5 space-y-2">
                    {result.attempts.map((attempt, i) => (
                      <li key={i} className="rounded-[var(--radius-row)] border border-[var(--phb-teal-tint-line)] p-3">
                        {/* A failed answer is the one place the SQL earns its
                            space: what was tried is the diagnosis. A successful
                            answer's SQL is recorded, not rendered (see the file
                            header). */}
                        {attempt.sql.length > 0 && (
                          <pre className="overflow-x-auto rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--neutral-50,var(--surface))] p-3 text-[0.75rem] leading-relaxed">
                            <code>{attempt.sql}</code>
                          </pre>
                        )}
                        <p className="mt-1.5 text-xs" style={{ color: TONE_INK.warn }}>
                          {attempt.error}
                        </p>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              <NoQueryLabel result={result} />
            </Footnote>
          </>
        )}

        {result.kind === "no_data" && (
          <>
            <EvidenceDisclosure caveats={evidenceCaveats(result.provenance, result.table)}>
              <ProvenancePanel provenance={result.provenance} table={result.table} durationMs={result.durationMs} />
              {/* Always rendered: zero rows gets its own sentence, an all-NULL
                  row is shown AS the NULL row, so what the database returned is
                  never left to be inferred from an absence. */}
              <RowsTable table={result.table} nullOnly={result.reason === "all_null"} folded={compact} />
            </EvidenceDisclosure>
          </>
        )}

        {result.kind === "from_prior" && (
          <>
            {/* The no-query label is outside the fold: whether the database
                was consulted is said whether or not anything is opened. */}
            <EvidenceDisclosure caveats={sourceCaveats()} always={<NoQueryLabel result={result} />}>
              <SourcePanel source={result.source} ordinal={sourceOrdinal} />
            </EvidenceDisclosure>
          </>
        )}

        {result.kind === "answered" && (
          <>
            {/* The one answer that starts OPEN: its text says "read the
                table directly", and the table is in here. */}
            <EvidenceDisclosure
              caveats={evidenceCaveats(result.provenance, result.table)}
              startOpen={isSummaryFallback(result)}
            >
              <ProvenancePanel provenance={result.provenance} table={result.table} durationMs={result.durationMs} />
              <RowsTable table={result.table} folded={compact} />
            </EvidenceDisclosure>
          </>
        )}

      </section>
    </>
  );
}

/**
 * The answer text as the model wrote it: a blank line separates paragraphs,
 * a run of lines starting with "- " is a short list, a single line break
 * stays a line break. Nothing else is interpreted - no headings, no
 * emphasis, no links - so the text is still the text. This is the whole of
 * the support docs/11-analyze-voice.md asks for so that an answer about
 * several rooms or pieces of equipment can be scanned (2026-10-13). A
 * clarifying question and a reason for declining go through it too, since
 * the planner writes them in the same voice with the same lists. A text
 * with no line breaks renders exactly as it did: one paragraph.
 * The model is told to write no bold; when it does anyway, the "**" markers
 * are dropped rather than shown, because a reader should never see markup.
 *
 * Exported for tests/bas-analyze-ui.test.tsx.
 */
export function AnswerText({ text: raw, className }: { text: string; className?: string }) {
  // Bold the model was told not to write is dropped, never shown as markup.
  const text = raw.replace(/\*\*/g, "");
  const blocks = text
    .split(/\n[ \t]*\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
  if (blocks.length <= 1 && !text.includes("\n")) {
    return <p className={className}>{text}</p>;
  }
  return (
    <div className={["space-y-2", className].filter(Boolean).join(" ")}>
      {blocks.map((block, i) => {
        const lines = block.split("\n").map((line) => line.trim());
        if (lines.every((line) => /^[-•*]\s+/.test(line))) {
          return (
            <ul key={i} className="list-disc space-y-1 pl-5">
              {lines.map((line, j) => (
                <li key={j}>{line.replace(/^[-•*]\s+/, "")}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={i}>
            {lines.map((line, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {line}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

/**
 * The evidence under an answer: its own tinted card, inset from the left
 * and smaller than the sentence above it. One block, so every result's
 * evidence is set the same way.
 */
function Footnote({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-3 ml-4 space-y-4 rounded-[24px] bg-[var(--phb-teal-tint)] px-5 py-4">
      {children}
    </div>
  );
}

/**
 * "What was actually queried", as a dropdown: the same tinted card as
 * `Footnote`, with the heading as its button and everything under the
 * heading folded away until the button is pressed (2026-12-10).
 *
 * CLOSED EVERY TIME, WITH ONE EXCEPTION. The state is this component's own
 * `useState`: a new answer, an earlier answer in a reopened chat and the same
 * answer after a reload all mount it afresh, so all start the same way, and
 * nothing - not the URL, not storage, not the saved turn - remembers a
 * choice.
 *
 * THE EXCEPTION (2026-12-10, the owner's): `startOpen`. When the model could
 * not write a summary, the answer is one fixed sentence ending "Read the
 * table directly" (`SUMMARY_FALLBACK_ANSWER`), and the table it points to is
 * inside this section. An answer that sends the reader to something folded
 * away is a dead end, so that answer - and only that one, decided by
 * `isSummaryFallback` from the answer's own text, new or reopened - starts
 * open. It still closes and opens with the button like any other, and a
 * re-mount starts it open again: the rule is about the answer, not a memory.
 *
 * A CLOSED SECTION MUST NOT HIDE A WARNING. `caveats` is one short fragment
 * per line the section sets in its warning colour (analyze-client.ts,
 * `evidenceCaveats`), printed beside the heading in that same colour, inside
 * the button so a screen reader hears it with the heading. No caveats, no
 * extra words. The line stays when the section is open: the header is then
 * a summary of what is below it, and it does not move under the pointer.
 *
 * The button is a real one - Enter and Space work, `aria-expanded` says
 * which way it is, `aria-controls` names the region - on the pattern
 * Settings' project cards use, with one chevron turned a quarter when open.
 * The region is kept in the document and `hidden`, not unmounted, so what is
 * inside is exactly what was always rendered; only whether it is shown
 * changed. `always` is drawn under the fold whatever its state.
 */
function EvidenceDisclosure({
  caveats,
  always,
  startOpen = false,
  children,
}: {
  caveats: readonly string[];
  always?: React.ReactNode;
  /** Only the summary-fallback answer passes true. See the comment above. */
  startOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  const regionId = useId();
  return (
    <div
      className="mt-3 ml-4 rounded-[24px] bg-[var(--phb-teal-tint)] px-5 py-4"
      data-testid="bas-analyze-evidence"
      data-open={open ? "true" : "false"}
    >
      <button
        type="button"
        className="flex w-full items-start gap-1.5 text-left"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen((current) => !current)}
        data-testid="bas-analyze-evidence-toggle"
      >
        <ChevronRight
          size={14}
          aria-hidden="true"
          className={
            "mt-px shrink-0 text-[var(--phb-purple)] transition-transform motion-reduce:transition-none" +
            (open ? " rotate-90" : "")
          }
        />
        <span className="min-w-0">
          <span className="font-display text-[0.6875rem] font-semibold uppercase tracking-[0.07em] text-[var(--phb-purple)]">
            What was actually queried
          </span>
          {caveats.length > 0 && (
            <span
              className="ml-2 text-xs font-medium"
              style={{ color: TONE_INK.warn }}
              data-testid="bas-analyze-evidence-summary"
            >
              {caveats.join(" · ")}
            </span>
          )}
        </span>
      </button>
      <div id={regionId} hidden={!open} data-testid="bas-analyze-evidence-region">
        <div className="space-y-4">{children}</div>
      </div>
      {always !== undefined && <div className="mt-3">{always}</div>}
    </div>
  );
}

/**
 * The single most important thing a skeptical reader can learn about a
 * result that is not an answer: whether the database was consulted at
 * all. Decided by `databaseQueried` - the same function the audit row
 * records `queried` from - so a guard refusal, which shows an SQL
 * beside an error and looks like a failed query, is still labelled as
 * no query. Never rendered on a result whose SQL ran.
 */
function NoQueryLabel({ result }: { result: AnalyzeResult }) {
  if (databaseQueried(result)) return null;
  return (
    <p className="text-xs font-medium" data-testid="bas-analyze-no-query">
      No database query was run for this answer.
    </p>
  );
}

/**
 * The provenance panel of a from-memory answer: under the same heading as
 * every other result's, because the question it answers is the same - what
 * was actually queried - and the answer here is "nothing new, and here is
 * what it was read from instead". Always rendered, inside the dropdown
 * (`EvidenceDisclosure`, which carries the heading). The Rows line is amber
 * every time (2026-12-07): the model has an earlier answer's words and never
 * its rows, so no figure here was worked out afresh - and the closed header
 * says so every time.
 */
function SourcePanel({
  source,
  ordinal,
}: {
  source: Extract<AnalyzeResult, { kind: "from_prior" }>["source"];
  ordinal: number | null;
}) {
  const rows = describeSourceRows();
  return (
    <div data-testid="bas-analyze-source">
      <dl className="divide-y divide-[var(--phb-teal-tint-line)]">
        <Row label="Read from">{describeSource(source, ordinal)}</Row>
        <Row label="Rows" tone={rows.tone}>
          {rows.text}
        </Row>
      </dl>
    </div>
  );
}

/**
 * Always rendered, inside the dropdown (`EvidenceDisclosure`, which carries
 * the heading and, closed, a line for every caveat below). Gaps first,
 * because docs/BAS-B5.md says that is the one that matters most.
 */
function ProvenancePanel({
  provenance,
  table,
  durationMs,
}: {
  provenance: Provenance;
  table: ResultTable;
  durationMs: number;
}) {
  const gTone = gapsTone(provenance);
  const horizon = describeUnknownHorizon(provenance);
  const unclassified = describeUnclassified(provenance);
  const hiddenInScope = describeHiddenInScope(provenance);

  return (
    <div>
      <dl className="divide-y divide-[var(--phb-teal-tint-line)]">
        <Row label="Gaps in the period" tone={gTone}>
          {describeGaps(provenance)}
          {provenance.gaps !== null && provenance.gaps.items.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs">
              {provenance.gaps.items.slice(0, 12).map((gap) => (
                <li key={`${gap.pointId}-${gap.start}`} className="tabular-nums">
                  {gap.pointName}: {formatTimestamp(gap.start)} – {formatTimestamp(gap.end)}{" "}
                  ({gap.hours % 1 === 0 ? gap.hours : gap.hours.toFixed(1)} h, {gap.cause.replace(/_/g, " ")})
                </li>
              ))}
              {provenance.gaps.items.length > 12 && (
                <li className="text-[var(--muted)]">
                  and {provenance.gaps.items.length - 12} more
                </li>
              )}
            </ul>
          )}
        </Row>

        {provenance.coverageShortfall !== null && (
          <Row label="Coverage" tone="warn">
            {provenance.coverageShortfall}
          </Row>
        )}

        {horizon.length > 0 && (
          <Row label="Roll horizon" tone="warn">
            {horizon}
          </Row>
        )}

        <Row label="Time range" tone={provenance.periodUndeclared ? "warn" : "neutral"}>
          {describeTimeRange(
            provenance.timeRange,
            (iso) => formatTimestamp(iso),
            provenance.periodUndeclared,
          )}
        </Row>

        <Row label="Points and sites">
          {describeScope(provenance)}
          {provenance.points.length > 0 && provenance.scope === "declared" && (
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {provenance.points.map((p) => (
                <li
                  key={p.id}
                  className="rounded-full border border-[var(--border)] px-2 py-0.5 text-xs"
                  title={`${p.site} · ${p.station}`}
                >
                  {p.name}
                  <span className="text-[var(--muted)]"> · {p.site}</span>
                  {!p.collected && <span style={{ color: TONE_INK.warn }}> · not collected</span>}
                </li>
              ))}
            </ul>
          )}
          {provenance.coverage !== null && (
            <p className="mt-1.5 text-xs text-[var(--muted)]">
              Readings held for these points:{" "}
              {provenance.coverage.readings === 0
                ? "none"
                : `${provenance.coverage.readings.toLocaleString()} from ${formatTimestamp(provenance.coverage.earliest)} to ${formatTimestamp(provenance.coverage.latest)}`}
              {provenance.coverage.neverCollected.length > 0 && (
                <>
                  . Never collected: {provenance.coverage.neverCollected.join(", ")}
                </>
              )}
            </p>
          )}
          {unclassified.length > 0 && (
            <p className="mt-1.5 text-xs" style={{ color: TONE_INK.warn }}>
              {unclassified}
            </p>
          )}
          {hiddenInScope.length > 0 && (
            <p className="mt-1.5 text-xs" style={{ color: TONE_INK.warn }} data-testid="bas-analyze-hidden-in-scope">
              {hiddenInScope}
            </p>
          )}
        </Row>

        <Row label="Rows">
          {describeRowCount(table)}
          <span className="text-[var(--muted)]"> · {(durationMs / 1000).toFixed(1)} s</span>
        </Row>
      </dl>
    </div>
  );
}

function Row({
  label,
  tone = "neutral",
  children,
}: {
  label: string;
  tone?: "ok" | "warn" | "bad" | "neutral";
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[9rem_1fr] sm:gap-4">
      <dt className="text-xs font-medium text-[var(--muted)]">{label}</dt>
      <dd className="text-[0.8125rem] leading-relaxed" style={tone === "neutral" ? undefined : { color: TONE_INK[tone] }}>
        {children}
      </dd>
    </div>
  );
}

function RowsTable({
  table,
  nullOnly = false,
  folded = false,
}: {
  table: ResultTable;
  nullOnly?: boolean;
  /** Older turns: the table sits behind its label, a click away. */
  folded?: boolean;
}) {
  if (table.rowCount === 0) {
    return (
      <p className="text-xs text-[var(--muted)]">
        Zero rows. There is no table to show, and that is the finding.
      </p>
    );
  }

  const label = nullOnly
    ? "The row the database returned - every cell is NULL"
    : `Rows the database returned (${table.rowCount})`;

  // A native <details>: the same line is the summary when folded, so the
  // count stays on screen and the rows are one click away, with no state
  // and no new words. The newest turn is a plain block, open as it always was.
  const Wrapper = folded ? "details" : "div";
  const Label = folded ? "summary" : "p";

  return (
    <Wrapper data-testid="bas-analyze-rows" data-folded={folded ? "true" : "false"}>
      <Label
        className={
          "text-xs font-medium" + (folded ? " cursor-pointer text-[var(--phb-purple)]" : "")
        }
      >
        {label}
      </Label>
      {/* The module's one scroll pattern: up to 200 rows, sticky header, count above. */}
      <div className="mt-1.5 max-h-72 overflow-auto rounded-[var(--radius-control)] border border-[var(--phb-teal-tint-line)]">
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-[var(--surface)] text-left">
            <tr className="border-b border-[var(--phb-teal-tint-line)] text-left">
              {table.columns.map((column, i) => (
                <th key={`${column}-${i}`} className="px-3 py-2.5 text-[0.6875rem] font-semibold text-[var(--muted)]">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r} className="border-b border-[var(--phb-teal-tint-line)] last:border-b-0">
                {row.map((cell, c) => (
                  <td
                    key={c}
                    className={
                      "px-3 py-1.5 tabular-nums " +
                      (cell === null ? "italic text-[var(--muted)]" : "")
                    }
                  >
                    {cellText(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {table.truncated && (
        <p className="mt-1.5 text-xs" style={{ color: TONE_INK.warn }}>
          Capped at {table.rowCap} rows. The query matched more; narrow it or aggregate.
        </p>
      )}
    </Wrapper>
  );
}
