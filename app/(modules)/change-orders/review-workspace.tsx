"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DerivedDraftMode, MailAddress } from "@/lib/modules/change-orders/mail/types";
import {
  fileNameHint,
  type ReviewGroup,
  type ReviewNote,
} from "@/lib/modules/change-orders/review/notes";
import type { TrashEntry, TrashLifecycle } from "@/lib/modules/change-orders/review-lifecycle/partition";
import {
  REASON_LABELS,
  TRASH_DAYS,
  describeDaysLeft,
  marksRepliedOnSend,
  type LifecycleAction,
  type SetAsideReason,
} from "@/lib/modules/change-orders/review-lifecycle/rules";
import { AttachmentList } from "./attachments";
import { createDerivedDraft } from "./draft-client";
import { DraftEditor, SentConfirmation, type SentSummary } from "./draft-editor";
import {
  ApiError,
  describeUnexpected,
  fetchMessage,
  isMissing,
  type MessageResult,
} from "./mailbox-client";
import { MessageActions } from "./message-actions";
import { MessageBodyFrame } from "./message-body";
import {
  REVIEW_NOT_CONFIGURED,
  announceReviewChanged,
  changeNoteLifecycle,
  fetchReviewListing,
  fetchReviewNote,
  type LifecycleResult,
  type MailboxMatch,
  type ReviewListingResult,
  type ReviewNoteResult,
} from "./review-client";
import { MessageListSkeleton, PaneMessage, ReadingPaneSkeleton } from "./states";
import { Button, Pill } from "@/components/ui";

/**
 * The Needs Review tab: the notes in `_needs_review`, grouped by subject, and
 * for the selected note its text beside the email it is about.
 *
 * TWO KINDS OF ACTION, AND THEY ARE NOT ALIKE (2026-12-01).
 *
 *   Trash, Done, Restore - one note from the pane, or a selection from the
 *   list - change the PLATFORM's record of a note and nothing else. The note
 *   stays in SharePoint exactly where the automation left it; the review app
 *   can only read that folder. Everything set aside goes to one Trash view,
 *   labelled with why, for fifteen days, and is purged on the server.
 *
 *   Reply, Reply all, Forward start a draft from the email in
 *   changeorder@phb1899.com - Exchange's own reply, threaded on the email's
 *   conversation so the vendor's answer comes back into the watched mailbox -
 *   and it opens in the SAME editor the Mailbox tab uses, behind the same send
 *   confirmation and the same send route. A reply sent from a note moves the
 *   note to Trash as `replied`; the email goes regardless.
 *
 * There is no Move or Delete for the email here: filing or deleting the email
 * itself stays a Mailbox-tab or Outlook job. There is no multi-select send and
 * no way to send from the list - a selection can only trash, finish or
 * restore notes.
 *
 * Two sources, two paths. The NOTE is model-written plain text from
 * SharePoint, rendered as text - React escapes every string below, nothing
 * is interpolated as markup, and nothing in this file sets inner HTML from a
 * string (tests/co-review-ui.test.tsx renders a hostile note to prove it). The
 * EMAIL is the mailbox's own message, fetched through the mailbox's message
 * route and shown in the same sandboxed pane with the same attachment links
 * as the Mailbox tab, so the sanitizer, the inline images and the streaming
 * route are not reimplemented here.
 */

/** Re-read the folder this often while the tab is visible. See co-shell.tsx. */
const LIST_POLL_MS = 20_000;

type View = "notes" | "trash";

type ListError = { code: string; message: string };

/** A sentence above the list after an action, with the way back when there is one. */
type Notice = { text: string; undo: string[] | null };

/** A reply being written from the selected note. */
interface Compose {
  noteId: string;
  mode: DerivedDraftMode;
  draft: MessageResult;
  /** Whether sending it moves the note to Trash as replied. */
  marksReplied: boolean;
}

