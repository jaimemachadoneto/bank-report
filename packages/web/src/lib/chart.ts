/**
 * The little geometry the report's charts need. Hand-rolled rather than a
 * charting library: six chart shapes, all of them drawn in SVG against the
 * app's own tokens, and nothing here that a library would do better than a
 * screenful of arithmetic.
 */

export type Scale = (value: number) => number;

export function linear(domain: readonly [number, number], range: readonly [number, number]): Scale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  return (value) => r0 + (value - d0) * k;
}

/**
 * A round axis maximum and its step, so every tick label names a value the
 * chart reaches: 1 834 € with four ticks becomes 2 000 € in steps of 500 €.
 */
export function niceAxis(max: number, ticks = 4): { max: number; step: number; values: number[] } {
  if (!(max > 0)) return { max: 1, step: 1, values: [0, 1] };
  const raw = max / ticks;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const top = step * Math.ceil(max / step);
  const values: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) values.push(v);
  return { max: top, step, values };
}

export function linePath(points: readonly (readonly [number, number])[]): string {
  return points
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join('');
}

/** A step line: flat between days, rising on the day money left. */
export function stepPath(points: readonly (readonly [number, number])[]): string {
  if (points.length === 0) return '';
  let d = `M${points[0]![0].toFixed(1)},${points[0]![1].toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!;
    d += `H${x.toFixed(1)}V${y.toFixed(1)}`;
  }
  return d;
}

export function areaUnder(
  line: string,
  points: readonly (readonly [number, number])[],
  baseline: number,
): string {
  if (points.length === 0) return '';
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return `${line}L${last[0].toFixed(1)},${baseline.toFixed(1)}L${first[0].toFixed(1)},${baseline.toFixed(1)}Z`;
}

/** One ring segment, angles in radians clockwise from 12 o'clock. */
export function arcPath(
  cx: number,
  cy: number,
  inner: number,
  outer: number,
  start: number,
  end: number,
): string {
  const sweep = end - start;
  if (sweep >= Math.PI * 2 - 1e-6) {
    // A full circle cannot be drawn as one arc; draw it as two halves.
    const mid = start + Math.PI;
    return arcPath(cx, cy, inner, outer, start, mid) + arcPath(cx, cy, inner, outer, mid, end);
  }
  const point = (r: number, a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)] as const;
  const large = sweep > Math.PI ? 1 : 0;
  const [x0, y0] = point(outer, start);
  const [x1, y1] = point(outer, end);
  const [x2, y2] = point(inner, end);
  const [x3, y3] = point(inner, start);
  return (
    `M${x0},${y0}A${outer},${outer} 0 ${large} 1 ${x1},${y1}` +
    `L${x2},${y2}A${inner},${inner} 0 ${large} 0 ${x3},${y3}Z`
  );
}

/** Eight categorical slots, validated as a set in both themes; past seven, "Other". */
export const SERIES_SLOTS = 8;

export function seriesColor(slot: number): string {
  return `var(--color-series-${(slot % SERIES_SLOTS) + 1})`;
}
