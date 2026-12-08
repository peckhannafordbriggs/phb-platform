import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyLifecycleAction,
  countTrashOutsideFolder,
  purgeExpired,
  readNoteStates,
  recordReplyDraft,
  settleSentReplyDraft,
  settleSentReplyDraftSafely,
} from "@/lib/modules/change-orders/review-lifecycle/store";
import {
  REASON_LABELS,
  TRASH_DAYS,
  daysLeftInTrash,
  describeDaysLeft,
  describeReplySettlement,
  isTrashExpired,
  marksRepliedOnSend,
  trashExpiresAt,
  type NoteLifecycle,
} from "@/lib/modules/change-orders/review-lifecycle/rules";
import { partitionNotes } from "@/lib/modules/change-orders/review-lifecycle/partition";
import type { ReviewNote } from "@/lib/modules/change-orders/review/notes";
import { createEmployee, disconnectDb, resetDb, testDb } from "./db";

/**
 * The Needs Review lifecycle against the real test database (2026-12-01):
 * Trash, Done, Restore, the auto-trash a sent reply causes, and the fifteen-
 * day purge - each one the platform's own state and nothing else.
 *
 * Every clock is passed in. The purge is a rule about fifteen days, and a
 * test that waited for it, or that read the wall clock and hoped, would
 * prove nothing about day fifteen.
 */

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-12-01T15:00:00.000Z");
const at = (days: number) => new Date(T0.getTime() + days * DAY);

let actorId: string;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  await resetDb();
  actorId = (await createEmployee({ firstName: "Dana", lastName: "Reviewer" })).id;
});

afterAll(async () => {
  vi.restoreAllMocks();
  await disconnectDb();
});

const ref = (noteId: string) => ({ noteId, itemId: `2026-11-30 101500 - item ${noteId} [ABCD1234]` });

async function stateOf(noteId: string) {
  return testDb.coReviewNoteState.findUnique({ where: { noteId } });
}

describe("Trash and Mark as done", () => {
  it("moves a note to Trash with its reason, who and when, and one audit row each", async () => {
    const trash = await applyLifecycleAction({ action: "trash", notes: [ref("n1")], actorId, now: T0 });
    const done = await applyLifecycleAction({ action: "done", notes: [ref("n2"), ref("n3")], actorId, now: T0 });

    expect(trash).toEqual({ changed: ["n1"], unchanged: [] });
    expect(done).toEqual({ changed: ["n2", "n3"], unchanged: [] });

    expect(await stateOf("n1")).toMatchObject({ reason: "trashed", setAsideAt: T0, setAsideById: actorId, purgedAt: null });
    expect(await stateOf("n2")).toMatchObject({ reason: "done", setAsideAt: T0, setAsideById: actorId, purgedAt: null });

    // One transaction writes one timestamp, so the rows are put in note order here.
    const audit = (await testDb.auditEvent.findMany()).sort((a, b) =>
      (a.metadata as { noteId: string }).noteId.localeCompare((b.metadata as { noteId: string }).noteId),
    );
    expect(audit.map((row) => [row.action, (row.metadata as { noteId: string }).noteId, (row.metadata as { reason: string }).reason])).toEqual([
      ["review.note_set_aside", "n1", "trashed"],
      ["review.note_set_aside", "n2", "done"],
      ["review.note_set_aside", "n3", "done"],
    ]);
    // A selection says so on each row; a single note does not.
    expect(audit[0]!.metadata).toMatchObject({ viaBulk: false, selectionSize: 1, itemId: ref("n1").itemId });
    expect(audit[1]!.metadata).toMatchObject({ viaBulk: true, selectionSize: 2 });
    expect(audit.every((row) => row.actorEmployeeId === actorId && row.moduleKey === "change-orders")).toBe(true);
  });

  it("leaves a note already in Trash alone - its reason and its clock - and audits nothing for it", async () => {
    await applyLifecycleAction({ action: "trash", notes: [ref("n1")], actorId, now: T0 });
    const again = await applyLifecycleAction({ action: "done", notes: [ref("n1"), ref("n2")], actorId, now: at(3) });

    expect(again).toEqual({ changed: ["n2"], unchanged: ["n1"] });
    expect(await stateOf("n1")).toMatchObject({ reason: "trashed", setAsideAt: T0 });
    expect(await testDb.auditEvent.count()).toBe(2);
  });

  it("reads the state back as Trash with the days left and the person's name", async () => {
    await applyLifecycleAction({ action: "done", notes: [ref("n1")], actorId, now: T0 });

    const states = await readNoteStates(["n1", "n2"], at(3));
    expect(states.get("n2")).toEqual({ status: "active" });
    expect(states.get("n1")).toEqual({
      status: "trash",
      reason: "done",
      setAsideAt: T0.toISOString(),
      expiresAt: at(TRASH_DAYS).toISOString(),
      daysLeft: 12,
      setAsideBy: "Dana Reviewer",
    });
  });
});

