import { describe, expect, it } from "vitest";
import {
  describeHiddenFromTable,
  describeVanished,
  splitHiddenPoints,
  vanishedTone,
} from "@/app/(modules)/bas/health-client";
import { describeHiddenRisk } from "@/lib/modules/bas/types";
import {
  AT_RISK_ROLL_RISKS,
  type Completeness,
  type PointHorizon,
  type RollRisk,
  type RunGap,
} from "@/lib/modules/bas/types";
import {
  COMPLETENESS_EXPLANATION,
  COMPLETENESS_LABEL,
  DEFAULT_WINDOW_DAYS,
  RISK_EXPLANATION,
  RISK_LABEL,
  describeHorizon,
  WINDOW_PRESETS,
  atRiskTone,
  atRiskShape,
  completenessBreakdown,
  completenessTileTone,
  completenessTone,
  describeCompleteness,
  describeShortfall,
  describeAtRisk,
  describeHistoryUnknown,
  basRiskTone,
  describeEmptyRuns,
  describeRunGap,
  describeScope,
  formatCount,
  formatDurationAgainstHorizon,
  formatHours,
  formatMinutes,
  formatTimestamp,
  riskBreakdown,
  runGapTone,
  stalenessTone,
  unclassifiedTone,
  windowLabel,
} from "@/app/(modules)/bas/health-client";

/**
 * The rules that decide what colour a number is, and what a number reads as.
 *
 * These are pure functions in their own module precisely so this file can exist:
 * the suite runs in a `node` environment with no DOM, and the one thing about
 * this screen that MUST be proved rather than eyeballed is that an unknown never
 * renders green.
 */

const EVERY_RISK: RollRisk[] = [
  "ok",
  "at_risk",
  "data_lost",
  "short_horizon",
  "buffer_not_full",
  "roll_horizon_unknown",
  "never_collected",
  "stopped_at_station",
  "empty_at_station",
];

describe("unknown is never rendered as safe", () => {
  it("gives roll_horizon_unknown the muted tone, never the ok tone", () => {
    // The single assertion this screen exists to protect. docs/08: "Unknown is
    // not the same as safe and must never render green." Since 2026-11-20 it
    // is not a measured risk either - muted, beside the at-risk figure - and
    // still never green.
    expect(basRiskTone("roll_horizon_unknown")).not.toBe("ok");
    expect(basRiskTone("roll_horizon_unknown")).toBe("neutral");
  });

  it("gives a horizon shorter than four polls the worst tone", () => {
    expect(basRiskTone("short_horizon")).toBe("bad");
    expect(RISK_EXPLANATION.short_horizon).toMatch(/four collector polls/);
  });

  it("gives the ok tone to exactly one risk state", () => {
    const green = EVERY_RISK.filter((risk) => basRiskTone(risk) === "ok");

    expect(green).toEqual(["ok"]);
  });

  it("treats never_collected as unhealthy too", () => {
    expect(basRiskTone("never_collected")).not.toBe("ok");
  });

  it("reserves the worst tone for data that is already gone", () => {
    expect(basRiskTone("data_lost")).toBe("bad");
  });

  it("labels every risk state, so none renders as a raw column value", () => {
    for (const risk of EVERY_RISK) {
      expect(RISK_LABEL[risk]).toBeTruthy();
      expect(RISK_LABEL[risk]).not.toBe(risk);
    }
  });
});

/** A full risk-count record with only the named states set. */
const atRisk = (partial: Partial<Record<RollRisk, number>>): Record<RollRisk, number> => ({
  ok: 0,
  at_risk: 0,
  data_lost: 0,
  buffer_not_full: 0,
  roll_horizon_unknown: 0,
  short_horizon: 0,
  never_collected: 0,
  stopped_at_station: 0,
  empty_at_station: 0,
  ...partial,
});

/**
 * A buffer below capacity is not a risk (2026-09-18).
 *
 * The live database held six office points at 300-odd of 500 records - a
 * change-of-value buffer that had never filled and had overwritten nothing -
 * and every one of them was counted at risk and told to fill in a collection
 * interval that does not exist. "We have not measured the horizon" and "we may
 * be losing data" are different statements, and this block is where the
 * screen is held to the difference.
 */
