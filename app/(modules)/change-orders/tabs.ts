/**
 * The module's tabs, in one list - the BAS pattern (app/(modules)/bas/tabs.ts),
 * for the same reasons: two tabs do not justify a framework, and adding the
 * second cost a line here plus a page.
 *
 * The sidebar shows ONE "Change Orders" entry regardless. Tabs are navigation
 * within the module, not modules, and every page behind a tab carries its own
 * grant check.
 *
 * The Needs Review tab's label carries a count, which is not in this list: the
 * count is live, fetched by the tab bar, and the list is static.
 */
export interface CoTab {
  /** A real route. Bookmarkable, refreshable, middle-clickable. */
  href: string;
  label: string;
  /**
   * One short line beside the heading, on the module's landing page only
   * (2026-12-07); empty on a sub-page, and the header then draws no line.
   * The header is compact (2026-12-01): the line is cut with an ellipsis
   * where the window ends and is whole on hover, so it is written to fit a
   * 1366-wide laptop - BLURB_MAX_CHARS.
   */
  blurb: string;
}

export const MAILBOX_TAB_HREF = "/change-orders";
export const REVIEW_TAB_HREF = "/change-orders/review";

export const CO_TABS: readonly CoTab[] = [
  {
    href: MAILBOX_TAB_HREF,
    label: "Mailbox",
    // The module's landing page keeps one short line (2026-12-07).
    blurb: "Reading changeorder@phb1899.com live.",
  },
  {
    href: REVIEW_TAB_HREF,
    label: "Needs Review",
    // No description line (2026-12-07): a sub-page carries none. Until then
    // it said that a reply sent from here is real email and that Trash and
    // Done change only this list. Both are still said where they are acted
    // on: the compose strip above a reply says what sending does to the note
    // and that nothing is sent before the recipients are confirmed, the send
    // confirmation names the mailbox, and every Trash row says why it is
    // there and how long it stays.
    blurb: "",
  },
];

/**
 * The longest blurb that fits the compact header's one line at a 1366-wide
 * laptop window. Measured in Chromium on 2026-12-01, Figtree at 14 px beside
 * the module title: the line holds about 131 characters of the Mailbox
 * blurb's letters and 140 of Needs Review's at 1366, 142-153 at 1440, and 77-83
 * at 1024, where the cut falls after "real email". A proxy for the
 * measurement, held by a test, so a longer blurb is a decision rather than an
 * accident.
 */
export const BLURB_MAX_CHARS = 130;

/** The tab with this href, or a loud failure - the argument is always a literal. */
export function coTab(href: string): CoTab {
  const tab = CO_TABS.find((candidate) => candidate.href === href);
  if (tab === undefined) throw new Error(`No Change Orders tab registered for ${href}`);
  return tab;
}

/**
 * Which tab a path belongs to: the longest `href` that is a prefix of it.
 * Every path starts with `/change-orders`, so a naive prefix match would
 * light up Mailbox on the review tab.
 */
export function activeTabHref(pathname: string): string | null {
  let best: string | null = null;

  for (const tab of CO_TABS) {
    const matches = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
    if (matches && (best === null || tab.href.length > best.length)) {
      best = tab.href;
    }
  }

  return best;
}
