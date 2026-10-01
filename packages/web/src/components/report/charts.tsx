import type { MonthTotals, PacePoint } from '@bank-report/shared';
import { animate, motion, useReducedMotion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { areaUnder, arcPath, linePath, linear, niceAxis, stepPath } from '../../lib/chart.js';

/** Charts are drawn at their real pixel width, so text never stretches. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

const EASE = [0.22, 1, 0.36, 1] as const;

/** A figure that counts up to its value on load, and straight to it under reduced motion. */
export function CountUp({ value, format }: { value: number; format: (v: number) => string }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? value : 0);
  const from = useRef(reduced ? value : 0);
  useEffect(() => {
    if (reduced) {
      setShown(value);
      return;
    }
    const controls = animate(from.current, value, {
      duration: 0.9,
      ease: EASE,
      onUpdate: (v) => setShown(v),
    });
    from.current = value;
    return () => controls.stop();
  }, [value, reduced]);
  return <>{format(Math.round(shown))}</>;
}

export function Tooltip({
  x,
  y,
  children,
  width,
}: {
  x: number;
  y: number;
  width: number;
  children: ReactNode;
}) {
  // Keep it inside the chart: flip to the left of the pointer past the middle.
  const left = x > width / 2;
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 min-w-36 rounded-lg border border-line bg-surface/95 px-3 py-2 text-xs shadow-lg backdrop-blur-sm"
      style={{ top: y, ...(left ? { right: width - x + 12 } : { left: x + 12 }) }}
    >
      {children}
    </div>
  );
}

export function TooltipRow({
  color,
  label,
  value,
  dashed,
}: {
  color: string;
  label: string;
  value: string;
  dashed?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="flex items-center gap-1.5 text-fg-muted">
        <span
          aria-hidden
          className="inline-block h-0.5 w-3 rounded-full"
          style={dashed ? { borderTop: `2px dashed ${color}` } : { background: color }}
        />
        {label}
      </span>
      <span className="tnum font-medium text-fg">{value}</span>
    </div>
  );
}

/** Savings rate as a ring, filling clockwise. */
export function Ring({
  value,
  size = 120,
  label,
  caption,
}: {
  value: number | null;
  size?: number;
  label: string;
  caption: string;
}) {
  const stroke = 10;
  const r = (size - stroke) / 2;
  const share = Math.max(0, Math.min(1, value ?? 0));
  const tone =
    value === null
      ? 'var(--color-line-strong)'
      : value < 0
        ? 'var(--color-danger)'
        : 'var(--color-success)';
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden
        className="-rotate-90"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--color-raised)"
          strokeWidth={stroke}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={tone}
          strokeWidth={stroke}
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: share }}
          transition={{ duration: 1.1, ease: EASE, delay: 0.15 }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="tnum text-xl font-semibold tracking-tight">{label}</span>
        <span className="text-2xs text-fg-muted">{caption}</span>
      </div>
    </div>
  );
}

/**
 * Spending against the reference, with where a typical month would be by now
 * as a tick and today as a hairline. Overspend runs past the reference in the
 * status colour, so "over" is a shape and not only a hue.
 */
export function BudgetTrack({
  spent,
  reference,
  expected,
  color = 'var(--color-fg)',
  height = 8,
  delay = 0,
}: {
  spent: number;
  reference: number;
  expected?: number;
  color?: string;
  height?: number;
  delay?: number;
}) {
  const scaleMax = Math.max(reference, spent, 1) * 1.04;
  const within = Math.min(spent, reference > 0 ? reference : spent);
  const over = reference > 0 ? Math.max(0, spent - reference) : 0;
  const pct = (v: number) => `${(v / scaleMax) * 100}%`;
  return (
    <div className="relative w-full" style={{ height }}>
      <div className="absolute inset-0 rounded-full bg-raised" />
      <motion.div
        className="absolute inset-y-0 left-0 rounded-full"
        style={{ background: color, transformOrigin: 'left', width: pct(within) }}
        initial={{ scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={{ duration: 0.7, ease: EASE, delay }}
      />
      {over > 0 && (
        <motion.div
          className="absolute inset-y-0 rounded-r-full"
          style={{
            left: pct(reference),
            width: pct(over),
            background:
              'repeating-linear-gradient(135deg, var(--color-danger) 0 4px, color-mix(in oklch, var(--color-danger) 70%, transparent) 4px 7px)',
            transformOrigin: 'left',
          }}
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 0.4, ease: EASE, delay: delay + 0.6 }}
        />
      )}
      {reference > 0 && (
        <div
          aria-hidden
          className="absolute -inset-y-1 w-0.5 rounded-full bg-fg"
          style={{ left: `calc(${pct(reference)} - 1px)` }}
        />
      )}
      {expected !== undefined && expected > 0 && expected < reference && (
        <div
          aria-hidden
          className="absolute -inset-y-0.5 w-px bg-fg-subtle"
          style={{ left: pct(expected), boxShadow: '0 0 0 1px var(--color-surface)' }}
        />
      )}
    </div>
  );
}