describe("a buffer below capacity is not a risk", () => {
  it("is neither the ok tone nor the warning tone", () => {
    // Not green: green means "collected inside half a known horizon" and this
    // point has no horizon. Not amber: there is nothing to act on.
    expect(basRiskTone("buffer_not_full")).toBe("neutral");
    expect(basRiskTone("buffer_not_full")).not.toBe("ok");
    expect(basRiskTone("buffer_not_full")).not.toBe("warn");
    expect(basRiskTone("buffer_not_full")).not.toBe("bad");
  });

  it("is labelled as its own state, distinct from unknown", () => {
    expect(RISK_LABEL.buffer_not_full).toBe("Not full yet");
    expect(RISK_LABEL.buffer_not_full).not.toBe(RISK_LABEL.roll_horizon_unknown);
  });

  it("is not in the at-risk set, so six such points read as none at risk", () => {
    expect(AT_RISK_ROLL_RISKS).not.toContain("buffer_not_full");
    const counts = atRisk({ ok: 2, buffer_not_full: 6 });
    expect(atRiskShape(counts)).toBe("none");
    expect(atRiskTone(counts)).toBe("ok");
    expect(describeAtRisk(counts)).toBe("None at risk");
    expect(riskBreakdown(counts)).toEqual([]);
  });

  it("does not dilute a real risk when it sits beside one", () => {
    const counts = atRisk({ data_lost: 1, buffer_not_full: 6 });
    expect(atRiskShape(counts)).toBe("losing");
    expect(describeAtRisk(counts)).toBe("1 point losing data");
  });

  it("never sends the reader to Workbench or to an interval field", () => {
    // There is nothing to fill in. An instruction that cannot be followed
    // teaches people to ignore the warning, which is how a real one is missed.
    expect(RISK_EXPLANATION.buffer_not_full).not.toMatch(/interval/i);
    expect(RISK_EXPLANATION.buffer_not_full).not.toMatch(/Workbench/i);
    expect(RISK_EXPLANATION.buffer_not_full).toMatch(/nothing has been overwritten/i);
  });
});

/**
 * The three distinct states of the roll-horizon cell, in words. Shared by the
 * Collection Health table and the Settings Points list.
 */
