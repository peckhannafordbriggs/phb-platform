import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

// collection-health.tsx is a client component whose top-level hooks need a
// router; the check components call none of them, but the module has to import.
vi.mock("next/navigation", () => ({
  usePathname: () => "/bas",
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(""),
}));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CollectorSilenceBanner,
  FailedChecks,
  PassedChecks,
  evaluateChecks,
  stuckPassedPhrase,
} from "@/app/(modules)/bas/collection-health";
import { COLLECTOR_SILENCE_MINUTES } from "@/app/(modules)/bas/health-client";
import { COLLECTOR_POLL_INTERVAL_MINUTES } from "@/lib/modules/bas/types";
import {
  emptyNotChecked,
  notCheckedPlausibility,
  type FlatPoint,
} from "@/lib/modules/bas/plausibility";
import { FigureBlock } from "@/app/(platform)/figure-block";
import {
  NEWEST_READING_STALE_AFTER_MINUTES,
  basFreshnessFigure,
  newestReadingIsStale,
} from "@/lib/home/bas-figure";
import { COLLECTOR_SILENT_AFTER_MINUTES } from "@/lib/alerts/thresholds";
import type {
  CollectionHealth,
  Completeness,
  RollRisk,
} from "@/lib/modules/bas/types";

/**
 * Quiet when fine, loud when broken (2026-09-29).
 *
 * The BAS screens stopped narrating themselves when nothing is wrong. What
 * this file exists to prove is the other half: that the FAILURE states
 * survived the diet. Every element that was collapsed or quieted is driven
 * here into its unhealthy state, and the full wording it always had is
 * asserted on the rendered HTML - a station count mismatch, a vanished
 * point, a stale newest reading on the Home tile. Mutating the collapse to
 * swallow the unhealthy state too (return null from FailedChecks
 * unconditionally, drop `alarm` from basFreshnessFigure) fails the tests
 * below by name.
 *
 * 2026-12-10: the Home tile no longer leads with "points at risk" - that
 * figure is Collection Health's alone now. Its loud state is the newest
 * reading being more than an hour old, and that is what is driven here.
 *
 * The healthy states are asserted too, so the quiet line and the calm tile
 * are pinned as well as the loud ones.
 */

const risks = (over: Partial<Record<RollRisk, number>> = {}): Record<RollRisk, number> => ({
  ok: 0,
  at_risk: 0,
  data_lost: 0,
  buffer_not_full: 0,
  roll_horizon_unknown: 0,
  short_horizon: 0,
  never_collected: 0,
  stopped_at_station: 0,
  empty_at_station: 0,
  ...over,
});

const completeness = (
  over: Partial<Record<Completeness, number>> = {},
): Record<Completeness, number> => ({
  complete: 0,
  incomplete: 0,
  backfilling: 0,
  unknown: 0,
  ...over,
});

/** A payload as the service would return it, healthy unless overridden. */
function health(over: {
  totals?: Partial<CollectionHealth["totals"]>;
  points?: CollectionHealth["points"];
  vanished?: CollectionHealth["vanished"];
  plausibility?: CollectionHealth["plausibility"];
  scope?: CollectionHealth["scope"];
  unfiltered?: CollectionHealth["unfiltered"];
} = {}): CollectionHealth {
  return {
    windowDays: 7,
    sites: [],
    projects: [],
    stations: [],
    selectedSiteId: null,
    selectedSiteName: null,
    selectedProjectId: null,
    selectedProjectName: null,
    selectedStationId: null,
    selectedStationName: null,
    scope: over.scope ?? { filtered: false, label: null },
    unfiltered: over.unfiltered ?? null,
    observedAt: "2026-09-29T12:00:00.000Z",
    totals: {
      activePoints: 26,
      readingsEstimate: 87_100,
      unclassifiedPoints: 0,
      pointsAtRisk: 0,
      pointsHistoryUnknown: 0,
      riskCounts: risks({ ok: 26 }),
      pointsStoppedAtStation: 0,
      hiddenPoints: 0,
      hiddenPointsAtRisk: 0,
      pointsNoLongerReported: 0,
      pointsFlat: 0,
      pointsIncomplete: 0,
      completenessCounts: completeness({ complete: 26 }),
      minutesSinceNewestReading: 2,
      ...over.totals,
    },
    points: over.points ?? [],
    vanished: over.vanished ?? [],
    stopped: [],
    plausibility: over.plausibility ?? {
      checked: 17,
      moving: 17,
      tooFewReadings: 0,
      notChecked: emptyNotChecked(),
      flat: [],
    },
    runs: [],
    newestRunAt: "2026-09-29T11:58:00.000Z",
    collectorPass: {
      lastCompletedAt: "2026-09-29T11:58:30.000Z",
      minutesSinceCompleted: 1.5,
      collectableStations: 2,
    },
    runRecords: [],
    longestRunGap: null,
    dataGaps: [],
  };
}

