import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "next-auth";
import type { ChangeOrderMailService } from "@/lib/modules/change-orders/mail/service";
import type { ChangeOrderReviewService, NoteFile } from "@/lib/modules/change-orders/review/service";

/**
 * The Needs Review lifecycle and reply routes, end to end through the real
 * route handlers, the real grant check and the real database (2026-12-01).
 *
 * Only the two Graph-facing services and the session are replaced. What is
 * proven: every route is behind the Change Orders grant and writes nothing
 * for a caller without it; the lifecycle route validates before it looks at
 * the folder and refuses a stale selection whole; a reply started from a
 * note threads through the mailbox's own respond route and, once sent
 * through the mailbox's own send route, moves the note to Trash as `replied`
 * - and the send's answer never depends on that bookkeeping.
 */

vi.mock("@/auth", () => ({ auth: vi.fn() }));

const NOTE = (id: string): NoteFile => ({
  id,
  itemId: `2026-11-30 101500 - RE RFI 9 - Job ${id} [ABCD1234]`,
  fileDate: "2026-11-30",
  fileTime: "10:15:00",
});

let folder: NoteFile[] = [];
let reviewConfigured = true;
const reviewCalls: string[] = [];

vi.mock("@/lib/modules/change-orders/review/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/modules/change-orders/review/service")>();
  const { ReviewError } = await import("@/lib/modules/change-orders/review/errors");
  const { parseNote } = await import("@/lib/modules/change-orders/review/notes");

  const readNote = async (noteId: string) => {
    reviewCalls.push(`readNote:${noteId}`);
    const file = folder.find((f) => f.id === noteId);
    if (file === undefined) throw new ReviewError("not_a_note", { detail: noteId });
    return {
      ...file,
      fileName: `NEEDS REVIEW - ${file.itemId}.txt`,
      fileMessageIdHint: "ABCD1234",
      sizeBytes: 100,
      lastModified: null,
      webUrl: null,
      hasItemFolder: false,
      ...parseNote(`NEEDS REVIEW — unmatched reply\nSubject: RE: RFI 9 - Job ${file.id}\n`),
    };
  };

  return {
    ...actual,
    reviewConnectionStatus: () =>
      reviewConfigured ? { configured: true } : { configured: false, missing: ["CO_REVIEW_SHAREPOINT_FOLDER"] },
    reviewService: () =>
      ({
        noteFiles: async () => {
          reviewCalls.push("noteFiles");
          return folder;
        },
        readNote,
        listNotes: async () => {
          reviewCalls.push("listNotes");
          const { groupNotes, summarise } = await import("@/lib/modules/change-orders/review/notes");
          const notes = await Promise.all(folder.map((f) => readNote(f.id)));
          return { summary: summarise(notes), groups: groupNotes(notes) };
        },
      }) as unknown as ChangeOrderReviewService,
  };
});

const mailCalls: string[] = [];
let sendFails = false;

vi.mock("@/lib/modules/change-orders/mail/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/modules/change-orders/mail/service")>();
  const draft = (id: string) => ({
    id,
    subject: "RE: RFI 9",
    to: [],
    cc: [],
    bcc: [],
    body: "",
    bodyFormat: "html",
    segments: [],
  });
  return {
    ...actual,
    mailboxConnectionStatus: () => ({ configured: true, mailbox: "test@example.invalid" }),
    mailService: () =>
      ({
        createReplyDraft: async (id: string) => {
          mailCalls.push(`reply:${id}`);
          return draft(`draft-reply-of-${id}`);
        },
        createReplyAllDraft: async (id: string) => {
          mailCalls.push(`replyAll:${id}`);
          return draft(`draft-replyall-of-${id}`);
        },
        createForwardDraft: async (id: string) => {
          mailCalls.push(`forward:${id}`);
          return draft(`draft-forward-of-${id}`);
        },
        sendDraft: async (id: string) => {
          mailCalls.push(`send:${id}`);
          if (sendFails) {
            const { MailError } = await import("@/lib/modules/change-orders/mail/errors");
            throw new MailError("send_not_allowed", { detail: "PHB_ALLOW_SEND is not true" });
          }
          return {
            subject: "RE: RFI 9",
            to: [{ name: null, address: "vendor@example.invalid" }],
            cc: [],
            bcc: [],
          };
        },
      }) as unknown as ChangeOrderMailService,
  };
});