describe("describeHorizon names three distinct states", () => {
  const horizon = (over: Partial<PointHorizon>): PointHorizon => ({
    state: "configured",
    hours: 125,
    currentHours: null,
    stationCount: 500,
    capacitySource: "entered",
    intervalS: null,
    intervalSource: null,
    capacity: 500,
    ...over,
  });
  const allWords = (h: PointHorizon) => {
    const w = describeHorizon(h);
    return `${w.label} ${w.detail ?? ""} ${w.title}`;
  };

  it("says how full a not-full buffer is, and nothing about filling anything in", () => {
    const words = describeHorizon(
      horizon({ state: "not_full", hours: null, stationCount: 320, capacity: 500 }),
    );

    expect(words.label).toBe("Not full yet");
    expect(words.detail).toBe("320 of 500");
    expect(words.tone).toBe("neutral");
    // THE ASSERTION THIS FILE ADDS: no code path suggests an interval for a
    // point whose buffer has never filled. The eight office points in this
    // state are change-of-value trends, and a change-of-value trend has none.
    const text = allWords(horizon({ state: "not_full", hours: null, stationCount: 320, capacity: 500 }));
    expect(text).not.toMatch(/interval/i);
    expect(text).not.toMatch(/Workbench/i);
    expect(text).not.toMatch(/unknown/i);
  });

  it("guards a measured point on the SHORTEST span and shows today's beside it", () => {
    // Unit_Status_Mode: two hours on 2026-09-17, ten hours on the 18th.
    const words = describeHorizon(
      horizon({ state: "measured", hours: 2, currentHours: 36_470 / 3600 }),
    );

    expect(words.label).toBe("2.0 h");
    expect(words.detail).toBe("shortest seen · now 10.1 h");
    expect(words.title).toMatch(/shortest/i);
    expect(words.title).toMatch(/two-hour point/);
    expect(allWords(horizon({ state: "measured", hours: 2, currentHours: 10.13 }))).not.toMatch(
      /Workbench/i,
    );
  });

  it("does not repeat the number when today's span is the shortest", () => {
    const words = describeHorizon(horizon({ state: "measured", hours: 2, currentHours: 2 }));
    expect(words.label).toBe("2.0 h");
    expect(words.detail).toBe("shortest seen");
  });

  it("holds the shortest when the buffer is not full today", () => {
    const words = describeHorizon(horizon({ state: "measured", hours: 2, currentHours: null, stationCount: 480 }));
    expect(words.label).toBe("2.0 h");
    expect(words.detail).toBe("shortest seen · not full now");
  });

  it("renders a configured horizon as the number, and says where it came from", () => {
    const words = describeHorizon(horizon({ state: "configured", hours: 125 }));
    expect(words.label).toBe("5.2 days");
    expect(words.detail).toBeNull();
    expect(words.title).toMatch(/Workbench/);
  });

  it("is muted for unknown, names what is missing, and asks for an interval ONLY for an interval trend", () => {
    // Since 2026-11-20 a point with no capacity entered is judged against the
    // station's assumed one, so unknown means all three are missing: no full
    // buffer seen, no interval entered or measured, no count from the station.
    const unknown = describeHorizon(horizon({ state: "unknown", hours: null, capacity: 500, capacitySource: "assumed", stationCount: null }));
    expect(unknown.label).toBe("Unknown");
    expect(unknown.tone).toBe("neutral");
    expect(unknown.tone).not.toBe("ok");
    expect(unknown.title).toMatch(/no record count/);
    expect(unknown.title).toMatch(/capacity/);
    expect(unknown.title).toMatch(/its interval if it is an interval trend/);
    expect(unknown.title).toMatch(/change-of-value trend has none/);
  });

  it("labels an estimate as one, with each half named for where it came from", () => {
    const words = describeHorizon(
      horizon({ state: "estimated", hours: 250, capacity: 500, capacitySource: "assumed", intervalS: 1800, intervalSource: "measured" }),
    );
    expect(words.label).toBe("≈ 10.4 days");
    expect(words.detail).toBe("assumed 500 records × measured 30 min");
    expect(words.tone).toBe("neutral");
    // An entered capacity with a measured interval says only the interval was measured.
    expect(
      describeHorizon(horizon({ state: "estimated", hours: 100 / 60, capacity: 100, capacitySource: "entered", intervalS: 60, intervalSource: "measured" })).detail,
    ).toBe("100 records × measured 1 min");
  });

  it("says when a full buffer or a not-full one was judged against an assumed capacity", () => {
    expect(describeHorizon(horizon({ state: "measured", hours: 250, currentHours: 250, capacitySource: "assumed" })).detail).toBe(
      "shortest seen · full by an assumed capacity",
    );
    expect(
      describeHorizon(horizon({ state: "not_full", hours: null, stationCount: 320, capacity: 500, capacitySource: "assumed" })).detail,
    ).toBe("320 of 500 (assumed)");
  });
});

/**
 * The completeness check, surfaced (2026-09-17). It spent a day writing
 * verdicts nothing read. These are the rules that decide how a verdict looks,
 * and the one that must be proved rather than eyeballed is that an incomplete
 * point is red and an unchecked one is never green.
 */