describe("Restore", () => {
  it("puts a note back in the list by removing its row, and audits it", async () => {
    await applyLifecycleAction({ action: "trash", notes: [ref("n1"), ref("n2")], actorId, now: T0 });
    const restored = await applyLifecycleAction({ action: "restore", notes: [ref("n1")], actorId, now: at(14) });

    expect(restored).toEqual({ changed: ["n1"], unchanged: [] });
    expect(await stateOf("n1")).toBeNull();
    expect((await readNoteStates(["n1"], at(14))).get("n1")).toEqual({ status: "active" });
    expect(
      await testDb.auditEvent.count({ where: { action: "review.note_restored", actorEmployeeId: actorId } }),
    ).toBe(1);
  });

  it("cannot restore a note whose fifteen days are up, even before the purge has reached it", async () => {
    await testDb.coReviewNoteState.create({
      data: { noteId: "n1", reason: "trashed", setAsideAt: T0, setAsideById: actorId },
    });

    // The read rule: past the cut-off it reads as purged, purge or no purge.
    expect((await readNoteStates(["n1"], at(TRASH_DAYS))).get("n1")).toEqual({ status: "purged" });

    const restored = await applyLifecycleAction({ action: "restore", notes: [ref("n1")], actorId, now: at(TRASH_DAYS) });
    expect(restored).toEqual({ changed: [], unchanged: ["n1"] });
    // And the action ran the purge on its way in.
    expect(await stateOf("n1")).toMatchObject({ reason: null, setAsideAt: null, setAsideById: null });
    expect(await testDb.auditEvent.count({ where: { action: "review.note_restored" } })).toBe(0);
  });

  it("reports a note that was never in Trash as unchanged", async () => {
    expect(await applyLifecycleAction({ action: "restore", notes: [ref("n9")], actorId, now: T0 })).toEqual({
      changed: [],
      unchanged: ["n9"],
    });
  });
});

describe("the fifteen-day purge, on the server", () => {
  it("leaves an entry one second short of fifteen days, and purges it at fifteen", async () => {
    await applyLifecycleAction({ action: "trash", notes: [ref("n1")], actorId, now: T0 });

    expect(await purgeExpired(undefined, new Date(at(TRASH_DAYS).getTime() - 1000))).toEqual({ purged: 0, linksDropped: 0 });
    expect(await stateOf("n1")).toMatchObject({ reason: "trashed" });

    const purgedAt = at(TRASH_DAYS);
    expect(await purgeExpired(undefined, purgedAt)).toEqual({ purged: 1, linksDropped: 0 });
    expect(await stateOf("n1")).toEqual({
      noteId: "n1",
      reason: null,
      setAsideAt: null,
      setAsideById: null,
      purgedAt,
    });
  });

  it("keeps a purged note out of both lists for good, and Trash and Done cannot bring it back", async () => {
    await applyLifecycleAction({ action: "trash", notes: [ref("n1")], actorId, now: T0 });
    await purgeExpired(undefined, at(20));

    expect((await readNoteStates(["n1"], at(40))).get("n1")).toEqual({ status: "purged" });
    expect(await applyLifecycleAction({ action: "trash", notes: [ref("n1")], actorId, now: at(40) })).toEqual({
      changed: [],
      unchanged: ["n1"],
    });
    expect(await applyLifecycleAction({ action: "restore", notes: [ref("n1")], actorId, now: at(40) })).toEqual({
      changed: [],
      unchanged: ["n1"],
    });
  });

  it("is a database rule too: a row cannot be half purged", async () => {
    await expect(
      testDb.$executeRawUnsafe(
        `INSERT INTO co_review_note_states (note_id, reason, set_aside_at, purged_at) VALUES ('x', 'done', now(), now())`,
      ),
    ).rejects.toThrow(/co_review_note_states_shape/);
    await expect(
      testDb.$executeRawUnsafe(
        `INSERT INTO co_review_note_states (note_id, reason, set_aside_at) VALUES ('y', 'archived', now())`,
      ),
    ).rejects.toThrow(/co_review_note_states_shape/);
    await expect(
      testDb.$executeRawUnsafe(`INSERT INTO co_review_note_states (note_id) VALUES ('z')`),
    ).rejects.toThrow(/co_review_note_states_shape/);
  });

  it("drops a reply-draft link nobody sent after thirty days", async () => {
    await recordReplyDraft(testDb, { draftMessageId: "d1", noteId: "n1", mode: "reply", actorId });
    await testDb.coReviewReplyDraft.update({ where: { draftMessageId: "d1" }, data: { createdAt: T0 } });

    expect((await purgeExpired(undefined, at(29))).linksDropped).toBe(0);
    expect((await purgeExpired(undefined, at(30))).linksDropped).toBe(1);
    expect(await testDb.coReviewReplyDraft.count()).toBe(0);
  });

  it("counts Trash entries whose note has left the folder, and stops counting them once purged", async () => {
    await applyLifecycleAction({ action: "trash", notes: [ref("n1"), ref("n2")], actorId, now: T0 });

    expect(await countTrashOutsideFolder(["n1"], at(1))).toBe(1);
    expect(await countTrashOutsideFolder(["n1"], at(TRASH_DAYS))).toBe(0);
  });
});

