import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Needs Review never writes to SharePoint, and this is the test that fails the
 * build if that stops being true (decided 2026-10-21, restated 2026-12-01).
 *
 * The reason is the automation's: `_needs_review` is a queue folder Power
 * Automate owns, and the rule in docs/13-needs-review.md §11 is that nothing
 * but Power Automate moves items between queue folders. The review app's
 * grant is Read on one folder, so a write would fail at Graph anyway - this
 * makes it fail at the build, before anybody asks IT for a wider grant.
 *
 * What changed on 2026-12-01: a person can now trash a note, mark it done,
 * restore it, or reply from it. ALL of that is the platform's own state, in
 * two tables of its own (review-lifecycle), and a reply is the mailbox's own
 * respond and send routes. So the rule is now three rules, each held here:
 *
 *   1. The SharePoint reader (lib/.../review) issues GET and nothing else,
 *      has no method that could change a note, and its routes are GET -
 *      except the one lifecycle route, which is POST and writes the
 *      database only.
 *   2. The lifecycle library never reaches Graph: no Graph client, no review
 *      service, no HTTP verb - only its two tables and the audit log.
 *   3. The browser can write only Trash / Done / Restore, and can send only
 *      through the draft editor, one draft at a time. A selection can never
 *      reach the respond or send routes.
 *
 * Source-text tests are blunt. That is the point: a method that moves a note
 * could be written many ways, and every one of them has to name an HTTP verb
 * or an SDK verb, and those are the words looked for.
 */

const ROOT = path.resolve(__dirname, "..");
const LIB = path.join(ROOT, "lib/modules/change-orders/review");
const LIFECYCLE = path.join(ROOT, "lib/modules/change-orders/review-lifecycle");
const ROUTES = path.join(ROOT, "app/api/modules/change-orders/review");
const LIFECYCLE_ROUTE = path.join(ROUTES, "lifecycle/route.ts");
const WORKSPACE = path.join(ROOT, "app/(modules)/change-orders/review-workspace.tsx");
const REVIEW_CLIENT = path.join(ROOT, "app/(modules)/change-orders/review-client.ts");
const UI = [REVIEW_CLIENT, WORKSPACE, path.join(ROOT, "app/(modules)/change-orders/co-shell.tsx")];

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await filesUnder(full)));
    else if (/\.tsx?$/.test(entry.name)) files.push(full);
  }
  return files;
}

async function sources(paths: string[]): Promise<Array<{ file: string; text: string }>> {
  return Promise.all(
    paths.map(async (file) => ({ file: path.relative(ROOT, file), text: await readFile(file, "utf8") })),
  );
}