describe("completeness is surfaced, and unknown is never safe", () => {
  const EVERY: Completeness[] = ["complete", "incomplete", "backfilling", "unknown"];

  it("makes incomplete red: the station holds records we do not", () => {
    expect(completenessTone("incomplete")).toBe("bad");
  });

  it("makes backfilling amber: a backlog that resolves itself, like § 43", () => {
    expect(completenessTone("backfilling")).toBe("warn");
  });

  it("makes unknown amber, never green", () => {
    expect(completenessTone("unknown")).toBe("warn");
  });

  it("gives the ok tone to exactly one state", () => {
    expect(EVERY.filter((c) => completenessTone(c) === "ok")).toEqual(["complete"]);
  });

  it("labels and explains every state, so none renders as a raw column value", () => {
    for (const c of EVERY) {
      expect(COMPLETENESS_LABEL[c].length).toBeGreaterThan(0);
      expect(COMPLETENESS_EXPLANATION[c].length).toBeGreaterThan(20);
    }
    // The unknown label must not read as a verdict.
    expect(COMPLETENESS_LABEL.unknown.toLowerCase()).not.toContain("complete");
  });

  const counts = (over: Partial<Record<Completeness, number>>): Record<Completeness, number> => ({
    complete: 0, incomplete: 0, backfilling: 0, unknown: 0, ...over,
  });

  it("colours the card red from one incomplete point, whatever else is there", () => {
    expect(completenessTileTone(counts({ complete: 25, incomplete: 1 }))).toBe("bad");
    expect(completenessTileTone(counts({ incomplete: 1, backfilling: 3 }))).toBe("bad");
  });

  it("colours the card amber when the only shortfalls resolve themselves or are unknowable", () => {
    expect(completenessTileTone(counts({ complete: 25, backfilling: 1 }))).toBe("warn");
    expect(completenessTileTone(counts({ complete: 25, unknown: 1 }))).toBe("warn");
  });

  it("is green only when every point was checked and agrees", () => {
    expect(completenessTileTone(counts({ complete: 26 }))).toBe("ok");
    expect(completenessTileTone(counts({}))).toBe("ok");
  });

  it("says which problem, with the count, worst first", () => {
    expect(describeCompleteness(counts({ incomplete: 2, backfilling: 1 }))).toBe(
      "2 points short of what the station holds",
    );
    expect(describeCompleteness(counts({ incomplete: 1 }))).toBe(
      "1 point short of what the station holds",
    );
    expect(describeCompleteness(counts({ backfilling: 3 }))).toBe("3 points still backfilling");
    expect(describeCompleteness(counts({ unknown: 2 }))).toBe(
      "2 points not yet checked against the station",
    );
    expect(describeCompleteness(counts({ complete: 26 }))).toBe(
      "Every point matches the station's own count",
    );
  });

  it("breaks the count down worst first and never lists complete", () => {
    expect(
      completenessBreakdown(counts({ complete: 20, unknown: 2, incomplete: 1, backfilling: 3 })),
    ).toEqual([
      { completeness: "incomplete", count: 1 },
      { completeness: "backfilling", count: 3 },
      { completeness: "unknown", count: 2 },
    ]);
  });

  it("states a shortfall as the two numbers it is made of", () => {
    expect(describeShortfall({ stationCount: 500, heldCount: 430 })).toBe(
      "500 on the station, 430 here",
    );
    expect(describeShortfall({ stationCount: 2500, heldCount: 1000 })).toBe(
      "2,500 on the station, 1,000 here",
    );
    expect(describeShortfall({ stationCount: null, heldCount: null })).toBe(
      "station count unknown",
    );
  });
});

describe("the tile thresholds mirror the Grafana panels", () => {
  it("makes unclassified points amber from one, and green only at zero", () => {
    // Amber by design, per docs/08 - a backlog item, not an error. Green at
    // zero, because zero really is the finished state.
    expect(unclassifiedTone(0)).toBe("ok");
    expect(unclassifiedTone(1)).toBe("warn");
    expect(unclassifiedTone(300)).toBe("warn");
  });

  /**
   * REPLACED DELIBERATELY. The previous assertion was:
   *
   *     expect(atRiskTone(0)).toBe("ok");
   *     expect(atRiskTone(1)).toBe("bad");
   *
   * "red from one" mirrored the Grafana panel, and the panel is wrong about
   * this: it treats "capacity has not been filled in from Workbench" and "the
   * station has destroyed records nobody collected" as the same severity. The
   * first is a gap in what we know, the second is permanent loss, and they call
   * for different actions.
   *
   * This is a change to what the screen claims, not a fix to a broken
   * implementation - the old behaviour matched its old test exactly. It is a
   * stronger assertion than the one it replaces: it pins the invariant the old
   * one only implied, that the tile is never `ok` above zero, AND it pins the
   * distinction the old one could not express.
   */
  it("never renders any at-risk total as ok, whatever it is made of", () => {
    // The rule the whole screen exists for. Unknown is not safe, and amber is
    // its floor rather than its ceiling.
    for (const shape of [
      atRisk({ roll_horizon_unknown: 1 }),
      atRisk({ at_risk: 1 }),
      atRisk({ never_collected: 1 }),
      atRisk({ data_lost: 1 }),
      atRisk({ roll_horizon_unknown: 400 }),
    ]) {
      expect(atRiskTone(shape)).not.toBe("ok");
    }
  });

  it("is ok only at zero", () => {
    expect(atRiskTone(atRisk({}))).toBe("ok");
  });

  it("reserves the worst tone for a total that includes real loss", () => {
    expect(atRiskTone(atRisk({ data_lost: 1 }))).toBe("bad");
    // One lost point among many unknowns is still loss.
    expect(atRiskTone(atRisk({ data_lost: 1, roll_horizon_unknown: 40 }))).toBe("bad");
  });

  it("warns rather than alarms when nothing is lost yet", () => {
    expect(atRiskTone(atRisk({ at_risk: 2, never_collected: 1 }))).toBe("warn");
  });

  it("is red for a horizon shorter than four polls, as for a loss", () => {
    expect(atRiskTone(atRisk({ short_horizon: 2 }))).toBe("bad");
    expect(atRiskShape(atRisk({ short_horizon: 2, at_risk: 1 }))).toBe("losing");
  });

  it("is muted, never green, with nothing at risk and history sizes unknown", () => {
    // Not a measured risk, so not amber or red; not safe, so not green.
    expect(atRiskTone(atRisk({ ok: 3, roll_horizon_unknown: 334 }))).toBe("neutral");
    expect(atRiskShape(atRisk({ roll_horizon_unknown: 334 }))).toBe("none");
  });

  it("classifies the shape behind the count", () => {
    expect(atRiskShape(atRisk({}))).toBe("none");
    expect(atRiskShape(atRisk({ at_risk: 3 }))).toBe("behind");
    expect(atRiskShape(atRisk({ data_lost: 1 }))).toBe("losing");
  });
});

