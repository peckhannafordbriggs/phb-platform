import sanitizeHtml from "sanitize-html";
import { contentIdReference } from "./inline-images";
import { mergeSheetStyle, readMessageStylesheet } from "./message-styles";

/**
 * Vendor email bodies are attacker-controlled HTML.
 *
 * Anyone with the change-order mailbox address can put arbitrary markup in front
 * of a PH+B employee. This is the only function that turns such a body into
 * something renderable, and it is an allowlist: unknown tags, unknown
 * attributes and unknown CSS declarations are dropped, not inspected.
 *
 * Sanitizing here is necessary but not sufficient. The rendering side must still
 * use a sandboxed iframe with a restrictive CSP - see
 * docs/03-exchange-and-graph.md. Defence in depth, because a sanitizer bypass is
 * a question of when.
 *
 * The output is for DISPLAY only: the reading pane, and the preview beside the
 * draft editor. Nothing this function returns is ever written back to
 * Exchange, so widening what it keeps changes what a person sees and never
 * what a vendor receives.
 */

/**
 * Structural and inline markup that a business email legitimately needs.
 *
 * `font` and `center` since 2026-12-01: Outlook on the web writes the From /
 * Sent / To / Subject block of every reply it quotes inside
 * `<font face="Calibri, sans-serif" color="#000000">`, and Power Automate's
 * notices centre with `<center>`. Both are presentational and inert; dropping
 * the tag kept the words and lost the look. The font tag's three attributes
 * are checked by value below.
 */
const ALLOWED_TAGS = [
  "a", "abbr", "b", "blockquote", "br", "caption", "center", "code", "col",
  "colgroup", "dd", "div", "dl", "dt", "em", "figcaption", "figure", "font",
  "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "li", "ol", "p", "pre",
  "s", "small", "span", "strong", "sub", "sup", "table", "tbody", "td", "tfoot",
  "th", "thead", "tr", "u", "ul",
];

/**
 * Notably absent, and each for a reason:
 *
 *   class  - only useful with a stylesheet we are not going to allow. The
 *            message's OWN simple rules are applied as inline style before
 *            this runs (message-styles.ts), so the class is read and then
 *            dropped.
 *   id     - lets remote content collide with our own DOM ids.
 *
 * Event handlers need no mention: an allowlist drops everything unnamed, so
 * onerror, onload and friends cannot survive by being forgotten here.
 *
 * `rel` and `target` on an anchor are written by the transform below and are
 * never carried over from the message - the transform overwrites whatever the
 * sender supplied.
 *
 * `style` IS allowed, but only as a carrier for the declarations named in
 * ALLOWED_STYLES. Every value there is matched against a pattern, and a
 * declaration that does not match is dropped rather than escaped. See that
 * table for why this is not the hole it looks like.
 *
 * The presentational attributes Outlook and the automation write on tables -
 * `bgcolor`, a cell's `width` and `height`, a paragraph's `align` - are
 * allowed since 2026-12-01, and each is checked by value in
 * checkAttributeValues: a colour must be a colour and a size a number. None of
 * them can name a URL; IE's `background` attribute, which could, is not among
 * them.
 */
const ALLOWED_ATTRIBUTES: Record<string, string[]> = {
  a: ["href", "title", "rel", "target"],
  img: ["alt", "src", "width", "height", "data-remote-blocked", "data-inline-image"],
  font: ["face", "color", "size"],
  td: ["colspan", "rowspan", "align", "valign", "width", "height", "bgcolor"],
  th: ["colspan", "rowspan", "align", "valign", "scope", "width", "height", "bgcolor"],
  tr: ["align", "valign", "height", "bgcolor"],
  col: ["span", "width"],
  colgroup: ["span"],
  table: ["align", "border", "cellpadding", "cellspacing", "width", "height", "bgcolor"],
  p: ["align"],
  div: ["align"],
  h1: ["align"],
  h2: ["align"],
  h3: ["align"],
  h4: ["align"],
  h5: ["align"],
  h6: ["align"],
  "*": ["dir", "lang", "title", "style"],
};

