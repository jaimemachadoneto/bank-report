import type { MonthTotals, PacePoint } from '@bank-report/shared';
import { useState, type PointerEvent, type ReactNode } from 'react';
import { areaUnder, linePath, linear, niceAxis, stepPath } from '../../lib/chart.js';
import { cn } from '../../lib/utils.js';

/*
 * The report's charts. Each one is an SVG with a fixed viewBox and a width of
 * 100%, so it scales to its column on screen and to the A4 page in print with
 * no measuring. Nothing animates: a chart that draws itself in is a chart
 * that can be printed half drawn. Colours are the shared tokens only: ink for
 * this month, the muted ink for comparisons, and the status colours where a
 * figure is over.
 */

const INK = 'var(--foreground)';
const MUTED = 'var(--muted-foreground)';
const GRID = 'var(--border)';

/** The default drawing width; a chart in a wider or narrower column passes its own. */
const W0 = 720;
const PAD = { top: 12, right: 12, bottom: 24, left: 52 };

function Axis({
  values,
  y,
  x0,
  x1,
  label,
}: {
  values: readonly number[];
  y: (v: number) => number;
  x0: number;
  x1: number;
  label: (v: number) => string;
}) {
  return (
    <g>
      {values.map((v) => (
        <g key={v}>
          <line x1={x0} x2={x1} y1={y(v)} y2={y(v)} stroke={GRID} strokeWidth={1} />
          <text
            x={x0 - 8}
            y={y(v)}
            dy="0.32em"
            textAnchor="end"
            fill={MUTED}
            fontSize={11}
            className="tnum"
          >
            {label(v)}
          </text>
        </g>
      ))}
    </g>
  );
}

/** A legend entry: a short line in the series' style, then its name. */
export function LegendItem({
  label,
  dash,
  color = INK,
  width = 2,
}: {
  label: string;
  dash?: string;
  color?: string;
  width?: number;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <svg width="18" height="8" aria-hidden>
        <line
          x1="1"
          x2="17"
          y1="4"
          y2="4"
          stroke={color}
          strokeWidth={width}
          strokeDasharray={dash}
          strokeLinecap="round"
        />
      </svg>
      {label}
    </span>
  );
}

/** A swatch legend entry for bars. */
export function SwatchItem({ label, className }: { label: string; className: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden className={cn('size-2.5 rounded-sm', className)} />
      {label}
    </span>
  );
}

function Tooltip({ x, children }: { x: number; children: ReactNode }) {
  // x is a share of the width, so the box follows the pointer at any scale.
  const left = Math.min(Math.max(x * 100, 12), 88);
  return (
    <div
      className="pointer-events-none absolute top-2 z-10 -translate-x-1/2 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-sm print:hidden"
      style={{ left: `${left}%` }}
    >
      {children}
    </div>
  );
}

export function TooltipRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="tnum font-mono font-medium">{value}</span>
    </div>
  );
}

/**
 * Cumulative spending by day: this month in ink, the budget spread over the
 * month as a typical month spends it (dashed), a typical month (dotted), and
 * a dashed projection from today to the month's end.
 */