export function Sparkline({
  values,
  color,
  width = 96,
  height = 28,
}: {
  values: readonly number[];
  color: string;
  width?: number;
  height?: number;
}) {
  const max = Math.max(...values, 1);
  const x = linear([0, Math.max(values.length - 1, 1)], [2, width - 4]);
  const y = linear([0, max], [height - 3, 3]);
  const points = values.map((v, i) => [x(i), y(v)] as const);
  const line = linePath(points);
  const last = points[points.length - 1];
  return (
    <svg width={width} height={height} aria-hidden className="overflow-visible">
      <path d={areaUnder(line, points, height - 1)} fill={color} opacity={0.12} />
      <motion.path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.8, ease: EASE }}
      />
      {last && (
        <circle
          cx={last[0]}
          cy={last[1]}
          r={2.5}
          fill={color}
          stroke="var(--color-surface)"
          strokeWidth={1.5}
        />
      )}
    </svg>
  );
}

const PACE_H = 240;
const PAD = { top: 12, right: 12, bottom: 26, left: 52 };

/**
 * Cumulative spending this month as a stepped area, against the typical month
 * (dashed) and the budget spread by the same curve (dotted). While the month
 * runs, a dashed projection continues from today to the projected month-end.
 */
export function PaceChart({
  pace,
  day,
  projected,
  money,
  compact,
  labels,
}: {
  pace: readonly PacePoint[];
  day: number;
  projected: number;
  money: (cents: number) => string;
  compact: (cents: number) => string;
  labels: {
    actual: string;
    typical: string;
    budget: string;
    projection: string;
    day: (d: number) => string;
  };
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const days = pace.length;
  const peak = Math.max(
    ...pace.map((p) => Math.max(p.actual ?? 0, p.typical, p.budget)),
    projected,
    1,
  );
  const axis = niceAxis(peak);
  const x = linear([0, days], [PAD.left, Math.max(width - PAD.right, PAD.left + 1)]);
  const y = linear([0, axis.max], [PACE_H - PAD.bottom, PAD.top]);

  const actualPoints: [number, number][] = [[x(0), y(0)]];
  for (const p of pace) if (p.actual !== null) actualPoints.push([x(p.day), y(p.actual)]);
  const actualLine = stepPath(actualPoints);
  const typicalLine = linePath([
    [x(0), y(0)],
    ...pace.map((p) => [x(p.day), y(p.typical)] as [number, number]),
  ]);
  const budgetLine = linePath([
    [x(0), y(0)],
    ...pace.map((p) => [x(p.day), y(p.budget)] as [number, number]),
  ]);
  const today = pace[day - 1];
  const running = day < days && today?.actual !== null && today !== undefined;

  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const d = Math.round(((event.clientX - box.left - PAD.left) / (x(days) - PAD.left)) * days);
    setHover(d >= 1 && d <= days ? d : null);
  };
  const hovered = hover === null ? null : pace[hover - 1];

  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <svg
          width={width}
          height={PACE_H}
          className="block touch-none"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={labels.actual}
        >
          <defs>
            <linearGradient id="pace-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--color-series-1)" stopOpacity={0.32} />
              <stop offset="100%" stopColor="var(--color-series-1)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          {axis.values.map((v) => (
            <g key={v}>
              <line
                x1={PAD.left}
                x2={x(days)}
                y1={y(v)}
                y2={y(v)}
                stroke="var(--color-line)"
                strokeWidth={1}
              />
              <text
                x={PAD.left - 8}
                y={y(v)}
                dy="0.32em"
                textAnchor="end"
                className="tnum fill-fg-subtle text-[10px]"
              >
                {compact(v)}
              </text>
            </g>
          ))}
          {[1, 5, 10, 15, 20, 25, days].map((d) => (
            <text
              key={d}
              x={x(d)}
              y={PACE_H - 8}
              textAnchor="middle"
              className="tnum fill-fg-subtle text-[10px]"
            >
              {d}
            </text>
          ))}
          <path
            d={budgetLine}
            fill="none"
            stroke="var(--color-fg-subtle)"
            strokeWidth={1.5}
            strokeDasharray="1 4"
            strokeLinecap="round"
          />
          <motion.path
            d={typicalLine}
            fill="none"
            stroke="var(--color-fg-muted)"
            strokeWidth={1.5}
            strokeDasharray="5 4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, delay: 0.2 }}
          />
          <motion.path
            d={areaUnder(actualLine, actualPoints, y(0))}
            fill="url(#pace-fill)"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.8, delay: 0.3 }}
          />
          <motion.path
            d={actualLine}
            fill="none"
            stroke="var(--color-series-1)"
            strokeWidth={2}
            strokeLinejoin="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1.2, ease: EASE }}
          />
          {running && today && (
            <>
              <line
                x1={x(day)}
                y1={y(today.actual ?? 0)}
                x2={x(days)}
                y2={y(projected)}
                stroke="var(--color-series-1)"
                strokeWidth={2}
                strokeDasharray="4 4"
                opacity={0.6}
              />
              <circle
                cx={x(days)}
                cy={y(projected)}
                r={4}
                fill="var(--color-surface)"
                stroke="var(--color-series-1)"
                strokeWidth={2}
              />
              <motion.circle
                cx={x(day)}
                cy={y(today.actual ?? 0)}
                r={5}
                fill="var(--color-series-1)"
                stroke="var(--color-surface)"
                strokeWidth={2}
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ delay: 1.1, type: 'spring', stiffness: 400, damping: 20 }}
              />
            </>
          )}
          {hovered && (
            <line
              x1={x(hovered.day)}
              x2={x(hovered.day)}
              y1={PAD.top}
              y2={y(0)}
              stroke="var(--color-fg-subtle)"
              strokeWidth={1}
            />
          )}
        </svg>
      )}
      {hovered && (
        <Tooltip x={x(hovered.day)} y={PAD.top} width={width}>
          <div className="mb-1 font-medium text-fg">{labels.day(hovered.day)}</div>
          {hovered.actual !== null && (
            <TooltipRow
              color="var(--color-series-1)"
              label={labels.actual}
              value={money(hovered.actual)}
            />
          )}
          {hovered.actual === null && hovered.day === days && (
            <TooltipRow
              color="var(--color-series-1)"
              dashed
              label={labels.projection}
              value={money(projected)}
            />
          )}
          <TooltipRow
            color="var(--color-fg-muted)"
            dashed
            label={labels.typical}
            value={money(hovered.typical)}
          />
          <TooltipRow
            color="var(--color-fg-subtle)"
            dashed
            label={labels.budget}
            value={money(hovered.budget)}
          />
        </Tooltip>
      )}
    </div>
  );
}