describe("a reply sent from a note moves the note to Trash as replied", () => {
  it("records the link for a reply and a reply-all, and not for a forward", async () => {
    expect(await recordReplyDraft(testDb, { draftMessageId: "d1", noteId: "n1", mode: "reply", actorId })).toBe(true);
    expect(await recordReplyDraft(testDb, { draftMessageId: "d2", noteId: "n1", mode: "replyAll", actorId })).toBe(true);
    expect(await recordReplyDraft(testDb, { draftMessageId: "d3", noteId: "n1", mode: "forward", actorId })).toBe(false);

    expect((await testDb.coReviewReplyDraft.findMany({ orderBy: { draftMessageId: "asc" } })).map((l) => l.draftMessageId)).toEqual(["d1", "d2"]);
    expect(marksRepliedOnSend("forward")).toBe(false);
  });

  it("moves a note in the list to Trash, consumes the link and audits the reply", async () => {
    await recordReplyDraft(testDb, { draftMessageId: "d1", noteId: "n1", mode: "reply", actorId });

    expect(await settleSentReplyDraft({ draftMessageId: "d1", actorId, now: at(2) })).toEqual({
      status: "replied",
      noteId: "n1",
    });
    expect(await stateOf("n1")).toMatchObject({ reason: "replied", setAsideAt: at(2), setAsideById: actorId });
    expect(await testDb.coReviewReplyDraft.count()).toBe(0);

    const row = await testDb.auditEvent.findFirstOrThrow({ where: { action: "review.note_set_aside" } });
    expect(row.metadata).toMatchObject({ noteId: "n1", reason: "replied", mode: "reply", draftMessageId: "d1" });
  });

  it("relabels a note already trashed or done as replied, with a fresh fifteen days", async () => {
    await applyLifecycleAction({ action: "done", notes: [ref("n1")], actorId, now: T0 });
    await recordReplyDraft(testDb, { draftMessageId: "d1", noteId: "n1", mode: "replyAll", actorId });

    await settleSentReplyDraft({ draftMessageId: "d1", actorId, now: at(5) });

    expect(await stateOf("n1")).toMatchObject({ reason: "replied", setAsideAt: at(5) });
    expect((await readNoteStates(["n1"], at(5))).get("n1")).toMatchObject({ status: "trash", reason: "replied", daysLeft: TRASH_DAYS });
  });

  it("leaves a purged note purged", async () => {
    await applyLifecycleAction({ action: "trash", notes: [ref("n1")], actorId, now: T0 });
    await purgeExpired(undefined, at(16));
    await recordReplyDraft(testDb, { draftMessageId: "d1", noteId: "n1", mode: "reply", actorId });

    expect(await settleSentReplyDraft({ draftMessageId: "d1", actorId, now: at(17) })).toEqual({
      status: "already_purged",
      noteId: "n1",
    });
    expect(await stateOf("n1")).toMatchObject({ reason: null, purgedAt: at(16) });
  });

  it("does nothing for a draft no note started, which is every Mailbox-tab draft", async () => {
    expect(await settleSentReplyDraft({ draftMessageId: "from-the-mailbox", actorId, now: T0 })).toBeNull();
    expect(await testDb.coReviewNoteState.count()).toBe(0);
    expect(await testDb.auditEvent.count()).toBe(0);
  });

  it("never throws from the send route's call: a failure is reported, not raised", async () => {
    await recordReplyDraft(testDb, { draftMessageId: "d1", noteId: "n1", mode: "reply", actorId });
    // An actor id that is no employee: the state row's foreign key refuses it.
    const result = await settleSentReplyDraftSafely("d1", "00000000-0000-0000-0000-000000000000", "test");

    expect(result).toEqual({ status: "failed", noteId: null });
    // The transaction rolled back whole: the link is still there for a person to see.
    expect(await testDb.coReviewReplyDraft.count()).toBe(1);
    expect(await testDb.coReviewNoteState.count()).toBe(0);
  });
});

