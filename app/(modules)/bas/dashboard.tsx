"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DashboardCard, DashboardPayload } from "@/lib/modules/bas/types";
import { basFigure, newestReadingStatus } from "@/lib/home/bas-figure";
import {
  ApiError,
  HISTORY_UNKNOWN_SETTINGS_HREF,
  RISK_EXPLANATION,
  describeHistoryUnknown,
  fetchDashboard,
} from "./health-client";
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
 * A card is three facts and a way in: the project's name, its health in the
 * Home tile's words, and how many buildings and JACEs it holds. Clicking it
 * opens Point Explorer with the project set and no point loaded - see
 * `dashboardCardHref`.
 *
 * THE HEALTH LINE IS `basFigure`'s. The same function words the Home tile:
 * "No points at risk", or "N points at risk" in a maroon mark, over the age
 * of the newest reading. The count under it is the service's, decided by the
 * one at-risk predicate scoped to the project; this file never looks at a
 * risk state. A card and Collection Health filtered to its project cannot
 * disagree, and tests/bas-at-risk-predicate.test.ts checks that they do not.
 *
 * Quiet when fine, loud when broken (§ 58): a healthy card is a name, a calm
 * line and two counts. The only things that raise their voice are a project
 * losing data and a card count that disagrees with the database.
 *
 * TWO PAYLOADS, ONE COMPONENT (2026-12-07). Collection Health is the module
 * admins' screen, and a card's health line is Collection Health's. A module
 * admin is sent the cards as above. Every other BAS user is sent the narrow
 * ones (`NarrowDashboardProject`): the name, the two counts and the newest
 * reading's age, in `basFigure`'s own words, and no figure about risk at all.
 * THE SERVER DECIDES WHICH, and this file draws what arrived: a card with a
 * `health` key gets the health line, a card without one cannot. Nothing here
 * hides a figure from anybody, so there is no figure in a non-admin's browser
 * to find. `canAdminister` still only chooses between a link and its words.
 *
 * `DashboardCards` is the whole rendering, exported without the fetch so a
 * node-environment test can drive it with a payload and read the HTML.
 */

const POLL_INTERVAL_MS = 60_000;

export function Dashboard({ canAdminister = false }: { canAdminister?: boolean }) {
  const [data, setData] = useState<DashboardPayload | null>(null);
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
  data: DashboardPayload;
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
            <ProjectCard
              project={project}
              fill={fills.get(project.projectId) ?? DEFAULT_FILL}
              canAdminister={canAdminister}
            />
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
 * else - not its health, not its size. On Home the fill is identity (red IS
 * Change Orders); here every card is the same module, so the fill is rhythm,
 * and the rule that keeps Home honest keeps this honest: the fill never
 * carries a state, the state is in the words, and a fault is a maroon mark
 * ON the fill with a white edge so it reads on every one of them. All text
 * is full white - measured at 4.82 or better on every fill; Home's 85% white
 * would not clear AA on the inks.
 */
function ProjectCard({
  project,
  fill,
  canAdminister,
}: {
  project: DashboardCard;
  fill: string;
  canAdminister: boolean;
}) {
  // The full card carries `health`; the narrow one, sent to a BAS user who is
  // not a module admin, has no such key and carries `newestReading` instead.
  // Which one arrived is the server's decision - see the note at the top.
  const health = "health" in project ? project.health : null;
  const newestReading = "newestReading" in project ? project.newestReading : null;
  // Only when there is something to have health. A project with no active
  // point shows its counts and stops: "No points at risk" over zero points
  // would be a verdict about nothing.
  const figure = health === null ? null : basFigure(health);
  const alarm = figure !== null && figure.state === "ok" && figure.alarm === true;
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

      {figure !== null && figure.state !== "unavailable" && (
        <div className="mt-4" data-testid="bas-dashboard-health">
          {/*
            The Home tile's mark: a maroon box around the words, never maroon
            words and never a maroon card - here with a white edge, because
            maroon does not read against these fills (app/globals.css,
            .card-mark). The state is the boxed words, not the hue.
          */}
          <p className="font-display text-lg font-semibold leading-none">
            {alarm ? (
              <span role="status" data-testid="bas-dashboard-alarm" className="card-mark">
                {figure.value}
              </span>
            ) : (
              figure.value
            )}
          </p>
          <p className="mt-2 text-xs text-white">{figure.status}</p>
        </div>
      )}

      {/*
        The muted line (2026-11-20): points whose history size cannot be
        worked out. Never in the figure above and never marked - full white
        like every word on the fill (four-fifths white does not clear AA on
        the inks), set apart by weight and size, not by colour. A module
        admin gets a link to Settings -> Points filtered to them; everyone
        else gets the words, because Settings would answer them 404.
      */}
      {/*
        The narrow card's one line about collection (2026-12-07): how old the
        newest reading is, in the words the full card prints under its figure.
        No headline above it and no mark - there is no verdict here to mark,
        only an age, and "13 d ago" says what it says without one.
      */}
      {newestReading !== null && (
        <p className="mt-4 text-xs text-white" data-testid="bas-dashboard-newest-reading">
          {newestReadingStatus(newestReading.minutesAgo)}
        </p>
      )}

      {health !== null && describeHistoryUnknown(health.pointsHistoryUnknown) !== null && (
        <p
          className="mt-3 text-xs font-normal text-white"
          data-testid="bas-dashboard-history-unknown"
          title={RISK_EXPLANATION.roll_horizon_unknown}
        >
          {canAdminister ? (
            <Link
              href={HISTORY_UNKNOWN_SETTINGS_HREF}
              className="relative z-30 underline decoration-dotted underline-offset-2"
            >
              {describeHistoryUnknown(health.pointsHistoryUnknown)}
            </Link>
          ) : (
            describeHistoryUnknown(health.pointsHistoryUnknown)
          )}
        </p>
      )}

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
    The whole card is still the link to the project (2026-11-20), now as a
    link laid OVER the card rather than the card itself, because the card
    can carry a second link - the history-unknown line to Settings - and a
    link inside a link is invalid HTML that browsers repair by splitting
    the card. The overlay is labelled with the project's name, so the card
    reads the same to a screen reader; the Settings link sits above it.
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