export function PaceChart({
  width: W = W0,
  pace,
  day,
  closed,
  projected,
  money,
  compact,
  labels,
}: {
  width?: number;
  pace: readonly PacePoint[];
  day: number;
  closed: boolean;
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
  const H = 240;
  const [hover, setHover] = useState<number | null>(null);
  const days = pace.length;
  const peak = Math.max(
    ...pace.map((p) => Math.max(p.actual ?? 0, p.typical, p.budget)),
    closed ? 0 : projected,
    1,
  );
  const axis = niceAxis(peak);
  const x = linear([0, days], [PAD.left, W - PAD.right]);
  const y = linear([0, axis.max], [H - PAD.bottom, PAD.top]);

  const actual: [number, number][] = [[x(0), y(0)]];
  for (const p of pace) if (p.actual !== null) actual.push([x(p.day), y(p.actual)]);
  const actualLine = stepPath(actual);
  const line = (pick: (p: PacePoint) => number) =>
    linePath([[x(0), y(0)], ...pace.map((p) => [x(p.day), y(pick(p))] as [number, number])]);
  const today = pace[day - 1];
  const running = !closed && today !== undefined && today.actual !== null;

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - box.left) / box.width;
    const d = Math.round(((share * W - PAD.left) / (W - PAD.left - PAD.right)) * days);
    setHover(d >= 1 && d <= days ? d : null);
  };
  const hovered = hover === null ? null : pace[hover - 1];
  const ticks = [1, 5, 10, 15, 20, 25, days];

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full touch-none"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        aria-hidden
      >
        <Axis values={axis.values} y={y} x0={PAD.left} x1={W - PAD.right} label={compact} />
        {ticks.map((d) => (
          <text
            key={d}
            x={x(d)}
            y={H - 6}
            textAnchor="middle"
            fill={MUTED}
            fontSize={11}
            className="tnum"
          >
            {d}
          </text>
        ))}
        <path
          d={line((p) => p.typical)}
          fill="none"
          stroke={MUTED}
          strokeWidth={1.5}
          strokeDasharray="1 4"
          strokeLinecap="round"
        />
        <path
          d={line((p) => p.budget)}
          fill="none"
          stroke={MUTED}
          strokeWidth={1.5}
          strokeDasharray="6 4"
        />
        <path d={areaUnder(actualLine, actual, y(0))} fill={INK} fillOpacity={0.06} />
        <path d={actualLine} fill="none" stroke={INK} strokeWidth={2.25} strokeLinejoin="round" />
        {running && today && (
          <>
            <line
              x1={x(day)}
              y1={y(today.actual ?? 0)}
              x2={x(days)}
              y2={y(projected)}
              stroke={INK}
              strokeWidth={1.5}
              strokeDasharray="3 4"
            />
            <circle
              cx={x(days)}
              cy={y(projected)}
              r={3.5}
              fill="var(--card)"
              stroke={INK}
              strokeWidth={1.5}
            />
            <line
              x1={x(day)}
              x2={x(day)}
              y1={PAD.top}
              y2={H - PAD.bottom}
              stroke={GRID}
              strokeWidth={1}
            />
            <circle cx={x(day)} cy={y(today.actual ?? 0)} r={4} fill={INK} />
          </>
        )}
        {hovered && (
          <line
            x1={x(hovered.day)}
            x2={x(hovered.day)}
            y1={PAD.top}
            y2={H - PAD.bottom}
            stroke={MUTED}
            strokeWidth={1}
          />
        )}
      </svg>
      {hovered && (
        <Tooltip x={x(hovered.day) / W}>
          <div className="mb-1 font-medium">{labels.day(hovered.day)}</div>
          {hovered.actual !== null && (
            <TooltipRow label={labels.actual} value={money(hovered.actual)} />
          )}
          <TooltipRow label={labels.budget} value={money(hovered.budget)} />
          <TooltipRow label={labels.typical} value={money(hovered.typical)} />
        </Tooltip>
      )}
    </div>
  );
}