describe("the tile says which problem it has, not just how many", () => {
  /**
   * The count alone is the least useful part of the answer. "3 points, capacity
   * unknown" and "3 points losing data" are different sentences about the same
   * number, and somebody glancing at the screen should not have to decode a
   * stripe or a hue to tell them apart.
   */
  it("says at risk of data loss when nothing is lost yet", () => {
    expect(describeAtRisk(atRisk({ at_risk: 3 }))).toBe("3 points at risk of data loss");
    expect(describeAtRisk(atRisk({ short_horizon: 3 }))).toBe("3 points at risk of data loss");
  });

  it("does not count an unknown history size, and says it on a line of its own", () => {
    expect(describeAtRisk(atRisk({ roll_horizon_unknown: 334 }))).toBe("None at risk");
    expect(describeHistoryUnknown(334)).toBe("334 points: history size unknown");
    expect(describeHistoryUnknown(1)).toBe("1 point: history size unknown");
    expect(describeHistoryUnknown(0)).toBeNull();
  });

  it("names loss when data is gone", () => {
    expect(describeAtRisk(atRisk({ data_lost: 3 }))).toBe("3 points losing data");
  });

  it("says how many of the total are actually losing, when it is mixed", () => {
    // "1 of 4 points losing data" is more use than either "4 at risk" or
    // "1 losing" on its own.
    expect(describeAtRisk(atRisk({ data_lost: 1, at_risk: 3 }))).toBe(
      "1 of 4 points losing data",
    );
  });

  it("uses the singular for one point", () => {
    expect(describeAtRisk(atRisk({ data_lost: 1 }))).toBe("1 point losing data");
    expect(describeAtRisk(atRisk({ at_risk: 1 }))).toBe("1 point at risk of data loss");
  });

  it("says nothing alarming at zero", () => {
    expect(describeAtRisk(atRisk({}))).toBe("None at risk");
  });

  it("never describes a non-zero total as none", () => {
    expect(describeAtRisk(atRisk({ at_risk: 1 }))).not.toContain("None");
  });

  it("walks the staleness boundaries at 30 and 60 minutes", () => {
    // Grafana steps: green null, orange 30, red 60. Steps are inclusive upward.
    expect(stalenessTone(0)).toBe("ok");
    expect(stalenessTone(29.9)).toBe("ok");
    expect(stalenessTone(30)).toBe("warn");
    expect(stalenessTone(59.9)).toBe("warn");
    expect(stalenessTone(60)).toBe("bad");
    expect(stalenessTone(3_840)).toBe("bad");
  });

  it("does not render 'no readings at all' as a healthy zero", () => {
    // The empty-database form of the unknown-is-not-safe bug. Zero minutes ago
    // is the best possible answer; never having collected anything is close to
    // the worst. They must not be the same colour.
    expect(stalenessTone(null)).toBe("neutral");
    expect(stalenessTone(null)).not.toBe(stalenessTone(0));
  });
});