const { auth } = await import("@/auth");
const { POST: lifecycleRoute } = await import("@/app/api/modules/change-orders/review/lifecycle/route");
const { GET: listingRoute } = await import("@/app/api/modules/change-orders/review/route");
const { GET: countRoute } = await import("@/app/api/modules/change-orders/review/count/route");
const { GET: noteRoute } = await import("@/app/api/modules/change-orders/review/notes/[noteId]/route");
const { POST: respondRoute } = await import("@/app/api/modules/change-orders/messages/[messageId]/respond/route");
const { POST: sendRoute } = await import("@/app/api/modules/change-orders/drafts/[messageId]/send/route");
const { prisma } = await import("@/lib/db");
const { createEmployee, disconnectDb, grantModule, resetDb, seedChangeOrdersModule, testDb } = await import("./db");

const authMock = vi.mocked(auth);

function signedInAs(entraOid: string) {
  authMock.mockResolvedValue({
    entraOid,
    issuedAt: Math.floor(Date.now() / 1000),
    user: {},
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  } as unknown as Session as never);
}

async function grantedViewer(entraOid = "oid-reviewer") {
  const employee = await createEmployee({ entraOid });
  await grantModule(employee.id);
  signedInAs(entraOid);
  return employee;
}

function post(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const lifecycle = (body: unknown) => lifecycleRoute(post("/api/modules/change-orders/review/lifecycle", body));
const respond = (messageId: string, body: unknown) =>
  respondRoute(post(`/api/modules/change-orders/messages/${messageId}/respond`, body), {
    params: Promise.resolve({ messageId }),
  });
const send = (messageId: string) =>
  sendRoute(post(`/api/modules/change-orders/drafts/${messageId}/send`, { expectedChangeKey: null }), {
    params: Promise.resolve({ messageId }),
  });

async function json<T = { data?: unknown; error?: { code: string; message: string } }>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  authMock.mockReset();
  folder = [NOTE("n1"), NOTE("n2"), NOTE("n3")];
  reviewConfigured = true;
  reviewCalls.length = 0;
  mailCalls.length = 0;
  sendFails = false;
  await resetDb();
  await seedChangeOrdersModule();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await disconnectDb();
});

async function nothingWritten() {
  expect(await testDb.coReviewNoteState.count()).toBe(0);
  expect(await testDb.coReviewReplyDraft.count()).toBe(0);
  expect(await testDb.auditEvent.count()).toBe(0);
}