/** Income and spending side by side for each of 12 months, then what was saved. */
export function TrendChart({
  width: W = W0,
  trend,
  monthLabel,
  money,
  compact,
  labels,
}: {
  width?: number;
  trend: readonly MonthTotals[];
  monthLabel: (month: string) => string;
  money: (cents: number) => string;
  compact: (cents: number) => string;
  labels: { income: string; spending: string; saved: string };
}) {
  const H = 260;
  const NET_H = 64;
  const top = H - NET_H - 8;
  const [hover, setHover] = useState<number | null>(null);
  const peak = Math.max(...trend.map((t) => Math.max(t.income, t.spending)), 1);
  const axis = niceAxis(peak, 3);
  const y = linear([0, axis.max], [top - PAD.bottom + 12, PAD.top]);
  const slot = (W - PAD.left - PAD.right) / Math.max(trend.length, 1);
  const bar = Math.min(18, slot * 0.32);
  const netPeak = Math.max(...trend.map((t) => Math.abs(t.net)), 1);
  const netMid = top + 8 + NET_H / 2;
  const netY = (v: number) => netMid - (v / netPeak) * (NET_H / 2 - 4);

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const i = Math.floor((((event.clientX - box.left) / box.width) * W - PAD.left) / slot);
    setHover(i >= 0 && i < trend.length ? i : null);
  };
  const hovered = hover === null ? null : trend[hover];

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full touch-none"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        aria-hidden
      >
        <Axis values={axis.values} y={y} x0={PAD.left} x1={W - PAD.right} label={compact} />
        {trend.map((t, i) => {
          const cx = PAD.left + slot * i + slot / 2;
          const active = hover === i;
          return (
            <g key={t.month} opacity={hover === null || active ? 1 : 0.45}>
              <rect
                x={cx - bar - 1}
                y={y(t.income)}
                width={bar}
                height={Math.max(0, y(0) - y(t.income))}
                rx={2}
                fill={MUTED}
                fillOpacity={0.45}
              />
              <rect
                x={cx + 1}
                y={y(t.spending)}
                width={bar}
                height={Math.max(0, y(0) - y(t.spending))}
                rx={2}
                fill={INK}
                fillOpacity={t.partial ? 0.55 : 1}
              />
              <text
                x={cx}
                y={top + 4}
                textAnchor="middle"
                fill={MUTED}
                fontSize={11}
                fontWeight={t.partial ? 600 : 400}
              >
                {monthLabel(t.month)}
              </text>
              <rect
                x={cx - bar / 2}
                y={Math.min(netY(t.net), netMid)}
                width={bar}
                height={Math.max(1, Math.abs(netY(t.net) - netMid))}
                rx={1.5}
                fill={t.net >= 0 ? 'var(--success)' : 'var(--destructive)'}
                fillOpacity={t.partial ? 0.55 : 0.9}
              />
            </g>
          );
        })}
        <line x1={PAD.left} x2={W - PAD.right} y1={netMid} y2={netMid} stroke={GRID} />
        <text x={PAD.left - 8} y={netMid} dy="0.32em" textAnchor="end" fill={MUTED} fontSize={11}>
          {labels.saved}
        </text>
      </svg>
      {hovered && hover !== null && (
        <Tooltip x={(PAD.left + slot * hover + slot / 2) / W}>
          <div className="mb-1 font-medium capitalize">{monthLabel(hovered.month)}</div>
          <TooltipRow label={labels.income} value={money(hovered.income)} />
          <TooltipRow label={labels.spending} value={money(hovered.spending)} />
          <TooltipRow label={labels.saved} value={money(hovered.net)} />
        </Tooltip>
      )}
    </div>
  );
}

/** Total across every account at each month's end. */
export function NetWorthChart({
  width: W = W0,
  points,
  monthLabel,
  compact,
  money,
}: {
  width?: number;
  points: readonly { month: string; total: number }[];
  monthLabel: (month: string) => string;
  compact: (cents: number) => string;
  money: (cents: number) => string;
}) {
  const H = 180;
  const [hover, setHover] = useState<number | null>(null);
  const values = points.map((p) => p.total);
  const lo = Math.min(...values, 0);
  const axis = niceAxis(Math.max(...values, 1) - Math.min(lo, 0), 3);
  const x = linear([0, Math.max(points.length - 1, 1)], [PAD.left, W - PAD.right]);
  const y = linear([lo, lo + axis.max], [H - PAD.bottom, PAD.top]);
  const pts = points.map((p, i) => [x(i), y(p.total)] as [number, number]);
  const path = linePath(pts);
  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = ((event.clientX - box.left) / box.width) * W;
    const i = Math.round(((share - PAD.left) / (W - PAD.left - PAD.right)) * (points.length - 1));
    setHover(i >= 0 && i < points.length ? i : null);
  };
  const hovered = hover === null ? null : points[hover];

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full touch-none"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        aria-hidden
      >
        <Axis
          values={axis.values.map((v) => v + lo)}
          y={y}
          x0={PAD.left}
          x1={W - PAD.right}
          label={compact}
        />
        <path d={areaUnder(path, pts, y(lo))} fill={INK} fillOpacity={0.06} />
        <path d={path} fill="none" stroke={INK} strokeWidth={2} strokeLinejoin="round" />
        {pts.map(([px, py], i) => (
          <g key={points[i]!.month}>
            <circle cx={px} cy={py} r={hover === i ? 4 : 2.5} fill={INK} />
            <text x={px} y={H - 6} textAnchor="middle" fill={MUTED} fontSize={11}>
              {monthLabel(points[i]!.month)}
            </text>
          </g>
        ))}
      </svg>
      {hovered && hover !== null && (
        <Tooltip x={x(hover) / W}>
          <div className="mb-1 font-medium capitalize">{monthLabel(hovered.month)}</div>
          <span className="tnum font-mono">{money(hovered.total)}</span>
        </Tooltip>
      )}
    </div>
  );
}

