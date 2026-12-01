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
   * One line beside the heading, so a tab says what it is for before it
   * loads. The header is compact (2026-12-01): the line is cut with an
   * ellipsis where the window ends and is whole on hover, so it is written
   * to fit a 1366-wide laptop - BLURB_MAX_CHARS - with what matters most
   * first.
   */
  blurb: string;
}

export const MAILBOX_TAB_HREF = "/change-orders";
export const REVIEW_TAB_HREF = "/change-orders/review";

export const CO_TABS: readonly CoTab[] = [
  {
    href: MAILBOX_TAB_HREF,
    label: "Mailbox",
    blurb:
      "Reading changeorder@phb1899.com live. Outlook remains a fully working path and is unaffected by anything here.",
  },
  {
    href: REVIEW_TAB_HREF,
    label: "Needs Review",
    // What the screen cannot say about itself, and what changed on
    // 2026-12-01: the notes are still only READ from SharePoint, and trashing
    // or finishing one changes only the platform's list - but a reply sent
    // from here is real email, from changeorder@, the same send as the
    // Mailbox tab's. Both halves are said, because the first alone would now
    // be false comfort. Real email comes before the reassurance, so a narrow
    // window cuts the reassurance and not the warning. (The three-line form
    // of the same day named the folder and the mailbox; the folder is one
    // click away on every note, and the compose strip names the mailbox.)
    blurb:
      "Emails the automation left for a person. Replies sent here are real email; Trash and Done change only this list, not SharePoint.",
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
