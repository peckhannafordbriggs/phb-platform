import type { WireSheetParse } from "./wire-sheet";

/**
 * Checks on one wire sheet's logic, by code alone: no model, nothing stored.
 * Computed from the parse whenever the sheet is shown, so a better reader or a
 * better check reaches every sheet already uploaded.
 *
 * Each check was kept only after it was run on the seven Seton sheets and its
 * hits read against the drawings (2026-11-24). Two candidates were dropped:
 *
 *   - An unconnected logic input: 107 hits on RTULogic alone, nearly all a
 *     constant typed into "In B", which is ordinary Niagara practice.
 *   - A point whose output goes nowhere: a command point that never reaches
 *     the hardware and a feedback point that is only displayed look the same
 *     on the sheet, so the check would guess.
 *
 * A sheet shows only its folder. A link into or out of the folder is on the
 * sheet as a marker and in the link table, so "goes nowhere" means nowhere on
 * the sheet AND in no link; logic in another folder that reads a block through
 * a link it owns is in the link table too, because Workbench lists a folder's
 * links in both directions.
 */

export const LINT_CHECKS = ["unused_output", "disconnected", "two_sources"] as const;
export type LintCheck = (typeof LINT_CHECKS)[number];

export interface WsLintFinding {
  check: LintCheck;
  block: string;
  /** The input slot, for two_sources. */
  slot: string | null;
  /** One sentence an Engineer can check against Workbench. */
  message: string;
}

/** Points carry a value someone reads or sets; everything else on a sheet is logic. */
const POINT_TYPE = /Writable|Point|Schedule/;

/** Blocks whose output is a yes/no decision: alarm, interlock and enable logic. */
const DECISION_TYPE = /^(And|Or|Not|Xor|Greater Than|Greater Than Equal|Less Than|Less Than Equal|Equal|Not Equal|Boolean Switch|Tstat)$/;

/** Display and programmatic slot names differ ("Elapsed Active Time", "elapsedActiveTime"). */
const slotKey = (slot: string) => slot.replace(/\s+/g, "").toLowerCase();

export function lintWireSheet(parse: WireSheetParse): WsLintFinding[] {
  const folder = parse.folderPath;
  const inDrivers = folder !== null && folder.startsWith("/Drivers/");
  /** "/Control Logic/EF-2/And1.Out" or ".../And1/AlarmExt.x" belongs to And1. */
  const belongsTo = (path: string, block: string) =>
    folder !== null && (path.startsWith(`${folder}/${block}.`) || path.startsWith(`${folder}/${block}/`));

  const touched = new Set<string>();
  const outputUsed = new Set<string>();
  const sources = new Map<string, string[]>(); // "block|slotkey" -> what feeds it
  const feed = (block: string, slot: string, from: string) => {
    const key = `${block}|${slotKey(slot)}`;
    sources.set(key, [...(sources.get(key) ?? []), from]);
  };

  for (const w of parse.wires) {
    touched.add(w.from.block).add(w.to.block);
    outputUsed.add(w.from.block);
    feed(w.to.block, w.to.slot, `${w.id} from ${w.from.block}.${w.from.slot}`);
  }
  for (const l of parse.links) {
    for (const b of parse.blocks) {
      const out = belongsTo(l.source, b.name);
      const into = belongsTo(l.target, b.name);
      if (out || into) touched.add(b.name);
      // A link from a block to its own extension is not the block's output being used.
      if (out && !into) outputUsed.add(b.name);
      if (into && !out) feed(b.name, l.target.slice(l.target.lastIndexOf(".") + 1), `${l.id} from ${l.source}`);
    }
    if (l.at !== null) {
      touched.add(l.at.block);
      // Without a folder the direction comes from the marker alone.
      if (folder === null) {
        if (l.target.includes(`/${l.at.block}.`)) feed(l.at.block, l.at.slot, `${l.id} from ${l.source}`);
        else outputUsed.add(l.at.block);
      }
    }
  }

  const findings: WsLintFinding[] = [];
  for (const b of parse.blocks) {
    const label = b.type === null ? b.name : `${b.name} (${b.type})`;
    const isPoint = b.type !== null && POINT_TYPE.test(b.type);
    if (!touched.has(b.name)) {
      if (b.type !== null && !(isPoint && inDrivers)) {
        findings.push({ check: "disconnected", block: b.name, slot: null, message: `${label}: nothing is wired or linked to it.` });
      }
      continue;
    }
    if (b.type !== null && !isPoint && !outputUsed.has(b.name)) {
      findings.push({
        check: "unused_output",
        block: b.name,
        slot: null,
        message: DECISION_TYPE.test(b.type)
          ? `${label}: its result drives nothing on this sheet and no link. If it is alarm or interlock logic, it has no effect; a graphic may still show it.`
          : `${label}: its value feeds nothing on this sheet and no link. Fine if it is only shown on a graphic or trended; a problem if it should command something.`,
      });
    }
  }
  for (const [key, from] of sources) {
    if (from.length < 2) continue;
    const [block] = key.split("|") as [string];
    const slot = parse.blocks.find((b) => b.name === block)?.slots.find((s) => `${block}|${slotKey(s)}` === key) ?? key.slice(block.length + 1);
    findings.push({
      check: "two_sources",
      block,
      slot,
      message: `${block}.${slot} is fed by ${from.length} sources (${from.join("; ")}). It will follow whichever changed last.`,
    });
  }
  return findings;
}
