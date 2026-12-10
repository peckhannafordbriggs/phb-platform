// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { PointsTable, describeHiddenState, pointMatchesQuery } from "@/app/(modules)/bas/settings-points";
import { notCheckedPlausibility } from "@/lib/modules/bas/plausibility";
import type {
  BasVocabularies,
  SettingsEquipment,
  SettingsPoint,
  StationPointsList,
} from "@/lib/modules/bas/types";

/**
 * The Points drawer (2026-11-10): renaming a point is discoverable from its
 * row, and the drawer saves through the four single-field requests the row
 * already used - nothing new on the server.
 *
 * What is held here:
 *   1. A read-only render has no pencil; a render with the handlers has one
 *      per row, named for the point, and an unlabelled row says "Add label".
 *   2. The pencil opens the drawer with the point's values filled in and the
 *      Niagara name shown read-only.
 *   3. Save calls exactly the handlers whose field changed - label, role,
 *      visibility here - and not the equipment one, then closes.
 *   4. Cancel and Escape close it with nothing called.
 *   5. The search over the list reaches the role and the equipment.
 */

const KEY = "VAV$2d8$20104$2d105_ZoneTemperature";
const NIAGARA = "VAV-8 104-105_ZoneTemperature";

const point = (over: Partial<SettingsPoint> = {}): SettingsPoint => ({
  pointId: "7",
  label: null,
  niagaraHistoryName: KEY,
  niagaraDisplayName: NIAGARA,
  pointRole: null,
  roleName: null,
  equipmentId: null,
  equipmentName: null,
  unit: "fahrenheit",
  suggestion: null,
  horizon: { state: "unknown", hours: null, currentHours: null, stationCount: null, capacity: null, capacitySource: "entered", intervalS: null, intervalSource: null },
  rollRisk: null,
  collected: true,
  inactiveReason: null,
  completeness: "complete",
  lastRecordAt: null,
  visible: true,
  plausibility: notCheckedPlausibility("no_role"),
  assignmentSource: null,
  needsDecision: false,
  hiddenSource: null,
  hiddenReason: null,
  stoppedSince: null,
  duplicateOf: null,
  ...over,
});

const labelled = point({
  pointId: "8",
  label: "Supply Air",
  niagaraHistoryName: "AHU$2d1_SupplyAirTemp",
  niagaraDisplayName: "AHU-1_SupplyAirTemp",
  pointRole: "supply_air_temp",
  roleName: "Supply air temperature",
  equipmentId: "5",
  equipmentName: "RTU-1",
});

const list = (points: SettingsPoint[]): StationPointsList => ({
  stationId: "1",
  siteId: "1",
  points,
  pointsAccountedFor: { rendered: points.length, inDatabase: points.length },
});

const role = (pointRole: string, displayName: string, flags: Partial<BasVocabularies["roles"][number]> = {}) => ({
  pointRole,
  displayName,
  description: "",
  measurement: "temperature",
  typicalUnit: "fahrenheit",
  isSetpoint: false,
  isCommand: false,
  isStatus: false,
  setpointFor: null,
  statusOf: null,
  ...flags,
});

const vocabularies: BasVocabularies = {
  roles: [role("zone_temp", "Zone temperature"), role("supply_air_temp", "Supply air temperature")],
  equipmentTypes: [{ equipType: "rtu", displayName: "Rooftop unit", category: "air_handling" }],
};

const equipment: SettingsEquipment[] = [
  {
    equipmentId: "5",
    siteId: "1",
    name: "RTU-1",
    equipType: "rtu",
    equipTypeName: "Rooftop unit",
    parentEquipmentId: null,
    parentName: null,
    notes: null,
    pointCount: 3,
  },
];

// ------------------------------------------------------------------ render

const roots: Array<{ root: Root; host: HTMLDivElement }> = [];

/**
 * The row's handlers, typed as the drawer declares them so a test can read a
 * call's arguments (`mock.calls[0][1]`) - an untyped `vi.fn()` has no
 * parameters, and `tsc` refuses the index.
 */
function handlers() {
  return {
    onSaveLabel: vi.fn<(point: SettingsPoint, label: string | null) => Promise<void>>(async () => undefined),
    onSetRole: vi.fn<(point: SettingsPoint, role: string | null) => Promise<void>>(async () => undefined),
    onSetEquipment: vi.fn<(point: SettingsPoint, equipmentId: string | null) => Promise<void>>(async () => undefined),
    onToggleVisible: vi.fn<(point: SettingsPoint, visible: boolean) => void>(),
  };
}

