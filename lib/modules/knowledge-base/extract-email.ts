import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { cleanText, type KbChunkDraft, type KbSection } from "./chunk";

/**
 * Saved emails, .msg (Outlook) and .eml (everything else), 2026-11-30: RFIs,
 * approvals and correspondence filed into project folders.
 *
 * An email is ONE document: its header block (subject, from, to, cc, date)
 * and its body form the first section, `Email`; each attachment this
 * pipeline can read (KB_EMAIL_ATTACHMENT_TYPES) is read with its own reader
 * and its passages carry `Attachment: <name>` in front of their section, so a
 * citation says "page 3 of Attachment: Submittal.pdf in <the email>". An
 * attachment that cannot be read is named in the email's own section and
 * skipped, never failing the email. Inline images, hidden attachments and an
 * email attached to an email are not read (an attached email's subject is
 * listed). Nothing is written back; attachments are read from a temporary
 * folder that is removed afterwards.
 */

/** Attachment types read inside an email. Not msg/eml: an attached email is listed, not opened. */
export const KB_EMAIL_ATTACHMENT_TYPES: ReadonlySet<string> = new Set([
  "pdf",
  "docx",
  "doc",
  "xlsx",
  "xlsm",
  "csv",
  "pptx",
  "md",
  "txt",
]);

/** Attachments larger than this are listed by name and not read. */
export const KB_EMAIL_ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024;
/** At most this many attachments are read per email. */
export const KB_EMAIL_MAX_ATTACHMENTS = 25;

export type KbEmail = {
  subject: string | null;
  from: string | null;
  to: string[];
  cc: string[];
  date: Date | null;
  body: string;
  attachments: { fileName: string; bytes: Uint8Array | null; note?: string }[];
};

type Extract = (filePath: string, fileType: string) => Promise<{ empty: true } | { empty: false; chunks: KbChunkDraft[] }>;

/** The email's own section: the header block, then the body. */
export function emailHeaderSection(email: KbEmail, unread: string[]): KbSection {
  const lines = [
    email.subject && `Subject: ${email.subject}`,
    email.from && `From: ${email.from}`,
    email.to.length > 0 && `To: ${email.to.join("; ")}`,
    email.cc.length > 0 && `Cc: ${email.cc.join("; ")}`,
    email.date && `Date: ${email.date.toISOString().slice(0, 10)}`,
    email.attachments.length > 0 && `Attachments: ${email.attachments.map((a) => a.fileName).join("; ")}`,
    unread.length > 0 && `Not read: ${unread.join("; ")}`,
  ].filter(Boolean);
  return { section: "Email", text: `${lines.join("\n")}\n\n${cleanText(email.body)}` };
}

