// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ReviewNote } from "@/lib/modules/change-orders/review/notes";
import {
  ReviewWorkspace,
  describeLifecycleResult,
} from "@/app/(modules)/change-orders/review-workspace";

/**
 * The Needs Review tab as RENDERED and DRIVEN (2026-12-01), with `fetch`
 * stubbed so every request it makes is a recorded call.
 *
 * What is asserted: the two views and their counts; a selection reaches the
 * lifecycle route with Trash or Done and nothing else, and Undo restores
 * exactly what it moved; Trash shows why each note left and its days left;
 * the open note offers Mark as done and Trash at the top and Reply, Reply all
 * and Forward on its email, and never Move or Delete; and Reply starts a
 * draft through the mailbox's own respond route, naming the note.
 */

const NOTE = (id: string, subject: string): ReviewNote => ({
  id,
  fileName: `NEEDS REVIEW - 2026-11-30 101500 - ${subject} [ABCD1234].txt`,
  itemId: `2026-11-30 101500 - ${subject} [ABCD1234]`,
  fileDate: "2026-11-30",
  fileTime: "10:15:00",
  fileMessageIdHint: "ABCD1234",
  sizeBytes: 900,
  lastModified: null,
  webUrl: null,
  hasItemFolder: false,
  title: "NEEDS REVIEW — unmatched reply",
  reason: "unmatched reply",
  receivedDate: "2026-11-30",
  from: { name: "A Vendor", address: "vendor@example.invalid" },
  subject,
  why: "No row.",
  wrote: "A question.",
  nextStep: "Reply.",
  classification: "question",
  confidence: "high",
  text: "NEEDS REVIEW — unmatched reply",
});

const N1 = NOTE("n1", "RE: RFI 1 - Job A");
const N2 = NOTE("n2", "RE: RFI 2 - Job B");
const N3 = NOTE("n3", "RE: RFI 3 - Job C");

const LISTING = {
  summary: { count: 2, oldestDate: "2026-11-30", newestDate: "2026-11-30" },
  groups: [
    { key: "rfi 1 - job a", subject: N1.subject, notes: [N1], newestDate: "2026-11-30 10:15:00", oldestDate: "2026-11-30 10:15:00" },
    { key: "rfi 2 - job b", subject: N2.subject, notes: [N2], newestDate: "2026-11-30 10:15:00", oldestDate: "2026-11-30 10:15:00" },
  ],
  trash: [
    {
      note: N3,
      lifecycle: {
        status: "trash",
        reason: "replied",
        setAsideAt: "2026-11-28T15:00:00.000Z",
        expiresAt: "2026-12-13T15:00:00.000Z",
        daysLeft: 12,
        setAsideBy: "Dana Reviewer",
      },
    },
  ],
  trashOutsideFolder: 0,
};

const MESSAGE = {
  message: {
    id: "m1",
    conversationId: "c1",
    subject: "RE: RFI 1 - Job A",
    from: { name: "A Vendor", address: "vendor@example.invalid" },
    to: [{ name: "changeorder", address: "changeorder@example.invalid" }],
    cc: [],
    bcc: [],
    replyTo: [],
    receivedDateTime: "2026-11-30T10:14:00Z",
    sentDateTime: "2026-11-30T10:14:00Z",
    isDraft: false,
    isRead: true,
    hasAttachments: false,
    parentFolderId: "inbox",
    body: { content: "<p>Hello</p>", format: "html", remoteImagesBlocked: 0, inlineImages: 0, inlineImagesUnresolved: 0 },
  },
  attachments: [],
  remoteImagesAllowed: false,
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}

let calls: Call[] = [];

function respondWith(path: string, method: string): { status: number; payload: unknown } {
  if (method === "GET" && path === "/api/modules/change-orders/review") return { status: 200, payload: { data: LISTING } };
  if (method === "GET" && path === "/api/modules/change-orders/review/notes/n1") {
    return {
      status: 200,
      payload: {
        data: {
          note: N1,
          lifecycle: { status: "active" },
          mailbox: { status: "matched", message: MESSAGE.message, candidates: 1, day: "2026-11-30", matchedBy: "message_id_and_time" },
        },
      },
    };
  }
  if (method === "GET" && path.startsWith("/api/modules/change-orders/messages/m1")) return { status: 200, payload: { data: MESSAGE } };
  if (method === "POST" && path === "/api/modules/change-orders/review/lifecycle") {
    const { action, noteIds } = calls[calls.length - 1]!.body as { action: string; noteIds: string[] };
    return { status: 200, payload: { data: { action, changed: noteIds, unchanged: [] } } };
  }
  if (method === "POST" && path === "/api/modules/change-orders/messages/m1/respond") {
    return {
      status: 200,
      payload: {
        data: {
          draft: { id: "draft-1" },
          lock: { heldByYou: true, heldBy: null, expiresAt: null },
          reviewNote: { noteId: "n1", marksRepliedOnSend: true },
        },
      },
    };
  }
  if (method === "GET" && path.startsWith("/api/modules/change-orders/messages/draft-1")) {
    return { status: 200, payload: { data: { ...MESSAGE, message: { ...MESSAGE.message, id: "draft-1", isDraft: true } } } };
  }
  // The editor's own reads: answered as busy, so it shows its own state and
  // the test stays about this screen.
  return { status: 500, payload: { error: { code: "mail_busy", message: "The mailbox is busy." } } };
}

let root: Root | null = null;
let container: HTMLDivElement;

beforeEach(() => {
  calls = [];
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://localhost");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ method, path: url.pathname, body });
    const { status, payload } = respondWith(url.pathname, method);
    return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
  });
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mount() {
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(ReviewWorkspace));
  });
  await settle();
}