/** Code only: block and line comments removed, so a comment naming a verb is not a finding. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

describe("the review library issues GET and nothing else", () => {
  it("has files to check, so the assertions below are not vacuous", async () => {
    expect((await filesUnder(LIB)).length).toBeGreaterThanOrEqual(5);
    expect((await filesUnder(ROUTES)).length).toBeGreaterThanOrEqual(4);
    expect((await filesUnder(LIFECYCLE)).length).toBeGreaterThanOrEqual(3);
  });

  it("never calls a writing verb on the Graph SDK", async () => {
    for (const { file, text } of await sources(await filesUnder(LIB))) {
      // The SDK's request verbs. `.get(` is the only one allowed.
      expect(text, file).not.toMatch(/\.(post|put|patch|delete|update|create)\s*\(/);
      // And no raw fetch with a method, which is how one would go round the SDK.
      expect(text, file).not.toMatch(/method:\s*["'`](?!GET)/i);
    }
  });

  it("never addresses a Graph endpoint that changes a drive item", async () => {
    for (const { file, text } of await sources(await filesUnder(LIB))) {
      for (const forbidden of ["/copy", "/createUploadSession", "/createLink", "/invite", "/permissions", "/checkin", "/checkout", "/restore", "conflictBehavior"]) {
        expect(text, `${file} mentions ${forbidden}`).not.toContain(forbidden);
      }
    }
  });

  it("has no method on the service that moves, writes, renames, archives or deletes", async () => {
    const service = await readFile(path.join(LIB, "service.ts"), "utf8");
    const methods = [...service.matchAll(/^\s+(?:private\s+)?(?:async\s+)?([a-zA-Z]\w*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/gm)]
      .map((m) => m[1]!)
      .filter((name) => !["constructor", "if", "for", "while", "switch", "catch"].includes(name));

    expect(methods.length).toBeGreaterThan(3);
    for (const name of methods) {
      expect(name, `service method ${name}`).not.toMatch(
        /^(move|write|rename|archive|delete|remove|dismiss|update|create|upload|put|post|patch|trash|restore|set)/i,
      );
    }
    // What IS there, so a rename of the read methods is noticed too.
    expect(methods).toEqual(expect.arrayContaining(["summary", "listNotes", "readNote", "noteFiles"]));
  });

  it("exports GET and no other handler from every review route but the lifecycle route", async () => {
    const routes = (await filesUnder(ROUTES)).filter((file) => file !== LIFECYCLE_ROUTE);
    expect(routes.length).toBeGreaterThanOrEqual(3);
    for (const { file, text } of await sources(routes)) {
      expect(text, file).toMatch(/export async function GET\b/);
      expect(text, file).not.toMatch(/export (?:async )?function (POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/);
    }
  });

  it("lets the lifecycle route POST, write the database only, and read the folder only through a read method", async () => {
    const text = await readFile(LIFECYCLE_ROUTE, "utf8");
    const body = code(text);

    expect(text).toMatch(/export async function POST\b/);
    expect(text).not.toMatch(/export (?:async )?function (GET|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/);
    // Its writes go through the lifecycle library, which cannot reach Graph.
    expect(body).toContain("applyLifecycleAction(");
    // The one thing it asks SharePoint is which notes are in the folder.
    const serviceCalls = [...body.matchAll(/service\.(\w+)\(/g)].map((m) => m[1]);
    expect(serviceCalls).toEqual(["noteFiles"]);
    // No Graph client of its own, and no SDK verb.
    expect(body).not.toMatch(/graph\/client|createGraphClient|\.api\(/);
    expect(body).not.toMatch(/\.(post|put|patch|delete)\s*\(/);
  });
});

describe("the lifecycle library is the platform's own state and cannot reach SharePoint", () => {
  it("imports no Graph client, no review service and no mail service", async () => {
    for (const { file, text } of await sources(await filesUnder(LIFECYCLE))) {
      const imports = [...text.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      for (const spec of imports) {
        expect(spec, `${file} imports ${spec}`).not.toMatch(/graph\/|\/review\/service|\/review\/route-helpers|\/mail\/service|microsoft-graph/);
      }
      expect(code(text), file).not.toMatch(/\.api\(|fetch\(/);
    }
  });

  it("touches its two tables and the audit log, and no other table", async () => {
    for (const { file, text } of await sources(await filesUnder(LIFECYCLE))) {
      const models = new Set(
        [...code(text).matchAll(/\b(?:db|tx|prisma)\.(\w+)\./g)].map((m) => m[1]!),
      );
      for (const model of models) {
        expect(["coReviewNoteState", "coReviewReplyDraft", "auditEvent"], `${file} touches ${model}`).toContain(model);
      }
    }
  });

  it("is never told `replied` by a caller: only the send path writes that reason", async () => {
    const schema = await readFile(path.join(ROOT, "lib/validation/review-lifecycle.ts"), "utf8");
    expect(code(schema)).not.toContain("replied");
    expect(code(schema)).toMatch(/z\.enum\(\["trash", "done", "restore"\]\)/);
  });
});

describe("the browser can trash, finish and restore notes, and sends only through the editor", () => {
  it("makes one non-GET call of its own, to the lifecycle route", async () => {
    const client = await readFile(REVIEW_CLIENT, "utf8");
    const methods = [...client.matchAll(/method:\s*["'`](\w+)/g)].map((m) => m[1]);
    expect(methods).toEqual(["POST"]);
    expect(client).toMatch(/request\(`\$\{BASE\}\/lifecycle`/);

    for (const { file, text } of await sources(UI.filter((f) => f !== REVIEW_CLIENT))) {
      expect(text, file).not.toMatch(/method:\s*["'`](?!GET)/i);
    }
  });

  it("names no action that would act on the note in SharePoint", async () => {
    for (const { file, text } of await sources(UI)) {
      expect(text, file).not.toMatch(/\b(resolve|dismiss|archive|move|delete)(Note|Item|Review)\b/);
      // Notes render as text, never as markup.
      expect(text, file).not.toContain("dangerouslySetInnerHTML");
    }
  });

  it("never sends from the workspace itself: the editor's own confirmation is the only path", async () => {
    const workspace = code(await readFile(WORKSPACE, "utf8"));
    expect(workspace).not.toMatch(/\bsendDraft\b/);
    expect(workspace).toContain("<DraftEditor");
  });

  it("hands a selection to Trash, Done and Restore only - never to a reply or a send", async () => {
    const workspace = code(await readFile(WORKSPACE, "utf8"));
    const uses = [...workspace.matchAll(/\[\.\.\.checked\]/g)];
    expect(uses.length).toBeGreaterThan(0);
    for (const use of uses) {
      const before = workspace.slice(Math.max(0, use.index! - 40), use.index!);
      expect(before, "a selection is passed somewhere other than runLifecycle").toMatch(/runLifecycle\("(trash|done|restore)",\s*$|runLifecycle\(action,\s*$/);
    }
    // A reply starts from the one matched email of the one open note.
    expect(workspace).toMatch(/createDerivedDraft\(matched, mode, \{ reviewNoteId: noteId \}\)/);
  });

  it("never opens an item folder's files, whose names include a live flow trigger", async () => {
    for (const { file, text } of await sources([...(await filesUnder(LIB)), ...(await filesUnder(ROUTES)), ...(await filesUnder(LIFECYCLE)), ...UI])) {
      // CLAUDE.md prohibition 3 names four filenames the platform must never
      // write. Reading one is not writing it, but the review feature has no
      // reason to name any of them, and a grep that finds one here is a
      // design change somebody should have to explain.
      for (const trigger of ["classification_result.json", "classify_request.json", "scrub_result.json", "vendor_drafts.json", "transfer_ready.json"]) {
        const mentions = text.split(trigger).length - 1;
        const inComments = (text.match(new RegExp(`(?:\\*|//)[^\\n]*${trigger.replace(".", "\\.")}`, "g")) ?? []).length;
        expect(mentions - inComments, `${file} uses ${trigger} outside a comment`).toBe(0);
      }
    }
  });
});
