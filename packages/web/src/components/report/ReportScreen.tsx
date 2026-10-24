import type {
  CategoryStatus,
  CheckinList,
  InsightSeverity,
  MonthlyReport,
  MonthTotals,
  MoveEnd,
  RecurringStatus,
  ReportCategory,
  ReportInsight,
} from '@bank-report/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Info,
  OctagonAlert,
  Printer,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../../lib/api.js';
import {
  formatCents,
  formatCompact,
  formatDate,
  formatDateShort,
  formatDelta,
  formatMoney,
  formatMonth,
  formatPercent,
} from '../../lib/format.js';
import { useI18n } from '../../lib/i18n/index.js';
import {
  budgetStatus,
  monthFromHash,
  reportHash,
  staleAccounts,
  type BudgetVerdict,
} from '../../lib/report-view.js';
import { cn } from '../../lib/utils.js';
import { Button, Notice, Skeleton } from '../primitives.js';
import { Badge, type BadgeProps } from '../ui/badge.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card.js';
import {
  BudgetMeter,
  LegendItem,
  NetWorthChart,
  PaceChart,
  Sparkline,
  SwatchItem,
  TrendChart,
} from './charts.js';
import { CheckinPanel } from './CheckinPanel.js';

type BadgeVariant = NonNullable<BadgeProps['variant']>;

const CATEGORY_BADGE: Record<CategoryStatus, BadgeVariant> = {
  over: 'destructive',
  near: 'warning',
  ahead: 'warning',
  ok: 'success',
  unbudgeted: 'neutral',
  idle: 'neutral',
};

const RECURRING_BADGE: Record<RecurringStatus, BadgeVariant> = {
  charged: 'success',
  price_changed: 'warning',
  upcoming: 'neutral',
  missing: 'warning',
  new: 'neutral',
};

const VERDICT_BADGE: Record<BudgetVerdict, BadgeVariant> = {
  on_plan: 'success',
  under: 'success',
  ahead: 'warning',
  over: 'destructive',
  no_budget: 'neutral',
};

const SEVERITY: Record<InsightSeverity, { badge: BadgeVariant; icon: ReactNode }> = {
  critical: { badge: 'destructive', icon: <OctagonAlert className="size-4" aria-hidden /> },
  warning: { badge: 'warning', icon: <TriangleAlert className="size-4" aria-hidden /> },
  info: { badge: 'neutral', icon: <Info className="size-4" aria-hidden /> },
  good: { badge: 'success', icon: <CircleCheck className="size-4" aria-hidden /> },
};

/** Formatters bound to the reader's language, made once per render of the report. */
function useFormat() {
  const { t } = useI18n();
  return useMemo(
    () => ({
      money: (c: number) => formatMoney(c, t.locale),
      cents: (c: number) => formatCents(c, t.locale),
      compact: (c: number) => formatCompact(c, t.locale),
      date: (iso: string) => formatDateShort(iso, t.locale),
      longDate: (iso: string) => formatDate(iso, t.locale),
      month: (m: string, short = false) => formatMonth(m, t.locale, short),
      percent: (v: number | null) => formatPercent(v, t.locale),
      delta: (a: number, b: number) => formatDelta(a, b, t.locale),
    }),
    [t.locale],
  );
}
type Format = ReturnType<typeof useFormat>;

/**
 * The monthly report. A running month reads as a check-in: where spending
 * stands against the budget today, and where the month is heading. A month
 * that has ended reads as its close: the final figures against the budget,
 * the month before and the average. The Print button gives either one as an
 * A4 record, through the browser's own print.
 */