function button(name: string | RegExp): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((b) =>
    typeof name === "string" ? b.textContent?.trim() === name : name.test(b.textContent ?? ""),
  );
  if (found === undefined) throw new Error(`no button ${String(name)} in: ${[...container.querySelectorAll("button")].map((b) => b.textContent?.trim()).join(" | ")}`);
  return found as HTMLButtonElement;
}

function hasButton(name: string): boolean {
  return [...container.querySelectorAll("button")].some((b) => b.textContent?.trim() === name);
}

async function click(el: HTMLElement) {
  await act(async () => el.click());
  await settle();
}

const writes = () => calls.filter((call) => call.method !== "GET");

describe("the two views", () => {
  it("shows Notes and Trash with their counts, and the main list's notes", async () => {
    await mount();

    expect(button(/^Notes/).textContent).toBe("Notes (2)");
    expect(button(/^Trash \(/).textContent).toBe("Trash (1)");
    expect(container.textContent).toContain("2 notes need review");
    expect(container.textContent).toContain("RE: RFI 1 - Job A");
    expect(container.textContent).not.toContain("RE: RFI 3 - Job C");
  });

  it("labels each note in Trash with why it left and the days it has left", async () => {
    await mount();
    await click(button("Trash (1)"));

    expect(container.textContent).toContain("RE: RFI 3 - Job C");
    expect(container.textContent).toContain("Replied");
    expect(container.textContent).toContain("12 days left");
    expect(container.textContent).toContain("Dana Reviewer");
    expect(container.textContent).toContain("Each stays 15 days, then is purged for good");
  });
});

describe("a selection can only trash, finish or restore notes", () => {
  it("sends the ticked notes to the lifecycle route as Done, then Undo restores exactly those", async () => {
    await mount();
    const boxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"][aria-label^="Select the note"]')];
    expect(boxes).toHaveLength(2);
    await click(boxes[0]!);
    await click(boxes[1]!);

    expect(container.textContent).toContain("2 selected");
    await click(button("Mark as done"));

    expect(writes()).toEqual([
      { method: "POST", path: "/api/modules/change-orders/review/lifecycle", body: { action: "done", noteIds: ["n1", "n2"] } },
    ]);
    expect(container.textContent).toContain("2 notes marked done and moved to Trash.");

    await click(button("Undo"));
    expect(writes()[1]).toEqual({
      method: "POST",
      path: "/api/modules/change-orders/review/lifecycle",
      body: { action: "restore", noteIds: ["n1", "n2"] },
    });
  });

  it("restores a selection from Trash", async () => {
    await mount();
    await click(button("Trash (1)"));
    await click(container.querySelector<HTMLInputElement>('input[aria-label^="Select the note"]')!);
    await click(button("Restore"));

    expect(writes()).toEqual([
      { method: "POST", path: "/api/modules/change-orders/review/lifecycle", body: { action: "restore", noteIds: ["n3"] } },
    ]);
  });

  it("offers no reply, send, move or delete on the list", async () => {
    await mount();
    await click(container.querySelector<HTMLInputElement>('input[aria-label^="Select the note"]')!);
    for (const name of ["Reply", "Reply all", "Forward", "Send", "Move…", "Delete…"]) {
      expect(hasButton(name), name).toBe(false);
    }
  });
});

describe("the open note", () => {
  async function openFirst() {
    await mount();
    await click(button(/unmatched reply/));
  }

  it("has Mark as done and Trash at the top, and the email's three replies - never Move or Delete", async () => {
    await openFirst();

    expect(hasButton("Mark as done")).toBe(true);
    expect(hasButton("Trash")).toBe(true);
    for (const name of ["Reply", "Reply all", "Forward"]) expect(hasButton(name), name).toBe(true);
    expect(hasButton("Move…")).toBe(false);
    expect(hasButton("Delete…")).toBe(false);
    expect(container.querySelector('iframe[title="Message body"]')).not.toBeNull();
  });

  it("trashes the one note from the pane", async () => {
    await openFirst();
    await click(button("Trash"));

    expect(writes()).toEqual([
      { method: "POST", path: "/api/modules/change-orders/review/lifecycle", body: { action: "trash", noteIds: ["n1"] } },
    ]);
    expect(container.textContent).toContain("1 note moved to Trash.");
  });

  it("starts a reply through the mailbox's respond route, naming the note, and says what sending will do", async () => {
    await openFirst();
    await click(button("Reply"));

    expect(writes()).toEqual([
      {
        method: "POST",
        path: "/api/modules/change-orders/messages/m1/respond",
        body: { mode: "reply", reviewNoteId: "n1" },
      },
    ]);
    expect(container.textContent).toContain("Replying from the note about");
    expect(container.textContent).toContain("Sending this moves the note to Trash, labelled Replied.");
    // Nothing was sent: the send is the editor's, behind its own confirmation.
    expect(calls.some((call) => call.path.endsWith("/send"))).toBe(false);
  });
});

describe("the notice after an action", () => {
  it("says what changed and what was already where it was", () => {
    expect(describeLifecycleResult({ action: "trash", changed: ["a"], unchanged: [] })).toBe("1 note moved to Trash.");
    expect(describeLifecycleResult({ action: "done", changed: ["a", "b"], unchanged: ["c"] })).toBe(
      "2 notes marked done and moved to Trash. 1 was already in Trash.",
    );
    expect(describeLifecycleResult({ action: "restore", changed: [], unchanged: ["a", "b"] })).toBe(
      "Nothing changed. 2 were no longer in Trash.",
    );
  });
});