describe("the risk breakdown says which states make up the total", () => {
  const counts = (partial: Partial<Record<RollRisk, number>>) => ({
    ok: 0,
    at_risk: 0,
    data_lost: 0,
    buffer_not_full: 0,
    roll_horizon_unknown: 0,
    short_horizon: 0,
    never_collected: 0,
    stopped_at_station: 0,
    empty_at_station: 0,
    ...partial,
  });

  it("drops zeroes and orders worst first", () => {
    const breakdown = riskBreakdown(
      counts({ never_collected: 1, data_lost: 2, short_horizon: 4, roll_horizon_unknown: 3 }),
    );

    // The unknown three are not in the breakdown: they are not in the total.
    expect(breakdown).toEqual([
      { risk: "data_lost", count: 2 },
      { risk: "short_horizon", count: 4 },
      { risk: "never_collected", count: 1 },
    ]);
  });

  it("never lists ok, however many there are", () => {
    expect(riskBreakdown(counts({ ok: 99 }))).toEqual([]);
  });

  it("covers every state the at-risk tile counts", () => {
    // If a sixth risk state is added to the view and the tile starts counting
    // it, the breakdown has to be able to name it - otherwise the total says 4
    // and the list says 3.
    const all = counts({
      at_risk: 1,
      data_lost: 1,
      short_horizon: 1,
      roll_horizon_unknown: 1,
      never_collected: 1,
      stopped_at_station: 0,
      empty_at_station: 0,
    });

    expect(riskBreakdown(all).map((entry) => entry.risk).sort()).toEqual(
      [...AT_RISK_ROLL_RISKS].sort(),
    );
  });
});

describe("the collector silence is described by its consequence", () => {
  const gap = (overrides: Partial<RunGap> = {}): RunGap => ({
    fromAt: "2026-08-21T20:05:45.000Z",
    toAt: "2026-08-24T12:20:46.000Z",
    hours: 64.25,
    rollHorizonHours: 41.666,
    exceedsRollHorizon: true,
    ...overrides,
  });

  /**
   * The assertion on the phrase "gone permanently" was REMOVED DELIBERATELY.
   *
   * The sentence used to end "...and they are gone permanently", which is what
   * the whole screen is for - the reader already knows it by the time they are
   * reading a collector-silence panel. What they cannot see is the comparison:
   * 64.3 h of silence against a 41.7 h horizon. That is now the whole sentence,
   * and the consequence is carried by the maroon tone and the gaps table.
   *
   * Nothing about the MEANING moved. The tone assertion below is unchanged, and
   * the both-units rule it existed to protect is asserted more tightly than
   * before.
   */
  it("compares the silence against the horizon, in both units", () => {
    // The dev database's real state: the laptop was closed over the weekend,
    // 21 Aug 16:05 to 24 Aug 08:20, against a 41.7-hour horizon.
    const sentence = describeRunGap(gap());

    // Both units, deliberately. "2.7 days against a 41.7 h horizon" makes the
    // reader do the arithmetic the sentence exists to spare them.
    expect(sentence).toContain("64.3 h");
    expect(sentence).toContain("2.7 days");
    expect(sentence).toContain("41.7 h");

    // The severity is the tone's job, and it is unchanged.
    expect(runGapTone(gap())).toBe("bad");
  });

  it("stays one sentence, because it sits under a tile that already alarmed", () => {
    // The cut that prompted this: the panel was three clauses where one carries
    // the finding.
    const sentence = describeRunGap(gap()) ?? "";

    expect(sentence.split(". ").filter((part) => part.trim().length > 0)).toHaveLength(1);
  });

  it("does not raise an alarm for a silence inside the horizon", () => {
    const inside = gap({ hours: 0.5, exceedsRollHorizon: false });

    expect(describeRunGap(inside)).toContain("inside the");
    expect(describeRunGap(inside)).not.toContain("gone permanently");
    expect(runGapTone(inside)).toBe("neutral");
  });

  it("refuses to claim either way when no horizon is known", () => {
    const unknown = gap({
      rollHorizonHours: null,
      exceedsRollHorizon: false,
    });
    const sentence = describeRunGap(unknown);

    expect(sentence).toContain("cannot be determined");
    // It must not read as an all-clear.
    expect(sentence).not.toContain("inside the");
  });

  it("has nothing to say when there are fewer than two runs", () => {
    expect(describeRunGap(null)).toBeNull();
    expect(runGapTone(null)).toBe("neutral");
  });
});