const shortPoint: CollectionHealth["points"][number] = {
  pointId: "1",
  pointName: "Unit_Status_Mode",
  siteName: "PHBoffice",
  pointRole: null,
  unit: null,
  risk: "ok",
  lastReadingAt: "2026-09-29T11:55:00.000Z",
  minutesAgo: 5,
  minutesBehind: 5,
  rollHorizonHours: 2,
  horizonSource: "measured",
  horizon: { state: "measured", hours: 2, currentHours: 2, stationCount: 500, capacity: 500, capacitySource: "entered", intervalS: null, intervalSource: null },
  completeness: "incomplete",
  stationCount: 500,
  heldCount: 430,
  visible: true,
};

const render = (
  component: typeof FailedChecks | typeof PassedChecks,
  data: CollectionHealth,
  suffix = "",
) => renderToStaticMarkup(createElement(component, { health: data, suffix }));

// ------------------------------------------------- the two checks, collapsed

describe("when both checks pass, one line stands where two cards were", () => {
  it("renders the compact checks line and no card", () => {
    const data = health();
    expect(evaluateChecks(data)).toEqual({ completenessOk: true, vanishedOk: true, stuckOk: true });

    const line = render(PassedChecks, data);
    expect(line).toContain('data-testid="bas-checks-passed"');
    expect(line).toContain("Checks:");
    expect(line).toContain(
      "station counts match · no vanished points · values still changing (17 judged)",
    );

    expect(render(FailedChecks, data)).toBe("");
  });

  it("says 'no values judged' rather than 'still changing' when no role has been set", () => {
    const data = health({
      plausibility: {
        checked: 0,
        moving: 0,
        tooFewReadings: 0,
        notChecked: { ...emptyNotChecked(), no_role: 26 },
        flat: [],
      },
    });
    expect(evaluateChecks(data).stuckOk).toBe(true);
    expect(stuckPassedPhrase(data.plausibility)).toBe("no values judged (no roles set)");
    expect(render(PassedChecks, data)).toContain("no values judged (no roles set)");
    expect(render(PassedChecks, data)).not.toContain("still changing");
  });

  it("carries the scope suffix, so a filtered pass is not an estate pass", () => {
    const data = health({ scope: { filtered: true, label: "Liberty Center" } });
    expect(render(PassedChecks, data, " in Liberty Center")).toContain(
      "Checks in Liberty Center:",
    );
  });

  it("says nothing about a healthy check in prose - no 'Every point matches', no 'No point has vanished'", () => {
    const line = render(PassedChecks, health());
    expect(line).not.toContain("Every point matches");
    expect(line).not.toContain("No point has vanished");
    expect(line).not.toContain("Station count against ours");
    expect(line).not.toContain("No longer reported by the station");
  });
});

