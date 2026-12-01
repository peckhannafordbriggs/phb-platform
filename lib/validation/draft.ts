import { z } from "zod";

/**
 * Draft edit bodies.
 *
 * Strict objects, like the profile schemas: an unknown key is rejected rather
 * than stripped. What is NOT declared here matters as much as what is -
 * attachments, isDraft, folder, flags and anything else Graph would accept on a
 * PATCH cannot reach the service, because the service builds its payload from
 * these fields alone.
 */

const address = z.strictObject({
  name: z.string().trim().max(200).nullable().default(null),
  address: z.email(),
});

/** Exchange's own limits are higher; these are sane bounds, not a policy. */
const recipients = z.array(address).max(100);

export const draftPatchSchema = z
  .strictObject({
    // A subject may legitimately be emptied, so "" is allowed and undefined
    // means "do not touch it". Nothing here parses or normalizes the
    // `[CCHMC RFI 229]` tag - it is written back exactly as supplied.
    subject: z.string().max(500).optional(),
    to: recipients.optional(),
    cc: recipients.optional(),
    bcc: recipients.optional(),
    body: z
      .strictObject({
        content: z.string().max(5_000_000),
        format: z.enum(["html", "text"]),
      })
      .optional(),
    /**
     * Text-run edits. The normal path: each entry replaces one run of text in
     * the body currently in Exchange, and every byte outside those runs is
     * preserved exactly - which is what keeps the automation's table styling.
     */
    bodyEdits: z
      .array(z.strictObject({ id: z.string().max(32), text: z.string().max(100_000) }))
      .max(2_000)
      .optional(),
    /** A paragraph appended before </body>. Existing content is not rewritten. */
    appendNote: z.string().max(10_000).optional(),
    /**
     * The version the editor last saw. Sent so the service can refuse a save
     * that would silently overwrite an edit made in Outlook.
     */
    expectedChangeKey: z.string().max(500).nullish(),
  })
  .refine((v) => !(v.body !== undefined && v.bodyEdits !== undefined), {
    message:
      "Send either a whole body or text edits, not both - they mean different things.",
  })
  .refine(
    (v) =>
      v.subject !== undefined ||
      v.to !== undefined ||
      v.cc !== undefined ||
      v.bcc !== undefined ||
      v.body !== undefined ||
      v.bodyEdits !== undefined ||
      v.appendNote !== undefined,
    { message: "Provide at least one field to change." },
  );

export type DraftPatchInput = z.infer<typeof draftPatchSchema>;

/**
 * The send body.
 *
 * Deliberately carries no recipients, no subject and no content. A send posts to
 * an existing draft and takes nothing from the caller - that is what makes it
 * impossible for this route to become `sendMail` with a copied body, which would
 * drop the attachments, the subject tag and the threading.
 *
 * `expectedChangeKey` is required, not optional: it is how the route proves the
 * draft on the server is the one the human read before clicking send.
 */
export const draftSendSchema = z.strictObject({
  expectedChangeKey: z.string().max(500).nullable(),
});

/**
 * Creating a draft from scratch.
 *
 * Every field is optional, because an empty draft is a legitimate thing to
 * create - it opens in the editor and is filled in there. What is NOT here is
 * the point, as with the patch schema above: no attachments, no folder, no
 * flags, and above all nothing that sends. Creating and sending are two
 * requests, always, and a human sees the draft in between.
 */
export const newDraftSchema = z.strictObject({
  subject: z.string().max(500).optional(),
  to: recipients.optional(),
  cc: recipients.optional(),
  bcc: recipients.optional(),
  body: z
    .strictObject({
      content: z.string().max(5_000_000),
      format: z.enum(["html", "text"]),
    })
    .optional(),
});

export type NewDraftInputParsed = z.infer<typeof newDraftSchema>;

/**
 * Reply, reply-all or forward.
 *
 * The mode is the ONLY field. No comment, no body, no recipients: the draft
 * Exchange produces is what opens in the editor, and everything a person wants
 * to say goes in through the same fenced edit path as any other draft. A
 * `comment` field here would be a second way to put content in a message, and
 * the whole safety model rests on there being one.
 */
export const derivedDraftSchema = z.strictObject({
  mode: z.enum(["reply", "replyAll", "forward"]),
  /**
   * The Needs Review note the reply is started from (2026-12-01), when it is.
   * It changes nothing about the draft - Exchange builds the same reply
   * either way - and nothing about the send. It lets the send route move that
   * note to Trash as `replied` once the reply has gone. An opaque SharePoint
   * id, checked against the review folder before the draft is created.
   */
  reviewNoteId: z.string().trim().min(1).max(512).optional(),
});

export type DerivedDraftInput = z.infer<typeof derivedDraftSchema>;

/**
 * Moving a message.
 *
 * An opaque Exchange folder id and nothing else. Bounded in length so a
 * pathological value is rejected at the boundary rather than inside a URL.
 */
export const moveMessageSchema = z.strictObject({
  destinationFolderId: z.string().trim().min(1).max(512),
});

export type MoveMessageInput = z.infer<typeof moveMessageSchema>;