describe("formatting", () => {
  it("reads a duration at every scale this screen sees", () => {
    expect(formatMinutes(0.4)).toBe("under a minute");
    expect(formatMinutes(10)).toBe("10 min");
    expect(formatMinutes(59)).toBe("59 min");
    expect(formatMinutes(60)).toBe("1 h");
    expect(formatMinutes(95)).toBe("1 h 35 min");
    // 64 h 15 m - the real outage. Past two days it reads in days.
    expect(formatMinutes(3_855)).toBe("2.7 days");
  });

  it("renders a missing duration as an em dash rather than zero", () => {
    expect(formatMinutes(null)).toBe("—");
    expect(formatHours(null)).toBe("—");
  });

  it("keeps hours when a duration is compared against a horizon in hours", () => {
    expect(formatDurationAgainstHorizon(6.25)).toBe("6.3 h");
    expect(formatDurationAgainstHorizon(64.25)).toBe("64.3 h (2.7 days)");
  });

  it("renders the measured roll horizon as 41.7 hours", () => {
    // 500 records x 300 s. docs/08: "Measured on the lab station."
    expect(formatHours(150_000 / 3600)).toBe("41.7 h");
  });

  it("separates thousands, so 5,519 is not read as 5519 at a glance", () => {
    expect(formatCount(5_519)).toBe("5,519");
    expect(formatCount(0)).toBe("0");
  });

  it("formats a timestamp in the requested zone and nothing else", () => {
    // Stored UTC, displayed local - the display half of docs/08's
    // "every timestamp is timestamptz, stored UTC".
    const utc = "2026-08-24T12:35:00.009Z";

    expect(formatTimestamp(utc, "en-US", "UTC")).toBe("Aug 24, 12:35");
    expect(formatTimestamp(utc, "en-US", "America/New_York")).toBe(
      "Aug 24, 08:35",
    );
  });

  it("renders a null or unparseable timestamp as an em dash", () => {
    expect(formatTimestamp(null)).toBe("—");
    expect(formatTimestamp("not a date")).toBe("—");
  });
});

describe("the two controls say what they are showing", () => {
  it("offers 24 hours, 7 days and 30 days, defaulting to Grafana's 7", () => {
    expect(WINDOW_PRESETS.map((preset) => preset.days)).toEqual([1, 7, 30]);
    expect(DEFAULT_WINDOW_DAYS).toBe(7);
    expect(
      WINDOW_PRESETS.some((preset) => preset.days === DEFAULT_WINDOW_DAYS),
    ).toBe(true);
  });

  it("never writes '1 days'", () => {
    expect(windowLabel(1)).toBe("24 hours");
    expect(windowLabel(7)).toBe("7 days");
    expect(windowLabel(30)).toBe("30 days");
    // Reachable by hand-editing the URL; the service accepts 1 to 90.
    expect(windowLabel(45)).toBe("45 days");
  });

  it("restates both selections in words", () => {
    // Not decoration. Two controls change what every panel means, and a reader
    // who has lost track of which building is selected cannot tell a real zero
    // from a filtered one.
    expect(describeScope("Spring Grove Lab", 7)).toBe(
      "Spring Grove Lab · run history covers the last 7 days",
    );
    expect(describeScope(null, 1)).toBe(
      "All buildings · run history covers the last 24 hours",
    );
  });
});

describe("an empty run list explains which kind of empty it is", () => {
  it("says so when the collector has never run", () => {
    const sentence = describeEmptyRuns(null, 7, null);

    expect(sentence).toContain("never recorded a run");
    expect(sentence).toContain("this database");
  });

  it("names the building when one is selected", () => {
    expect(describeEmptyRuns(null, 7, "Spring Grove Lab")).toContain(
      "Spring Grove Lab",
    );
  });

  it("points at the run just outside the window rather than falling silent", () => {
    // The failure this exists to prevent: "the collector has never run" and
    // "it last ran four days ago and you are looking at 24 hours" both render
    // as an empty table, and only one of them is fine.
    const sentence = describeEmptyRuns("2026-08-21T20:05:45.000Z", 1, null);

    expect(sentence).toContain("last 24 hours");
    expect(sentence).toContain("outside this window");
    expect(sentence).toContain("widen the range");
    expect(sentence).not.toContain("never");
  });

  it("distinguishes the two, which is the whole point", () => {
    expect(describeEmptyRuns(null, 1, null)).not.toBe(
      describeEmptyRuns("2026-08-21T20:05:45.000Z", 1, null),
    );
  });
});

