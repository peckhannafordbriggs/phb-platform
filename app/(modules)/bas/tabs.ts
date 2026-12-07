/**
 * The module's tabs, in one list.
 *
 * B5's "Analyze" was a line here plus `app/(modules)/bas/analyze/page.tsx`,
 * exactly as predicted. That is the whole extension point - there is
 * deliberately no tab framework, no registry and no config file, because four
 * tabs do not justify one and adding the fourth cost a single line.
 *
 * The sidebar shows ONE "Building Automation" entry regardless. Tabs are
 * navigation within a module, not modules; `components/sidebar.tsx` renders from
 * the `modules` table and knows nothing about this file.
 *
 * Settings is last and is `adminOnly`; so is Collection Health, since
 * 2026-12-07. See `visibleBasTabs`.
 */
export interface BasTab {
  /** A real route. Bookmarkable, refreshable, middle-clickable. */
  href: string;
  label: string;
  /**
   * The description line under the module title. Since 2026-12-07 only the
   * module's landing page may carry one, and Projects has none, so this is
   * empty on every tab but Analyze, whose page is handled separately.
   */
  blurb: string;
  /**
   * The active underline's colour when it is not the module's own. The
   * Analyze panel is teal with purple as its accent (2026-10-13), and its
   * tab carries the same accent so the two agree; every other tab keeps the
   * module's cyan.
   */
  accent?: string;
  /**
   * Needs the BAS grant's `is_module_admin` flag, not just the grant (B7.2).
   *
   * This hides the tab. It does not protect it - `visibleBasTabs` is a
   * rendering decision and docs/04 is explicit that hiding a nav item is not
   * authorization. The page calls `requireModuleAdmin` and returns 404, and so
   * does every route it fetches. What this buys is that the tab bar does not
   * announce the existence of a surface the 404 is there to conceal.
   */
  adminOnly?: boolean;
}

export const BAS_TABS: readonly BasTab[] = [
  {
    // The module opens here (2026-09-30). One card per project; a card is a
    // way into Point Explorer with that project set. Collection Health held
    // this href before and moved to /bas/health - a bookmark to /bas now
    // lands on the cards, which is the one deep link that changed.
    //
    // "Projects" on screen; the component, route and payload are still called
    // Dashboard (app/(modules)/bas/dashboard.tsx, /api/modules/bas/dashboard).
    // Renamed on screen only, so nobody hunts for a projects.tsx.
    href: "/bas",
    label: "Projects",
    // The cards say what they are. Nothing here would add to them.
    blurb: "",
  },
  {
    href: "/bas/points",
    label: "Point Explorer",
    // Was a list of what is on the screen. The screen shows it.
    blurb: "",
  },
  {
    href: "/bas/analyze",
    label: "Analyze",
    accent: "var(--phb-purple)",
    // Was a sentence about what an answer comes with. Every answer shows it
    // (2026-12-07).
    blurb: "",
  },
  {
    // Reports (Phase 1, 2026-11-10). Between Analyze and Collection Health:
    // a report is a standing question of the data, so it sits beside the
    // tab that asks one. While it is open the shell draws the Reports bar
    // (Back, Reports, Scheduled, Questions, Usage) in place of these tabs:
    // app/(modules)/bas/reports/bar.ts, on the shared sub-bar shape
    // (sub-bar.ts, sub-bars.ts). This entry matches every Reports path by
    // prefix, which is what tells the shell to swap.
    href: "/bas/reports",
    label: "Reports",
    // No description line (2026-12-07): the module's landing page is the
    // only one that may carry one, and every Reports page is a sub-page.
    blurb: "",
  },
  {
    href: "/bas/health",
    label: "Collection Health",
    // No description line (2026-12-07), as on every sub-page. Each point's
    // own history horizon is on its row and on Point Explorer's tile.
    blurb: "",
    // An operator's screen (2026-12-07): the people who can act on a
    // collector run, a roll horizon or a vanished point are the module
    // admins, so the tab is theirs - the Settings check, nothing new. The
    // page and its one route refuse everyone else on the server
    // (health/page.tsx, /api/modules/bas/collection-health). What every BAS
    // user still has is on Projects (the newest reading's age) and on Point
    // Explorer (the tiles, the breaks, the recorded gaps).
    adminOnly: true,
  },
  {
    href: "/bas/settings",
    label: "Settings",
    // No description line (2026-12-07), as on every sub-page.
    blurb: "",
    // While it is open the shell draws the Settings bar (Back, General,
    // Usage) in place of these tabs, as Reports does: settings/bar.ts.
    adminOnly: true,
  },
];

/**
 * The tabs this viewer should be offered.
 *
 * `canAdminister` comes from `hasModuleAdmin` in the page that renders the
 * shell - never from anything the browser sent.
 */
export function visibleBasTabs(canAdminister: boolean): readonly BasTab[] {
  return BAS_TABS.filter((tab) => tab.adminOnly !== true || canAdminister);
}

/**
 * The tab with this href, or a loud failure.
 *
 * Pages use it to render their own blurb, so a page and its tab cannot describe
 * themselves differently. Throwing rather than returning undefined because the
 * argument is always a literal from this file - a miss is a typo, and a typo
 * should not degrade into a blank heading.
 */
export function basTab(href: string): BasTab {
  const tab = BAS_TABS.find((candidate) => candidate.href === href);
  if (tab === undefined) throw new Error(`No BAS tab registered for ${href}`);
  return tab;
}

/**
 * Which tab a path belongs to: the longest `href` that is a prefix of it.
 *
 * Longest-first rather than `startsWith` in list order, because every BAS path
 * starts with `/bas` - a naive prefix match would light up Projects on
 * every tab. The boundary check stops `/bas/pointsomething` from matching
 * `/bas/points`.
 */
export function activeTabHref(pathname: string): string | null {
  let best: string | null = null;

  for (const tab of BAS_TABS) {
    const matches =
      pathname === tab.href || pathname.startsWith(`${tab.href}/`);
    if (matches && (best === null || tab.href.length > best.length)) {
      best = tab.href;
    }
  }

  return best;
}

/**
 * A tab's href with the current query string carried across.
 *
 * This is what makes the building filter and the time range survive a tab
 * switch. Selecting a building on one tab and having it reset on the next makes
 * the filter untrustworthy, and an untrustworthy filter is worse than none: a
 * filtered zero and a real zero look identical.
 *
 * Every parameter travels, not just the two shared ones. A tab that does not
 * understand `point` ignores it, and carrying it means switching away and back
 * returns you to the point you were looking at rather than to the first in the
 * list.
 */
export function tabHref(
  href: string,
  params: URLSearchParams | ReadonlyURLSearchParamsLike,
): string {
  const query = params.toString();
  return query.length > 0 ? `${href}?${query}` : href;
}

/** Structural type so this file does not depend on next/navigation. */
export interface ReadonlyURLSearchParamsLike {
  toString(): string;
}
