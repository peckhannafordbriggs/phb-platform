"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BasDashboard, DashboardProject } from "@/lib/modules/bas/types";
import {
  newestReadingIsStale,
  newestReadingStatus,
  staleReadingWarning,
} from "@/lib/home/bas-figure";
import { ApiError, fetchDashboard } from "./health-client";
import { dashboardCardHref } from "./filters";
import { projectFills } from "./project-colours";

/**
 * The Projects tab - the tab the module opens on. One card per project.
 *
 * Called Dashboard here, in the route and in the payload types; "Projects"
 * is the label on screen (renamed 2026-09-30, same day it shipped). The
 * file was not renamed because that churns every import for no user
 * benefit - `runbook.md` says so, so nobody hunts for a projects.tsx.
 *
 * A card is three facts and a way in: the project's name, how old its newest
 * reading is, and how many buildings and JACEs it holds. Clicking it opens
 * Point Explorer with the project set and no point loaded - see
 * `dashboardCardHref`.
 *
 * NO "POINTS AT RISK" HERE (2026-12-10). The card used to lead with the
 * project's at-risk figure - for everyone until 2026-12-07, for module admins
 * only after it - and carried a muted "history size unknown" line beside it.
 * Both were taken off this page by the owner's decision: they are Collection
 * Health's, and are shown there alone. EVERYONE GETS THE SAME CARD, the one a
 * non-admin already had, and the response behind it counts no risk state for
 * anybody. `canAdminister` only chooses between a link to Settings and its
 * words on the empty state.
 *
 * Quiet when fine, loud when broken (§ 58): a healthy card is a name, a calm
 * line and two counts. Two things raise their voice: a card count that
 * disagrees with the database, and A NEWEST READING MORE THAN AN HOUR OLD,
 * which is boxed in the maroon mark with the age in words - "No new readings
 * for 2 h 5 min". The hour is the collector-silent alert's own number
 * (lib/home/bas-figure.ts), and the age is the one the card always printed.
 * This file decides nothing about risk and reads no risk state.
 *
 * `DashboardCards` is the whole rendering, exported without the fetch so a
 * node-environment test can drive it with a payload and read the HTML.
 */

const POLL_INTERVAL_MS = 60_000;