// ---------------------------------------------------------------------------
// B8.3 - hidden points, and points the station stopped reporting
// ---------------------------------------------------------------------------

describe("hiding a point narrows the table and nothing else", () => {
  const row = (name: string, visible: boolean) => ({ pointName: name, visible });

  it("splits by visibility without losing a row", () => {
    const { listed, hidden } = splitHiddenPoints([row("a", true), row("b", false), row("c", true)]);
    expect(listed.map((r) => r.pointName)).toEqual(["a", "c"]);
    expect(hidden.map((r) => r.pointName)).toEqual(["b"]);
    expect(listed.length + hidden.length).toBe(3);
  });

  it("says under the table how many rows it is not drawing, and that they still count", () => {
    expect(describeHiddenFromTable(0)).toBeNull();
    expect(describeHiddenFromTable(1)).toBe(
      "1 hidden point is not listed. Hidden points are still collected and still counted " +
        "in every figure above; show it again under Settings → Points.",
    );
    expect(describeHiddenFromTable(3)).toContain("3 hidden points are not listed");
  });

  /**
   * THE RULE. Hide the only at-risk point: the tile still says 1, the table has
   * no at-risk row, and the sentence between them says why. Same shape as the
   * B7.6 filter sentence, and the two compose.
   */
  it("spells out the zero case when the only at-risk point is hidden", () => {
    const warning = describeHiddenRisk({
      totals: { pointsAtRisk: 1, hiddenPointsAtRisk: 1 },
      unfiltered: null,
      scope: { filtered: false, label: null },
    });
    expect(warning).toBe(
      "No points at risk are listed in the table below, but 1 hidden point is at risk. " +
        "Hidden points are still collected and still counted above; show it again under " +
        "Settings → Points.",
    );
  });

  it("phrases a partial hide as more, like the filter sentence", () => {
    expect(
      describeHiddenRisk({
        totals: { pointsAtRisk: 4, hiddenPointsAtRisk: 2 },
        unfiltered: null,
        scope: { filtered: false, label: null },
      }),
    ).toBe("2 more points are at risk but hidden from the table below.");
  });

  it("says both when a filter and a hide each remove a problem", () => {
    const warning = describeHiddenRisk({
      totals: { pointsAtRisk: 1, hiddenPointsAtRisk: 1 },
      unfiltered: { activePoints: 9, pointsAtRisk: 2, pointsNoLongerReported: 0, pointsFlat: 0 },
      scope: { filtered: true, label: "Liberty Center" },
    });
    expect(warning).toContain("1 more point is at risk outside Liberty Center.");
    expect(warning).toContain("1 hidden point is at risk");
  });

  it("is silent when nothing at risk is hidden", () => {
    expect(
      describeHiddenRisk({
        totals: { pointsAtRisk: 2, hiddenPointsAtRisk: 0 },
        unfiltered: null,
        scope: { filtered: false, label: null },
      }),
    ).toBeNull();
  });
});

describe("a point the station stopped reporting is never rendered as nothing", () => {
  it("is amber from one and never ok above zero", () => {
    expect(vanishedTone(0)).toBe("ok");
    expect(vanishedTone(1)).toBe("warn");
    expect(vanishedTone(12)).toBe("warn");
  });

  it("states the zero as a claim, so an empty card is distinguishable from a dead check", () => {
    expect(describeVanished(0, "")).toContain("No point has vanished from its station.");
    expect(describeVanished(0, " in Liberty Center")).toContain(
      "No point has vanished from its station in Liberty Center.",
    );
  });

  it("names the shapes a vanished point can be, and sends the reader to Workbench", () => {
    const one = describeVanished(1, "");
    expect(one).toContain("1 point is no longer reported by its station.");
    expect(one).toContain("deleted trend");
    expect(one).toContain("renamed history");
    expect(one).toContain("Workbench");
    expect(describeVanished(2, "")).toContain("2 points are no longer reported by their stations.");
  });
});