/**
 * Inline CSS, restricted to the visual properties an email actually uses.
 *
 * Dropping style entirely was the earlier position, and it cost more than it
 * was worth: an automation body carries 12-28 style attributes and no other
 * styling, so the pane showed a plain white table where the recipient sees a
 * grey header row and Calibri 11pt. On the draft screen that is worse than
 * ugly - the pane is labelled "how the recipient sees it" and is the last
 * thing anyone looks at before sending.
 *
 * What made style dangerous is absent from this list rather than filtered out
 * of it:
 *
 *   - No property here takes a URL. `background-image`, `list-style-image`,
 *     `border-image`, `cursor`, `content` and `filter` are all unlisted, and
 *     `background` is admitted only as a lone colour, so CSS cannot make a
 *     network request and cannot become the read-receipt channel that
 *     blocking remote images exists to close.
 *   - No property here positions anything. `position`, `top`, `left`,
 *     `z-index`, `float` and `transform` are unlisted, so message content
 *     cannot be laid over the platform own UI. The body renders in a sandboxed
 *     iframe, so today it has no UI of ours to cover; this keeps that true if
 *     the frame ever moves.
 *
 * The value patterns are the other half of it. Only the rgb()/rgba() forms
 * admit a parenthesis at all, and only over digits, dots, commas and spaces,
 * so `url(`, `expression(` and `image-set(` cannot be spelled by any accepted
 * value. A declaration that does not match is discarded, not corrected.
 */
const COLOR = [
  /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i,
  /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d{1,3})\s*)?\)$/i,
  // Named colours. Bounded and letters-only, so it cannot reach a function.
  /^[a-z]{3,20}$/i,
];

/**
 * One CSS length. Outlook writes a leading dot and up to four decimals -
 * `.5in`, `.0001pt`, `14.6667px` - and refusing those spellings dropped the
 * padding, widths and indents of real replies (2026-12-01, measured on 135
 * messages: 92 widths, 84 paddings and 52 heights).
 */
const ONE_LENGTH =
  "-?(?:\\d{1,4}(?:\\.\\d{1,4})?|\\.\\d{1,4})(?:px|pt|em|rem|ex|pc|in|cm|mm|%)?|auto";

/** A single length, for the per-side properties. */
const LENGTH = [new RegExp(`^(?:${ONE_LENGTH})$`, "i")];

/** One to four lengths, as the padding and margin shorthands take. */
const LENGTHS = [
  new RegExp(`^(?:${ONE_LENGTH})(?:\\s+(?:${ONE_LENGTH})){0,3}$`, "i"),
];

const LINE_STYLE =
  "none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset";

/**
 * A border shorthand: up to three parts - a width, a line style, a colour -
 * in ANY order, as CSS allows.
 *
 * Until 2026-12-01 this accepted width-style-colour and nothing else, and
 * Outlook writes style-colour-width: `border-top:solid #E1E1E1 1.0pt` is the
 * rule above every quoted From / Sent / To / Subject block in a reply from
 * Outlook for Windows. Measured on 135 messages, 77 of 80 such dividers were
 * dropped - which is why a thread lost the lines between its messages. A part
 * is still only a number with a unit, a keyword or a colour, so a border
 * still cannot name a URL (`border-image` is not in the table).
 */
const BORDER_WIDTH =
  "(?:\\d{1,3}(?:\\.\\d{1,4})?|\\.\\d{1,4})(?:px|pt|em|rem)?|thin|medium|thick";
const BORDER_COLOR =
  "#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\\([0-9.,\\s]{5,40}\\)|[a-z]{3,20}";
const BORDER_PART = `(?:${BORDER_WIDTH}|${LINE_STYLE}|${BORDER_COLOR})`;

const BORDER = [new RegExp(`^${BORDER_PART}(?:\\s+${BORDER_PART}){0,2}$`, "i")];

const LINE_STYLE_ONLY = [new RegExp(`^(?:${LINE_STYLE})$`, "i")];
const BORDER_WIDTH_ONLY = [new RegExp(`^(?:${BORDER_WIDTH})$`, "i")];

