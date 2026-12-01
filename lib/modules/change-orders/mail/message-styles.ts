/**
 * A message's own stylesheet, applied the way an email client applies it -
 * as inline style - so that what survives is decided by the SAME declaration
 * allowlist as every inline style (sanitize.ts), and nothing else (2026-12-01).
 *
 * Why this exists. Outlook puts the look of a message in a `<style>` block in
 * its head, and the sanitizer discards `<style>` with its contents. Measured
 * on 135 HTML messages in the change-order mailbox: `p.MsoNormal` (margin 0,
 * Calibri 11pt) on 64 of them and 1,228 paragraphs, and Outlook on the web's
 * `P { margin-top:0; margin-bottom:0 }` on 62. Without those rules every
 * paragraph took the browser's default 1em margins, and a thread read
 * double-spaced next to the same thread in Outlook.
 *
 * Why it is safe. Only the simplest selectors are honoured - a tag, a class,
 * or a tag with a class (`p`, `.MsoNormal`, `p.MsoNormal`, and `a:link` read
 * as `a`). Nothing descends, matches attributes or states, or reaches outside
 * one element. Every at-rule is skipped whole, so `@font-face`, `@import` and
 * `@media` never apply. The declarations a rule carries are prepended to the
 * element's inline style and then filtered exactly as if the sender had
 * written them inline - which the sender could always do - so a rule cannot
 * smuggle a URL, a position or an opacity the inline path refuses. The
 * `class` attribute itself is still removed. Parsing is bounded in size and
 * linear: no regular expression here backtracks over the stylesheet.
 */

/** Stylesheet text read at most; real Outlook sheets are 5-20 KB. */
export const MAX_STYLESHEET_CHARS = 200_000;

/** Rules kept at most. */
export const MAX_STYLE_RULES = 2_000;

/** Declarations one element can take from the sheet, as characters. */
const MAX_SHEET_STYLE_PER_ELEMENT = 4_000;

/**
 * Tags whose rules are never applied: the document around the body is ours,
 * not the sender's, and a `body` rule would otherwise land on nothing or on
 * the wrong element.
 */
const IGNORED_TAGS = new Set(["html", "head", "body", "title", "meta", "style", "script"]);

interface StyleRule {
  /** Lower-case tag, or null for a class-only rule. */
  tag: string | null;
  /** Lower-case class name, or null for a tag-only rule. */
  className: string | null;
  /** tag 1, class 10, tag.class 11 - CSS specificity for these three shapes. */
  specificity: number;
  order: number;
  declarations: string;
}

export interface MessageStylesheet {
  /** The declarations the sheet gives an element, in cascade order, or "". */
  stylesFor(tagName: string, classAttribute: string | undefined): string;
  /** How many rules were kept; for tests and the inventory script. */
  readonly ruleCount: number;
}

const EMPTY: MessageStylesheet = { stylesFor: () => "", ruleCount: 0 };

/** The text of every `<style>` element before `</html>`, bounded. */
function styleBlocks(html: string): string {
  const end = html.toLowerCase().indexOf("</html");
  const source = end === -1 ? html : html.slice(0, end);
  const lower = source.toLowerCase();

  let text = "";
  let at = 0;
  while (text.length < MAX_STYLESHEET_CHARS) {
    const open = lower.indexOf("<style", at);
    if (open === -1) break;
    const contentStart = lower.indexOf(">", open);
    if (contentStart === -1) break;
    const close = lower.indexOf("</style", contentStart);
    const content = source.slice(contentStart + 1, close === -1 ? source.length : close);
    text += `${content}\n`;
    if (close === -1) break;
    at = close + 7;
  }
  return text.slice(0, MAX_STYLESHEET_CHARS);
}

/** Removes `/* ... *\/` comments and the `<!-- -->` markers Outlook wraps a sheet in. */
function withoutComments(css: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = css.indexOf("/*", at);
    if (open === -1) {
      out += css.slice(at);
      break;
    }
    out += css.slice(at, open);
    const close = css.indexOf("*/", open + 2);
    if (close === -1) break;
    at = close + 2;
  }
  return out.split("<!--").join(" ").split("-->").join(" ");
}

/**
 * `tag`, `.class`, `tag.class`, or `a:link`; anything else is null and the
 * selector is not applied. Anchored and free of nested quantifiers.
 */
const SIMPLE_SELECTOR = /^([a-z][a-z0-9]*)?(?:\.([a-z_][a-z0-9_-]*))?(:link)?$/i;