describe("every new write is behind the Change Orders grant, and writes nothing without it", () => {
  const CALLS: Array<{ name: string; call: () => Promise<Response> }> = [
    { name: "lifecycle", call: () => lifecycle({ action: "trash", noteIds: ["n1"] }) },
    { name: "respond from a note", call: () => respond("m1", { mode: "reply", reviewNoteId: "n1" }) },
    { name: "send", call: () => send("draft-reply-of-m1") },
  ];

  for (const { name, call } of CALLS) {
    it(`${name}: 401 unauthenticated, 404 without the grant, 403 with an incomplete profile`, async () => {
      authMock.mockResolvedValue(null as never);
      expect((await call()).status).toBe(401);

      await createEmployee({ entraOid: `oid-none-${name}` });
      signedInAs(`oid-none-${name}`);
      expect((await call()).status).toBe(404);

      const incomplete = await createEmployee({ entraOid: `oid-inc-${name}`, profileCompleted: false });
      await grantModule(incomplete.id);
      signedInAs(`oid-inc-${name}`);
      expect((await call()).status).toBe(403);

      expect(reviewCalls).toEqual([]);
      expect(mailCalls).toEqual([]);
      await nothingWritten();
    });
  }

  it("send: an ungranted caller cannot send a reply started from a note, nor move the note", async () => {
    // A reply link exists, as if a granted colleague had started the draft.
    const colleague = await createEmployee({ entraOid: "oid-colleague" });
    await testDb.coReviewReplyDraft.create({
      data: { draftMessageId: "draft-1", noteId: "n1", mode: "reply", createdById: colleague.id },
    });

    await createEmployee({ entraOid: "oid-outsider" });
    signedInAs("oid-outsider");
    expect((await send("draft-1")).status).toBe(404);

    expect(mailCalls).toEqual([]);
    expect(await testDb.coReviewNoteState.count()).toBe(0);
    expect(await testDb.coReviewReplyDraft.count()).toBe(1);
  });

  it("send: a revoked grant is a revoked grant, mid-draft", async () => {
    const viewer = await grantedViewer();
    await respond("m1", { mode: "reply", reviewNoteId: "n1" });
    await testDb.moduleGrant.deleteMany({ where: { employeeId: viewer.id } });

    expect((await send("draft-reply-of-m1")).status).toBe(404);
    expect(mailCalls).toEqual(["reply:m1"]);
    expect(await testDb.coReviewNoteState.count()).toBe(0);
  });
});

describe("POST /review/lifecycle", () => {
  it("validates before it reads the folder, and refuses a body that claims `replied`", async () => {
    await grantedViewer();
    reviewConfigured = false;

    for (const body of [
      { action: "replied", noteIds: ["n1"] },
      { action: "trash", noteIds: ["n1"], reason: "replied" },
      { action: "trash", noteIds: [] },
      { action: "trash", noteIds: Array.from({ length: 201 }, (_, i) => `n${i}`) },
      { action: "trash" },
      null,
    ]) {
      const response = await lifecycle(body);
      expect(response.status, JSON.stringify(body)?.slice(0, 60)).toBe(422);
    }
    expect(reviewCalls).toEqual([]);
    await nothingWritten();
  });

  it("answers not-configured, and writes nothing, until the folder is connected", async () => {
    await grantedViewer();
    reviewConfigured = false;

    const body = await json(await lifecycle({ action: "trash", noteIds: ["n1"] }));
    expect(body.error?.code).toBe("review_not_configured");
    await nothingWritten();
  });

  it("refuses a selection naming a note that left the folder, whole, and changes nothing", async () => {
    await grantedViewer();

    const response = await lifecycle({ action: "done", noteIds: ["n1", "gone-1", "gone-2"] });
    expect(response.status).toBe(409);
    const body = await json(response);
    expect(body.error?.code).toBe("review_notes_left_folder");
    expect(body.error?.message).toMatch(/^2 of the selected notes are no longer in the review folder, so nothing was changed/);
    await nothingWritten();
  });

  it("trashes and finishes notes, takes them out of the list and the count, and restores them", async () => {
    const viewer = await grantedViewer();

    expect(await json(await lifecycle({ action: "trash", noteIds: ["n1"] }))).toEqual({
      data: { action: "trash", changed: ["n1"], unchanged: [] },
    });
    expect(await json(await lifecycle({ action: "done", noteIds: ["n2", "n2"] }))).toEqual({
      data: { action: "done", changed: ["n2"], unchanged: [] },
    });

    const listing = (await json<{ data: { summary: { count: number }; groups: Array<{ notes: Array<{ id: string }> }>; trash: Array<{ note: { id: string }; lifecycle: { reason: string; daysLeft: number; setAsideBy: string } }> } }>(await listingRoute())).data;
    expect(listing.summary.count).toBe(1);
    expect(listing.groups.flatMap((g) => g.notes.map((n) => n.id))).toEqual(["n3"]);
    expect(listing.trash.map((e) => [e.note.id, e.lifecycle.reason, e.lifecycle.daysLeft])).toEqual(
      expect.arrayContaining([
        ["n1", "trashed", 15],
        ["n2", "done", 15],
      ]),
    );
    expect(listing.trash[0]!.lifecycle.setAsideBy).toBe(`${viewer.firstName} ${viewer.lastName}`);

    expect((await json<{ data: { count: number } }>(await countRoute())).data.count).toBe(1);

    const note = (await json<{ data: { lifecycle: { status: string; reason: string } } }>(
      await noteRoute(new Request("http://localhost/x"), { params: Promise.resolve({ noteId: "n2" }) }),
    )).data;
    expect(note.lifecycle).toMatchObject({ status: "trash", reason: "done" });

    expect(await json(await lifecycle({ action: "restore", noteIds: ["n1", "n2"] }))).toEqual({
      data: { action: "restore", changed: ["n1", "n2"], unchanged: [] },
    });
    expect((await json<{ data: { count: number } }>(await countRoute())).data.count).toBe(3);

    expect(await testDb.auditEvent.count({ where: { action: "review.note_set_aside" } })).toBe(2);
    expect(await testDb.auditEvent.count({ where: { action: "review.note_restored" } })).toBe(2);
  });

  it("only ever asked SharePoint which notes exist: no note was read, written or moved", async () => {
    await grantedViewer();
    await lifecycle({ action: "trash", noteIds: ["n1", "n2"] });
    await lifecycle({ action: "restore", noteIds: ["n1"] });

    expect(reviewCalls).toEqual(["noteFiles", "noteFiles"]);
  });

  it("purges an expired Trash entry on the server when the list is read, with nobody pressing anything", async () => {
    const viewer = await grantedViewer();
    await testDb.coReviewNoteState.create({
      data: {
        noteId: "n1",
        reason: "trashed",
        setAsideAt: new Date(Date.now() - 16 * 24 * 60 * 60 * 1000),
        setAsideById: viewer.id,
      },
    });

    const listing = (await json<{ data: { summary: { count: number }; trash: unknown[] } }>(await listingRoute())).data;
    expect(listing.trash).toEqual([]);
    // Purged, not restored: it stays out of the main list.
    expect(listing.summary.count).toBe(2);
    expect(await testDb.coReviewNoteState.findUnique({ where: { noteId: "n1" } })).toMatchObject({
      reason: null,
      setAsideAt: null,
      setAsideById: null,
    });
  });
});

