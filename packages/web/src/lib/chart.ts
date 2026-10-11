/**
 * The little geometry the report's charts need. Hand-rolled rather than a
 * charting library: a few chart shapes, all of them drawn in SVG against the
 * shared design tokens, and nothing here that a library would do better than
 * a screenful of arithmetic.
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
