import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RenameMergePreview, RenamedPair, RenamedPairList } from "@/lib/modules/bas/renamed-points";
import { MergePreview, RenamedPointsPanel, mergeRefused } from "@/app/(modules)/bas/settings-points-renamed";

/**
 * "N points look renamed" on Settings -> Points, rendered (2026-12-02): the
 * list's columns and the three actions on each row, and the confirmation that
 * says a merge cannot be undone from the screen - or, when two values share an
 * instant, offers no Merge at all.
 */

const side = (over: Partial<RenamedPair["old"]>): RenamedPair["old"] => ({
  pointId: "1",
  niagaraHistoryName: "x",
  name: "x",
  label: null,
  equipmentName: null,
  role: null,
  roleName: null,
  unit: null,
  readings: 0,
  firstReadingAt: null,
  lastReadingAt: null,
  firstSeenAt: "2026-09-16T17:32:05.000Z",
  ...over,
});

const VAV1: RenamedPair = {
  stationId: "6",
  match: "equipment_role",
  old: side({
    pointId: "67",
    niagaraHistoryName: "VAV$2d1$20130$2d132_ZoneTemperature",
    name: "VAV-1 130-132_ZoneTemperature",
    label: "ROOM 130-132",
    equipmentName: "VAV-1",
    role: "zone_temp",
    roleName: "Zone Temperature",
    readings: 5368,
    firstReadingAt: "2026-09-11T15:00:00.001Z",
    lastReadingAt: "2026-11-06T13:15:00.007Z",
  }),
  new: side({
    pointId: "109",
    niagaraHistoryName: "VAV_1_ZoneTemperature",
    name: "VAV_1_ZoneTemperature",
    equipmentName: "VAV-1",
    role: "zone_temp",
    roleName: "Zone Temperature",
    readings: 1645,
    firstReadingAt: "2026-11-14T10:45:00.074Z",
    lastReadingAt: "2026-12-01T13:45:00.100Z",
  }),
};

const UNIT: RenamedPair = {
  stationId: "6",
  match: "name",
  old: side({ pointId: "65", niagaraHistoryName: "Unit$20Status", name: "Unit Status", equipmentName: "RV", readings: 17781, lastReadingAt: "2026-10-25T14:44:19.946Z" }),
  new: side({ pointId: "106", niagaraHistoryName: "UnitStatus", name: "UnitStatus", readings: 878, firstReadingAt: "2026-11-08T22:14:07.836Z" }),
};

const LIST: RenamedPairList = { stationId: "6", stationName: "PHBoffice", timeZone: "America/New_York", pairs: [UNIT, VAV1] };

const PREVIEW: RenameMergePreview = {
  pair: VAV1,
  timeZone: "America/New_York",
  readingsMoved: 1645,
  duplicatesDropped: 0,
  conflicts: 0,
  conflictExamples: [],
  gap: { kind: "extend", gapId: "49", from: "2026-11-06T13:15:00.007Z", to: "2026-11-14T10:25:06.316Z", newTo: "2026-11-14T10:45:00.074Z", cause: "roll_overwrite" },
  after: {
    niagaraHistoryName: "VAV_1_ZoneTemperature",
    name: "VAV_1_ZoneTemperature",
    shownName: "ROOM 130-132",
    label: "ROOM 130-132",
    labelFrom: "kept",
    roleName: "Zone Temperature",
    roleFrom: "kept",
    equipmentName: "VAV-1",
    equipmentFrom: "kept",
  },
  checkpoint: { carried: true, lastRecordAt: "2026-12-01T13:45:00.100Z" },
  moved: { gaps: 0, links: 0, trendSummaries: 0, reportFindings: 0, duplicateOf: 0 },
};

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/&gt;/g, ">").replace(/\s+/g, " ");

describe("the list", () => {
  it("names the count and lists each pair: old to new, the two dates, the readings, three actions", () => {
    const html = renderToStaticMarkup(<RenamedPointsPanel stationId="6" initialList={LIST} />);
    const words = text(html);
    expect(words).toContain("2 points look renamed on this station.");
    expect(words).toContain("Nothing merges until you confirm each pair.");
    expect(html.match(/data-testid="bas-renamed-row"/g)).toHaveLength(2);
    expect(words).toContain("VAV$2d1$20130$2d132_ZoneTemperature → becomes VAV_1_ZoneTemperature");
    expect(words).toContain("ROOM 130-132 · same equipment and role · VAV-1 · Zone Temperature");
    expect(words).toContain("Unit$20Status → becomes UnitStatus");
    expect(words).toContain("same name · RV");
    // The old name's last reading and the new name's first, in the building's zone.
    expect(words).toMatch(/Nov 6, 2026, 08:15/);
    expect(words).toMatch(/Nov 14, 2026, 05:45/);
    expect(words).toContain("5,368 → 1,645");
    expect(html.match(/>Preview</g)).toHaveLength(2);
    expect(html.match(/>Merge</g)).toHaveLength(2);
    expect(html.match(/>Not the same point</g)).toHaveLength(2);
  });

  it("says so when nothing on the station looks renamed", () => {
    const html = renderToStaticMarkup(<RenamedPointsPanel stationId="6" initialList={{ ...LIST, pairs: [] }} />);
    expect(text(html)).toContain("No points on this station look renamed now.");
  });
});

describe("Preview and the confirmation", () => {
  it("Preview states what will happen and offers no Merge", () => {
    const html = renderToStaticMarkup(<MergePreview preview={PREVIEW} confirm={false} busy={false} onMerge={() => {}} onClose={() => {}} />);
    const words = text(html);
    expect(words).toContain("Readings: the 1,645 readings of VAV_1_ZoneTemperature");
    expect(words).toContain("is extended to Nov 14, 2026, 05:45, the new name's first reading");
    expect(words).toContain("shows as ROOM 130-132");
    expect(words).not.toContain("cannot be undone");
    expect(html).not.toContain(">Merge<");
  });

  it("Merge asks for confirmation and says it cannot be undone from the screen", () => {
    const html = renderToStaticMarkup(<MergePreview preview={PREVIEW} confirm busy={false} onMerge={() => {}} onClose={() => {}} />);
    expect(text(html)).toContain("A merge cannot be undone from the screen.");
    expect(html).toContain(">Merge<");
    expect(html).toContain(">Cancel<");
  });

  it("two values at one instant: the refusal, and no Merge button at all", () => {
    const refused = { ...PREVIEW, conflicts: 1, conflictExamples: ["2026-11-06T13:15:00.007Z"] };
    expect(mergeRefused(refused)).toBe(true);
    expect(mergeRefused(PREVIEW)).toBe(false);
    const html = renderToStaticMarkup(<MergePreview preview={refused} confirm busy={false} onMerge={() => {}} onClose={() => {}} />);
    expect(text(html)).toContain("The merge is refused");
    expect(html).not.toContain(">Merge<");
    expect(html).toContain(">Close<");
  });
});