/** The table below, before the CSS-wide keywords are added to every entry. */
const STYLE_TABLE: Record<string, RegExp[]> = {
  color: COLOR,
  "background-color": COLOR,
  /**
   * The shorthand, as a lone colour and nothing else (2026-12-01). Outlook for
   * Windows writes a table's grey header row as `background:#D9D9D9` - 158
   * declarations in 135 messages, every one dropped. The whole value must BE
   * a colour, so the shorthand's url() and image forms cannot be spelled;
   * `background-image` stays unlisted.
   */
  background: COLOR,

  // Underscores are load-bearing: Outlook's own default stack is
  // `aptos,aptos_embeddedfont,aptos_msfontservice,calibri,...`, and rejecting
  // it dropped the font from every paragraph of a real draft.
  "font-family": [/^[-_a-z0-9 ,'"]{1,200}$/i],
  "font-size": LENGTH,
  "font-weight": [/^(?:normal|bold|bolder|lighter|[1-9]00)$/i],
  "font-style": [/^(?:normal|italic|oblique)$/i],
  "line-height": [/^(?:normal|\d{1,3}(?:\.\d{1,4})?(?:px|pt|em|rem|%)?)$/i],

  "text-align": [/^(?:left|right|center|justify|start|end)$/i],
  "text-decoration": [/^(?:none|underline|line-through|overline)$/i],
  "text-transform": [/^(?:none|uppercase|lowercase|capitalize)$/i],
  // Outlook indents list paragraphs and hanging lines with text-indent; Word
  // writes letter-spacing on headings. Lengths and keywords only.
  "text-indent": LENGTH,
  "letter-spacing": [/^normal$/i, ...LENGTH],
  "word-wrap": [/^(?:normal|break-word|anywhere)$/i],
  "overflow-wrap": [/^(?:normal|break-word|anywhere)$/i],
  "word-break": [/^(?:normal|break-all|keep-all|break-word)$/i],
  "vertical-align": [
    /^(?:baseline|top|middle|bottom|sub|super|text-top|text-bottom)$/i,
  ],
  "white-space": [/^(?:normal|nowrap|pre|pre-wrap|pre-line)$/i],
  // Outlook writes both on every body it generates. Neither fetches anything
  // nor positions anything; omitting them just made real drafts render wrong.
  direction: [/^(?:ltr|rtl)$/i],
  "box-sizing": [/^(?:content-box|border-box)$/i],

  border: BORDER,
  "border-top": BORDER,
  "border-right": BORDER,
  "border-bottom": BORDER,
  "border-left": BORDER,
  "border-color": COLOR,
  "border-style": LINE_STYLE_ONLY,
  "border-width": LENGTHS,
  "border-top-color": COLOR,
  "border-right-color": COLOR,
  "border-bottom-color": COLOR,
  "border-left-color": COLOR,
  "border-top-style": LINE_STYLE_ONLY,
  "border-right-style": LINE_STYLE_ONLY,
  "border-bottom-style": LINE_STYLE_ONLY,
  "border-left-style": LINE_STYLE_ONLY,
  "border-top-width": BORDER_WIDTH_ONLY,
  "border-right-width": BORDER_WIDTH_ONLY,
  "border-bottom-width": BORDER_WIDTH_ONLY,
  "border-left-width": BORDER_WIDTH_ONLY,
  "border-collapse": [/^(?:collapse|separate)$/i],
  "border-spacing": LENGTHS,
  "border-radius": LENGTHS,

  padding: LENGTHS,
  "padding-top": LENGTH,
  "padding-right": LENGTH,
  "padding-bottom": LENGTH,
  "padding-left": LENGTH,
  margin: LENGTHS,
  "margin-top": LENGTH,
  "margin-right": LENGTH,
  "margin-bottom": LENGTH,
  "margin-left": LENGTH,

  width: LENGTH,
  "min-width": LENGTH,
  "max-width": LENGTH,
  height: LENGTH,
  "max-height": LENGTH,

  /**
   * The four below hide or clip content, and they are here because leaving
   * them out broke the layout of real mail rather than protected anything.
   *
   * The phish-fence banner the company's mail filter injects at the top of
   * every inbound message starts with a hidden "preheader" div -
   * `display:none; max-height:0; overflow:hidden; max-width:0; font-size:1px;
   * color:#fff` - holding about two hundred characters of From/Sent/To text.
   * With `display`, `max-height` and `overflow` dropped and `max-width` kept,
   * that text wrapped one character per 1px line and pushed the message a few
   * hundred pixels down the pane: a reply with no images at all opened on a
   * blank screen (2026-11-12). Outlook honours `display:none`; so does the
   * pane now.
   *
   * None of the four can name a URL or position an element, which is the
   * test the table is built on. `display` is a closed list of flow values,
   * never `contents` and nothing from the grid or flex families, and
   * `visibility` cannot be used to make an invisible link that still takes
   * a click. `opacity` is deliberately absent: a zero-opacity anchor is
   * exactly that.
   */
  display: [
    /^(?:none|block|inline|inline-block|table|table-row|table-cell|table-row-group|table-header-group|table-footer-group|list-item)$/i,
  ],
  visibility: [/^(?:visible|hidden|collapse)$/i],
  overflow: [/^(?:visible|hidden|clip|auto|scroll)$/i],
};

/**
 * Still refused, on purpose, each one seen in this mailbox (2026-12-01):
 *
 *   opacity            1,417 declarations, nearly all `1` - the default, so
 *                      refusing it changes nothing - and the rest `0`: an
 *                      invisible link that still takes a click.
 *   position, top,     place content over other content.
 *   left, bottom,
 *   z-index, float,
 *   transform
 *   background-image,  each can name a URL, and a URL is a read receipt.
 *   list-style-image,
 *   border-image,
 *   content, cursor,
 *   filter
 *   outline, clear,    no-ops in what was measured (`none`, `both`) and not
 *   text-autospace,    worth the surface.
 *   zoom, writing-mode,
 *   tab-size, order
 *
 * `inherit`, `initial`, `unset` and `revert` are admitted for every property
 * that IS listed: they name no value of their own, so they can do nothing the
 * property's own values cannot. Outlook on the web writes `line-height:
 * initial` (362 declarations), and refusing it let the pane's own spacing show
 * where Outlook shows the reset.
 */
const GLOBAL_KEYWORD = /^(?:inherit|initial|unset|revert)$/i;

const ALLOWED_STYLES: Record<string, Record<string, RegExp[]>> = {
  "*": Object.fromEntries(
    Object.entries(STYLE_TABLE).map(([property, patterns]) => [property, [...patterns, GLOBAL_KEYWORD]]),
  ),
};

/** A font face list, as `font-family` accepts it. */
const FONT_FACE = /^[-_a-z0-9 ,'"]{1,200}$/i;

/** A presentational size attribute: `638`, `100%`. */
const SIZE_ATTRIBUTE = /^\d{1,4}(?:\.\d{1,2})?%?$/;

function isColor(value: string): boolean {
  return COLOR.some((pattern) => pattern.test(value.trim()));
}

/**
 * The value checks for the presentational attributes ALLOWED_ATTRIBUTES
 * admits by name. A value that fails is removed, not corrected - the same
 * rule as a style declaration.
 */
function checkAttributeValues(attribs: sanitizeHtml.Attributes): sanitizeHtml.Attributes {
  const checked: sanitizeHtml.Attributes = { ...attribs };
  const keepIf = (name: string, ok: (value: string) => boolean) => {
    const value = checked[name];
    if (value !== undefined && !ok(value)) delete checked[name];
  };

  keepIf("bgcolor", isColor);
  keepIf("color", isColor);
  keepIf("face", (value) => FONT_FACE.test(value));
  keepIf("size", (value) => /^[+-]?[1-7]$/.test(value.trim()));
  keepIf("width", (value) => SIZE_ATTRIBUTE.test(value.trim()));
  keepIf("height", (value) => SIZE_ATTRIBUTE.test(value.trim()));
  keepIf("align", (value) => /^(?:left|right|center|justify|top|middle|bottom)$/i.test(value.trim()));
  keepIf("valign", (value) => /^(?:top|middle|bottom|baseline)$/i.test(value.trim()));
  return checked;
}

/**
 * Tags whose *content* is discarded along with the tag. Without this, the text
 * inside a <script> or <style> survives as body text - and in the <textarea>,
 * <noscript> and <template> cases the markup inside them is re-parsed by the
 * browser after sanitizing, which is the classic mutation-XSS route.
 *
 * `math` and `svg` are here rather than merely unlisted for the same reason:
 * foreign-content parsing rules differ from HTML's, so their innards must go too.
 */
const NON_TEXT_TAGS = [
  "script", "style", "textarea", "option", "noscript", "iframe", "frame",
  "frameset", "template", "title", "head", "xmp", "plaintext", "listing",
  "math", "svg", "object", "embed", "applet",
];

const SAFE_LINK_SCHEMES = ["http", "https", "mailto", "tel"];

/**
 * `data:` is inert in an <img> - a browser does not run script inside an SVG
 * loaded as an image - and it is how an inline logo survives without a fetch.
 *
 * `cid:` is listed so the parser does not treat it as a disallowed scheme and
 * discard the element. The transform below then replaces the src with the
 * platform's own link to the attachment, or removes it when no attachment
 * matches. See INLINE image handling in sanitizeEmailHtml.
 */
const SAFE_IMAGE_SCHEMES = ["cid", "data"];

export interface SanitizedBody {
  html: string;
  /**
   * How many images had a remote source removed. Drives an honest "this message
   * contains remote images" prompt rather than a silently altered message.
   */
  remoteImagesBlocked: number;
  /**
   * How many `cid:` images were found - inline images that are attachments on
   * this message rather than remote content. Resolved or not; the next field
   * says how many were not.
   */
  inlineImages: number;
  /**
   * How many of those named a Content-ID that no attachment on the message
   * carries. Each is left as a marked placeholder, and the count drives an
   * honest note beside it rather than an unexplained box.
   */
  inlineImagesUnresolved: number;
}

export interface SanitizeOptions {
  /**
   * Off by default. Remote images are read receipts: loading one tells the
   * sender the mail was opened, from which IP, and when.
   */
  allowRemoteImages?: boolean;
  /**
   * Turns the Content-ID a `cid:` src names into the platform's own URL for
   * that attachment, or null when the message carries no such attachment.
   *
   * Supplied by the mail service, which knows the message's attachments and
   * holds the signing key. The sanitizer never sees either: it hands over a
   * normalised id and writes back whatever it is given. Absent, every `cid:`
   * image is unresolved.
   */
  resolveInlineImage?: (contentId: string) => string | null;
}

function isRemoteHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  // Protocol-relative //host resolves to http(s) in a browser, so it is remote
  // even though it names no scheme.
  if (trimmed.startsWith("//")) return true;
  return /^https?:/i.test(trimmed);
}

export function sanitizeEmailHtml(
  html: string,
  options: SanitizeOptions = {},
): SanitizedBody {
  const allowRemoteImages = options.allowRemoteImages ?? false;
  const resolveInlineImage = options.resolveInlineImage ?? (() => null);
  let remoteImagesBlocked = 0;
  let inlineImages = 0;
  let inlineImagesUnresolved = 0;

  // The message's own simple rules, read before sanitize-html discards the
  // <style> elements that hold them. See message-styles.ts.
  const sheet = readMessageStylesheet(html);

  /**
   * Every element: the sheet's declarations first and the sender's inline
   * ones after them, then the attribute value checks. The merged style is
   * filtered by ALLOWED_STYLES like any other, because sanitize-html filters
   * attributes after the transform runs.
   */
  const prepare = (tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Attributes => {
    const style = mergeSheetStyle(sheet.stylesFor(tagName, attribs.class), attribs.style);
    return checkAttributeValues(style === undefined ? attribs : { ...attribs, style });
  };

  const transformImage = (tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag => {
    const src = attribs.src;
    if (src === undefined) return { tagName, attribs };

    /**
     * An inline image: an attachment on this very message.
     *
     * The Content-ID is handed to the service's resolver, which answers
     * with the platform's own signed link to the attachment - the only
     * same-origin URL the body document's CSP admits - or with null when
     * the message carries no attachment by that id. A resolved image is an
     * ordinary <img> from here on.
     *
     * An unresolved one has its src removed rather than kept. A browser
     * cannot load `cid:`, and the broken-image glyph it draws reads as
     * "this application is broken" rather than "this image is missing from
     * the message". Without a src the element renders as the marked
     * placeholder the stylesheet draws, with its alt text, and the count
     * drives an honest note beside it.
     */
    const contentId = contentIdReference(src);
    if (contentId !== null || /^cid:/i.test(src.trim())) {
      inlineImages += 1;

      const url = contentId === null ? null : resolveInlineImage(contentId);
      if (url !== null) {
        return { tagName, attribs: { ...attribs, src: url } };
      }

      inlineImagesUnresolved += 1;

      const withoutSrc = { ...attribs };
      delete withoutSrc.src;

      return {
        tagName,
        attribs: { ...withoutSrc, "data-inline-image": "true" },
      };
    }

    // Bytes already in the body. Nothing to fetch, nothing to consent to.
    if (/^data:/i.test(src.trim())) return { tagName, attribs };

    /**
     * Neither inline, nor embedded, nor remote: a relative path, or a
     * scheme nothing here recognises. Such a src could not have loaded in
     * any mail client - but a relative one WOULD resolve against the
     * platform's own address inside the pane, and the only same-origin
     * request a body may cause is one the service wrote for it. Removed,
     * and not counted as anything, because there is nothing to show.
     */
    if (!isRemoteHttpUrl(src)) {
      const withoutSrc = { ...attribs };
      delete withoutSrc.src;
      return { tagName, attribs: withoutSrc };
    }

    if (allowRemoteImages) return { tagName, attribs };

    remoteImagesBlocked += 1;

    // The URL is dropped, not stashed in a data attribute. A "show images"
    // control does not need it kept here: it re-reads the message with
    // allowRemoteImages, which is one explicit decision rather than an
    // attacker-supplied URL sitting in the DOM waiting to be trusted.
    const rest = { ...attribs };
    delete rest.src;

    return {
      tagName,
      attribs: { ...rest, "data-remote-blocked": "true" },
    };
  };

  const clean = sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedStyles: ALLOWED_STYLES,
    nonTextTags: NON_TEXT_TAGS,
    disallowedTagsMode: "discard",
    allowedSchemes: SAFE_LINK_SCHEMES,
    allowedSchemesByTag: {
      a: SAFE_LINK_SCHEMES,
      img: allowRemoteImages
        ? [...SAFE_IMAGE_SCHEMES, "http", "https"]
        : SAFE_IMAGE_SCHEMES,
    },
    allowedSchemesAppliedToAttributes: ["href", "src", "cite"],
    // `//evil.example` must not inherit our scheme.
    allowProtocolRelative: false,
    // Stops markup after a stray </html> from being treated as more document.
    enforceHtmlBoundary: true,
    parser: {
      lowerCaseTags: true,
      lowerCaseAttributeNames: true,
      recognizeSelfClosing: true,
    },
    transformTags: {
      // One transform for every element, so the sheet and the value checks
      // reach anchors and images too: sanitize-html runs a tag's own entry
      // INSTEAD of "*", never as well.
      "*": (tagName, raw) => {
        const attribs = prepare(tagName, raw);

        if (tagName === "a") {
          return {
            tagName,
            attribs: {
              ...attribs,
              // noopener/noreferrer so a vendor link cannot reach back into the
              // platform window; nofollow because none of this is endorsed content.
              rel: "noopener noreferrer nofollow",
              target: "_blank",
            },
          };
        }

        if (tagName === "img") return transformImage(tagName, attribs);

        return { tagName, attribs };
      },
    },
  });

  return { html: clean, remoteImagesBlocked, inlineImages, inlineImagesUnresolved };
}