describe("a station count mismatch comes back as its full card", () => {
  const data = health({
    totals: {
      pointsIncomplete: 1,
      completenessCounts: completeness({ complete: 25, incomplete: 1 }),
    },
    points: [shortPoint],
  });

  it("is judged failed by the same check that judged the healthy screen passed", () => {
    expect(evaluateChecks(data)).toEqual({ completenessOk: false, vanishedOk: true, stuckOk: true });
  });

  it("renders the card with the wording it always had, and the point by name", () => {
    const cards = render(FailedChecks, data);
    expect(cards).toContain('aria-label="Completeness against the station"');
    expect(cards).toContain("Station count against ours");
    expect(cards).toContain("1 point short of what the station holds");
    expect(cards).toContain("Unit_Status_Mode");
    expect(cards).toContain("500 on the station, 430 here");
    // Red: the card's tone is the bad one, not a muted line.
    expect(cards).toContain("--phb-maroon");
  });

  it("keeps the other check on the line, and only that one", () => {
    const line = render(PassedChecks, data);
    expect(line).toContain("Checks:");
    expect(line).toContain("no vanished points");
    expect(line).not.toContain("station counts match");
  });

  it("is loud from a backfilling or unchecked point too, not only from incomplete", () => {
    for (const counts of [
      completeness({ complete: 25, backfilling: 1 }),
      completeness({ complete: 25, unknown: 1 }),
    ]) {
      const partial = health({ totals: { completenessCounts: counts } });
      expect(evaluateChecks(partial).completenessOk).toBe(false);
      expect(render(FailedChecks, partial)).toContain("Station count against ours");
      expect(render(PassedChecks, partial)).not.toContain("station counts match");
    }
  });
});

describe("a vanished point comes back as its full card", () => {
  const data = health({
    totals: { pointsNoLongerReported: 1 },
    vanished: [
      {
        pointId: "7",
        pointName: "Occupied",
        siteName: "PHBoffice",
        stationName: "PHBoffice",
        lastReadingAt: "2026-08-12T14:30:00.000Z",
      },
    ],
  });

  it("is judged failed", () => {
    expect(evaluateChecks(data)).toEqual({ completenessOk: true, vanishedOk: false, stuckOk: true });
  });

  it("renders the card with the wording it always had, and the point by name", () => {
    const cards = render(FailedChecks, data);
    expect(cards).toContain('aria-label="Points no longer reported by the station"');
    expect(cards).toContain("No longer reported by the station");
    expect(cards).toContain("1 point is no longer reported by its station");
    expect(cards).toContain("Check in Workbench");
    expect(cards).toContain("Occupied");
    expect(cards).toContain("last record");
    expect(cards).toContain("--phb-orange");
  });

  it("keeps the other check on the line, and only that one", () => {
    const line = render(PassedChecks, data);
    expect(line).toContain("station counts match");
    expect(line).not.toContain("no vanished points");
  });

  it("is not passed by a filtered zero when vanished points sit outside the filter (B7.6)", () => {
    const filtered = health({
      scope: { filtered: true, label: "Liberty Center" },
      unfiltered: { activePoints: 40, pointsAtRisk: 0, pointsNoLongerReported: 2, pointsFlat: 0 },
    });
    expect(evaluateChecks(filtered).vanishedOk).toBe(false);
    const cards = render(FailedChecks, filtered, " in Liberty Center");
    expect(cards).toContain("No point has vanished from its station in Liberty Center");
    expect(cards).toContain("2 more outside Liberty Center");
    expect(render(PassedChecks, filtered, " in Liberty Center")).not.toContain(
      "no vanished points",
    );
  });
});

