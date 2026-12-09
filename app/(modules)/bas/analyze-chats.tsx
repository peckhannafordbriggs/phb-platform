"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Card, Empty, INPUT } from "@/components/ui";
import { CHAT_TITLE_MAX_CHARS } from "@/lib/modules/bas/analyze/types";
import { chatMeta, deleteSentence, type ChatSummary } from "./analyze-chats-client";
import { ConfirmDialog } from "./reports-confirm";

/**
 * The chats panel on Analyze (2026-12-07): the signed-in person's own saved
 * chats, newest first, in the kit's card. A row opens its chat. The open
 * chat's row carries Rename and Delete; Delete asks first.
 *
 * It draws and reports clicks. What a click does - the request, the list
 * that follows, which chat is open - is analyze.tsx's, so there is one place
 * a chat changes.
 *
 * Every word a person typed - a chat's name is the first words of their own
 * question, or what they renamed it to - is rendered as text by React, the
 * same way an answer is. Nothing here builds markup from a stored string.
 *
 * NARROW SCREENS. Below the `lg` breakpoint the panel is laid over the
 * conversation instead of beside it, with a dimmed backdrop that closes it,
 * and it starts closed (analyze-chats-client.ts, `initialPanelOpen`). The
 * difference is CSS on one element; open or closed is one piece of state.
 */

export type ChatListState = "loading" | "ready" | "error";

export function ChatsPanel({
  chats,
  state,
  activeId,
  hasMore,
  loadingMore,
  busyId,
  now,
  onOpen,
  onRename,
  onDelete,
  onLoadMore,
  onRetry,
  onClose,
}: {
  chats: readonly ChatSummary[];
  state: ChatListState;
  /** The chat on screen, or null for a new chat that has not been asked in yet. */
  activeId: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  /** A chat whose rename or delete is in flight. */
  busyId: string | null;
  now: Date;
  onOpen: (id: string) => void;
  /** Resolves when the rename has been saved; rejects with the sentence to show. */
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (chat: ChatSummary) => Promise<void>;
  onLoadMore: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<ChatSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  // A chat that is no longer the open one is not left mid-rename.
  useEffect(() => {
    setRenamingId((current) => (current !== null && current !== activeId ? null : current));
  }, [activeId]);

  return (
    <>
      <Card padding="p-0" className="flex h-full min-h-0 flex-col overflow-hidden">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
          <h2 className="text-sm font-semibold">Chats</h2>
          {/* Only where the panel covers the conversation is there anything to close it from inside. */}
          <Button size="sm" onClick={onClose} className="lg:hidden" testId="bas-analyze-chats-close">
            Close
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2" data-testid="bas-analyze-chats-list">
          {state === "loading" && <p className="px-2 py-3 text-xs text-[var(--muted)]">Loading…</p>}

          {state === "error" && (
            <div className="space-y-2 px-2 py-3" role="alert">
              <p className="text-xs text-[var(--danger)]">Your chats could not be loaded.</p>
              <Button size="sm" onClick={onRetry} testId="bas-analyze-chats-retry">
                Try again
              </Button>
            </div>
          )}

          {state === "ready" && chats.length === 0 && <Empty>No saved chats yet.</Empty>}

          {chats.length > 0 && (
            <ul className="space-y-0.5">
              {chats.map((chat) => (
                <ChatRow
                  key={chat.id}
                  chat={chat}
                  active={chat.id === activeId}
                  renaming={chat.id === renamingId}
                  busy={chat.id === busyId}
                  now={now}
                  onOpen={() => onOpen(chat.id)}
                  onStartRename={() => setRenamingId(chat.id)}
                  onCancelRename={() => setRenamingId(null)}
                  onRename={async (title) => {
                    await onRename(chat.id, title);
                    setRenamingId(null);
                  }}
                  onAskDelete={() => setConfirming(chat)}
                />
              ))}
            </ul>
          )}

          {hasMore && (
            <div className="px-1 pb-1 pt-2">
              <Button size="sm" fullWidth disabled={loadingMore} onClick={onLoadMore} testId="bas-analyze-chats-more">
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </div>
      </Card>

      {confirming !== null && (
        <ConfirmDialog
          heading={`Delete “${confirming.title}”?`}
          sentence={deleteSentence(confirming)}
          confirmLabel="Delete chat"
          busyLabel="Deleting…"
          busy={deleting}
          testIdPrefix="bas-analyze-chat-delete"
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            setDeleting(true);
            void onDelete(confirming)
              .catch(() => undefined)
              .finally(() => {
                setDeleting(false);
                setConfirming(null);
              });
          }}
        />
      )}
    </>
  );
}

function ChatRow({
  chat,
  active,
  renaming,
  busy,
  now,
  onOpen,
  onStartRename,
  onCancelRename,
  onRename,
  onAskDelete,
}: {
  chat: ChatSummary;
  active: boolean;
  renaming: boolean;
  busy: boolean;
  now: Date;
  onOpen: () => void;
  onStartRename: () => void;
  onCancelRename: () => void;
  onRename: (title: string) => Promise<void>;
  onAskDelete: () => void;
}) {
  return (
    <li data-testid="bas-analyze-chat" data-chat-id={chat.id}>
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? "true" : undefined}
        className={
          "relative block w-full min-w-0 overflow-hidden rounded-[var(--radius-row)] px-3.5 py-2.5 text-left transition-shadow " +
          (active ? "bg-white shadow-[var(--shadow-row)] ring-1 ring-[var(--neutral-200)]" : "hover:bg-[var(--neutral-50)]")
        }
      >
        {/* The open chat reads as a selected note or message does elsewhere:
            a rule in the module's colour, never a filled row. */}
        {active && (
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 w-[3px]"
            style={{ background: "var(--module-accent, var(--phb-purple))" }}
          />
        )}
        <span className="block truncate text-[0.8125rem] font-medium" title={chat.title}>
          {chat.title}
        </span>
        <span className="mt-0.5 block truncate text-xs text-[var(--muted)]">{chatMeta(chat, now)}</span>
      </button>

      {active && !renaming && (
        <div className="flex gap-1.5 px-3.5 pb-2 pt-1.5">
          <Button size="sm" disabled={busy} onClick={onStartRename} testId="bas-analyze-chat-rename">
            Rename
          </Button>
          <Button size="sm" variant="danger" disabled={busy} onClick={onAskDelete} testId="bas-analyze-chat-delete">
            Delete
          </Button>
        </div>
      )}

      {active && renaming && <RenameForm chat={chat} busy={busy} onCancel={onCancelRename} onSave={onRename} />}
    </li>
  );
}