describe("a reply from a note: the mailbox's own respond and send routes", () => {
  it("checks the note against the folder BEFORE a draft is created", async () => {
    await grantedViewer();

    const response = await respond("m1", { mode: "reply", reviewNoteId: "not-in-folder" });
    expect(response.status).toBe(404);
    expect(mailCalls).toEqual([]);
    await nothingWritten();
  });

  it("refuses to start a reply from a note while the folder is not connected, and creates no draft", async () => {
    await grantedViewer();
    reviewConfigured = false;

    const body = await json(await respond("m1", { mode: "replyAll", reviewNoteId: "n1" }));
    expect(body.error?.code).toBe("review_not_configured");
    expect(mailCalls).toEqual([]);
  });

  it("creates Exchange's own reply, records the note, and says sending will move it", async () => {
    const viewer = await grantedViewer();

    const body = await json<{ data: { draft: { id: string }; reviewNote: unknown } }>(
      await respond("m1", { mode: "reply", reviewNoteId: "n1" }),
    );
    expect(body.data.draft.id).toBe("draft-reply-of-m1");
    expect(body.data.reviewNote).toEqual({ noteId: "n1", marksRepliedOnSend: true });
    expect(mailCalls).toEqual(["reply:m1"]);

    expect(await testDb.coReviewReplyDraft.findUnique({ where: { draftMessageId: "draft-reply-of-m1" } })).toMatchObject({
      noteId: "n1",
      mode: "reply",
      createdById: viewer.id,
    });
    const audit = await testDb.auditEvent.findFirstOrThrow({ where: { action: "mail.draft_created" } });
    expect(audit.metadata).toMatchObject({ mode: "reply", sourceMessageId: "m1", reviewNoteId: "n1" });
    // Starting a draft is not replying: the note is still in the list.
    expect(await testDb.coReviewNoteState.count()).toBe(0);
  });

  it("records nothing for a forward, which leaves the note where it is", async () => {
    await grantedViewer();

    const body = await json<{ data: { reviewNote: unknown } }>(await respond("m1", { mode: "forward", reviewNoteId: "n1" }));
    expect(body.data.reviewNote).toEqual({ noteId: "n1", marksRepliedOnSend: false });
    expect(await testDb.coReviewReplyDraft.count()).toBe(0);

    const sent = await json<{ data: { reviewNote: unknown } }>(await send("draft-forward-of-m1"));
    expect(sent.data.reviewNote).toBeNull();
    expect(await testDb.coReviewNoteState.count()).toBe(0);
  });

  it("sends through the send route, then moves the note to Trash as replied", async () => {
    await grantedViewer();
    await respond("m1", { mode: "replyAll", reviewNoteId: "n2" });

    const body = await json<{ data: { sent: boolean; reviewNote: unknown } }>(await send("draft-replyall-of-m1"));
    expect(body.data.sent).toBe(true);
    expect(body.data.reviewNote).toEqual({ status: "replied", noteId: "n2" });
    expect(mailCalls).toEqual(["replyAll:m1", "send:draft-replyall-of-m1"]);

    expect(await testDb.coReviewNoteState.findUnique({ where: { noteId: "n2" } })).toMatchObject({ reason: "replied" });
    expect(await testDb.coReviewReplyDraft.count()).toBe(0);
    // The send's own record comes first and is untouched.
    expect(await testDb.auditEvent.count({ where: { action: "mail.sent" } })).toBe(1);

    const listing = (await json<{ data: { trash: Array<{ note: { id: string }; lifecycle: { reason: string } }> } }>(await listingRoute())).data;
    expect(listing.trash.map((e) => [e.note.id, e.lifecycle.reason])).toEqual([["n2", "replied"]]);
  });

  it("moves nothing when the send itself is refused: the note waits for a reply that actually went", async () => {
    await grantedViewer();
    await respond("m1", { mode: "reply", reviewNoteId: "n1" });
    sendFails = true;

    const response = await send("draft-reply-of-m1");
    expect(response.status).not.toBe(200);
    expect(await testDb.coReviewNoteState.count()).toBe(0);
    // The link survives, so the send that does go through still moves the note.
    expect(await testDb.coReviewReplyDraft.count()).toBe(1);
    expect(await testDb.auditEvent.count({ where: { action: "mail.sent" } })).toBe(0);

    sendFails = false;
    const body = await json<{ data: { reviewNote: unknown } }>(await send("draft-reply-of-m1"));
    expect(body.data.reviewNote).toEqual({ status: "replied", noteId: "n1" });
  });

  it("sends regardless when moving the note fails, and says the note did not move", async () => {
    await grantedViewer();
    await respond("m1", { mode: "reply", reviewNoteId: "n1" });

    // The settle is the send route's only transaction; make it fail.
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("database went away"));

    const response = await send("draft-reply-of-m1");
    expect(response.status).toBe(200);
    const body = await json<{ data: { sent: boolean; reviewNote: unknown } }>(response);
    expect(body.data.sent).toBe(true);
    expect(body.data.reviewNote).toEqual({ status: "failed", noteId: null });
    expect(mailCalls).toContain("send:draft-reply-of-m1");
    expect(await testDb.auditEvent.count({ where: { action: "mail.sent" } })).toBe(1);
  });

  it("does nothing to any note for a draft composed in the Mailbox tab", async () => {
    await grantedViewer();

    const body = await json<{ data: { reviewNote: unknown } }>(await send("some-other-draft"));
    expect(body.data.reviewNote).toBeNull();
    expect(await testDb.coReviewNoteState.count()).toBe(0);
  });
});