const TREND_H = 220;

/** Income and spending side by side for each month; one axis, both in euros. */
export function TrendChart({
  trend,
  money,
  compact,
  monthLabel,
  labels,
}: {
  trend: readonly MonthTotals[];
  money: (cents: number) => string;
  compact: (cents: number) => string;
  monthLabel: (month: string) => string;
  labels: { income: string; spending: string; saved: string };
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const axis = niceAxis(Math.max(...trend.map((t) => Math.max(t.income, t.spending)), 1));
  const left = PAD.left;
  const plot = Math.max(width - left - PAD.right, 1);
  const band = plot / trend.length;
  const bar = Math.max(3, Math.min(16, band * 0.32));
  const y = linear([0, axis.max], [TREND_H - PAD.bottom, PAD.top]);
  const h = (v: number) => Math.max(0, y(0) - y(Math.max(v, 0)));

  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <svg
          width={width}
          height={TREND_H}
          className="block"
          role="img"
          aria-label={`${labels.income} / ${labels.spending}`}
        >
          {axis.values.map((v) => (
            <g key={v}>
              <line x1={left} x2={left + plot} y1={y(v)} y2={y(v)} stroke="var(--color-line)" />
              <text
                x={left - 8}
                y={y(v)}
                dy="0.32em"
                textAnchor="end"
                className="tnum fill-fg-subtle text-[10px]"
              >
                {compact(v)}
              </text>
            </g>
          ))}
          {trend.map((t, i) => {
            const cx = left + band * i + band / 2;
            const active = hover === i;
            return (
              <g
                key={t.month}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
              >
                <rect
                  x={left + band * i}
                  y={PAD.top}
                  width={band}
                  height={TREND_H - PAD.top - PAD.bottom}
                  fill={active ? 'var(--color-raised)' : 'transparent'}
                />
                <motion.rect
                  x={cx - bar - 1}
                  y={y(Math.max(t.income, 0))}
                  width={bar}
                  height={h(t.income)}
                  rx={Math.min(4, bar / 2)}
                  fill="var(--color-series-3)"
                  opacity={t.partial ? 0.55 : 1}
                  style={{ transformBox: 'fill-box', transformOrigin: 'bottom' }}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.6, ease: EASE, delay: Math.min(i, 25) * 0.03 }}
                />
                <motion.rect
                  x={cx + 1}
                  y={y(Math.max(t.spending, 0))}
                  width={bar}
                  height={h(t.spending)}
                  rx={Math.min(4, bar / 2)}
                  fill="var(--color-series-2)"
                  opacity={t.partial ? 0.55 : 1}
                  style={{ transformBox: 'fill-box', transformOrigin: 'bottom' }}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.6, ease: EASE, delay: Math.min(i, 25) * 0.03 + 0.05 }}
                />
                {(i % (band < 34 ? 2 : 1) === 0 || i === trend.length - 1) && (
                  <text
                    x={cx}
                    y={TREND_H - 8}
                    textAnchor="middle"
                    className={`text-[10px] ${active ? 'fill-fg' : 'fill-fg-subtle'}`}
                  >
                    {monthLabel(t.month)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && trend[hover] && (
        <Tooltip x={left + band * hover + band / 2} y={PAD.top} width={width}>
          <div className="mb-1 font-medium text-fg">{monthLabel(trend[hover].month)}</div>
          <TooltipRow
            color="var(--color-series-3)"
            label={labels.income}
            value={money(trend[hover].income)}
          />
          <TooltipRow
            color="var(--color-series-2)"
            label={labels.spending}
            value={money(trend[hover].spending)}
          />
          <div className="mt-1 border-t border-line pt-1">
            <TooltipRow
              color="var(--color-fg)"
              label={labels.saved}
              value={money(trend[hover].net)}
            />
          </div>
        </Tooltip>
      )}
    </div>
  );
}

/** Net saved per month as bars either side of zero. */
export function SavedBars({
  trend,
  money,
  monthLabel,
}: {
  trend: readonly MonthTotals[];
  money: (cents: number) => string;
  monthLabel: (month: string) => string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 96;
  const extent = Math.max(...trend.map((t) => Math.abs(t.net)), 1);
  const y = linear([-extent, extent], [H - 4, 4]);
  const band = Math.max(width - PAD.left - PAD.right, 1) / trend.length;
  const bar = Math.max(4, Math.min(22, band * 0.55));
  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <svg width={width} height={H} className="block" role="img" aria-hidden>
          <line
            x1={PAD.left}
            x2={width - PAD.right}
            y1={y(0)}
            y2={y(0)}
            stroke="var(--color-line-strong)"
          />
          {trend.map((t, i) => {
            const top = Math.min(y(t.net), y(0));
            const height = Math.abs(y(t.net) - y(0));
            return (
              <g
                key={t.month}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
              >
                <rect x={PAD.left + band * i} y={0} width={band} height={H} fill="transparent" />
                <motion.rect
                  x={PAD.left + band * i + (band - bar) / 2}
                  y={top}
                  width={bar}
                  height={Math.max(height, 1)}
                  rx={3}
                  fill={t.net >= 0 ? 'var(--color-success)' : 'var(--color-danger)'}
                  opacity={t.partial ? 0.5 : hover === null || hover === i ? 1 : 0.6}
                  style={{
                    transformBox: 'fill-box',
                    transformOrigin: t.net >= 0 ? 'bottom' : 'top',
                  }}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.5, ease: EASE, delay: 0.2 + Math.min(i, 25) * 0.03 }}
                />
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && trend[hover] && (
        <Tooltip x={PAD.left + band * hover + band / 2} y={0} width={width}>
          <div className="font-medium text-fg">{monthLabel(trend[hover].month)}</div>
          <div className="tnum">{money(trend[hover].net)}</div>
        </Tooltip>
      )}
    </div>
  );
}

export interface DonutSegment {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly color: string;
}

/** Where it went, by group. A gap between segments keeps neighbours apart. */
export function Donut({
  segments,
  center,
  caption,
  active,
  onActive,
  size = 208,
}: {
  segments: readonly DonutSegment[];
  center: string;
  caption: string;
  active: string | null;
  onActive: (id: string | null) => void;
  size?: number;
}) {
  const total = segments.reduce((s, x) => s + Math.max(x.value, 0), 0);
  const outer = size / 2;
  const inner = outer - 26;
  const gap = segments.length > 1 ? 0.012 : 0;
  let angle = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={caption}
      >
        {total === 0 && (
          <circle
            cx={outer}
            cy={outer}
            r={(outer + inner) / 2}
            fill="none"
            stroke="var(--color-raised)"
            strokeWidth={outer - inner}
          />
        )}
        {segments.map((s, i) => {
          const sweep = (Math.max(s.value, 0) / Math.max(total, 1)) * Math.PI * 2;
          const start = angle + gap;
          const end = angle + sweep - gap;
          angle += sweep;
          if (end <= start) return null;
          const dim = active !== null && active !== s.id;
          const grow = active === s.id ? 5 : 0;
          return (
            <motion.path
              key={s.id}
              d={arcPath(outer, outer, inner - grow / 2, outer - 2 + grow / 2 - 2, start, end)}
              fill={s.color}
              opacity={dim ? 0.3 : 1}
              onPointerEnter={() => onActive(s.id)}
              onPointerLeave={() => onActive(null)}
              style={{ transformOrigin: 'center' }}
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: dim ? 0.3 : 1, scale: 1 }}
              transition={{ duration: 0.5, ease: EASE, delay: Math.min(i, 10) * 0.05 }}
            />
          );
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="tnum text-lg font-semibold tracking-tight">{center}</span>
        <span className="max-w-28 text-2xs text-fg-muted">{caption}</span>
      </div>
    </div>
  );
}

/** Net worth over the year, as a soft area. */
export function NetWorthChart({
  points,
  money,
  compact,
  monthLabel,
}: {
  points: readonly { month: string; total: number }[];
  money: (cents: number) => string;
  compact: (cents: number) => string;
  monthLabel: (month: string) => string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 160;
  const values = points.map((p) => p.total);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = Math.max((hi - lo) * 0.15, Math.abs(hi) * 0.02, 100);
  const x = linear(
    [0, Math.max(points.length - 1, 1)],
    [PAD.left, Math.max(width - PAD.right, PAD.left + 1)],
  );
  const y = linear([lo - pad, hi + pad], [H - PAD.bottom, PAD.top]);
  const xy = points.map((p, i) => [x(i), y(p.total)] as [number, number]);
  const line = linePath(xy);

  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <svg
          width={width}
          height={H}
          className="block touch-none"
          role="img"
          aria-hidden
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const i = Math.round(
              ((e.clientX - box.left - PAD.left) / Math.max(width - PAD.left - PAD.right, 1)) *
                (points.length - 1),
            );
            setHover(i >= 0 && i < points.length ? i : null);
          }}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id="nw-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--color-series-7)" stopOpacity={0.28} />
              <stop offset="100%" stopColor="var(--color-series-7)" stopOpacity={0} />
            </linearGradient>
          </defs>
          {[lo, hi].map((v) => (
            <text
              key={v}
              x={PAD.left - 8}
              y={y(v)}
              dy="0.32em"
              textAnchor="end"
              className="tnum fill-fg-subtle text-[10px]"
            >
              {compact(v)}
            </text>
          ))}
          <motion.path
            d={areaUnder(line, xy, H - PAD.bottom)}
            fill="url(#nw-fill)"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.8 }}
          />
          <motion.path
            d={line}
            fill="none"
            stroke="var(--color-series-7)"
            strokeWidth={2}
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1.1, ease: EASE }}
          />
          {points.map((p, i) =>
            i % 2 === points.length % 2 || i === points.length - 1 ? (
              <text
                key={p.month}
                x={x(i)}
                y={H - 8}
                textAnchor="middle"
                className="fill-fg-subtle text-[10px]"
              >
                {monthLabel(p.month)}
              </text>
            ) : null,
          )}
          {xy.length > 0 && (
            <circle
              cx={xy[xy.length - 1]![0]}
              cy={xy[xy.length - 1]![1]}
              r={4}
              fill="var(--color-series-7)"
              stroke="var(--color-surface)"
              strokeWidth={2}
            />
          )}
          {hover !== null && xy[hover] && (
            <circle
              cx={xy[hover][0]}
              cy={xy[hover][1]}
              r={4}
              fill="var(--color-surface)"
              stroke="var(--color-series-7)"
              strokeWidth={2}
            />
          )}
        </svg>
      )}
      {hover !== null && points[hover] && (
        <Tooltip x={x(hover)} y={PAD.top} width={width}>
          <div className="font-medium text-fg">{monthLabel(points[hover].month)}</div>
          <div className="tnum">{money(points[hover].total)}</div>
        </Tooltip>
      )}
    </div>
  );
}
