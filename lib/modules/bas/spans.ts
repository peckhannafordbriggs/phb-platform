/**
 * Arithmetic over stretches of time (2026-12-04). Pure.
 *
 * A span is half-open, [start, end), in UTC milliseconds. Every function
 * that returns spans returns them sorted and non-overlapping. These lived in
 * the reports engine (reports/engine/series.ts) until the coverage rule
 * moved out of it; the engine re-exports them under their old names.
 */
export interface Span {
  start: number;
  end: number;
}

/** Merge overlapping or touching spans. */
export function normalise(spans: readonly Span[]): Span[] {
  const sorted = spans.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && i.start <= last.end) {
      last.end = Math.max(last.end, i.end);
    } else {
      out.push({ start: i.start, end: i.end });
    }
  }
  return out;
}

export function clip(spans: readonly Span[], range: Span): Span[] {
  return normalise(spans.map((i) => ({ start: Math.max(i.start, range.start), end: Math.min(i.end, range.end) })));
}

export function intersect(a: readonly Span[], b: readonly Span[]): Span[] {
  const out: Span[] = [];
  let i = 0;
  let j = 0;
  const left = normalise(a);
  const right = normalise(b);
  while (i < left.length && j < right.length) {
    const x = left[i]!;
    const y = right[j]!;
    const start = Math.max(x.start, y.start);
    const end = Math.min(x.end, y.end);
    if (end > start) out.push({ start, end });
    if (x.end < y.end) i += 1;
    else j += 1;
  }
  return out;
}

export function subtract(a: readonly Span[], b: readonly Span[]): Span[] {
  const out: Span[] = [];
  const holes = normalise(b);
  for (const i of normalise(a)) {
    let cursor = i.start;
    for (const h of holes) {
      if (h.end <= cursor) continue;
      if (h.start >= i.end) break;
      if (h.start > cursor) out.push({ start: cursor, end: Math.min(h.start, i.end) });
      cursor = Math.max(cursor, h.end);
      if (cursor >= i.end) break;
    }
    if (cursor < i.end) out.push({ start: cursor, end: i.end });
  }
  return out;
}

export function totalMs(spans: readonly Span[]): number {
  return spans.reduce((sum, i) => sum + (i.end - i.start), 0);
}

export function longestMs(spans: readonly Span[]): number {
  return spans.reduce((best, i) => Math.max(best, i.end - i.start), 0);
}

/** The longest span, the earliest on a tie; null when there are none. */
export function longestOf(spans: readonly Span[]): Span | null {
  return spans.reduce<Span | null>((best, s) => (best === null || s.end - s.start > best.end - best.start ? s : best), null);
}