/** Reads every attachment it can and prefixes its passages' sections. */
export async function attachmentChunks(
  email: KbEmail,
  extract: Extract,
): Promise<{ chunks: KbChunkDraft[]; unread: string[] }> {
  const chunks: KbChunkDraft[] = [];
  const unread: string[] = [];
  const dir = await mkdtemp(path.join(tmpdir(), "kb-email-"));
  try {
    let read = 0;
    for (const [i, attachment] of email.attachments.entries()) {
      const type = path.extname(attachment.fileName).slice(1).toLowerCase();
      if (attachment.note) {
        unread.push(`${attachment.fileName} (${attachment.note})`);
        continue;
      }
      if (!KB_EMAIL_ATTACHMENT_TYPES.has(type) || attachment.bytes === null) continue; // images, zips: listed only
      if (attachment.bytes.byteLength > KB_EMAIL_ATTACHMENT_MAX_BYTES) {
        unread.push(`${attachment.fileName} (too large)`);
        continue;
      }
      if (read >= KB_EMAIL_MAX_ATTACHMENTS) {
        unread.push(`${attachment.fileName} (more than ${KB_EMAIL_MAX_ATTACHMENTS} attachments)`);
        continue;
      }
      read += 1;
      const local = path.join(dir, `${i}.${type}`);
      await writeFile(local, attachment.bytes);
      try {
        const result = await extract(local, type);
        if (result.empty) continue;
        const label = `Attachment: ${attachment.fileName}`;
        for (const c of result.chunks) chunks.push({ ...c, section: c.section ? `${label} > ${c.section}` : label });
      } catch (error) {
        unread.push(`${attachment.fileName} (${error instanceof Error ? error.message : String(error)})`.slice(0, 300));
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return { chunks, unread };
}

// ---------------------------------------------------------------------------
// The two formats
// ---------------------------------------------------------------------------

export async function readEml(filePath: string): Promise<KbEmail> {
  const { simpleParser } = await import("mailparser");
  const mail = await simpleParser(await readFile(filePath), { skipImageLinks: true, skipTextToHtml: true });
  // "Name <address>", the same shape the .msg reader writes.
  const names = (field: unknown): string[] => {
    const objects = (Array.isArray(field) ? field : field ? [field] : []) as { value?: { name?: string; address?: string }[] }[];
    return objects.flatMap((o) =>
      (o.value ?? []).flatMap((a) => {
        const person = a.name && a.address && a.name !== a.address ? `${a.name} <${a.address}>` : (a.name || a.address);
        return person ? [person] : [];
      }),
    );
  };
  const body = mail.text?.trim() ? mail.text : typeof mail.html === "string" ? htmlText(mail.html) : "";
  return {
    subject: mail.subject ?? null,
    from: names(mail.from)[0] ?? null,
    to: names(mail.to),
    cc: names(mail.cc),
    date: mail.date ?? null,
    body,
    attachments: mail.attachments
      .filter((a) => a.contentDisposition !== "inline" || !(a.contentType ?? "").startsWith("image/"))
      .map((a, i) => {
        const fileName = a.filename ?? `attachment-${i + 1}`;
        if (a.contentType === "message/rfc822") return { fileName, bytes: null, note: "an attached email" };
        return { fileName, bytes: new Uint8Array(a.content) };
      }),
  };
}

export async function readMsg(filePath: string): Promise<KbEmail> {
  const MsgReader = (await import("@kenjiuno/msgreader")).default;
  const bytes = await readFile(filePath);
  const reader = new MsgReader(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const info = reader.getFileData();
  if (info.error) throw new Error(`Not a readable Outlook message: ${info.error}`);
  const person = (name?: string, email?: string) =>
    name && email && name !== email ? `${name} <${email}>` : (name ?? email ?? null);
  const recipients = (kind: "to" | "cc") =>
    (info.recipients ?? [])
      .filter((r) => (r.recipType ?? "to") === kind)
      .map((r) => person(r.name, r.email))
      .filter((r): r is string => r !== null);
  const dateText = info.clientSubmitTime ?? info.messageDeliveryTime ?? info.creationTime;
  const date = dateText ? new Date(dateText) : null;
  const html = info.bodyHtml ?? (info.html ? new TextDecoder().decode(info.html) : "");
  const body = info.body?.trim() ? info.body : html ? htmlText(html) : "";

  return {
    subject: info.subject ?? null,
    from: person(info.senderName, info.senderEmail),
    to: recipients("to"),
    cc: recipients("cc"),
    date: date && !Number.isNaN(date.getTime()) ? date : null,
    body,
    attachments: (info.attachments ?? [])
      .filter((a) => !a.attachmentHidden && !(a.pidContentId && (a.attachMimeTag ?? "").startsWith("image/")))
      .map((a, i) => {
        const fileName = a.fileName ?? a.fileNameShort ?? (a.innerMsgContent ? `${a.name ?? "attached email"}.msg` : `attachment-${i + 1}`);
        if (a.innerMsgContent) return { fileName, bytes: null, note: "an attached email" };
        try {
          return { fileName, bytes: reader.getAttachment(a).content };
        } catch {
          return { fileName, bytes: null, note: "could not be opened" };
        }
      }),
  };
}

/** HTML mail bodies: tags out, block ends to new lines, the common entities decoded. */
export function htmlText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}