describe("a value that has stopped changing comes back as its full card", () => {
  const stuck: FlatPoint = {
    pointId: "9",
    pointName: "points_RoomT",
    siteName: "PHB Spring Grove",
    stationName: "SpringGroveLabComputer",
    unit: "fahrenheit",
    visible: true,
    plausibility: {
      state: "flat",
      notCheckedReason: null,
      measurement: "temperature",
      thresholdHours: 6,
      trendKind: "interval",
      readings: 7550,
      flatHours: 840,
      flatSince: "2026-08-24T13:05:00.000Z",
      flatUntil: "2026-09-28T13:00:00.000Z",
      value: { num: -40, bool: null, str: null },
      lastDifferentAt: "2026-08-24T13:00:00.000Z",
      lastDifferentValue: { num: 76.1, bool: null, str: null },
      runIsWholeHistory: false,
      lookbackExhausted: false,
    },
  };
  const data = health({
    totals: { pointsFlat: 1 },
    plausibility: {
      checked: 17,
      moving: 16,
      tooFewReadings: 0,
      notChecked: { ...emptyNotChecked(), no_role: 9, setpoint: 2, state: 2 },
      flat: [stuck],
    },
  });

  it("is judged failed by the same check", () => {
    expect(evaluateChecks(data)).toEqual({ completenessOk: true, vanishedOk: true, stuckOk: false });
  });

  it("renders the card with its finding sentences, the point by name, and the unit as a symbol", () => {
    const cards = render(FailedChecks, data);
    expect(cards).toContain('aria-label="Values that have stopped changing"');
    expect(cards).toContain("Values that have stopped changing");
    expect(cards).toContain("1 of 17 checked points");
    expect(cards).toContain("This looks wrong and is not confirmed: go and look at the sensor.");
    expect(cards).toContain("points_RoomT");
    expect(cards).toContain("flat 35.0 days at -40.00 °F");
    expect(cards).toContain("last different 76.10 °F at");
    expect(cards).toContain("7,550 identical readings");
    expect(cards).toContain("threshold 6.0 h for temperature");
    expect(cards).toContain("Not judged: 9 with no role, 2 setpoints, 2 status or command points.");
    expect(cards).toContain("Flat for at least");
    expect(cards).not.toContain("fahrenheit");
    // Amber, never red: a flag is "go and look".
    expect(cards).toContain("--phb-orange");
    expect(cards).not.toContain("--phb-maroon");
  });

  it("keeps the other two checks on the line, and not this one", () => {
    const line = render(PassedChecks, data);
    expect(line).toContain("station counts match · no vanished points");
    expect(line).not.toContain("values still changing");
  });

  it("is not passed by a filtered zero when flagged values sit outside the filter", () => {
    const filtered = health({
      scope: { filtered: true, label: "Liberty Center" },
      unfiltered: { activePoints: 40, pointsAtRisk: 0, pointsNoLongerReported: 0, pointsFlat: 2 },
    });
    expect(evaluateChecks(filtered).stuckOk).toBe(false);
    const cards = render(FailedChecks, filtered, " in Liberty Center");
    expect(cards).toContain("Values that have stopped changing in Liberty Center");
    expect(cards).toContain("2 more outside Liberty Center");
    expect(render(PassedChecks, filtered, " in Liberty Center")).not.toContain("values still changing");
  });

  it("a point with no role is 'not checked' in the fixture helper the Points-list tests use", () => {
    expect(notCheckedPlausibility("no_role")).toMatchObject({ state: "not_checked", notCheckedReason: "no_role" });
  });
});

describe("when all three checks fail there is no line at all", () => {
  it("renders three cards and nothing quiet", () => {
    const data = health({
      totals: {
        pointsNoLongerReported: 1,
        pointsFlat: 1,
        completenessCounts: completeness({ complete: 24, incomplete: 1 }),
      },
      points: [shortPoint],
      vanished: [
        { pointId: "7", pointName: "Occupied", siteName: "PHBoffice", stationName: "PHBoffice", lastReadingAt: null },
      ],
      plausibility: {
        checked: 17,
        moving: 16,
        tooFewReadings: 0,
        notChecked: emptyNotChecked(),
        flat: [
          {
            pointId: "9",
            pointName: "points_RoomT",
            siteName: "PHB Spring Grove",
            stationName: "SpringGroveLabComputer",
            unit: "fahrenheit",
            visible: true,
            plausibility: {
              state: "flat",
              notCheckedReason: null,
              measurement: "temperature",
              thresholdHours: 6,
              trendKind: "interval",
              readings: 7550,
              flatHours: 840,
              flatSince: "2026-08-24T13:05:00.000Z",
              flatUntil: "2026-09-28T13:00:00.000Z",
              value: { num: -40, bool: null, str: null },
              lastDifferentAt: null,
              lastDifferentValue: null,
              runIsWholeHistory: true,
              lookbackExhausted: false,
            },
          },
        ],
      },
    });
    const cards = render(FailedChecks, data);
    expect(cards).toContain("Station count against ours");
    expect(cards).toContain("No longer reported by the station");
    expect(cards).toContain("never received");
    expect(cards).toContain("Values that have stopped changing");
    expect(render(PassedChecks, data)).toBe("");
  });
});