async function render(points: SettingsPoint[], h = handlers()) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });
  await act(async () => {
    root.render(
      createElement(PointsTable, {
        list: list(points),
        expectedTotal: points.length,
        vocabularies,
        equipment,
        ...h,
      }),
    );
  });
  return { host, h };
}

afterEach(async () => {
  for (const { root, host } of roots.splice(0)) {
    await act(async () => root.unmount());
    host.remove();
  }
});

const drawer = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-testid="bas-point-drawer"]');

async function click(el: Element | null) {
  if (el === null) throw new Error("nothing to click");
  await act(async () => {
    (el as HTMLElement).click();
  });
}

async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

// ------------------------------------------------------------------ tests

describe("the pencil on a row", () => {
  it("is absent from a read-only render, and present, named for the point, with the handlers", () => {
    const readOnly = renderToStaticMarkup(createElement(PointsTable, { list: list([point()]), expectedTotal: 1 }));
    expect(readOnly).not.toContain("Edit the label for");
    expect(readOnly).toContain(NIAGARA);

    const editable = renderToStaticMarkup(
      createElement(PointsTable, { list: list([point(), labelled]), expectedTotal: 2, onSaveLabel: async () => undefined }),
    );
    expect(editable).toContain(`aria-label="Edit the label for ${NIAGARA}"`);
    expect(editable).toContain('aria-label="Edit the label for Supply Air"');
    // The unlabelled row says so; the labelled one does not.
    expect(editable.match(/Add label/g)).toHaveLength(1);
    expect(editable).not.toContain('data-testid="bas-point-drawer"');
  });
});

// 2026-12-09. The panel said "Hidden" for every hidden point. A point the
// platform hid now says why; a point a person hid is still plain "Hidden".
describe("the drawer says why a point is hidden", () => {
  const STOPPED = "2026-01-08T15:30:00.000Z";
  const hiddenOption = (open: HTMLElement) =>
    open.querySelectorAll<HTMLButtonElement>('[aria-label="Shown on the browsing screens"] button')[1]!;
  const why = (open: HTMLElement) => open.querySelector('[data-testid="bas-point-drawer-hidden-why"]');
  const openDrawer = async (p: SettingsPoint) => {
    const { host, h } = await render([p]);
    await click(host.querySelector(`button[aria-label="Edit the label for ${NIAGARA}"]`));
    return { open: drawer(host)!, h, host };
  };

  it("the words: the reason and the date for the platform's, plain Hidden for a person's, nothing for a shown point", () => {
    expect(describeHiddenState(point())).toBeNull();
    expect(describeHiddenState(point({ visible: false, hiddenSource: "manual" }))).toEqual({
      label: "Hidden",
      detail: null,
      automatic: false,
    });
    expect(
      describeHiddenState(
        point({ visible: false, hiddenSource: "auto", hiddenReason: "stopped_at_station", stoppedSince: STOPPED }),
        "en-US",
        "America/New_York",
      ),
    ).toEqual({
      label: "Stopped at the station",
      detail: "Stopped at the station since Jan 8, 2026. Hidden automatically; shown again when a new reading arrives.",
      automatic: true,
    });
    expect(describeHiddenState(point({ visible: false, hiddenSource: "auto", hiddenReason: "empty_at_station" }))).toEqual({
      label: "Empty at the station",
      detail: "Empty at the station: it has never held a record. Hidden automatically; shown again when a reading arrives.",
      automatic: true,
    });
    expect(
      describeHiddenState(
        point({
          visible: false,
          hiddenSource: "auto",
          hiddenReason: "duplicate_copy",
          duplicateOf: { pointId: "99", stationId: "2", stationName: "CEI_AHU_7", name: "AHU_7_Ma_Temp" },
        }),
      ),
    ).toMatchObject({ label: "Duplicate copy", detail: "Hidden automatically: copy of CEI_AHU_7/AHU_7_Ma_Temp.", automatic: true });
    // A person's hide outranks an old reason: the reason is cleared with it, and this reads the reason.
    expect(describeHiddenState(point({ visible: false, hiddenSource: "manual", hiddenReason: null, stoppedSince: null }))!.label).toBe("Hidden");
  });

  it("a history stopped at the station: the control and the line under it say so, with the date", async () => {
    const { open } = await openDrawer(
      point({ visible: false, hiddenSource: "auto", hiddenReason: "stopped_at_station", stoppedSince: STOPPED }),
    );
    expect(hiddenOption(open).textContent).toBe("Stopped at the station");
    expect(hiddenOption(open).getAttribute("aria-checked")).toBe("true");
    expect(why(open)!.textContent).toMatch(/^Stopped at the station since Jan \d{1,2}, 2026\. Hidden automatically; shown again when a new reading arrives\./);
    expect(why(open)!.textContent).toContain("never hidden automatically again");
    // The control's two options are the only place the bare state is named, and neither says "Hidden".
    expect([...open.querySelectorAll('[aria-label="Shown on the browsing screens"] button')].map((b) => b.textContent)).toEqual([
      "Shown",
      "Stopped at the station",
    ]);
  });

  it("an empty history and a duplicate copy say which", async () => {
    const empty = await openDrawer(point({ visible: false, hiddenSource: "auto", hiddenReason: "empty_at_station" }));
    expect(hiddenOption(empty.open).textContent).toBe("Empty at the station");
    expect(why(empty.open)!.textContent).toContain("it has never held a record");

    const copy = await openDrawer(point({ visible: false, hiddenSource: "auto", hiddenReason: "duplicate_copy" }));
    expect(hiddenOption(copy.open).textContent).toBe("Duplicate copy");
    expect(why(copy.open)!.textContent).toContain("Hidden automatically");
  });

  it("a point a person hid is plain Hidden, with no reason line; so is a shown point's other option", async () => {
    const person = await openDrawer(point({ visible: false, hiddenSource: "manual" }));
    expect(hiddenOption(person.open).textContent).toBe("Hidden");
    expect(why(person.open)).toBeNull();
    expect(person.open.textContent).toContain("Hidden leaves the browsing screens, reports, Analyze and the stuck-value check");

    const shown = await openDrawer(point());
    expect(hiddenOption(shown.open).textContent).toBe("Hidden");
    expect(why(shown.open)).toBeNull();
  });

  it("choosing Shown on a stopped point still saves through the row's own handler", async () => {
    const { open, h, host } = await openDrawer(
      point({ visible: false, hiddenSource: "auto", hiddenReason: "stopped_at_station", stoppedSince: STOPPED }),
    );
    await click(open.querySelectorAll('[aria-label="Shown on the browsing screens"] button')[0]!);
    await click([...open.querySelectorAll("button")].find((b) => b.textContent === "Save")!);
    expect(h.onToggleVisible).toHaveBeenCalledTimes(1);
    expect(h.onToggleVisible.mock.calls[0]![1]).toBe(true);
    expect(drawer(host)).toBeNull();
  });
});