describe("the rules", () => {
  it("counts days left upward, so a note is never shown as 0 days while it can still be restored", () => {
    expect(daysLeftInTrash(T0, T0)).toBe(15);
    expect(daysLeftInTrash(T0, new Date(T0.getTime() + 1000))).toBe(15);
    expect(daysLeftInTrash(T0, at(14))).toBe(1);
    expect(daysLeftInTrash(T0, new Date(at(15).getTime() - 1000))).toBe(1);
    expect(daysLeftInTrash(T0, at(15))).toBe(0);
    expect(isTrashExpired(T0, at(15))).toBe(true);
    expect(isTrashExpired(T0, new Date(at(15).getTime() - 1))).toBe(false);
    expect(trashExpiresAt(T0)).toEqual(at(15));
    expect(describeDaysLeft(1)).toBe("1 day left");
    expect(describeDaysLeft(12)).toBe("12 days left");
  });

  it("labels the three reasons in the owner's words", () => {
    expect(REASON_LABELS).toEqual({ trashed: "Trashed", done: "Done (no action needed)", replied: "Replied" });
  });

  it("says what happened to the note after a send, and nothing for a draft no note started", () => {
    expect(describeReplySettlement(null)).toBeNull();
    expect(describeReplySettlement({ status: "replied", noteId: "n" })).toMatch(/moved to Trash, labelled Replied/);
    expect(describeReplySettlement({ status: "failed", noteId: null })).toMatch(/The message went regardless/);
  });

  it("splits the folder into the main list and Trash, and leaves purged notes out of both", () => {
    const note = (id: string, subject: string, fileDate: string): ReviewNote =>
      ({
        id,
        fileName: `NEEDS REVIEW - ${fileDate} 101500 - ${subject} [X].txt`,
        itemId: `${fileDate} 101500 - ${subject} [X]`,
        fileDate,
        fileTime: "10:15:00",
        fileMessageIdHint: "X",
        sizeBytes: 1000,
        lastModified: null,
        webUrl: null,
        hasItemFolder: false,
        title: null,
        reason: null,
        receivedDate: fileDate,
        from: null,
        subject,
        why: null,
        wrote: null,
        nextStep: null,
        classification: null,
        confidence: null,
        text: "",
      }) satisfies ReviewNote;

    const trashOf = (setAsideAt: string) =>
      ({ status: "trash", reason: "done", setAsideAt, expiresAt: setAsideAt, daysLeft: 3, setAsideBy: null }) as const;

    const result = partitionNotes(
      [note("a", "RFI 1", "2026-11-01"), note("b", "RFI 2", "2026-11-02"), note("c", "RFI 3", "2026-11-03"), note("d", "RFI 4", "2026-11-04")],
      new Map<string, NoteLifecycle>([
        ["b", trashOf("2026-11-20T00:00:00.000Z")],
        ["c", { status: "purged" } as const],
        ["d", trashOf("2026-11-21T00:00:00.000Z")],
      ]),
      2,
    );

    expect(result.summary).toEqual({ count: 1, oldestDate: "2026-11-01", newestDate: "2026-11-01" });
    expect(result.groups.flatMap((g) => g.notes.map((n) => n.id))).toEqual(["a"]);
    expect(result.trash.map((e) => e.note.id)).toEqual(["d", "b"]);
    expect(result.trashOutsideFolder).toBe(2);
  });
});
