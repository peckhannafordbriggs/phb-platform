import { readFileSync } from "node:fs";
import path from "node:path";

/** One history the office's station renamed, as production held it on 2026-12-02. */
export interface OfficeRename {
  station: string;
  oldName: string;
  /** The old name's last reading. */
  oldLast: Date;
  newName: string;
  /** The new name's first reading. */
  newFirst: Date;
}

/**
 * docs/fixtures/office-renamed-points.txt: station, old name, its last
 * reading, new name, its first reading, tab-separated; `#` lines are
 * comments. Read from production, read-only, on 2026-12-02.
 */
export function readOfficeRenames(): OfficeRename[] {
  return readFileSync(path.join(process.cwd(), "docs/fixtures/office-renamed-points.txt"), "utf8")
    .split(/\r?\n/)
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => {
      const [station, oldName, oldLast, newName, newFirst] = line.split("\t");
      return { station: station!, oldName: oldName!, oldLast: new Date(oldLast!), newName: newName!, newFirst: new Date(newFirst!) };
    });
}