describe("the drawer", () => {
  it("opens from the pencil with the point's values, and the Niagara name read-only", async () => {
    const { host } = await render([labelled]);
    expect(drawer(host)).toBeNull();

    await click(host.querySelector('button[aria-label="Edit the label for Supply Air"]'));
    const open = drawer(host);
    expect(open).not.toBeNull();
    expect(open!.getAttribute("role")).toBe("dialog");
    expect(open!.querySelector<HTMLInputElement>('input[aria-label="Label for AHU$2d1_SupplyAirTemp"]')!.value).toBe("Supply Air");
    expect(open!.querySelector<HTMLSelectElement>('select[aria-label="Role for Supply Air"]')!.value).toBe("supply_air_temp");
    expect(open!.querySelector<HTMLSelectElement>('select[aria-label="Equipment for Supply Air"]')!.value).toBe("5");
    expect(open!.textContent).toContain("Niagara name: AHU$2d1_SupplyAirTemp");
    expect(open!.textContent).toContain("cannot change");
    expect(open!.querySelector("input[value='AHU$2d1_SupplyAirTemp']")).toBeNull();
    // Nothing changed yet, so there is nothing to save.
    const save = [...open!.querySelectorAll("button")].find((b) => b.textContent === "Save")!;
    expect(save.disabled).toBe(true);
  });

  it("saves only the fields that changed, through the row's own handlers, then closes", async () => {
    const { host, h } = await render([point()]);
    await click(host.querySelector(`button[aria-label="Edit the label for ${NIAGARA}"]`));
    const open = drawer(host)!;

    await type(open.querySelector<HTMLInputElement>(`input[aria-label="Label for ${KEY}"]`)!, "Zone Temp 104-105");
    await choose(open.querySelector<HTMLSelectElement>(`select[aria-label="Role for ${NIAGARA}"]`)!, "zone_temp");
    const [, hidden] = open.querySelectorAll('[aria-label="Shown on the browsing screens"] button');
    await click(hidden!);

    await click([...open.querySelectorAll("button")].find((b) => b.textContent === "Save")!);

    expect(h.onSaveLabel).toHaveBeenCalledTimes(1);
    expect(h.onSaveLabel.mock.calls[0]![1]).toBe("Zone Temp 104-105");
    expect(h.onSetRole).toHaveBeenCalledTimes(1);
    expect(h.onSetRole.mock.calls[0]![1]).toBe("zone_temp");
    expect(h.onToggleVisible).toHaveBeenCalledTimes(1);
    expect(h.onToggleVisible.mock.calls[0]![1]).toBe(false);
    expect(h.onSetEquipment).not.toHaveBeenCalled();
    expect(drawer(host)).toBeNull();
  });

  it("clears a label with a blank, and saves a label alone", async () => {
    const { host, h } = await render([labelled]);
    await click(host.querySelector('button[aria-label="Edit the label for Supply Air"]'));
    await type(drawer(host)!.querySelector<HTMLInputElement>('input[aria-label="Label for AHU$2d1_SupplyAirTemp"]')!, "   ");
    await click([...drawer(host)!.querySelectorAll("button")].find((b) => b.textContent === "Save")!);

    expect(h.onSaveLabel).toHaveBeenCalledTimes(1);
    expect(h.onSaveLabel.mock.calls[0]![1]).toBeNull();
    expect(h.onSetRole).not.toHaveBeenCalled();
    expect(h.onSetEquipment).not.toHaveBeenCalled();
    expect(h.onToggleVisible).not.toHaveBeenCalled();
  });

  it("stays open and says so when the label save fails", async () => {
    const h = handlers();
    h.onSaveLabel.mockImplementation(async () => {
      throw new Error("refused");
    });
    const { host } = await render([point()], h);
    await click(host.querySelector(`button[aria-label="Edit the label for ${NIAGARA}"]`));
    await type(drawer(host)!.querySelector<HTMLInputElement>(`input[aria-label="Label for ${KEY}"]`)!, "x");
    await click([...drawer(host)!.querySelectorAll("button")].find((b) => b.textContent === "Save")!);

    expect(drawer(host)).not.toBeNull();
    expect(drawer(host)!.querySelector('[role="alert"]')!.textContent).toContain("Could not save that change");
  });

  it("closes on Cancel and on Escape with nothing called", async () => {
    const { host, h } = await render([point()]);
    const pencil = `button[aria-label="Edit the label for ${NIAGARA}"]`;

    await click(host.querySelector(pencil));
    await type(drawer(host)!.querySelector<HTMLInputElement>(`input[aria-label="Label for ${KEY}"]`)!, "changed");
    await click([...drawer(host)!.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!);
    expect(drawer(host)).toBeNull();

    await click(host.querySelector(pencil));
    await act(async () => {
      drawer(host)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(drawer(host)).toBeNull();

    expect(h.onSaveLabel).not.toHaveBeenCalled();
    expect(h.onSetRole).not.toHaveBeenCalled();
    expect(h.onSetEquipment).not.toHaveBeenCalled();
    expect(h.onToggleVisible).not.toHaveBeenCalled();
  });
});

describe("the search over the Points list", () => {
  it("matches the role's name, the role key and the equipment, as well as the three names", () => {
    expect(pointMatchesQuery(labelled, "supply air temperature")).toBe(true);
    expect(pointMatchesQuery(labelled, "supply_air_temp")).toBe(true);
    expect(pointMatchesQuery(labelled, "rtu-1")).toBe(true);
    expect(pointMatchesQuery(labelled, "Supply Air")).toBe(true);
    expect(pointMatchesQuery(labelled, "AHU$2d1")).toBe(true);
    expect(pointMatchesQuery(point(), "rtu")).toBe(false);
    expect(pointMatchesQuery(point(), "")).toBe(true);
    expect(pointMatchesQuery(point(), "   ")).toBe(true);
  });

  it("narrows the rendered table by equipment, with the count, and says what it searched", () => {
    const html = renderToStaticMarkup(
      createElement(PointsTable, { list: list([point(), labelled]), expectedTotal: 2, query: "RTU-1" }),
    );
    expect(html).toContain("1 of 2 points match");
    expect(html).toContain("AHU$2d1_SupplyAirTemp");
    expect(html).not.toContain(KEY);

    const nothing = renderToStaticMarkup(
      createElement(PointsTable, { list: list([point(), labelled]), expectedTotal: 2, query: "boiler" }),
    );
    expect(nothing).toContain("by label, station name, Niagara name, role or equipment");
    expect(nothing).toContain("Clear the search to see all 2");
  });
});