export function ReportScreen({ onOpenInbox }: { onOpenInbox: () => void }) {
  const { t } = useI18n();
  const fmt = useFormat();
  const months = useQuery({ queryKey: ['report-months'], queryFn: api.listReportMonths });
  const [picked, setPicked] = useState<string | null>(() => monthFromHash(window.location.hash));
  const month = picked ?? months.data?.current ?? null;

  // The address names the month, so a month can be bookmarked or printed again.
  useEffect(() => {
    if (month && window.location.hash !== reportHash(month)) {
      window.history.replaceState(null, '', reportHash(month));
    }
  }, [month]);

  // The data is refreshed right before a check-in, so each open asks Actual
  // to sync first rather than trusting a cached budget.
  const report = useQuery({
    queryKey: ['report', month],
    queryFn: () => api.getReport(month!, true),
    enabled: month !== null,
    staleTime: 60_000,
  });

  const queryClient = useQueryClient();
  const checkins = useQuery({
    queryKey: ['checkins', month],
    queryFn: () => api.listCheckins(month!),
    enabled: month !== null,
  });
  const start = useMutation({
    mutationFn: () => api.startCheckin(month!),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['checkins', month] }),
  });

  const list = months.data?.months ?? [];
  const index = month ? list.indexOf(month) : -1;
  const previous = index > 0 ? list[index - 1] : undefined;
  const next = index >= 0 && index < list.length - 1 ? list[index + 1] : undefined;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === 'ArrowLeft' && previous) setPicked(previous);
      if (event.key === 'ArrowRight' && next) setPicked(next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previous, next]);

  const data = report.data;
  const title = month ? fmt.month(month) : '';
  // Starting the check-in is the action of this view until there is one for
  // the report's day; after that, printing it is.
  const canStart =
    data !== undefined &&
    checkins.data !== undefined &&
    !checkins.data.checkins.some((c) => c.heldOn === data.asOf);

  return (
    <div className="space-y-6 print:space-y-4">
      {/* On paper: what this is and when it was true. */}
      {data && (
        <div className="hidden items-end justify-between border-b pb-3 print:flex">
          <div>
            <p className="text-xs text-muted-foreground">{t.app.name}</p>
            <h1 className="text-2xl font-bold tracking-tight">
              {t.report.printTitle(title.charAt(0).toUpperCase() + title.slice(1))}
            </h1>
          </div>
          <div className="text-right text-xs text-muted-foreground">
            <p>{data.closed ? t.report.mode.closed : t.report.asOf(fmt.longDate(data.asOf))}</p>
            <p>{t.report.printed(fmt.longDate(new Date().toISOString().slice(0, 10)))}</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="size-8 px-0"
            aria-label={t.report.previous}
            disabled={!previous}
            onClick={() => previous && setPicked(previous)}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <div className="min-w-48">
            <h1 className="text-2xl font-bold capitalize tracking-tight">
              {month ? title : <Skeleton className="h-8 w-40" />}
            </h1>
            {data && (
              <p className="text-xs text-muted-foreground">
                {data.closed
                  ? t.report.mode.closed
                  : t.report.mode.running(data.day, data.daysInMonth)}
              </p>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="size-8 px-0"
            aria-label={t.report.next}
            disabled={!next}
            onClick={() => next && setPicked(next)}
          >
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => void report.refetch()}
            disabled={report.isFetching}
          >
            <RefreshCw
              className={cn('size-3.5', report.isFetching && 'animate-spin')}
              aria-hidden
            />
            {t.report.refresh}
          </Button>
          <Button
            variant={canStart ? 'secondary' : 'primary'}
            onClick={() => window.print()}
            disabled={!data}
          >
            <Printer className="size-3.5" aria-hidden />
            {t.report.print}
          </Button>
          {canStart && (
            <Button variant="primary" onClick={() => start.mutate()} disabled={start.isPending}>
              {t.report.checkin.start}
            </Button>
          )}
        </div>
      </div>

      {report.isError ? (
        <Notice tone="danger">
          {t.report.loadFailed} {String(report.error)}
        </Notice>
      ) : !data ? (
        <ReportSkeleton />
      ) : (
        <Report
          key={data.month}
          report={data}
          fmt={fmt}
          onOpenInbox={onOpenInbox}
          checkins={checkins.data}
          onStart={() => start.mutate()}
          starting={start.isPending}
        />
      )}
    </div>
  );
}

function Report({
  report,
  fmt,
  onOpenInbox,
  checkins,
  onStart,
  starting,
}: {
  report: MonthlyReport;
  fmt: Format;
  onOpenInbox: () => void;
  checkins: CheckinList | undefined;
  onStart: () => void;
  starting: boolean;
}) {
  const { t } = useI18n();
  const [highlight, setHighlight] = useState<string | null>(null);
  const [onlyNew, setOnlyNew] = useState(false);
  const fresh = report.transactions.filter((t) => t.isNew);

  const focusCategory = (id: string) => {
    setHighlight(id);
    document.getElementById(`cat-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => setHighlight((h) => (h === id ? null : h)), 2000);
  };

  return (
    <div className="space-y-6 print:space-y-4">
      <DataReady report={report} fmt={fmt} onOpenInbox={onOpenInbox} />

      {report.since && (
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <p className="flex items-center gap-2 text-sm">
            <NewBadge />
            {t.report.fresh.since(fmt.longDate(report.since), fresh.length)}
          </p>
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={onlyNew}
            onClick={() => setOnlyNew((v) => !v)}
            className={cn(onlyNew && 'bg-accent text-foreground')}
          >
            {t.report.fresh.onlyNew}
          </Button>
        </div>
      )}

      {report.discrepancies.length > 0 && (
        <Notice tone="warn">
          {t.report.discrepancy(report.discrepancies.map((d) => d.name).join(', '))}
        </Notice>
      )}

      <div className="grid gap-4 lg:grid-cols-3 print:grid-cols-3">
        <StatusCard report={report} fmt={fmt} />
        <Totals report={report} fmt={fmt} />
      </div>

      <Insights
        insights={onlyNew ? report.insights.filter((i) => i.isNew) : report.insights}
        fmt={fmt}
        onFocus={focusCategory}
      />

      {report.since && fresh.length > 0 && (
        <NewSince report={report} since={report.since} fmt={fmt} />
      )}

      <BudgetTable report={report} fmt={fmt} highlight={highlight} onlyNew={onlyNew} />

      {report.envelope && <Moves report={report} fmt={fmt} />}

      <div className="grid gap-4 lg:grid-cols-3 print:grid-cols-3">
        <Card className="print-block lg:col-span-2 print:col-span-2">
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>{t.report.sections.pace}</CardTitle>
            <div className="flex flex-wrap gap-3">
              <LegendItem label={t.report.pace.actual} />
              <LegendItem label={t.report.pace.budget} dash="6 4" color="var(--muted-foreground)" />
              <LegendItem
                label={t.report.pace.typical}
                dash="1 4"
                color="var(--muted-foreground)"
              />
              {!report.closed && (
                <LegendItem label={t.report.pace.projection} dash="3 4" width={1.5} />
              )}
            </div>
          </CardHeader>
          <CardContent>
            <PaceChart
              pace={report.pace}
              day={report.day}
              closed={report.closed}
              projected={report.headline.projectedSpending}
              money={fmt.money}
              compact={fmt.compact}
              labels={t.report.pace}
            />
          </CardContent>
        </Card>
        <ByGroup report={report} fmt={fmt} />
      </div>

      <Card className="print-block">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>{t.report.sections.trend}</CardTitle>
          <div className="flex flex-wrap gap-3">
            <SwatchItem label={t.report.trend.income} className="bg-muted-foreground/45" />
            <SwatchItem label={t.report.trend.spending} className="bg-foreground" />
            <SwatchItem label={t.report.trend.saved} className="bg-success" />
          </div>
        </CardHeader>
        <CardContent>
          <TrendChart
            width={1080}
            trend={report.trend}
            monthLabel={(m) => fmt.month(m, true)}
            money={fmt.money}
            compact={fmt.compact}
            labels={t.report.trend}
          />
          <TrendTable trend={report.trend} fmt={fmt} />
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2 print:grid-cols-2">
        <Merchants report={report} fmt={fmt} />
        <Recurring report={report} fmt={fmt} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2 print:grid-cols-2">
        <Largest report={report} fmt={fmt} onlyNew={onlyNew} />
        <Accounts report={report} fmt={fmt} />
      </div>

      <CheckinPanel
        month={report.month}
        day={report.asOf}
        list={checkins}
        onStart={onStart}
        starting={starting}
      />
    </div>
  );
}

function NewBadge() {
  const { t } = useI18n();
  return (
    <Badge variant="neutral" className="bg-primary/10 before:bg-primary">
      {t.report.fresh.badge}
    </Badge>
  );
}

/** Every transaction the previous check-in this month had not seen. */
function NewSince({ report, since, fmt }: { report: MonthlyReport; since: string; fmt: Format }) {
  const { t } = useI18n();
  const names = new Map(report.categories.map((c) => [c.id, c.name]));
  const fresh = report.transactions.filter((x) => x.isNew);
  return (
    <Card className="print-block">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{t.report.fresh.title(fmt.longDate(since))}</CardTitle>
        <NewBadge />
      </CardHeader>
      <CardContent>
        <SimpleTable
          head={[t.report.col.date, t.report.col.payee, t.report.col.category, t.report.col.amount]}
          alignRight={[3]}
          rows={fresh.map((x) => [
            <span key="d" className="tnum font-mono text-muted-foreground">
              {fmt.date(x.date)}
            </span>,
            x.payee ?? '—',
            <span key="c" className="text-muted-foreground">
              {(x.categoryId && names.get(x.categoryId)) || t.report.uncategorised}
            </span>,
            <span key="a" className={x.kind === 'income' ? 'text-success' : undefined}>
              {fmt.cents(x.amount)}
            </span>,
          ])}
        />
      </CardContent>
    </Card>
  );
}

/* ── Is the data ready? ─────────────────────────────────────────────────── */

function DataReady({
  report,
  fmt,
  onOpenInbox,
}: {
  report: MonthlyReport;
  fmt: Format;
  onOpenInbox: () => void;
}) {
  const { t } = useI18n();
  const stale = staleAccounts(report.accounts);
  const onBudget = report.accounts.filter((a) => !a.offbudget);
  const allCurrent = stale.length === 0 && report.uncategorised.count === 0;

  return (
    <Card
      className={cn(
        'print-block px-4 py-3 shadow-none',
        allCurrent ? 'bg-card' : 'border-warning/40 bg-warning/5',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className="flex items-center gap-2 font-medium">
          {allCurrent ? (
            <CircleCheck className="size-4 text-success" aria-hidden />
          ) : (
            <TriangleAlert className="size-4 text-warning" aria-hidden />
          )}
          {allCurrent
            ? t.report.dataReady.allCurrent
            : stale.length > 0
              ? t.report.staleAccounts(stale.length)
              : t.report.dataReady.title}
        </span>
        {report.uncategorised.count > 0 && (
          <Badge variant="warning">
            {t.report.dataReady.uncategorised(report.uncategorised.count)} ·{' '}
            {fmt.cents(report.uncategorised.amount)}
          </Badge>
        )}
        {!allCurrent && (
          <Button
            variant="secondary"
            size="sm"
            className="ml-auto print:hidden"
            onClick={onOpenInbox}
          >
            {t.report.dataReady.addStatements}
          </Button>
        )}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
        {onBudget.map((a) => {
          const isStale = stale.includes(a);
          return (
            <li key={a.id} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className={cn(
                  'size-1.5 rounded-full',
                  isStale ? 'bg-warning' : a.latestDate ? 'bg-success' : 'bg-muted-foreground',
                )}
              />
              <span className="text-foreground">{a.name}</span>
              {a.latestDate
                ? t.report.dataReady.upTo(fmt.date(a.latestDate))
                : t.report.dataReady.noData}
              {isStale && a.daysBehind !== null && (
                <span className="text-foreground">· {t.report.dataReady.behind(a.daysBehind)}</span>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/* ── Budget status: the follow-up ───────────────────────────────────────── */

function StatusCard({ report, fmt }: { report: MonthlyReport; fmt: Format }) {
  const { t } = useI18n();
  const s = budgetStatus(report);
  const tb = t.report.budgetStatus;
  const average = report.budgetSource === 'average';
  const last = report.headline.lastMonthSameDay;
  const vsLast = fmt.delta(s.spent, last.spending);

  return (
    <Card className="print-block lg:col-span-2 print:col-span-2">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{tb.title}</CardTitle>
        <Badge variant={VERDICT_BADGE[s.verdict]}>{tb.verdict[s.verdict]}</Badge>
      </CardHeader>
      <CardContent className="space-y-5">
        <div>
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="tnum text-3xl font-semibold tracking-tight">{fmt.money(s.spent)}</span>
            <span className="text-sm text-muted-foreground">
              {average
                ? tb.spentOfAverage(fmt.money(s.reference))
                : tb.spentOf(fmt.money(s.reference))}
            </span>
          </p>
          {average && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t.report.hero.averageReference(report.headline.averageMonths)}
            </p>
          )}
        </div>

        <div className="space-y-2">
          <BudgetMeter
            spent={s.spent}
            reference={s.reference}
            planByToday={report.closed ? null : s.expectedByNow}
            tone={s.verdict === 'over' ? 'destructive' : 'ink'}
            size="lg"
          />
          {!report.closed && s.reference > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span aria-hidden className="h-3 w-0.5 rounded-full bg-foreground" />
                {tb.planByToday}{' '}
                <span className="tnum font-mono text-foreground">{fmt.money(s.expectedByNow)}</span>
              </span>
              <span className="text-foreground">
                {s.vsPlan >= 0
                  ? tb.vsPlanMore(fmt.money(s.vsPlan))
                  : tb.vsPlanLess(fmt.money(-s.vsPlan))}
              </span>
            </div>
          )}
        </div>

        <dl className="grid grid-cols-1 gap-4 border-t pt-4 sm:grid-cols-3 print:grid-cols-3">
          {s.left >= 0 ? (
            <Figure
              label={report.closed ? tb.finishedUnder : tb.left}
              value={fmt.money(s.left)}
              note={
                !report.closed && s.daysLeft > 0 ? tb.perDay(fmt.money(s.perDay), s.daysLeft) : null
              }
            />
          ) : (
            <Figure label={tb.overBy} value={fmt.money(-s.left)} tone="destructive" />
          )}
          {report.closed ? (
            <Figure
              label={tb.savingsRate}
              value={
                report.headline.current.savingsRate === null
                  ? '—'
                  : fmt.percent(report.headline.current.savingsRate)
              }
            />
          ) : (
            <Figure
              label={tb.projected}
              value={fmt.money(s.projected)}
              note={
                s.reference > 0
                  ? s.projectedOver > 0
                    ? tb.projectedOver(fmt.money(s.projectedOver))
                    : tb.projectedUnder(fmt.money(-s.projectedOver))
                  : null
              }
              tone={s.reference > 0 && s.projectedOver > 0 ? 'warning' : undefined}
            />
          )}
          <Figure
            label={report.closed ? t.report.kpi.vsLastMonth : t.report.kpi.vsSameDay}
            value={vsLast ?? '—'}
            note={fmt.money(last.spending)}
            trend={vsLast === null ? null : s.spent > last.spending ? 'worse' : 'better'}
          />
        </dl>
      </CardContent>
    </Card>
  );
}

function Figure({
  label,
  value,
  note,
  tone,
  trend,
}: {
  label: string;
  value: string;
  note?: string | null;
  tone?: 'warning' | 'destructive' | undefined;
  trend?: 'better' | 'worse' | null;
}) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 flex items-center gap-1.5">
        {tone && (
          <span
            aria-hidden
            className={cn(
              'size-2 rounded-full',
              tone === 'warning' ? 'bg-warning' : 'bg-destructive',
            )}
          />
        )}
        {trend &&
          (trend === 'worse' ? (
            <ArrowUpRight className="size-4 text-destructive" aria-hidden />
          ) : (
            <ArrowDownRight className="size-4 text-success" aria-hidden />
          ))}
        <span className="tnum text-lg font-semibold">{value}</span>
      </dd>
      {note && <dd className="mt-0.5 text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

/** Income, spending and what was saved, each against last month and the average. */
function Totals({ report, fmt }: { report: MonthlyReport; fmt: Format }) {
  const { t } = useI18n();
  const { current, lastMonthSameDay: last, average } = report.headline;
  const rows: { label: string; pick: (m: MonthTotals) => number; higherIsBetter: boolean }[] = [
    { label: t.report.kpi.income, pick: (m) => m.income, higherIsBetter: true },
    { label: t.report.kpi.spending, pick: (m) => m.spending, higherIsBetter: false },
    { label: t.report.kpi.net, pick: (m) => m.net, higherIsBetter: true },
  ];

  return (
    <Card className="print-block">
      <CardHeader>
        <CardTitle>{t.report.sections.totals}</CardTitle>
        <CardDescription>
          {report.closed ? t.report.kpi.vsLastMonth : t.report.kpi.vsSameDay}
          {report.closed && average ? ` · ${t.report.kpi.vsAverage}` : ''}
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-y">
        {rows.map((row) => {
          const value = row.pick(current);
          const vsLast = fmt.delta(value, row.pick(last));
          const vsAvg = report.closed && average ? fmt.delta(value, row.pick(average)) : null;
          return (
            <div key={row.label} className="flex items-baseline justify-between gap-3 py-2.5">
              <div>
                <div className="text-xs text-muted-foreground">{row.label}</div>
                <div className="tnum text-lg font-semibold">{fmt.money(value)}</div>
              </div>
              <div className="flex flex-col items-end gap-1 text-xs">
                <Delta
                  text={vsLast}
                  better={value >= row.pick(last) === row.higherIsBetter}
                  title={report.closed ? t.report.kpi.vsLastMonth : t.report.kpi.vsSameDay}
                />
                {vsAvg !== null && average && (
                  <Delta
                    text={vsAvg}
                    better={value >= row.pick(average) === row.higherIsBetter}
                    title={t.report.kpi.vsAverage}
                  />
                )}
              </div>
            </div>
          );
        })}
        <div className="flex items-baseline justify-between pt-2.5 text-xs">
          <span className="text-muted-foreground">{t.report.budgetStatus.savingsRate}</span>
          <span className="tnum font-medium">
            {current.savingsRate === null
              ? t.report.budgetStatus.noRate
              : fmt.percent(current.savingsRate)}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function Delta({ text, better, title }: { text: string | null; better: boolean; title: string }) {
  if (text === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="tnum inline-flex items-center gap-1" title={title}>
      <span
        aria-hidden
        className={cn('size-1.5 rounded-full', better ? 'bg-success' : 'bg-destructive')}
      />
      {text}
      <span className="sr-only">{title}</span>
    </span>
  );
}

/* ── What stands out ────────────────────────────────────────────────────── */

function Insights({
  insights,
  fmt,
  onFocus,
}: {
  insights: readonly ReportInsight[];
  fmt: Format;
  onFocus: (categoryId: string) => void;
}) {
  const { t } = useI18n();
  const format = { money: fmt.cents, date: fmt.date };

  return (
    <Card className="print-block">
      <CardHeader>
        <CardTitle>{t.report.sections.insights}</CardTitle>
      </CardHeader>
      <CardContent>
        {insights.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.report.noInsights}</p>
        ) : (
          <ul className="grid gap-x-6 gap-y-1 md:grid-cols-2 print:grid-cols-2">
            {insights.map((insight) => {
              const sentence = t.report.insight[insight.kind](insight.params, format);
              const style = SEVERITY[insight.severity];
              const ref = insight.ref;
              const content = (
                <>
                  <span
                    className={cn(
                      'mt-0.5 shrink-0',
                      insight.severity === 'critical' && 'text-destructive',
                      insight.severity === 'warning' && 'text-warning',
                      insight.severity === 'good' && 'text-success',
                      insight.severity === 'info' && 'text-muted-foreground',
                    )}
                  >
                    {style.icon}
                  </span>
                  <span>
                    {sentence}
                    {insight.isNew && (
                      <span className="ml-2 inline-block align-middle">
                        <NewBadge />
                      </span>
                    )}
                  </span>
                </>
              );
              return (
                <li key={insight.key}>
                  {ref?.type === 'category' ? (
                    <button
                      type="button"
                      onClick={() => onFocus(ref.id)}
                      className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {content}
                    </button>
                  ) : (
                    <div className="flex items-start gap-2.5 px-2 py-1.5 text-sm">{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/* ── Budget vs actual ───────────────────────────────────────────────────── */

function BudgetTable({
  report,
  fmt,
  highlight,
  onlyNew,
}: {
  report: MonthlyReport;
  fmt: Format;
  highlight: string | null;
  onlyNew: boolean;
}) {
  const { t } = useI18n();
  const average = report.budgetSource === 'average';
  const { envelope } = report;
  const byGroup = new Map<string, ReportCategory[]>();
  for (const c of report.categories) {
    if (onlyNew && !c.isNew) continue;
    const list = byGroup.get(c.groupId) ?? [];
    list.push(c);
    byGroup.set(c.groupId, list);
  }
  const head = 'px-3 py-2 text-right text-xs font-medium text-muted-foreground';

  return (
    <Card className="overflow-hidden">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{t.report.sections.budget}</CardTitle>
        {!report.closed && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden className="h-3 w-0.5 rounded-full bg-foreground" />
            {t.report.budgetStatus.planByToday}
          </span>
        )}
      </CardHeader>
      {envelope && (
        <CardContent className="space-y-2">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Figure
              label={t.report.envelope.toBudget}
              value={fmt.money(envelope.toBudget)}
              tone={envelope.toBudget < 0 ? 'destructive' : undefined}
            />
            <Figure label={t.report.envelope.carriedIn} value={fmt.money(envelope.carriedIn)} />
            <Figure label={t.report.envelope.assigned} value={fmt.money(envelope.assigned)} />
            <Figure
              label={t.report.envelope.available}
              value={fmt.money(envelope.available)}
              tone={envelope.available < 0 ? 'destructive' : undefined}
            />
          </dl>
          {envelope.overspentCount > 0 && (
            <Badge variant="destructive">
              {t.report.envelope.overspent(envelope.overspentCount)}
            </Badge>
          )}
        </CardContent>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-sm">
          <thead>
            <tr className="border-y bg-muted/50">
              <th className={cn(head, 'text-left')}>{t.report.col.category}</th>
              {envelope ? (
                <>
                  <th className={head}>{t.report.col.carriedIn}</th>
                  <th className={head}>{t.report.col.assigned}</th>
                </>
              ) : (
                <th className={head}>{average ? t.report.col.average : t.report.col.budgeted}</th>
              )}
              <th className={head}>{t.report.col.spent}</th>
              <th className={head}>{t.report.col.left}</th>
              <th className={cn(head, 'w-[22%] text-left')}>{t.report.col.progress}</th>
              <th className={cn(head, 'text-left')}>{t.report.col.status}</th>
              <th className={cn(head, 'hidden md:table-cell print:table-cell')}>
                {t.report.col.trend}
              </th>
            </tr>
          </thead>
          {report.groups
            .filter((g) => !onlyNew || byGroup.has(g.id))
            .map((g) => (
              <tbody key={g.id} className="print-block">
                <tr className="border-b bg-muted/25">
                  <th
                    scope="rowgroup"
                    className="px-3 pb-1.5 pt-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                  >
                    {g.name}
                  </th>
                  {(envelope ? [g.carriedIn, g.assigned] : [g.reference]).map((value, i) => (
                    <td
                      key={i}
                      className="tnum whitespace-nowrap px-3 pb-1.5 pt-3 text-right font-mono text-xs text-muted-foreground"
                    >
                      {fmt.money(value)}
                    </td>
                  ))}
                  <td className="tnum whitespace-nowrap px-3 pb-1.5 pt-3 text-right font-mono text-xs font-medium">
                    {fmt.money(g.spent)}
                  </td>
                  <td className="tnum whitespace-nowrap px-3 pb-1.5 pt-3 text-right font-mono text-xs text-muted-foreground">
                    {fmt.money(g.reference - g.spent)}
                  </td>
                  <td colSpan={3} />
                </tr>
                {(byGroup.get(g.id) ?? []).map((c) => (
                  <tr
                    key={c.id}
                    id={`cat-${c.id}`}
                    className={cn(
                      'border-b transition-colors last:border-b-0',
                      highlight === c.id && 'bg-accent',
                    )}
                  >
                    <td className="px-3 py-2 pl-5">
                      <span className="flex items-center gap-2">
                        {c.name}
                        {c.isNew && <NewBadge />}
                      </span>
                      {envelope && c.moved !== 0 && (
                        <span className="tnum text-xs text-muted-foreground">
                          {t.report.envelope.moved(signed(c.moved, fmt.money))}
                        </span>
                      )}
                    </td>
                    {(envelope ? [c.carriedIn, c.assigned] : [c.reference]).map((value, i) => (
                      <td
                        key={i}
                        className="tnum whitespace-nowrap px-3 py-2 text-right font-mono text-muted-foreground"
                      >
                        {fmt.money(value)}
                      </td>
                    ))}
                    <td className="tnum whitespace-nowrap px-3 py-2 text-right font-mono font-medium">
                      {fmt.money(c.spent)}
                    </td>
                    <td
                      className={cn(
                        'tnum whitespace-nowrap px-3 py-2 text-right font-mono',
                        c.remaining < 0 ? 'text-destructive' : 'text-muted-foreground',
                      )}
                    >
                      {fmt.money(c.remaining)}
                    </td>
                    <td className="px-3 py-2">
                      <BudgetMeter
                        spent={c.spent}
                        reference={c.reference}
                        planByToday={report.closed ? null : c.expectedByNow}
                        tone={c.status === 'over' ? 'destructive' : 'ink'}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant={CATEGORY_BADGE[c.status]}>{t.report.status[c.status]}</Badge>
                    </td>
                    <td className="hidden px-3 py-2 md:table-cell print:table-cell">
                      <Sparkline values={c.series} className="ml-auto block" />
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          <tfoot>
            {report.uncategorised.count > 0 && (
              <tr className="border-t">
                <td className="px-3 py-2">
                  <div>{t.report.uncategorised}</div>
                  <div className="text-xs text-muted-foreground">{t.report.uncategorisedNote}</div>
                </td>
                <td colSpan={envelope ? 2 : 1} />
                <td className="tnum whitespace-nowrap px-3 py-2 text-right font-mono">
                  {fmt.cents(report.uncategorised.amount)}
                </td>
                <td colSpan={2} />
                <td className="px-3 py-2">
                  <Badge variant="warning">
                    {t.report.dataReady.uncategorised(report.uncategorised.count)}
                  </Badge>
                </td>
                <td className="hidden md:table-cell print:table-cell" />
              </tr>
            )}
            <tr className="border-t bg-muted/50 font-semibold">
              <td className="px-3 py-2.5">{t.report.total}</td>
              {envelope && (
                <td className="tnum whitespace-nowrap px-3 py-2.5 text-right font-mono">
                  {fmt.money(envelope.carriedIn)}
                </td>
              )}
              <td className="tnum whitespace-nowrap px-3 py-2.5 text-right font-mono">
                {fmt.money(report.headline.reference)}
              </td>
              <td className="tnum whitespace-nowrap px-3 py-2.5 text-right font-mono">
                {fmt.money(report.headline.current.spending)}
              </td>
              <td className="tnum whitespace-nowrap px-3 py-2.5 text-right font-mono">
                {fmt.money(
                  envelope
                    ? envelope.available
                    : report.headline.reference - report.headline.current.spending,
                )}
              </td>
              <td className="px-3 py-2.5">
                <BudgetMeter
                  spent={report.headline.current.spending}
                  reference={report.headline.reference}
                  planByToday={report.closed ? null : report.headline.expectedByNow}
                />
              </td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

/** "+€80" / "−€30": a change rather than a balance. */
function signed(cents: number, money: (c: number) => string): string {
  return `${cents > 0 ? '+' : '−'}${money(Math.abs(cents))}`;
}

function Moves({ report, fmt }: { report: MonthlyReport; fmt: Format }) {
  const { t } = useI18n();
  const label = (end: MoveEnd) =>
    end.kind === 'to_budget'
      ? t.report.moves.toBudget
      : end.kind === 'overbudgeted'
        ? t.report.moves.overbudgeted
        : end.id === null
          ? t.report.moves.unknown(end.name)
          : (report.categories.find((c) => c.id === end.id)?.name ?? end.name);
  const net = report.categories
    .filter((c) => c.moved !== 0)
    .sort((a, b) => b.moved - a.moved || a.name.localeCompare(b.name));

  return (
    <Card className="print-block">
      <CardHeader>
        <CardTitle>{t.report.sections.moves}</CardTitle>
        <CardDescription>{t.report.moves.source}</CardDescription>
      </CardHeader>
      <CardContent>
        {report.moves.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.report.moves.none}</p>
        ) : (
          <div className="grid gap-6 lg:grid-cols-3 print:grid-cols-3">
            <ul className="divide-y lg:col-span-2 print:col-span-2">
              {report.moves.map((move, i) => (
                <li key={i} className="flex items-center gap-3 py-2 text-sm">
                  <span className="w-24 shrink-0 truncate text-xs text-muted-foreground">
                    {move.madeOn ?? '—'}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {label(move.from)}
                    <span className="px-1.5 text-muted-foreground">→</span>
                    {label(move.to)}
                  </span>
                  <span className="tnum shrink-0 font-mono font-medium">
                    {fmt.money(move.amount)}
                  </span>
                </li>
              ))}
            </ul>
            {net.length > 0 && (
              <div>
                <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">
                  {t.report.moves.net}
                </h3>
                <ul className="space-y-1 text-sm">
                  {net.map((c) => (
                    <li key={c.id} className="flex justify-between gap-3">
                      <span className="truncate">{c.name}</span>
                      <span
                        className={cn(
                          'tnum font-mono',
                          c.moved < 0 ? 'text-muted-foreground' : 'font-medium',
                        )}
                      >
                        {signed(c.moved, fmt.money)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ByGroup({ report, fmt }: { report: MonthlyReport; fmt: Format }) {
  const { t } = useI18n();
  const total = report.groups.reduce((s, g) => s + Math.max(0, g.spent), 0);
  return (
    <Card className="print-block">
      <CardHeader>
        <CardTitle>{t.report.sections.whereItWent}</CardTitle>
        <CardDescription>{t.report.byGroup}</CardDescription>
      </CardHeader>
      <CardContent>
        {total === 0 ? (
          <p className="text-sm text-muted-foreground">{t.report.noSpending}</p>
        ) : (
          <ul className="space-y-3">
            {report.groups.map((g) => {
              const share = Math.max(0, g.spent) / total;
              return (
                <li key={g.id}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate">{g.name}</span>
                    <span className="tnum shrink-0 font-mono">
                      {fmt.money(g.spent)}
                      <span className="ml-2 text-xs text-muted-foreground">
                        {fmt.percent(share)}
                      </span>
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-foreground"
                      style={{ width: `${share * 100}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** The trend's figures as a table, for the screen reader on screen and the reader on paper. */
function TrendTable({ trend, fmt }: { trend: readonly MonthTotals[]; fmt: Format }) {
  const { t } = useI18n();
  const cell = 'tnum px-2 py-1 text-right font-mono';
  return (
    <div className="sr-only print:not-sr-only print:mt-3">
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="border-b text-muted-foreground">
            <th className="px-2 py-1 text-left font-medium">{t.report.col.month}</th>
            <th className="px-2 py-1 text-right font-medium">{t.report.trend.income}</th>
            <th className="px-2 py-1 text-right font-medium">{t.report.trend.spending}</th>
            <th className="px-2 py-1 text-right font-medium">{t.report.trend.saved}</th>
            <th className="px-2 py-1 text-right font-medium">
              {t.report.budgetStatus.savingsRate}
            </th>
          </tr>
        </thead>
        <tbody>
          {trend.map((m) => (
            <tr key={m.month} className="border-b last:border-b-0">
              <td className="px-2 py-1 capitalize">{fmt.month(m.month)}</td>
              <td className={cell}>{fmt.money(m.income)}</td>
              <td className={cell}>{fmt.money(m.spending)}</td>
              <td className={cell}>{fmt.money(m.net)}</td>
              <td className={cell}>{m.savingsRate === null ? '—' : fmt.percent(m.savingsRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ── Merchants, recurring, largest, accounts ────────────────────────────── */

function SimpleTable({
  head,
  rows,
  alignRight = [],
}: {
  head: readonly string[];
  rows: readonly (readonly ReactNode[])[];
  alignRight?: readonly number[];
}) {
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="border-b">
          {head.map((h, i) => (
            <th
              key={h}
              className={cn(
                'px-2 pb-2 text-xs font-medium text-muted-foreground first:pl-0 last:pr-0',
                alignRight.includes(i) ? 'text-right' : 'text-left',
              )}
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, r) => (
          <tr key={r} className="border-b last:border-b-0">
            {row.map((cell, i) => (
              <td
                key={i}
                className={cn(
                  'px-2 py-1.5 first:pl-0 last:pr-0',
                  alignRight.includes(i) && 'tnum text-right font-mono',
                )}
              >
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Merchants({ report, fmt }: { report: MonthlyReport; fmt: Format }) {
  const { t } = useI18n();
  return (
    <Card className="print-block">
      <CardHeader>
        <CardTitle>{t.report.sections.merchants}</CardTitle>
      </CardHeader>
      <CardContent>
        {report.merchants.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.report.noSpending}</p>
        ) : (
          <SimpleTable
            head={[t.report.col.payee, t.report.col.total, t.report.col.lastMonth]}
            alignRight={[1, 2]}
            rows={report.merchants.map((m) => [
              <span key="p">
                {m.payee}
                <span className="ml-1.5 text-xs text-muted-foreground">
                  {t.report.count(m.count)}
                </span>
              </span>,
              fmt.money(m.total),
              <span key="l" className="text-muted-foreground">
                {m.previous > 0 ? fmt.money(m.previous) : '—'}
              </span>,
            ])}
          />
        )}
      </CardContent>
    </Card>
  );
}

function Recurring({ report, fmt }: { report: MonthlyReport; fmt: Format }) {
  const { t } = useI18n();
  return (
    <Card className="print-block">
      <CardHeader>
        <CardTitle>{t.report.sections.recurring}</CardTitle>
      </CardHeader>
      <CardContent>
        {report.recurring.length === 0 ? (
          <p className="text-sm text-muted-foreground">—</p>
        ) : (
          <SimpleTable
            head={[
              t.report.col.payee,
              t.report.col.usual,
              t.report.col.thisMonth,
              t.report.col.status,
            ]}
            alignRight={[1, 2]}
            rows={report.recurring.map((r) => [
              <span key="p">
                {r.payee}
                <span className="ml-1.5 text-xs text-muted-foreground">
                  {t.report.recurring.usualDay(r.usualDay)}
                </span>
              </span>,
              fmt.cents(r.typical),
              r.current > 0 ? fmt.cents(r.current) : '—',
              <Badge key="s" variant={RECURRING_BADGE[r.status]}>
                {t.report.recurring[r.status]}
              </Badge>,
            ])}
          />
        )}
      </CardContent>
    </Card>
  );
}

function Largest({
  report,
  fmt,
  onlyNew,
}: {
  report: MonthlyReport;
  fmt: Format;
  onlyNew: boolean;
}) {
  const { t } = useI18n();
  const names = new Map(report.categories.map((c) => [c.id, c.name]));
  return (
    <Card className="print-block">
      <CardHeader>
        <CardTitle>{t.report.sections.largest}</CardTitle>
      </CardHeader>
      <CardContent>
        {report.largest.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.report.noSpending}</p>
        ) : (
          <SimpleTable
            head={[
              t.report.col.date,
              t.report.col.payee,
              t.report.col.category,
              t.report.col.amount,
            ]}
            alignRight={[3]}
            rows={report.largest
              .filter((x) => !onlyNew || x.isNew)
              .map((x) => [
                <span key="d" className="tnum font-mono text-muted-foreground">
                  {fmt.date(x.date)}
                </span>,
                <span key="p" className="flex items-center gap-2">
                  {x.payee ?? '—'}
                  {x.isNew && <NewBadge />}
                </span>,
                <span key="c" className="text-muted-foreground">
                  {(x.categoryId && names.get(x.categoryId)) || t.report.uncategorised}
                </span>,
                fmt.cents(-x.amount),
              ])}
          />
        )}
      </CardContent>
    </Card>
  );
}

function Accounts({ report, fmt }: { report: MonthlyReport; fmt: Format }) {
  const { t } = useI18n();
  const latest = report.netWorth.at(-1)?.total ?? 0;
  return (
    <Card className="print-block">
      <CardHeader className="flex-row items-baseline justify-between">
        <CardTitle>{t.report.sections.accounts}</CardTitle>
        <span className="text-sm">
          <span className="text-muted-foreground">{t.report.netWorth} </span>
          <span className="tnum font-semibold">{fmt.money(latest)}</span>
        </span>
      </CardHeader>
      <CardContent className="space-y-4">
        <NetWorthChart
          width={540}
          points={report.netWorth}
          monthLabel={(m) => fmt.month(m, true)}
          compact={fmt.compact}
          money={fmt.money}
        />
        <SimpleTable
          head={[t.report.col.account, t.report.col.start, t.report.col.end, t.report.col.change]}
          alignRight={[1, 2, 3]}
          rows={report.accounts.map((a) => [
            <span key="n">
              {a.name}
              {a.offbudget && (
                <span className="ml-1.5 text-xs text-muted-foreground">{t.report.offBudget}</span>
              )}
            </span>,
            fmt.money(a.start),
            fmt.money(a.end),
            <span key="c" className={a.end - a.start < 0 ? 'text-destructive' : undefined}>
              {fmt.money(a.end - a.start)}
            </span>,
          ])}
        />
      </CardContent>
    </Card>
  );
}

function ReportSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-16 w-full" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-64 lg:col-span-2" />
        <Skeleton className="h-64" />
      </div>
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-96 w-full" />
    </div>
  );
}