// ------------------------------------------------------------ the Home tile

describe("the Home tile leads with the newest reading's age, and is marked once it is stale", () => {
  const html = (minutes: number | null) =>
    renderToStaticMarkup(createElement(FigureBlock, { figure: basFreshnessFigure(minutes) }));

  it("fresh: the headline is the age, the small line names it, and there is no mark", () => {
    const figure = basFreshnessFigure(2);
    expect(figure).toEqual({ state: "ok", value: "2 min", status: "since the newest reading" });

    expect(html(2)).toContain(">2 min<");
    expect(html(2)).toContain("since the newest reading");
    expect(html(2)).not.toContain("home-figure-alarm");
    expect(html(2)).not.toContain("--phb-maroon");
  });

  it("stale: the same age, boxed in maroon", () => {
    const figure = basFreshnessFigure(190);
    expect(figure).toEqual({
      state: "ok",
      value: "3 h 10 min",
      status: "since the newest reading",
      alarm: true,
    });

    expect(html(190)).toContain('data-testid="home-figure-alarm"');
    expect(html(190)).toContain(">3 h 10 min<");
    expect(html(190)).toContain("background:var(--phb-maroon)");
    expect(html(190)).toContain("since the newest reading");
    // Thirteen days reads as thirteen days, in the mark.
    expect(html(13 * 24 * 60)).toContain(">13.0 days<");
    expect(html(13 * 24 * 60)).toContain('data-testid="home-figure-alarm"');
  });

  it("is marked past 60 minutes and not before - the collector-silent alert's own number", () => {
    expect(NEWEST_READING_STALE_AFTER_MINUTES).toBe(60);
    expect(NEWEST_READING_STALE_AFTER_MINUTES).toBe(COLLECTOR_SILENT_AFTER_MINUTES);

    const marked = (minutes: number | null) => {
      const figure = basFreshnessFigure(minutes);
      return figure.state === "ok" && figure.alarm === true;
    };
    for (const minutes of [0, 0.5, 15, 59, 59.9, 60]) {
      expect(marked(minutes), `${minutes} min`).toBe(false);
      expect(newestReadingIsStale(minutes), `${minutes} min`).toBe(false);
    }
    for (const minutes of [60.1, 61, 120, 2880, 20_000]) {
      expect(marked(minutes), `${minutes} min`).toBe(true);
      expect(newestReadingIsStale(minutes), `${minutes} min`).toBe(true);
    }
  });

  it("says nothing about risk, headroom or 'not full yet' at any age - those belong to Collection Health", () => {
    for (const minutes of [null, 0, 2, 59, 61, 190, 20_000]) {
      const figure = basFreshnessFigure(minutes);
      const text = `${figure.state === "unavailable" ? "" : figure.value} ${figure.status}`;
      expect(text).not.toMatch(/risk/i);
      expect(text).not.toMatch(/headroom/i);
      expect(text).not.toMatch(/not full/i);
      expect(html(minutes)).not.toMatch(/at risk/i);
    }
  });

  it("says 'No readings yet' for a database with none, never an age of zero, and never the mark", () => {
    const figure = basFreshnessFigure(null);
    expect(figure).toEqual({
      state: "none",
      value: "No readings yet",
      status: "Nothing has been collected so far",
    });
    expect(newestReadingIsStale(null)).toBe(false);
    expect(html(null)).not.toContain("home-figure-alarm");
  });
});