function RenameForm({
  chat,
  busy,
  onCancel,
  onSave,
}: {
  chat: ChatSummary;
  busy: boolean;
  onCancel: () => void;
  onSave: (title: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(chat.title);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const fieldId = `bas-analyze-chat-name-${chat.id}`;

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const trimmed = draft.replace(/\s+/g, " ").trim();

  return (
    <form
      className="space-y-1.5 px-3.5 pb-2 pt-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed.length === 0 || busy) return;
        if (trimmed === chat.title) {
          onCancel();
          return;
        }
        setProblem(null);
        onSave(trimmed).catch((error: unknown) => {
          setProblem(error instanceof Error ? error.message : "The name could not be saved.");
        });
      }}
    >
      <label htmlFor={fieldId} className="sr-only">
        Chat name
      </label>
      <input
        ref={input}
        id={fieldId}
        type="text"
        value={draft}
        maxLength={CHAT_TITLE_MAX_CHARS}
        disabled={busy}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        className={INPUT}
        data-testid="bas-analyze-chat-name"
      />
      {problem !== null && (
        <p className="text-xs text-[var(--danger)]" role="alert">
          {problem}
        </p>
      )}
      <div className="flex gap-1.5">
        <Button size="sm" type="submit" disabled={busy || trimmed.length === 0} testId="bas-analyze-chat-name-save">
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button size="sm" disabled={busy} onClick={onCancel} testId="bas-analyze-chat-name-cancel">
          Cancel
        </Button>
      </div>
    </form>
  );
}