/** Twelve months of one category, the last one to date. */
export function Sparkline({
  values,
  className,
}: {
  values: readonly number[];
  className?: string;
}) {
  const w = 72;
  const h = 20;
  const peak = Math.max(...values, 1);
  const x = linear([0, Math.max(values.length - 1, 1)], [1, w - 3]);
  const y = linear([0, peak], [h - 2, 2]);
  const pts = values.map((v, i) => [x(i), y(v)] as [number, number]);
  const last = pts.at(-1);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={cn('h-5 w-[72px]', className)} aria-hidden>
      <path
        d={linePath(pts)}
        fill="none"
        stroke={MUTED}
        strokeWidth={1.25}
        strokeLinejoin="round"
      />
      {last && <circle cx={last[0]} cy={last[1]} r={2} fill={INK} />}
    </svg>
  );
}

/**
 * Spent against a reference, as a bar: ink up to what was spent, the part past
 * the reference in the destructive colour, and a tick where the plan stands
 * today. The track is the whole reference, or the spending when that is larger.
 */
export function BudgetMeter({
  spent,
  reference,
  planByToday,
  tone = 'ink',
  size = 'sm',
}: {
  spent: number;
  reference: number;
  planByToday?: number | null;
  tone?: 'ink' | 'warning' | 'destructive';
  size?: 'sm' | 'lg';
}) {
  const scale = Math.max(reference, spent, 1);
  const within = Math.min(spent, reference > 0 ? reference : spent);
  const over = reference > 0 ? Math.max(0, spent - reference) : 0;
  const pct = (v: number) => `${(Math.max(0, v) / scale) * 100}%`;
  return (
    <div
      className={cn(
        'relative w-full overflow-visible rounded-full bg-muted',
        size === 'lg' ? 'h-3' : 'h-1.5',
      )}
    >
      <div
        className={cn(
          'absolute inset-y-0 left-0 rounded-l-full',
          over === 0 && 'rounded-r-full',
          tone === 'warning'
            ? 'bg-warning'
            : tone === 'destructive'
              ? 'bg-destructive'
              : 'bg-foreground',
        )}
        style={{ width: pct(within) }}
      />
      {over > 0 && (
        <div
          className="absolute inset-y-0 rounded-r-full bg-destructive"
          style={{ left: pct(reference), width: pct(over) }}
        />
      )}
      {reference > 0 && spent > reference && (
        <div
          className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground"
          style={{ left: pct(reference) }}
        />
      )}
      {planByToday !== undefined &&
        planByToday !== null &&
        planByToday > 0 &&
        planByToday < scale && (
          <div
            className={cn(
              'absolute w-0.5 -translate-x-1/2 rounded-full bg-foreground ring-2 ring-card',
              size === 'lg' ? '-inset-y-1.5' : '-inset-y-1',
            )}
            style={{ left: pct(planByToday) }}
          />
        )}
    </div>
  );
}