// ---------------------------------------------------- the prose that went

const SCREENS = [
  "app/(modules)/bas/collection-health.tsx",
  "app/(modules)/bas/point-explorer.tsx",
  "app/(modules)/bas/settings-view.tsx",
  "app/(modules)/bas/analyze.tsx",
  "app/(modules)/bas/health-client.ts",
  "app/(modules)/bas/analyze-client.ts",
] as const;

const source = async (file: string) =>
  (await readFile(path.join(process.cwd(), file), "utf8"))
    // Strip comments: the reasoning may quote the old sentence, the JSX may not.
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("the meta-commentary is gone from every BAS screen", () => {
  const GONE = [
    "refreshes every minute",
    "A backlog, not a fault",
    "Dashed outlines are",
    "Not limited to the window",
    "would make the chart unusable",
    "Read-only. The question becomes",
    "end to end",
    "Unticking Shown hides a point from Point Explorer",
    "Roles and\n        equipment are edited in a later phase",
    "not a healthy zero",
    "running it read-only, then",
    "no unit recorded for this point",
    "values in ${unit}",
  ];

  for (const file of SCREENS) {
    it(`${file} explains no feature, no design and none of its own drawing`, async () => {
      const text = await source(file);
      for (const sentence of GONE) {
        expect(text, sentence).not.toContain(sentence);
      }
    });
  }
});

describe("the sentences that stop a number being misread stayed", () => {
  it("says what a gap is in each gap table's heading, and no longer in a line under it (2026-12-07)", async () => {
    // The line was kept on 2026-09-30 as one that stops a number being
    // misread. It was removed by decision on 2026-12-07 with every other
    // sentence that sits under a heading and is the same for every record;
    // the heading itself still says a gap is a period WE did not collect.
    const health = await source("app/(modules)/bas/collection-health.tsx");
    const explorer = await source("app/(modules)/bas/point-explorer.tsx");
    const line = "A gap means we were not watching, not that equipment was off.";
    expect(health).not.toContain(line);
    expect(explorer).not.toContain(line);
    expect(health).toContain("Recorded data gaps — periods we did not collect");
    expect(explorer).toContain("Known data gaps — periods we did not collect");
  });

  it("keeps the findings about the building", async () => {
    const client = await source("app/(modules)/bas/health-client.ts");
    expect(client).toContain("Reads as a stuck sensor, not a stable room");
    expect(client).toContain("against a ${horizon} roll horizon");
    expect(client).toContain("a sensor fault, not a missing row");
    expect(client).toContain("not because the equipment was off");
  });

  it("the Analyze answer's three meta lines are gone, by decision on 2026-10-12", async () => {
    // The rows-are-right caveat used to be the one sentence this file kept
    // on an Analyze answer. It was removed with the interpretation line and
    // the retry note: the answer is followed directly by the evidence panel.
    const analyze = await source("app/(modules)/bas/analyze.tsx");
    expect(analyze).not.toMatch(/where\s+they disagree, (the|those) rows are right/);
    expect(analyze).not.toContain("How the question was read");
    expect(analyze).not.toContain("a second was requested");
  });
});

// ---------------------------------------------------------- every table scrolls