export function Dashboard({ canAdminister = false }: { canAdminister?: boolean }) {
  const [data, setData] = useState<BasDashboard | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  // No loading flag: the skeleton shows exactly while there is no payload, and
  // a poll that fails keeps the previous cards under a one-line notice.
  const load = useCallback(async () => {
    try {
      setData(await fetchDashboard());
      setError(null);
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      setError(
        caught instanceof ApiError ? caught : new ApiError("unexpected", "Something went wrong."),
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The same poll the other tabs run: only while the tab is visible, and a
  // refresh on return so a card is never a minute stale the moment you look.
  const pollRef = useRef<() => void>(() => {});
  pollRef.current = () => void load();

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const start = () => {
      if (timer !== null || document.visibilityState !== "visible") return;
      timer = setInterval(() => pollRef.current(), POLL_INTERVAL_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        pollRef.current();
        start();
      } else {
        stop();
      }
    };

    start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", stop);
    window.addEventListener("focus", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", stop);
      window.removeEventListener("focus", onVisibility);
    };
  }, []);

  if (error !== null && data === null) {
    return (
      <section className="card p-8 text-center" role="alert">
        <p className="text-sm font-medium">
          {error.code === "bas_unavailable" ? "BAS data unavailable" : "Could not load the projects"}
        </p>
        <p className="mt-1 text-sm text-[var(--muted)]">{error.message}</p>
      </section>
    );
  }

  if (data === null) return <DashboardSkeleton />;

  return (
    <div className="space-y-4">
      {error !== null && (
        <p className="text-xs text-red-700" role="alert">
          The last refresh failed. Showing the previous reading.
        </p>
      )}
      <DashboardCards data={data} canAdminister={canAdminister} />
    </div>
  );
}

/**
 * The cards, from a payload. Pure.
 *
 * Every project the service returned gets a card - the list is the database's,
 * never a constant. The one thing rendered that is not a card is the counting
 * guard, and it renders only when the numbers disagree.
 */
export function DashboardCards({
  data,
  canAdminister = false,
}: {
  data: BasDashboard;
  canAdminister?: boolean;
}) {
  if (data.projects.length === 0 && data.projectsInDatabase === 0) {
    return <NoProjects canAdminister={canAdminister} />;
  }

  // One fill per project, by creation order, from the whole list - see
  // project-colours.ts. Decided once here, not per card, because a rank
  // needs the others to exist.
  const fills = projectFills(data.projects);

  return (
    <>
      <CountGuard rendered={data.projects.length} inDatabase={data.projectsInDatabase} />

      {/*
        About three across, wrapping as projects grow. One project today, so
        one card - and the grid is still the grid, because the second project
        must not be a layout change.
      */}
      <ul
        aria-label="Projects"
        className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3"
      >
        {data.projects.map((project) => (
          <li key={project.projectId}>
            <ProjectCard project={project} fill={fills.get(project.projectId) ?? DEFAULT_FILL} />
          </li>
        ))}
      </ul>
    </>
  );
}

/** Unreachable - every project in the list has a rank - but never a blank card. */
const DEFAULT_FILL = "var(--phb-cyan-ink)";

/**
 * One project.
 *
 * The whole card is the link, as on Home: a card whose only target is a small
 * link at the bottom is a decoration with a button on it.
 *
 * FILLED, IN A BRAND COLOUR THAT MEANS NOTHING. The shape is Home's
 * `.card--filled`; the fill is one of DECORATIVE_CARD_FILLS, chosen by the
 * project's place in creation order (project-colours.ts) and by nothing
 * else - not how old its readings are, not its size. On Home the fill is
 * identity (red IS Change Orders); here every card is the same module, so
 * the fill is rhythm, and the rule that keeps Home honest keeps this honest:
 * the fill never carries a state, the state is in the words, and a warning
 * is a maroon mark ON the fill with a white edge so it reads on every one of
 * them. All text is full white - measured at 4.82 or better on every fill;
 * Home's 85% white would not clear AA on the inks.
 */
function ProjectCard({ project, fill }: { project: DashboardProject; fill: string }) {
  // `null` when the project has no active point: nothing whose reading could
  // be new or old, so the card shows its counts and stops.
  const newestReading = project.newestReading;
  const stale = newestReading !== null && newestReadingIsStale(newestReading.minutesAgo);
  // The fill is a token reference, never a hex value: the palette is the
  // stylesheet's and a palette change happens in one file.
  const style = { "--card-fill": fill } as React.CSSProperties;

  /**
   * A project with no buildings is a card and not a link. Point Explorer's
   * cascade offers only projects that have a building - there is nothing to
   * narrow to otherwise - and answers `?project=` for one that has none with
   * a 404. A card that led there would be worse than one that leads nowhere;
   * the counts line already says why there is nowhere to go. A project WITH
   * a building and no JACE still links: the picker opens, empty, and says so.
   */
  const href = project.buildings > 0 ? dashboardCardHref(project.projectId) : null;
  const body = (
    // Above the ::after shade, which is inset over the whole card.
    <div className="relative z-10">
      <h2 className="font-display text-2xl font-semibold leading-tight tracking-tight">
        {project.name}
      </h2>

      {/*
        The card's one line about collection: how old the newest reading is.
        Fresh, it is a small calm line - "newest reading 4 min ago". Past the
        hour it is the mark: a maroon box around the words, never maroon
        words and never a maroon card, with a white edge because maroon does
        not read against these fills (app/globals.css, .card-mark). The
        state is the boxed words, not the hue. "No readings yet" is never
        marked: it is its own fact, not an old reading.
      */}
      {newestReading !== null &&
        (stale && newestReading.minutesAgo !== null ? (
          <p
            className="mt-4 font-display text-sm font-semibold leading-none"
            data-testid="bas-dashboard-newest-reading"
          >
            <span role="status" data-testid="bas-dashboard-stale" className="card-mark">
              {staleReadingWarning(newestReading.minutesAgo)}
            </span>
          </p>
        ) : (
          <p className="mt-4 text-xs text-white" data-testid="bas-dashboard-newest-reading">
            {newestReadingStatus(newestReading.minutesAgo)}
          </p>
        ))}

      <p className="mt-4 text-xs text-white" data-testid="bas-dashboard-counts">
        {describeCounts(project)}
      </p>
    </div>
  );

  if (href === null) {
    return (
      <div
        className="card--filled block h-full overflow-hidden p-6"
        style={style}
        data-testid="bas-dashboard-card"
        data-fill={fill}
      >
        {body}
      </div>
    );
  }

  /*
    The whole card is the link to the project, as a link laid OVER the card
    rather than the card itself (2026-11-20, when the card carried a second
    link; kept, because the overlay is labelled with the project's name and
    nothing inside the card has to be valid as link content).
  */
  return (
    <div
      data-testid="bas-dashboard-card"
      data-fill={fill}
      style={style}
      className="card--filled group relative block h-full overflow-hidden p-6 transition-transform hover:-translate-y-0.5 focus-within:-translate-y-0.5"
    >
      <Link
        href={href}
        aria-label={project.name}
        data-testid="bas-dashboard-card-link"
        className="absolute inset-0 z-20 rounded-[inherit]"
      />
      {body}
    </div>
  );
}

/** "2 buildings · 2 JACEs", "1 building · 0 JACEs". */
export function describeCounts(project: { buildings: number; stations: number }): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return `${plural(project.buildings, "building", "buildings")} · ${plural(project.stations, "JACE", "JACEs")}`;
}

/**
 * The card count against the database, said only when they differ.
 *
 * `rendered` is what the joined card query produced; `inDatabase` is a
 * joinless count over the same scope. A join that dropped a project would
 * otherwise show fewer cards than there are projects, with nothing on screen
 * to notice it by. Red, above the cards.
 */
function CountGuard({ rendered, inDatabase }: { rendered: number; inDatabase: number }) {
  if (rendered === inDatabase) return null;
  const missing = inDatabase - rendered;
  return (
    <p
      role="alert"
      data-testid="bas-dashboard-count-mismatch"
      className="text-sm font-medium"
      style={{ color: "var(--phb-maroon)" }}
    >
      {missing > 0
        ? `${missing} ${missing === 1 ? "project is" : "projects are"} in the database but not shown here.`
        : `${rendered} cards are shown for ${inDatabase} ${inDatabase === 1 ? "project" : "projects"} in the database.`}
    </p>
  );
}

/**
 * No projects. One line, and where they come from.
 *
 * The Settings tab is offered only to a module admin, so the link is too: a
 * plain BAS user is told who adds one and is not handed a link that 404s.
 */
function NoProjects({ canAdminister }: { canAdminister: boolean }) {
  return (
    <p className="card p-8 text-center text-sm text-[var(--muted)]" data-testid="bas-dashboard-empty">
      No projects yet.{" "}
      {canAdminister ? (
        <>
          Add one under{" "}
          <Link href="/bas/settings" className="font-medium text-[var(--foreground)] underline">
            Settings
          </Link>
          .
        </>
      ) : (
        "A module administrator adds one under Settings."
      )}
    </p>
  );
}

function DashboardSkeleton() {
  return (
    <ul aria-hidden="true" className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
      <li className="card h-40 animate-pulse p-6" />
    </ul>
  );
}