function parseSelector(selector: string): Pick<StyleRule, "tag" | "className" | "specificity"> | null {
  const match = SIMPLE_SELECTOR.exec(selector.trim());
  if (match === null) return null;
  const tag = match[1]?.toLowerCase() ?? null;
  const className = match[2]?.toLowerCase() ?? null;
  if (tag === null && className === null) return null;
  // `:link` only means something on an anchor.
  if (match[3] !== undefined && tag !== "a") return null;
  if (tag !== null && IGNORED_TAGS.has(tag)) return null;
  return { tag, className, specificity: (tag === null ? 0 : 1) + (className === null ? 0 : 10) };
}

/**
 * Reads the message's simple rules. A malformed sheet yields the rules that
 * parsed before the damage and nothing after it; a missing sheet yields none.
 */
export function readMessageStylesheet(html: string): MessageStylesheet {
  const css = withoutComments(styleBlocks(html));
  if (css.trim().length === 0) return EMPTY;

  const rules: StyleRule[] = [];
  let at = 0;

  while (at < css.length && rules.length < MAX_STYLE_RULES) {
    const open = css.indexOf("{", at);
    if (open === -1) break;
    // A statement with no block - `@import url(...);`, `@charset "x";` - ends
    // at a semicolon. Whatever comes before the last one is such a statement
    // and is dropped; the selector is what follows it.
    const raw = css.slice(at, open);
    const prelude = raw.slice(raw.lastIndexOf(";") + 1).trim();

    // Find this block's matching close brace, counting nesting, in one pass.
    let depth = 1;
    let i = open + 1;
    let nested = false;
    for (; i < css.length && depth > 0; i += 1) {
      const ch = css[i];
      if (ch === "{") {
        depth += 1;
        nested = true;
      } else if (ch === "}") {
        depth -= 1;
      }
    }
    if (depth !== 0) break; // Unterminated: stop at the damage.
    const body = css.slice(open + 1, i - 1);
    at = i;

    // At-rules (@font-face, @page, @media, @import ...) and anything with a
    // nested block are skipped whole.
    if (prelude.startsWith("@") || prelude.includes("@") || nested) continue;
    if (body.includes("{") || body.includes("}")) continue;

    for (const selector of prelude.split(",")) {
      const parsed = parseSelector(selector);
      if (parsed === null) continue;
      rules.push({ ...parsed, order: rules.length, declarations: body.trim() });
      if (rules.length >= MAX_STYLE_RULES) break;
    }
  }

  if (rules.length === 0) return EMPTY;

  const byTag = new Map<string, StyleRule[]>();
  const byClass = new Map<string, StyleRule[]>();
  for (const rule of rules) {
    if (rule.className !== null) {
      const list = byClass.get(rule.className) ?? [];
      list.push(rule);
      byClass.set(rule.className, list);
    } else if (rule.tag !== null) {
      const list = byTag.get(rule.tag) ?? [];
      list.push(rule);
      byTag.set(rule.tag, list);
    }
  }

  return {
    ruleCount: rules.length,
    stylesFor(tagName, classAttribute) {
      const tag = tagName.toLowerCase();
      const matched: StyleRule[] = [...(byTag.get(tag) ?? [])];

      // Outlook's HTML renders in quirks mode, where class names match
      // without regard to case - `xmsonormal` and `MsoNormal` alike.
      for (const name of new Set((classAttribute ?? "").toLowerCase().split(/\s+/).filter(Boolean))) {
        for (const rule of byClass.get(name) ?? []) {
          if (rule.tag === null || rule.tag === tag) matched.push(rule);
        }
      }
      if (matched.length === 0) return "";

      matched.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
      const declarations = matched.map((rule) => rule.declarations.replace(/;\s*$/, "")).join("; ");
      return declarations.length > MAX_SHEET_STYLE_PER_ELEMENT ? "" : declarations;
    },
  };
}

/**
 * The element's style with the sheet's declarations first, so the sender's
 * inline declarations - later in the attribute - win, as they do in CSS.
 */
export function mergeSheetStyle(sheetDeclarations: string, inlineStyle: string | undefined): string | undefined {
  if (sheetDeclarations.length === 0) return inlineStyle;
  const inline = inlineStyle?.trim() ?? "";
  return inline.length === 0 ? sheetDeclarations : `${sheetDeclarations}; ${inline}`;
}