function errorOf(error: unknown, what: string): ListError {
  if (error instanceof ApiError) return { code: error.code, message: error.message };
  return { code: "unexpected", message: describeUnexpected(error, what) };
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

/** What the notice above the list says after an action. */
export function describeLifecycleResult(result: LifecycleResult): string {
  const changed = result.changed.length;
  const unchanged = result.unchanged.length;
  const notes = plural(changed, "note", "notes");

  const head =
    changed === 0
      ? "Nothing changed."
      : result.action === "trash"
        ? `${notes} moved to Trash.`
        : result.action === "done"
          ? `${notes} marked done and moved to Trash.`
          : `${notes} restored to the list.`;

  if (unchanged === 0) return head;
  const were = plural(unchanged, "was", "were");
  return result.action === "restore"
    ? `${head} ${were} no longer in Trash.`
    : `${head} ${were} already in Trash.`;
}

export function ReviewWorkspace() {
  const [view, setView] = useState<View>("notes");
  const [listing, setListing] = useState<ReviewListingResult | null>(null);
  const [listError, setListError] = useState<ListError | null>(null);

  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ReviewNoteResult | null>(null);
  const [detailError, setDetailError] = useState<ListError | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [message, setMessage] = useState<MessageResult | null>(null);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [messageLoading, setMessageLoading] = useState(false);
  const [remoteImagesAllowed, setRemoteImagesAllowed] = useState(false);

  const [compose, setCompose] = useState<Compose | null>(null);
  const [respondBusy, setRespondBusy] = useState(false);
  const [respondError, setRespondError] = useState<string | null>(null);
  const [sent, setSent] = useState<SentSummary | null>(null);

  /**
   * The listing loader, held in a ref so an action can ask for a re-read
   * without being an effect dependency of the poll.
   */
  const reloadRef = useRef<() => Promise<void>>(async () => {});

  // The folder listing, on mount, on a poll while visible, and on demand.
  useEffect(() => {
    let cancelled = false;
    let controller: AbortController | null = null;

    const load = async () => {
      if (document.visibilityState !== "visible") return;
      controller?.abort();
      controller = new AbortController();
      try {
        const result = await fetchReviewListing(controller.signal);
        if (cancelled) return;
        setListing(result);
        setListError(null);
      } catch (error) {
        if (isAbort(error) || cancelled) return;
        setListError(errorOf(error, "listing the review folder"));
      }
    };

    reloadRef.current = load;
    void load();
    const timer = setInterval(() => void load(), LIST_POLL_MS);
    const onVisible = () => void load();
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      controller?.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const notesInList = useMemo(
    () => new Set((listing?.groups ?? []).flatMap((group) => group.notes.map((note) => note.id))),
    [listing],
  );
  const notesInTrash = useMemo(
    () => new Map((listing?.trash ?? []).map((entry) => [entry.note.id, entry] as const)),
    [listing],
  );

  // A ticked note that has left the view it was ticked in is unticked, so the
  // count on the action bar is never more than what is on screen.
  useEffect(() => {
    setChecked((current) => {
      const visible = view === "notes" ? notesInList : new Set(notesInTrash.keys());
      const kept = [...current].filter((id) => visible.has(id));
      return kept.length === current.size ? current : new Set(kept);
    });
  }, [view, notesInList, notesInTrash]);

  // The selected note, read fresh from the folder.
  useEffect(() => {
    setDetail(null);
    setDetailError(null);
    setMessage(null);
    setMessageError(null);
    setRemoteImagesAllowed(false);
    setCompose(null);
    setRespondError(null);
    if (selectedId === null) return;

    const controller = new AbortController();
    setDetailLoading(true);

    fetchReviewNote(selectedId, controller.signal)
      .then((result) => {
        setDetail(result);
        setDetailLoading(false);
      })
      .catch((error: unknown) => {
        if (isAbort(error)) return;
        setDetailError(errorOf(error, "reading the note"));
        setDetailLoading(false);
      });

    return () => controller.abort();
  }, [selectedId]);

  // The matched email, through the mailbox's own message route.
  const matched = detail?.mailbox.status === "matched" ? detail.mailbox.message.id : null;
  useEffect(() => {
    setMessage(null);
    setMessageError(null);
    if (matched === null) return;

    const controller = new AbortController();
    setMessageLoading(true);

    fetchMessage(matched, { allowRemoteImages: remoteImagesAllowed }, controller.signal)
      .then((result) => {
        setMessage(result);
        setMessageLoading(false);
      })
      .catch((error: unknown) => {
        if (isAbort(error)) return;
        setMessageError(
          isMissing(error)
            ? "That message is no longer in the mailbox."
            : errorOf(error, "reading the matched message").message,
        );
        setMessageLoading(false);
      });

    return () => controller.abort();
  }, [matched, remoteImagesAllowed]);

  /** Leaving the editor without sending: the draft is kept, and where it is is said. */
  const leaveEditor = useCallback(() => {
    setCompose(null);
    setNotice({
      text: "The draft is saved in Drafts in changeorder@phb1899.com. Finish or delete it from the Mailbox tab; if it is sent from there, this note still moves to Trash as Replied.",
      undo: null,
    });
  }, []);

  /** An open draft, read by the two handlers below without being their dependency. */
  const composeRef = useRef<Compose | null>(null);
  composeRef.current = compose;

  const select = useCallback(
    (id: string) => {
      if (composeRef.current !== null && id !== composeRef.current.noteId) leaveEditor();
      setSent(null);
      setSelectedId(id);
    },
    [leaveEditor],
  );

  const switchView = useCallback((next: View) => {
    if (composeRef.current !== null) leaveEditor();
    setView(next);
    setChecked(new Set());
    setSelectedId(null);
    setSent(null);
    setLifecycleError(null);
  }, [leaveEditor]);

  /**
   * Trash, Done or Restore. One request for one note or a whole selection;
   * the server does all of it or none. Nothing here can send.
   */
  const runLifecycle = useCallback(
    async (action: LifecycleAction, noteIds: string[]) => {
      if (lifecycleBusy || noteIds.length === 0) return;
      setLifecycleBusy(true);
      setLifecycleError(null);
      setNotice(null);

      try {
        const result = await changeNoteLifecycle(action, noteIds);
        setChecked(new Set());
        setNotice({
          text: describeLifecycleResult(result),
          // Undo puts back what this request moved. A restore has no undo:
          // the reason it was set aside with is gone once it is restored.
          undo: action !== "restore" && result.changed.length > 0 ? result.changed : null,
        });
        if (selectedId !== null && result.changed.includes(selectedId)) setSelectedId(null);
      } catch (error) {
        setLifecycleError(errorOf(error, "changing the notes").message);
      } finally {
        setLifecycleBusy(false);
        await reloadRef.current();
        announceReviewChanged();
      }
    },
    [lifecycleBusy, selectedId],
  );

  const undo = useCallback(
    async (noteIds: string[]) => {
      await runLifecycle("restore", noteIds);
    },
    [runLifecycle],
  );

  /**
   * Starts a reply, reply-all or forward from the note's email: Exchange's own
   * draft, threaded on the email's conversation, opened in the Mailbox tab's
   * editor. Nothing is sent here.
   */
  const respond = useCallback(
    async (mode: DerivedDraftMode) => {
      if (detail === null || matched === null || respondBusy) return;
      const noteId = detail.note.id;
      setRespondBusy(true);
      setRespondError(null);

      try {
        const created = await createDerivedDraft(matched, mode, { reviewNoteId: noteId });
        const draft = await fetchMessage(created.draft.id, { allowRemoteImages: false });
        setCompose({
          noteId,
          mode,
          draft,
          marksReplied: created.reviewNote?.marksRepliedOnSend ?? false,
        });
      } catch (error) {
        setRespondError(
          isMissing(error)
            ? "That email is no longer in the mailbox, so there is nothing to reply to."
            : errorOf(error, "starting the reply").message,
        );
      } finally {
        setRespondBusy(false);
      }
    },
    [detail, matched, respondBusy],
  );

  const refreshDraft = useCallback(async (allowRemoteImages = false) => {
    const id = compose?.draft.message.id;
    if (id === undefined) return;
    try {
      const draft = await fetchMessage(id, { allowRemoteImages });
      setCompose((current) => (current === null ? null : { ...current, draft }));
    } catch {
      // The editor reports its own failures; a failed re-read leaves it as it was.
    }
  }, [compose]);

  const where: "notes" | "trash" | "gone" | null =
    selectedId === null || listing === null
      ? null
      : notesInList.has(selectedId)
        ? "notes"
        : notesInTrash.has(selectedId)
          ? "trash"
          : "gone";

  const counts = {
    notes: listing?.summary.count ?? null,
    trash: listing?.trash.length ?? null,
  };

  return (
    <div className="flex h-full min-h-0 overflow-hidden rounded-[var(--radius-pane)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-soft)]">
      <section
        aria-label="Review notes"
        className="flex w-[24rem] shrink-0 flex-col border-r border-[var(--border)]"
      >
        <ViewSwitch view={view} counts={counts} onChange={switchView} />

        {notice !== null && (
          <div role="status" className="flex shrink-0 items-center gap-3 border-b border-[var(--border)] bg-white px-4 py-2 text-xs">
            <span className="min-w-0 flex-1">{notice.text}</span>
            {notice.undo !== null && (
              <Button size="sm" disabled={lifecycleBusy} onClick={() => void undo(notice.undo!)}>
                Undo
              </Button>
            )}
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-[var(--muted)] hover:text-[var(--foreground)]"
              aria-label="Dismiss"
            >
              ×
            </button>
          </div>
        )}
        {lifecycleError !== null && (
          <p role="alert" className="shrink-0 border-b border-[var(--border)] bg-white px-4 py-2 text-xs text-[var(--phb-maroon)]">
            {lifecycleError}
          </p>
        )}

        {listing !== null && listError === null ? (
          view === "notes" ? (
            <NoteList
              listing={listing}
              selectedId={selectedId}
              checked={checked}
              busy={lifecycleBusy}
              onSelect={select}
              onCheck={setChecked}
              onAction={(action) => void runLifecycle(action, [...checked])}
            />
          ) : (
            <TrashList
              listing={listing}
              selectedId={selectedId}
              checked={checked}
              busy={lifecycleBusy}
              onSelect={select}
              onCheck={setChecked}
              onRestore={() => void runLifecycle("restore", [...checked])}
            />
          )
        ) : listError !== null ? (
          <ListState error={listError} />
        ) : (
          <MessageListSkeleton />
        )}
      </section>

      {/* `relative`: the editor's send confirmation covers this pane, not the page. */}
      <section aria-label="Review note" className="relative flex min-w-0 flex-1 flex-col">
        {sent !== null ? (
          <SentConfirmation
            summary={sent}
            onDismiss={() => {
              setSent(null);
              setSelectedId(null);
            }}
          />
        ) : selectedId === null ? (
          <PaneMessage
            calm
            title="Select a note"
            detail={
              view === "notes"
                ? "Each note says why the automation stopped and what it suggests. The email it is about is shown beneath it, with Reply, Reply all and Forward."
                : `Notes stay in Trash for ${TRASH_DAYS} days, then are purged for good. Select one to read it or restore it.`
            }
          />
        ) : detail !== null && compose !== null ? (
          // Before the list checks below, so a reply being written is never
          // torn down because somebody moved the note meanwhile. White under
          // the editor, as in the Mailbox tab's pane it was designed in.
          <div className="flex min-h-0 flex-1 flex-col bg-white">
            <ComposeStrip note={detail.note} compose={compose} onBack={leaveEditor} />
            <DraftEditor
              messageId={compose.draft.message.id}
              attachments={compose.draft.attachments}
              remoteImagesAllowed={compose.draft.remoteImagesAllowed}
              onShowImages={() => void refreshDraft(true)}
              onAttachmentsChanged={() => void refreshDraft(compose.draft.remoteImagesAllowed)}
              onClose={leaveEditor}
              onSent={(summary) => {
                setSent(summary);
                setCompose(null);
                void reloadRef.current();
                announceReviewChanged();
              }}
              onGone={() => {
                setCompose(null);
                setRespondError("The draft is no longer in the mailbox - it was sent or deleted elsewhere.");
              }}
            />
          </div>
        ) : where !== null && where !== view ? (
          <PaneMessage
            title={where === "gone" ? "This note is no longer listed" : "This note is no longer in this list"}
            detail={
              where === "gone"
                ? "It was moved or removed in SharePoint, or its time in Trash ran out, since the list was last read. Select another."
                : where === "trash"
                  ? "Somebody moved it to Trash since the list was last read. It is in the Trash view."
                  : "Somebody restored it since the list was last read. It is back in the Notes view."
            }
          />
        ) : detailLoading ? (
          <ReadingPaneSkeleton />
        ) : detailError !== null ? (
          <PaneMessage tone="error" title="The note could not be read" detail={detailError.message} />
        ) : detail !== null ? (
          /**
           * Two regions, not one long scroll (2026-12-01). The note stays at
           * the top, up to 45% of the pane, scrolling inside itself only when
           * it is longer than that; the email takes everything below, and its
           * body frame scrolls on its own. Measured before this: at a laptop
           * window the note alone filled the pane and none of the email body
           * was visible without scrolling the whole pane.
           *
           * The email cannot simply join one scroll with the note: its body is
           * a sandboxed frame whose content height the page cannot read, so a
           * frame sized to "the rest of the pane" is the only way to give it
           * all the leftover space.
           */
          <div className="flex min-h-0 flex-1 flex-col">
            <div
              data-testid="review-note-area"
              className="max-h-[45%] min-h-0 shrink-0 overflow-y-auto border-b border-[var(--border)]"
            >
              <NoteView
                note={detail.note}
                actions={
                  <NoteLifecycleActions
                    trash={
                      where === "trash"
                        ? (notesInTrash.get(detail.note.id)?.lifecycle ?? null)
                        : where === null && detail.lifecycle.status === "trash"
                          ? detail.lifecycle
                          : null
                    }
                    busy={lifecycleBusy}
                    onAction={(action) => void runLifecycle(action, [detail.note.id])}
                  />
                }
              />
            </div>
            <MatchedMessageView
              match={detail.mailbox}
              message={message}
              loading={messageLoading}
              error={messageError}
              remoteImagesAllowed={remoteImagesAllowed}
              onShowImages={() => setRemoteImagesAllowed(true)}
              respondBusy={respondBusy}
              respondError={respondError}
              onRespond={(mode) => void respond(mode)}
            />
          </div>
        ) : null}
      </section>
    </div>
  );
}

/** Notes | Trash, each with its count. */
function ViewSwitch({
  view,
  counts,
  onChange,
}: {
  view: View;
  counts: { notes: number | null; trash: number | null };
  onChange: (view: View) => void;
}) {
  const tab = (key: View, label: string, count: number | null) => {
    const active = view === key;
    return (
      <button
        type="button"
        role="tab"
        aria-selected={active}
        onClick={() => onChange(key)}
        className={
          "-mb-px border-b-2 px-1 pb-2 pt-3 text-sm transition-colors " +
          (active
            ? "border-[var(--module-accent,var(--phb-purple))] font-medium text-[var(--foreground)]"
            : "border-transparent text-[var(--muted)] hover:text-[var(--foreground)]")
        }
      >
        {label}
        {count !== null ? ` (${count})` : ""}
      </button>
    );
  };

  return (
    <div role="tablist" aria-label="Needs Review views" className="flex shrink-0 gap-5 border-b border-[var(--border)] px-4">
      {tab("notes", "Notes", counts.notes)}
      {tab("trash", "Trash", counts.trash)}
    </div>
  );
}

/**
 * The list pane's non-list states. "Not configured" is a state and not a
 * failure: the folder grant is IT's to make, and until it lands the folder is
 * still where it always was.
 */
function ListState({ error }: { error: ListError }) {
  if (error.code === REVIEW_NOT_CONFIGURED) {
    return (
      <PaneMessage
        title="Needs Review is not connected yet"
        detail="The platform has not been granted access to the _needs_review folder. Until it is, the folder is still readable in SharePoint, and nothing about the automation changes."
      />
    );
  }
  return <PaneMessage tone="error" title="The review folder could not be read" detail={error.message} />;
}

/**
 * The bar a selection brings up. Trash and Done for the main list, Restore
 * for Trash - never anything that sends.
 */
function SelectionBar({
  allIds,
  checked,
  busy,
  onCheck,
  children,
}: {
  allIds: string[];
  checked: Set<string>;
  busy: boolean;
  onCheck: (next: Set<string>) => void;
  children: React.ReactNode;
}) {
  const all = allIds.length > 0 && allIds.every((id) => checked.has(id));
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-4 py-2">
      <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
        <input
          type="checkbox"
          checked={all}
          disabled={busy || allIds.length === 0}
          onChange={() => onCheck(all ? new Set() : new Set(allIds))}
          aria-label={all ? "Clear the selection" : "Select every note in this list"}
        />
        {checked.size === 0 ? "Select" : `${checked.size} selected`}
      </label>
      {checked.size > 0 && <div className="ml-auto flex items-center gap-2">{children}</div>}
    </div>
  );
}

function toggle(set: Set<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

function NoteList({
  listing,
  selectedId,
  checked,
  busy,
  onSelect,
  onCheck,
  onAction,
}: {
  listing: ReviewListingResult;
  selectedId: string | null;
  checked: Set<string>;
  busy: boolean;
  onSelect: (id: string) => void;
  onCheck: (next: Set<string>) => void;
  onAction: (action: "trash" | "done") => void;
}) {
  const { summary, groups } = listing;
  const allIds = groups.flatMap((group) => group.notes.map((note) => note.id));

  return (
    <>
      <div className="shrink-0 border-b border-[var(--border)] px-4 py-3">
        <p className="text-sm font-medium">
          {summary.count === 0
            ? "Nothing needs review"
            : summary.count === 1
              ? "1 note needs review"
              : `${summary.count} notes need review`}
        </p>
        {summary.oldestDate !== null && (
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            Oldest from {summary.oldestDate}
            {groups.length > 1 ? ` · ${groups.length} subjects` : ""}
          </p>
        )}
      </div>

      {summary.count === 0 ? (
        <PaneMessage
          calm
          title={listing.trash.length > 0 ? "Every note has been dealt with" : "The folder is empty"}
          detail={
            listing.trash.length > 0
              ? "Everything still in _needs_review is in Trash here. New notes appear within a minute of the classifier writing them."
              : "No note is waiting in _needs_review. New ones appear here within a minute of the classifier writing them."
          }
        />
      ) : (
        <>
          <SelectionBar allIds={allIds} checked={checked} busy={busy} onCheck={onCheck}>
            <Button size="sm" disabled={busy} onClick={() => onAction("done")} title="No action needed: move to Trash, labelled done">
              Mark as done
            </Button>
            <Button size="sm" variant="danger" disabled={busy} onClick={() => onAction("trash")} title="Move to Trash">
              Trash
            </Button>
          </SelectionBar>
          <ul className="min-h-0 flex-1 overflow-auto py-1" aria-label="Notes by subject">
            {groups.map((group) => (
              <GroupRows
                key={group.key}
                group={group}
                selectedId={selectedId}
                checked={checked}
                busy={busy}
                onSelect={onSelect}
                onToggle={(id) => onCheck(toggle(checked, id))}
              />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function GroupRows({
  group,
  selectedId,
  checked,
  busy,
  onSelect,
  onToggle,
}: {
  group: ReviewGroup;
  selectedId: string | null;
  checked: Set<string>;
  busy: boolean;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  return (
    <li className="px-2 pb-2">
      <div className="flex items-baseline justify-between gap-3 px-2 pb-1 pt-2">
        <p className="min-w-0 truncate text-sm font-medium" title={group.subject}>
          {group.subject}
        </p>
        <Pill tone="muted">{group.notes.length === 1 ? "1 note" : `${group.notes.length} notes`}</Pill>
      </div>
      <ul>
        {group.notes.map((note) => (
          <NoteRow
            key={note.id}
            note={note}
            active={note.id === selectedId}
            checked={checked.has(note.id)}
            busy={busy}
            onSelect={onSelect}
            onToggle={onToggle}
          >
            <div className="flex items-baseline justify-between gap-3 text-xs text-[var(--muted)]">
              <span className="min-w-0 truncate">{describeFrom(note)}</span>
              <span className="shrink-0 font-mono tabular-nums">{formatStamp(note)}</span>
            </div>
            <p className="mt-0.5 truncate text-sm" title={note.reason ?? undefined}>
              {note.reason ?? "Needs review"}
            </p>
          </NoteRow>
        ))}
      </ul>
    </li>
  );
}

/**
 * One row: a checkbox for the selection, and the row itself to open the note.
 * Two controls side by side rather than a checkbox inside a button, which is
 * not valid markup and is read out wrongly.
 */
function NoteRow({
  note,
  active,
  checked,
  busy,
  onSelect,
  onToggle,
  children,
}: {
  note: ReviewNote;
  active: boolean;
  checked: boolean;
  busy: boolean;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-1.5">
      <input
        type="checkbox"
        checked={checked}
        disabled={busy}
        onChange={() => onToggle(note.id)}
        aria-label={`Select the note about ${note.subject ?? fileNameHint(note.itemId)}`}
        className="mt-3.5 shrink-0"
      />
      <button
        type="button"
        onClick={() => onSelect(note.id)}
        aria-current={active ? "true" : undefined}
        className={
          "relative block min-w-0 flex-1 overflow-hidden rounded-[var(--radius-row)] px-3.5 py-2.5 text-left transition-shadow " +
          (active
            ? "bg-white shadow-[var(--shadow-row)] ring-1 ring-[var(--neutral-200)]"
            : "hover:bg-[var(--neutral-50)]")
        }
      >
        {/*
          The selected note reads as a selected message does in the Mailbox
          tab: a rule in the module's colour, never a filled row (2026-11-10).
        */}
        {active && (
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 w-[3px]"
            style={{ background: "var(--module-accent, var(--phb-purple))" }}
          />
        )}
        {children}
      </button>
    </li>
  );
}

function reasonTone(reason: SetAsideReason): "ok" | "muted" {
  return reason === "trashed" ? "muted" : "ok";
}

function TrashList({
  listing,
  selectedId,
  checked,
  busy,
  onSelect,
  onCheck,
  onRestore,
}: {
  listing: ReviewListingResult;
  selectedId: string | null;
  checked: Set<string>;
  busy: boolean;
  onSelect: (id: string) => void;
  onCheck: (next: Set<string>) => void;
  onRestore: () => void;
}) {
  const { trash, trashOutsideFolder } = listing;
  const allIds = trash.map((entry) => entry.note.id);

  return (
    <>
      <div className="shrink-0 border-b border-[var(--border)] px-4 py-3">
        <p className="text-sm font-medium">
          {trash.length === 0 ? "Trash is empty" : plural(trash.length, "note in Trash", "notes in Trash")}
        </p>
        <p className="mt-0.5 text-xs text-[var(--muted)]">
          Each stays {TRASH_DAYS} days, then is purged for good. Nothing here changes the note in SharePoint.
        </p>
        {trashOutsideFolder > 0 && (
          <p className="mt-1 text-xs text-[var(--muted)]">
            {trashOutsideFolder === 1
              ? "1 more note in Trash has since left the folder in SharePoint and is not listed."
              : `${trashOutsideFolder} more notes in Trash have since left the folder in SharePoint and are not listed.`}
          </p>
        )}
      </div>

      {trash.length === 0 ? (
        <PaneMessage
          calm
          title="Nothing in Trash"
          detail={`Notes you trash, mark as done, or reply to come here for ${TRASH_DAYS} days, labelled with why.`}
        />
      ) : (
        <>
          <SelectionBar allIds={allIds} checked={checked} busy={busy} onCheck={onCheck}>
            <Button size="sm" disabled={busy} onClick={onRestore} title="Put back in the list">
              Restore
            </Button>
          </SelectionBar>
          <ul className="min-h-0 flex-1 overflow-auto px-2 py-1" aria-label="Notes in Trash">
            {trash.map((entry) => (
              <TrashRow
                key={entry.note.id}
                entry={entry}
                active={entry.note.id === selectedId}
                checked={checked.has(entry.note.id)}
                busy={busy}
                onSelect={onSelect}
                onToggle={(id) => onCheck(toggle(checked, id))}
              />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function TrashRow({
  entry,
  active,
  checked,
  busy,
  onSelect,
  onToggle,
}: {
  entry: TrashEntry;
  active: boolean;
  checked: boolean;
  busy: boolean;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  const { note, lifecycle } = entry;
  return (
    <NoteRow note={note} active={active} checked={checked} busy={busy} onSelect={onSelect} onToggle={onToggle}>
      <p className="truncate text-sm font-medium" title={note.subject ?? undefined}>
        {note.subject ?? fileNameHint(note.itemId)}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)]">
        <Pill tone={reasonTone(lifecycle.reason)}>{REASON_LABELS[lifecycle.reason]}</Pill>
        <span className="tabular-nums">{describeDaysLeft(lifecycle.daysLeft)}</span>
        <span className="min-w-0 truncate">{describeSetAside(lifecycle)}</span>
      </div>
    </NoteRow>
  );
}

function describeSetAside(lifecycle: TrashLifecycle): string {
  const when = formatDay(lifecycle.setAsideAt);
  return lifecycle.setAsideBy === null ? when : `${lifecycle.setAsideBy}, ${when}`;
}

/**
 * The pane's top-right controls: Mark as done and Trash for a note in the
 * list, Restore for one in Trash. Platform state only.
 */
function NoteLifecycleActions({
  trash,
  busy,
  onAction,
}: {
  trash: TrashLifecycle | null;
  busy: boolean;
  onAction: (action: LifecycleAction) => void;
}) {
  if (trash !== null) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Pill tone={reasonTone(trash.reason)}>{REASON_LABELS[trash.reason]}</Pill>
        <span className="text-xs tabular-nums text-[var(--muted)]">{describeDaysLeft(trash.daysLeft)}</span>
        <Button size="sm" disabled={busy} onClick={() => onAction("restore")} title="Put this note back in the list">
          Restore
        </Button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <Button size="sm" disabled={busy} onClick={() => onAction("done")} title="No action needed: move to Trash, labelled done">
        Mark as done
      </Button>
      <Button size="sm" variant="danger" disabled={busy} onClick={() => onAction("trash")} title="Move this note to Trash">
        Trash
      </Button>
    </div>
  );
}

/** Above the editor while a reply from a note is being written: what it is from, and what sending does. */
function ComposeStrip({
  note,
  compose,
  onBack,
}: {
  note: ReviewNote;
  compose: Compose;
  onBack: () => void;
}) {
  const kind = compose.mode === "forward" ? "Forwarding" : compose.mode === "replyAll" ? "Replying to all" : "Replying";
  return (
    <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)] px-6 py-2.5 text-xs">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 truncate">
          <span className="font-medium">{kind}</span> from the note about{" "}
          <span title={note.subject ?? undefined}>{note.subject ?? fileNameHint(note.itemId)}</span>
        </p>
        <button type="button" onClick={onBack} className="shrink-0 underline underline-offset-2 hover:text-[var(--foreground)]">
          Back to the note
        </button>
      </div>
      <p className="mt-1 text-[var(--muted)]">
        {compose.marksReplied
          ? "Sending this moves the note to Trash, labelled Replied. Nothing is sent until you confirm the recipients."
          : marksRepliedOnSend(compose.mode)
            ? "Nothing is sent until you confirm the recipients."
            : "A forward leaves the note where it is. Nothing is sent until you confirm the recipients."}
      </p>
    </div>
  );
}

/**
 * The note, as text.
 *
 * Exported so a test can render it with a hostile note and read the markup.
 * Every value is a JSX text child; nothing here builds HTML from the note.
 * `actions` is the pane's Trash / Done / Restore controls, at the top right.
 */
export function NoteView({ note, actions }: { note: ReviewNote; actions?: React.ReactNode }) {
  const parsed = note.why !== null || note.wrote !== null || note.nextStep !== null;

  return (
    <article className="px-6 py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="eyebrow text-[var(--muted)]">{note.reason ?? "Needs review"}</p>
          <h2 className="mt-1 text-base font-semibold" title={note.subject ?? undefined}>
            {note.subject ?? fileNameHint(note.itemId)}
          </h2>
        </div>
        {actions !== undefined && <div className="shrink-0">{actions}</div>}
      </div>

      <dl className="mt-3 space-y-1 text-sm">
        <Row label="Received">{note.receivedDate ?? formatStamp(note) ?? "Not stated"}</Row>
        <Row label="From">{describeFrom(note)}</Row>
        {note.classification !== null && (
          <Row label="Read as">
            {note.classification}
            {note.confidence !== null ? ` (${note.confidence} confidence)` : ""}
          </Row>
        )}
        <Row label="Item">{note.itemId}</Row>
      </dl>

      <div className="mt-4 space-y-4">
        <Section heading="Why this needs a human" text={note.why} />
        <Section heading="What they wrote" text={note.wrote} />
        <Section heading="Suggested next step" text={note.nextStep} />
      </div>

      {!parsed && (
        <p className="mt-4 text-sm text-[var(--muted)]">
          This note does not follow the usual layout, so its sections could not be picked out. The whole note is below.
        </p>
      )}

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-[var(--muted)]">The whole note, as written</summary>
        <pre className="mt-2 whitespace-pre-wrap break-words rounded-[var(--radius-row)] bg-[var(--surface)] p-3 font-mono text-xs">
          {note.text}
        </pre>
      </details>

      <p className="mt-3 text-xs text-[var(--muted)]">
        {note.hasItemFolder
          ? "An item folder with the automation's copy of the email sits beside this note in SharePoint."
          : "No item folder sits beside this note in SharePoint; the email is read from the mailbox below."}
        {note.webUrl !== null && (
          <>
            {" "}
            <a
              href={note.webUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-[var(--foreground)]"
            >
              Open in SharePoint
            </a>
          </>
        )}
      </p>
    </article>
  );
}

function Section({ heading, text }: { heading: string; text: string | null }) {
  return (
    <section>
      <h3 className="eyebrow text-[var(--muted)]">{heading}</h3>
      {text === null ? (
        <p className="mt-1 text-sm italic text-[var(--muted)]">Not stated in the note.</p>
      ) : (
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p>
      )}
    </section>
  );
}

/**
 * The email behind the note, from the mailbox, in the mailbox's own pane,
 * with Reply, Reply all and Forward.
 *
 * The message's own sender and time are shown, so a wrong pairing is visible
 * before anybody replies to it; a line qualifying the match appears only when
 * the match is less than certain (describeMatchCaveat).
 */
function MatchedMessageView({
  match,
  message,
  loading,
  error,
  remoteImagesAllowed,
  onShowImages,
  respondBusy,
  respondError,
  onRespond,
}: {
  match: MailboxMatch;
  message: MessageResult | null;
  loading: boolean;
  error: string | null;
  remoteImagesAllowed: boolean;
  onShowImages: () => void;
  respondBusy: boolean;
  respondError: string | null;
  onRespond: (mode: DerivedDraftMode) => void;
}) {
  if (match.status === "unavailable") {
    return (
      <Aside>
        The mailbox could not be searched for this note&apos;s email. The note above stands on its own; reply from the Mailbox tab or Outlook.
      </Aside>
    );
  }

  if (match.status === "none") {
    return (
      <Aside>
        No message with this subject was found in the mailbox
        {match.day !== null ? ` around ${match.day}` : ""}. The note quotes what was written; with no email to start from, there is nothing to reply to here.
      </Aside>
    );
  }

  const caveat = describeMatchCaveat(match);

  return (
    <div data-testid="review-email-area" className="flex min-h-0 flex-1 flex-col">
      {loading ? (
        <ReadingPaneSkeleton />
      ) : error !== null ? (
        <PaneMessage tone="error" title="The email could not be read" detail={error} />
      ) : message !== null ? (
        <>
          {/*
            A compact header, as Outlook's reading pane has one: subject and
            the replies on one row, the sender and the time on the next, the
            other recipients on a third. Every line it gives back is a line
            of email body. What sending a reply does to the note is said where
            it matters - above the editor, once a reply is started.
          */}
          <div className="shrink-0 border-b border-[var(--border)] px-6 py-3">
            <div className="flex items-start justify-between gap-3">
              <h2 className="min-w-0 truncate pt-0.5 text-base font-semibold" title={message.message.subject ?? undefined}>
                {message.message.subject ?? "(no subject)"}
              </h2>
              <div className="shrink-0">
                <MessageActions
                  busy={respondBusy}
                  canRespond={!message.message.isDraft}
                  onRespond={onRespond}
                />
              </div>
            </div>
            {respondError !== null && (
              <p role="alert" className="mt-1 text-xs text-[var(--phb-maroon)]">
                {respondError}
              </p>
            )}

            <p className="mt-1 flex min-w-0 items-baseline gap-2 text-sm">
              <span className="min-w-0 truncate font-medium" title={message.message.from?.address ?? undefined}>
                {message.message.from === null ? "Sender not stated" : (message.message.from.name ?? message.message.from.address)}
              </span>
              <span className="shrink-0 text-xs text-[var(--muted)]">
                {formatDateTime(message.message.sentDateTime ?? message.message.receivedDateTime)}
              </span>
            </p>
            <RecipientsLine to={message.message.to} cc={message.message.cc} />
            {caveat !== null && (
              <p
                data-testid="review-match-caveat"
                title={caveat.full}
                className="mt-0.5 flex items-center gap-1 text-xs text-[var(--muted)]"
              >
                <InfoGlyph />
                <span className="min-w-0 truncate">{caveat.short}</span>
              </p>
            )}
            <AttachmentList messageId={message.message.id} attachments={message.attachments} compact />
          </div>
          <MessageBodyFrame
            body={message.message.body}
            remoteImagesAllowed={remoteImagesAllowed}
            onShowImages={onShowImages}
          />
        </>
      ) : null}
    </div>
  );
}

function Aside({ children }: { children: React.ReactNode }) {
  return <p className="px-6 py-4 text-sm text-[var(--muted)]">{children}</p>;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="w-16 shrink-0 text-xs text-[var(--muted)]">{label}</dt>
      <dd className="min-w-0 flex-1 break-words">{children}</dd>
    </div>
  );
}

/**
 * Whether the pairing of note and email deserves a word, and what word.
 *
 * Said only when it can matter: more than one message with the subject that
 * day (the last one before the note is shown), or a pairing on subject and
 * time alone because the note's name carried no message id to narrow it. A
 * pairing by message id with one candidate is the certain case and says
 * nothing. The short form is the line; the full sentence is its tooltip.
 */
export function describeMatchCaveat(
  match: { candidates: number; matchedBy: "message_id_and_time" | "subject_and_time" },
): { short: string; full: string } | null {
  const bySubject = match.matchedBy === "subject_and_time";
  if (match.candidates <= 1 && !bySubject) return null;

  const how = bySubject
    ? "Matched by subject and the note's time"
    : "Matched by the message id in the note's name and the note's time";
  const full =
    match.candidates > 1
      ? `${how}: ${match.candidates} messages with this subject arrived that day, and the last one received before the note was written is shown.`
      : `${how}. Check the sender and time against the note.`;
  const short =
    match.candidates > 1
      ? bySubject
        ? `Matched by subject; ${match.candidates} that day, showing the last before the note`
        : `${match.candidates} messages with this subject that day; showing the last before the note`
      : "Matched by subject and time only; check the sender";

  return { short, full };
}

/** To and Cc on one muted line, truncated, the full list on hover. */
function RecipientsLine({ to, cc }: { to: MailAddress[]; cc: MailAddress[] }) {
  if (to.length === 0 && cc.length === 0) return null;
  const names = (list: MailAddress[]) => list.map((a) => a.name ?? a.address).join(", ");
  const text = [to.length > 0 ? `To ${names(to)}` : null, cc.length > 0 ? `Cc ${names(cc)}` : null]
    .filter((part): part is string => part !== null)
    .join(" · ");
  const full = [to.length > 0 ? `To: ${to.map((a) => a.address).join(", ")}` : null, cc.length > 0 ? `Cc: ${cc.map((a) => a.address).join(", ")}` : null]
    .filter((part): part is string => part !== null)
    .join("\n");
  return (
    <p className="truncate text-xs text-[var(--muted)]" title={full}>
      {text}
    </p>
  );
}

/** A small circled "i", for a line that qualifies what is shown. */
function InfoGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 7.25v3.75" strokeLinecap="round" />
      <circle cx="8" cy="5" r="0.75" fill="currentColor" stroke="none" />
    </svg>
  );
}

function describeFrom(note: ReviewNote): string {
  if (note.from === null) return "Sender not stated";
  if (note.from.name !== null && note.from.address !== null) {
    return `${note.from.name} <${note.from.address}>`;
  }
  return note.from.name ?? note.from.address ?? "Sender not stated";
}

/** The filename's stamp: `2026-10-05 11:01 UTC`, or the date alone, or nothing. */
function formatStamp(note: Pick<ReviewNote, "fileDate" | "fileTime">): string | null {
  if (note.fileDate === null) return null;
  return note.fileTime === null
    ? note.fileDate
    : `${note.fileDate} ${note.fileTime.slice(0, 5)} UTC`;
}

function formatDateTime(value: string | null): string {
  if (value === null) return "Unknown date";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown date";
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatDay(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