describe("every table in the module scrolls, using the one pattern", () => {
  const BOX = /className="[^"]*\bmax-h-72 overflow-auto\b[^"]*"/g;
  const STICKY = /<thead className="sticky top-0 z-10 bg-\[var\(--surface\)\][^"]*"/g;

  it.each([
    ["app/(modules)/bas/collection-health.tsx", 4],
    ["app/(modules)/bas/point-explorer.tsx", 1],
    // The Points list and the equipment panel (B8.5) live in their own file.
    ["app/(modules)/bas/settings-points.tsx", 2],
    ["app/(modules)/bas/analyze.tsx", 1],
  ])("%s: each <table> sits in a capped box with a sticky header (%i)", async (file, tables) => {
    const text = await source(file);
    expect((text.match(/<table/g) ?? []).length).toBe(tables);
    expect((text.match(BOX) ?? []).length).toBe(tables);
    expect((text.match(STICKY) ?? []).length).toBe(tables);
    // No second pattern: no other max-height on a table box.
    expect(text).not.toMatch(/max-h-(?!72 overflow-auto)\d+ overflow-auto/);
  });

  it("puts the row count beside every scrolling table's heading", async () => {
    const health = await source("app/(modules)/bas/collection-health.tsx");
    expect(health).toContain("count={points.length}");
    expect(health).toContain("count={runs.length}");
    expect(health).toContain("count={gaps.length}");
    const explorer = await source("app/(modules)/bas/point-explorer.tsx");
    expect(explorer).toContain("count={gaps.length}");
    const analyze = await source("app/(modules)/bas/analyze.tsx");
    expect(analyze).toContain("Rows the database returned (${table.rowCount})");
  });
});

describe("the collector-silence banner is quiet while passes complete, loud when they stop (2026-11-19)", () => {
  // From 6 to 19 November every pass died partway through; the points ahead of
  // the failing one kept writing, so every tile on the screen stayed calm. The
  // banner reads only whether a pass COMPLETED, which a dying pass cannot fake.
  const pass = (over: Partial<CollectionHealth["collectorPass"]>): CollectionHealth["collectorPass"] => ({
    ...health().collectorPass,
    ...over,
  });
  const banner = (p: CollectionHealth["collectorPass"]) =>
    renderToStaticMarkup(createElement(CollectorSilenceBanner, { pass: p }));

  it("renders nothing while the newest completed pass is recent", () => {
    expect(banner(health().collectorPass)).toBe("");
    // Exactly two polls is still not silence; the line is "older than".
    expect(banner(pass({ minutesSinceCompleted: COLLECTOR_SILENCE_MINUTES }))).toBe("");
  });

  it("says when the last completed pass was, as an alert, once it is older than two polls", () => {
    const html = banner(pass({ lastCompletedAt: "2026-11-06T14:15:00.000Z", minutesSinceCompleted: 31 }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("The collector has not reported a completed pass since");
    expect(html).toContain("31 min ago");
    expect(html).toContain(`every ${COLLECTOR_POLL_INTERVAL_MINUTES} minutes`);
  });

  it("reads thirteen days the way the outage lasted", () => {
    const html = banner(pass({ lastCompletedAt: "2026-11-06T14:15:00.000Z", minutesSinceCompleted: 13 * 24 * 60 }));
    expect(html).toContain("13.0 days ago");
  });

  it("says so when there has never been a completed pass", () => {
    expect(banner(pass({ lastCompletedAt: null, minutesSinceCompleted: null }))).toContain(
      "The collector has never reported a completed pass",
    );
  });

  it("says nothing when there is nothing to collect", () => {
    expect(banner(pass({ lastCompletedAt: null, minutesSinceCompleted: null, collectableStations: 0 }))).toBe("");
  });

  it("is two polls of the collector's cadence, from the one constant", () => {
    expect(COLLECTOR_SILENCE_MINUTES).toBe(COLLECTOR_POLL_INTERVAL_MINUTES * 2);
    expect(COLLECTOR_POLL_INTERVAL_MINUTES).toBe(15);
  });

  it("sits above the filtered-view warning and every tile, and is never given the filter", async () => {
    const text = await source("app/(modules)/bas/collection-health.tsx");
    const at = text.indexOf("<CollectorSilenceBanner pass={health.collectorPass} />");
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(text.indexOf("{hiddenRisk !== null && ("));
    expect(at).toBeLessThan(text.indexOf("<HeroTile"));
    // The cadence badge reads the same constant rather than a second "15".
    expect(text).not.toContain('badge="every 15 min"');
  });
});
