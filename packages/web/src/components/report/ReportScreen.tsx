import type {
  CategoryStatus,
  InsightSeverity,
  MonthlyReport,
  RecurringStatus,
  ReportCategory,
  ReportInsight,
} from '@bank-report/shared';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../../lib/api.js';
import { seriesColor, SERIES_SLOTS } from '../../lib/chart.js';
import {
  formatCents,
  formatCompact,
  formatDateShort,
  formatDelta,
  formatMoney,
  formatMonth,
  formatPercent,
} from '../../lib/format.js';
import { useI18n } from '../../lib/i18n/index.js';
import { Button, Notice, Skeleton, Spinner, Status, type Tone } from '../primitives.js';
import {
  BudgetTrack,
  CountUp,
  Donut,
  NetWorthChart,
  PaceChart,
  Ring,
  SavedBars,
  Sparkline,
  TrendChart,
  type DonutSegment,
} from './charts.js';

const STATUS_TONE: Record<CategoryStatus, Tone> = {
  over: 'danger',
  near: 'warn',
  ahead: 'warn',
  ok: 'success',
  unbudgeted: 'neutral',
  idle: 'neutral',
};

const RECURRING_TONE: Record<RecurringStatus, Tone> = {
  charged: 'success',
  price_changed: 'warn',
  upcoming: 'neutral',
  missing: 'warn',
  new: 'accent',
};

/** An account this far behind the check-in day is probably missing a statement. */
const STALE_DAYS = 3;

export function ReportScreen({ onOpenInbox }: { onOpenInbox: () => void }) {
  const { t } = useI18n();
  const months = useQuery({ queryKey: ['report-months'], queryFn: api.listReportMonths });
  const [picked, setPicked] = useState<string | null>(null);
  const month = picked ?? months.data?.current ?? null;

  // The data was just refreshed for the check-in, so every open asks Actual
  // to sync first rather than trusting a cached budget.
  const report = useQuery({
    queryKey: ['report', month],
    queryFn: () => api.getReport(month!, true),
    enabled: month !== null,
    staleTime: 60_000,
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-label={t.report.previous}
            disabled={!previous}
            onClick={() => previous && setPicked(previous)}
          >
            ←
          </Button>
          <div className="min-w-44 px-1">
            <h1 className="text-2xl font-semibold capitalize tracking-tight">
              {month ? formatMonth(month, t.locale) : <Skeleton className="h-8 w-40" />}
            </h1>
            {report.data && (
              <DayProgress
                day={report.data.day}
                total={report.data.daysInMonth}
                closed={report.data.closed}
              />
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t.report.next}
            disabled={!next}
            onClick={() => next && setPicked(next)}
          >
            →
          </Button>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void report.refetch()}
          disabled={report.isFetching}
        >
          {report.isFetching ? <Spinner /> : <RefreshIcon />}
          {t.report.refresh}
        </Button>
      </div>

      {report.isError ? (
        <Notice tone="danger">
          {t.report.loadFailed} {String(report.error)}
        </Notice>
      ) : !report.data ? (
        <ReportSkeleton />
      ) : (
        <AnimatePresence mode="wait">
          <motion.div
            key={report.data.month}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <Report report={report.data} onOpenInbox={onOpenInbox} />
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
}

function DayProgress({ day, total, closed }: { day: number; total: number; closed: boolean }) {
  const { t } = useI18n();
  return (
    <div className="mt-1 flex items-center gap-2 text-xs text-fg-muted">
      <div className="h-1 w-24 overflow-hidden rounded-full bg-raised">
        <motion.div
          className="h-full rounded-full bg-fg"
          initial={{ width: 0 }}
          animate={{ width: `${(day / total) * 100}%` }}
          transition={{ duration: 0.6 }}
        />
      </div>
      {closed ? t.report.closed : t.report.dayOf(day, total)}
    </div>
  );
}

function Report({ report, onOpenInbox }: { report: MonthlyReport; onOpenInbox: () => void }) {
  const { t } = useI18n();
  const locale = t.locale;
  const money = (c: number) => formatMoney(c, locale);
  const cents = (c: number) => formatCents(c, locale);
  const compact = (c: number) => formatCompact(c, locale);
  const shortMonth = (m: string) => formatMonth(m, locale, true);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [longViews, setLongViews] = useState(report.day >= report.daysInMonth - 6);

  const groupColor = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of report.groups) map.set(g.id, seriesColor(g.colorSlot));
    return map;
  }, [report.groups]);
  const categoryName = useMemo(
    () => new Map(report.categories.map((c) => [c.id, c.name])),
    [report.categories],
  );

  const goTo = (insight: ReportInsight) => {
    const ref = insight.ref;
    const target =
      ref?.type === 'category'
        ? 'budget'
        : ref?.type === 'payee'
          ? 'recurring'
          : ref?.type === 'transaction'
            ? 'largest'
            : ref === null
              ? 'data-ready'
              : 'pace';
    if (ref?.type === 'category') setHighlight(ref.id);
    document
      .getElementById(`report-${target}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const { headline } = report;
  const typicalByNow = report.pace[report.day - 1]?.typical ?? 0;

  return (
    <div className="space-y-6">
      <DataReady report={report} onOpenInbox={onOpenInbox} />

      <Hero report={report} money={money} typicalByNow={typicalByNow} />

      {report.budgetSource === 'average' && (
        <Notice>{t.report.hero.averageReference(report.headline.averageMonths)}</Notice>
      )}
      {report.discrepancies.length > 0 && (
        <Notice tone="warn">
          {t.report.discrepancy(report.discrepancies.map((d) => d.name).join(', '))}
        </Notice>
      )}

      <Section id="insights" title={t.report.sections.insights} index={1}>
        {report.insights.length === 0 ? (
          <p className="text-sm text-fg-muted">{t.report.noInsights}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {report.insights.slice(0, 9).map((insight, i) => (
              <InsightCard
                key={insight.key}
                insight={insight}
                index={i}
                onClick={() => goTo(insight)}
              />
            ))}
          </div>
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card id="budget" title={t.report.sections.budget} className="lg:col-span-3" index={2}>
          <BudgetList report={report} groupColor={groupColor} highlight={highlight} money={money} />
        </Card>
        <Card id="where" title={t.report.sections.whereItWent} className="lg:col-span-2" index={3}>
          <WhereItWent report={report} groupColor={groupColor} money={money} />
        </Card>
      </div>

      <Card
        id="pace"
        title={t.report.sections.pace}
        index={4}
        trailing={
          <Legend
            items={[
              { color: 'var(--color-series-1)', label: t.report.pace.actual },
              { color: 'var(--color-fg-muted)', label: t.report.pace.typical, dashed: true },
              { color: 'var(--color-fg-subtle)', label: t.report.pace.budget, dotted: true },
            ]}
          />
        }
        table={
          <SimpleTable
            head={[
              t.report.table.day,
              t.report.pace.actual,
              t.report.pace.typical,
              t.report.pace.budget,
            ]}
            rows={report.pace.map((p) => [
              String(p.day),
              p.actual === null ? '—' : money(p.actual),
              money(p.typical),
              money(p.budget),
            ])}
          />
        }
      >
        <PaceChart
          pace={report.pace}
          day={report.day}
          projected={headline.projectedSpending}
          money={money}
          compact={compact}
          labels={t.report.pace}
        />
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card id="merchants" title={t.report.sections.merchants} index={5}>
          <Merchants report={report} money={money} />
        </Card>
        <Card id="recurring" title={t.report.sections.recurring} index={6}>
          <Recurring report={report} cents={cents} />
        </Card>
      </div>

      <Card id="largest" title={t.report.sections.largest} index={7}>
        <ul className="divide-y divide-line">
          {report.largest.map((tx, i) => (
            <motion.li
              key={tx.id}
              className="flex items-center gap-3 py-2.5 text-sm"
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: Math.min(i, 25) * 0.03 }}
            >
              <span className="tnum w-12 shrink-0 text-xs text-fg-subtle">
                {formatDateShort(tx.date, locale)}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {tx.payee ?? '—'}
                {tx.isNew && <NewBadge />}
              </span>
              <span className="hidden truncate text-xs text-fg-muted sm:block">
                {tx.categoryId ? categoryName.get(tx.categoryId) : t.report.uncategorised}
              </span>
              <span className="tnum w-24 shrink-0 text-right font-medium">{cents(-tx.amount)}</span>
            </motion.li>
          ))}
        </ul>
      </Card>

      <div className="flex justify-center">
        <Button variant="ghost" size="sm" onClick={() => setLongViews((v) => !v)}>
          {longViews ? t.report.showLess : t.report.showMore}
        </Button>
      </div>

      <AnimatePresence initial={false}>
        {longViews && (
          <motion.div
            className="space-y-6"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.3 }}
          >
            <Card
              id="trend"
              title={t.report.sections.trend}
              index={0}
              trailing={
                <Legend
                  items={[
                    { color: 'var(--color-series-3)', label: t.report.trend.income, swatch: true },
                    {
                      color: 'var(--color-series-2)',
                      label: t.report.trend.spending,
                      swatch: true,
                    },
                  ]}
                />
              }
              table={
                <SimpleTable
                  head={[
                    t.report.table.month,
                    t.report.trend.income,
                    t.report.trend.spending,
                    t.report.trend.saved,
                  ]}
                  rows={report.trend.map((m) => [
                    formatMonth(m.month, locale),
                    money(m.income),
                    money(m.spending),
                    money(m.net),
                  ])}
                />
              }
            >
              <TrendChart
                trend={report.trend}
                money={money}
                compact={compact}
                monthLabel={shortMonth}
                labels={t.report.trend}
              />
              <div className="mt-4 border-t border-line pt-3">
                <div className="mb-1 text-xs text-fg-muted">{t.report.sections.saved}</div>
                <SavedBars trend={report.trend} money={money} monthLabel={shortMonth} />
              </div>
            </Card>

            <Card id="accounts" title={t.report.sections.accounts} index={0}>
              <div className="grid gap-6 md:grid-cols-5">
                <div className="md:col-span-3">
                  <div className="text-xs text-fg-muted">{t.report.netWorth}</div>
                  <div className="tnum mb-2 text-2xl font-semibold tracking-tight">
                    <CountUp value={report.netWorth.at(-1)?.total ?? 0} format={money} />
                  </div>
                  <NetWorthChart
                    points={report.netWorth}
                    money={money}
                    compact={compact}
                    monthLabel={shortMonth}
                  />
                </div>
                <ul className="divide-y divide-line md:col-span-2">
                  {report.accounts.map((a) => {
                    const change = a.end - a.start;
                    return (
                      <li
                        key={a.id}
                        className="flex items-center justify-between gap-3 py-2.5 text-sm"
                      >
                        <div className="min-w-0">
                          <div className="truncate">{a.name}</div>
                          {a.offbudget && (
                            <div className="text-2xs text-fg-subtle">{t.report.offBudget}</div>
                          )}
                        </div>
                        <div className="text-right">
                          <div className="tnum font-medium">{money(a.end)}</div>
                          <div
                            className={`tnum text-2xs ${change < 0 ? 'text-danger' : 'text-success'}`}
                          >
                            {change >= 0 ? '+' : ''}
                            {money(change)}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Hero({
  report,
  money,
  typicalByNow,
}: {
  report: MonthlyReport;
  money: (c: number) => string;
  typicalByNow: number;
}) {
  const { t } = useI18n();
  const locale = t.locale;
  const { current, lastMonthSameDay } = report.headline;
  const vsLast = formatDelta(current.spending, lastMonthSameDay.spending, locale);
  const vsTypical = formatDelta(current.spending, typicalByNow, locale);

  return (
    <motion.section
      className="relative overflow-hidden rounded-2xl border border-line bg-surface p-5 sm:p-6"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full opacity-[0.07] blur-2xl"
        style={{ background: current.net >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}
      />
      <div className="relative flex flex-col gap-6 md:flex-row md:items-center">
        <div className="min-w-0 flex-1 space-y-4">
          <div>
            <div className="text-xs font-medium uppercase tracking-[0.07em] text-fg-subtle">
              {report.closed ? t.report.hero.savedClosed : t.report.hero.saved}
            </div>
            <div
              className={`tnum mt-1 text-4xl font-semibold tracking-tight sm:text-5xl ${current.net < 0 ? 'text-danger' : ''}`}
            >
              <CountUp value={current.net} format={money} />
            </div>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <span className="text-fg-muted">
                {t.report.hero.income}{' '}
                <span className="tnum font-medium text-fg">{money(current.income)}</span>
              </span>
              <span className="text-fg-muted">
                {t.report.hero.spent}{' '}
                <span className="tnum font-medium text-fg">{money(current.spending)}</span>
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <BudgetTrack
              spent={current.spending}
              reference={report.headline.reference}
              expected={report.headline.expectedByNow}
              color="var(--color-series-1)"
              height={12}
              delay={0.2}
            />
            <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-fg-muted">
              <span>
                <span className="tnum font-medium text-fg">{money(current.spending)}</span>{' '}
                {report.budgetSource === 'actual'
                  ? t.report.hero.ofReference(money(report.headline.reference))
                  : t.report.hero.ofAverage(
                      money(report.headline.reference),
                      report.headline.averageMonths,
                    )}
              </span>
              {!report.closed && (
                <span>{t.report.hero.projected(money(report.headline.projectedSpending))}</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {vsLast && (
              <DeltaChip
                delta={vsLast}
                worse={current.spending > lastMonthSameDay.spending}
                label={t.report.hero.vsLastMonth}
              />
            )}
            {vsTypical && typicalByNow > 0 && (
              <DeltaChip
                delta={vsTypical}
                worse={current.spending > typicalByNow}
                label={t.report.hero.vsAverage}
              />
            )}
          </div>
        </div>

        <Ring
          value={current.savingsRate}
          size={136}
          label={formatPercent(current.savingsRate, locale)}
          caption={t.report.hero.savingsRate}
        />
      </div>
    </motion.section>
  );
}

function DeltaChip({ delta, worse, label }: { delta: string; worse: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-1 text-xs">
      <span className={`tnum font-semibold ${worse ? 'text-warn' : 'text-success'}`}>
        {worse ? '▲' : '▼'} {delta.replace(/^[+−-]/, '')}
      </span>
      <span className="text-fg-muted">{label}</span>
    </span>
  );
}

function DataReady({ report, onOpenInbox }: { report: MonthlyReport; onOpenInbox: () => void }) {
  const { t } = useI18n();
  const onBudget = report.accounts.filter((a) => !a.offbudget);
  const stale = onBudget.filter(
    (a) => a.daysBehind !== null && a.daysBehind > STALE_DAYS && !report.closed,
  );
  const [open, setOpen] = useState(stale.length > 0);
  const allCurrent = stale.length === 0;

  return (
    <motion.section
      id="report-data-ready"
      className={`rounded-xl border px-4 py-3 text-sm ${allCurrent ? 'border-line bg-surface' : 'border-warn/35 bg-warn-soft'}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
    >
      <button
        type="button"
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <Status tone={allCurrent ? 'success' : 'warn'}>
          <span className="font-medium text-fg">
            {allCurrent ? t.report.dataReady.allCurrent : t.report.dataReady.title}
          </span>
        </Status>
        {report.uncategorised.count > 0 && (
          <Status tone="warn">
            {t.report.dataReady.uncategorised(report.uncategorised.count)}
          </Status>
        )}
        <span aria-hidden className="ml-auto text-fg-subtle">
          {open ? '−' : '+'}
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="flex flex-wrap items-center gap-2 pt-3">
              {onBudget.map((a) => {
                const behind = a.daysBehind !== null && a.daysBehind > STALE_DAYS && !report.closed;
                return (
                  <span
                    key={a.id}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs"
                  >
                    <span aria-hidden className={behind ? 'text-warn' : 'text-success'}>
                      {behind ? '⚠' : '✓'}
                    </span>
                    <span className="font-medium">{a.name}</span>
                    <span className="text-fg-muted">
                      {a.latestDate
                        ? t.report.dataReady.upTo(formatDateShort(a.latestDate, t.locale))
                        : t.report.dataReady.noData}
                    </span>
                  </span>
                );
              })}
              {!allCurrent && (
                <Button size="sm" variant="secondary" onClick={onOpenInbox}>
                  {t.report.dataReady.addStatements}
                </Button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}

const SEVERITY_STYLE: Record<InsightSeverity, { ring: string; icon: ReactNode }> = {
  critical: { ring: 'bg-danger-soft text-danger', icon: '!' },
  warning: { ring: 'bg-warn-soft text-warn', icon: '▲' },
  info: { ring: 'bg-raised text-fg-muted', icon: 'i' },
  good: { ring: 'bg-success/15 text-success', icon: '✓' },
};

function InsightCard({
  insight,
  index,
  onClick,
}: {
  insight: ReportInsight;
  index: number;
  onClick: () => void;
}) {
  const { t } = useI18n();
  const style = SEVERITY_STYLE[insight.severity];
  const sentence = t.report.insight[insight.kind](insight.params, {
    money: (c) => formatCents(c, t.locale),
    date: (iso) => formatDateShort(iso, t.locale),
  });
  return (
    <motion.button
      type="button"
      onClick={onClick}
      className="group flex items-start gap-3 rounded-xl border border-line bg-surface p-3.5 text-left text-sm transition-colors hover:border-line-strong hover:bg-raised"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.15 + Math.min(index, 25) * 0.05, duration: 0.35 }}
      whileHover={{ y: -2 }}
    >
      <span
        aria-hidden
        className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${style.ring}`}
      >
        {style.icon}
      </span>
      <span className="min-w-0 leading-snug">
        {sentence}
        {insight.isNew && <NewBadge />}
      </span>
    </motion.button>
  );
}

function BudgetList({
  report,
  groupColor,
  highlight,
  money,
}: {
  report: MonthlyReport;
  groupColor: ReadonlyMap<string, string>;
  highlight: string | null;
  money: (c: number) => string;
}) {
  const { t } = useI18n();
  const [table, setTable] = useState(false);
  const visible = report.categories.filter((c) => c.status !== 'idle');
  let row = 0;

  if (table) {
    return (
      <>
        <TableToggle table={table} onToggle={() => setTable(false)} />
        <SimpleTable
          head={[
            t.report.table.category,
            t.report.table.spent,
            t.report.table.reference,
            t.report.table.remaining,
          ]}
          rows={visible.map((c) => [
            c.name,
            money(c.spent),
            money(c.reference),
            money(c.remaining),
          ])}
        />
      </>
    );
  }

  return (
    <div className="space-y-5">
      <TableToggle table={table} onToggle={() => setTable(true)} />
      {report.groups.map((g) => {
        const cats = visible.filter((c) => c.groupId === g.id);
        if (cats.length === 0) return null;
        return (
          <div key={g.id}>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 font-medium uppercase tracking-[0.06em] text-fg-subtle">
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{ background: groupColor.get(g.id) }}
                />
                {g.name}
              </span>
              <span className="tnum text-fg-muted">
                {(report.budgetSource === 'actual'
                  ? t.report.groupFigures
                  : t.report.groupFiguresAverage)(money(g.spent), money(g.reference))}
              </span>
            </div>
            <div className="space-y-1">
              {cats.map((c) => (
                <CategoryRow
                  key={c.id}
                  category={c}
                  color={groupColor.get(g.id) ?? 'var(--color-fg)'}
                  highlighted={highlight === c.id}
                  money={money}
                  delay={Math.min(row++, 25) * 0.03}
                />
              ))}
            </div>
          </div>
        );
      })}
      {report.uncategorised.count > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-line-strong px-3 py-2 text-sm">
          <div>
            <Status tone="warn">{t.report.uncategorised}</Status>
            <div className="text-2xs text-fg-subtle">{t.report.uncategorisedNote}</div>
          </div>
          <span className="tnum font-medium">{money(report.uncategorised.amount)}</span>
        </div>
      )}
    </div>
  );
}

function CategoryRow({
  category: c,
  color,
  highlighted,
  money,
  delay,
}: {
  category: ReportCategory;
  color: string;
  highlighted: boolean;
  money: (c: number) => string;
  delay: number;
}) {
  const { t } = useI18n();
  return (
    <motion.div
      className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 rounded-lg px-2 py-2 sm:grid-cols-[9rem_minmax(0,1fr)_auto_auto] ${highlighted ? 'bg-raised ring-1 ring-line-strong' : ''}`}
      animate={highlighted ? { scale: [1, 1.01, 1] } : {}}
      transition={{ duration: 0.5 }}
    >
      <div className="col-start-1 row-start-1 min-w-0 sm:col-start-auto sm:row-start-auto">
        <div className="truncate text-sm font-medium">{c.name}</div>
        <div className="text-2xs">
          <Status tone={STATUS_TONE[c.status]}>{t.report.status[c.status]}</Status>
        </div>
      </div>
      <div className="col-span-2 col-start-1 row-start-2 sm:col-span-1 sm:col-start-auto sm:row-start-auto">
        <BudgetTrack
          spent={c.spent}
          reference={c.reference}
          expected={c.expectedByNow}
          color={color}
          delay={delay}
        />
      </div>
      <div className="col-start-2 row-start-1 text-right sm:col-start-auto sm:row-start-auto">
        <div className="tnum text-sm font-medium">{money(c.spent)}</div>
        <div className={`tnum text-2xs ${c.remaining < 0 ? 'text-danger' : 'text-fg-muted'}`}>
          {c.reference > 0
            ? c.remaining >= 0
              ? t.report.left(money(c.remaining))
              : t.report.over(money(-c.remaining))
            : '—'}
        </div>
      </div>
      <div className="hidden sm:block">
        <Sparkline values={c.series} color={color} width={72} height={24} />
      </div>
    </motion.div>
  );
}

function WhereItWent({
  report,
  groupColor,
  money,
}: {
  report: MonthlyReport;
  groupColor: ReadonlyMap<string, string>;
  money: (c: number) => string;
}) {
  const { t } = useI18n();
  const [active, setActive] = useState<string | null>(null);

  const segments: DonutSegment[] = useMemo(() => {
    const positive = report.groups.filter((g) => g.spent > 0);
    // Past seven named groups the eighth slot becomes "Other", so no colour is
    // ever generated beyond the validated set.
    const named = positive.slice(0, SERIES_SLOTS - 1);
    const rest = positive.slice(SERIES_SLOTS - 1);
    const list: DonutSegment[] = named.map((g) => ({
      id: g.id,
      label: g.name,
      value: g.spent,
      color: groupColor.get(g.id)!,
    }));
    if (rest.length > 0) {
      list.push({
        id: 'other',
        label: t.report.other,
        value: rest.reduce((s, g) => s + g.spent, 0),
        color: 'var(--color-fg-subtle)',
      });
    }
    return list;
  }, [report, groupColor, t]);

  const total = segments.reduce((s, x) => s + x.value, 0);
  if (total <= 0) return <p className="text-sm text-fg-muted">{t.report.noSpending}</p>;
  const focus = segments.find((s) => s.id === active);

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row lg:flex-col">
      <Donut
        segments={segments}
        center={money(focus?.value ?? total)}
        caption={focus?.label ?? t.report.total}
        active={active}
        onActive={setActive}
      />
      <ul className="w-full min-w-0 space-y-1">
        {segments.map((s) => (
          <li
            key={s.id}
            onPointerEnter={() => setActive(s.id)}
            onPointerLeave={() => setActive(null)}
            className={`flex items-center gap-2 rounded-md px-2 py-1 text-sm transition-colors ${active === s.id ? 'bg-raised' : ''}`}
          >
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-sm"
              style={{ background: s.color }}
            />
            <span className="min-w-0 flex-1 truncate">{s.label}</span>
            <span className="tnum text-xs text-fg-muted">
              {formatPercent(s.value / total, t.locale)}
            </span>
            <span className="tnum w-20 text-right font-medium">{money(s.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Merchants({ report, money }: { report: MonthlyReport; money: (c: number) => string }) {
  const { t } = useI18n();
  const max = Math.max(...report.merchants.map((m) => m.total), 1);
  return (
    <ul className="space-y-2.5">
      {report.merchants.map((m, i) => (
        <li key={m.payee} className="text-sm">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate font-medium">{m.payee}</span>
            <span className="tnum font-medium">{money(m.total)}</span>
          </div>
          <div className="mt-1 flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
              <motion.div
                className="h-full rounded-full bg-series-1"
                style={{ width: `${(m.total / max) * 100}%`, transformOrigin: 'left' }}
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 0.6, delay: Math.min(i, 25) * 0.04 }}
              />
            </div>
            <span className="shrink-0 whitespace-nowrap text-right text-2xs text-fg-subtle">
              {t.report.count(m.count)} · {t.report.lastMonth(money(m.previous))}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Recurring({ report, cents }: { report: MonthlyReport; cents: (c: number) => string }) {
  const { t } = useI18n();
  return (
    <ul className="divide-y divide-line">
      {report.recurring.map((r) => (
        <li key={r.payee} className="flex items-center gap-3 py-2.5 text-sm">
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{r.payee}</div>
            <div className="text-2xs text-fg-subtle">{t.report.recurring.usualDay(r.usualDay)}</div>
          </div>
          <Status tone={RECURRING_TONE[r.status]}>{t.report.recurring[r.status]}</Status>
          <div className="w-24 text-right">
            <div className="tnum font-medium">{cents(r.current > 0 ? r.current : r.typical)}</div>
            {r.status === 'price_changed' && (
              <div className="tnum text-2xs text-fg-subtle line-through">{cents(r.typical)}</div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Section({
  id,
  title,
  index,
  children,
}: {
  id: string;
  title: string;
  index: number;
  children: ReactNode;
}) {
  return (
    <motion.section
      id={`report-${id}`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, duration: 0.35 }}
    >
      <h2 className="mb-3 text-xs font-medium uppercase tracking-[0.07em] text-fg-subtle">
        {title}
      </h2>
      {children}
    </motion.section>
  );
}

function Card({
  id,
  title,
  index,
  trailing,
  table,
  className = '',
  children,
}: {
  id: string;
  title: string;
  index: number;
  trailing?: ReactNode;
  table?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <motion.section
      id={`report-${id}`}
      className={`scroll-mt-20 rounded-2xl border border-line bg-surface p-4 sm:p-5 ${className}`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, duration: 0.35 }}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
        <div className="flex flex-wrap items-center gap-3">
          {!showTable && trailing}
          {table && <TableToggle table={showTable} onToggle={() => setShowTable((v) => !v)} />}
        </div>
      </div>
      {showTable ? table : children}
    </motion.section>
  );
}

function TableToggle({ table, onToggle }: { table: boolean; onToggle: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex justify-end">
      <button
        type="button"
        onClick={onToggle}
        className="rounded px-1.5 py-0.5 text-2xs font-medium text-fg-muted hover:bg-raised hover:text-fg"
      >
        {table ? t.report.table.hide : t.report.table.show}
      </button>
    </div>
  );
}

function SimpleTable({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-surface text-2xs uppercase tracking-[0.06em] text-fg-subtle">
          <tr>
            {head.map((h, i) => (
              <th key={i} className={`py-1.5 font-medium ${i === 0 ? 'text-left' : 'text-right'}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((cell, j) => (
                <td key={j} className={`tnum py-1.5 ${j === 0 ? 'text-left' : 'text-right'}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Legend({
  items,
}: {
  items: { color: string; label: string; dashed?: boolean; dotted?: boolean; swatch?: boolean }[];
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-2xs text-fg-muted">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          {item.swatch ? (
            <span aria-hidden className="size-2.5 rounded-sm" style={{ background: item.color }} />
          ) : (
            <span
              aria-hidden
              className="inline-block w-4"
              style={{
                borderTop: `2px ${item.dashed ? 'dashed' : item.dotted ? 'dotted' : 'solid'} ${item.color}`,
              }}
            />
          )}
          {item.label}
        </span>
      ))}
    </div>
  );
}

function NewBadge() {
  const { t } = useI18n();
  return (
    <span className="ml-1.5 inline-flex rounded-full bg-focus/15 px-1.5 py-px align-middle text-2xs font-medium text-focus">
      {t.report.recurring.new}
    </span>
  );
}

function RefreshIcon() {
  return (
    <svg
      aria-hidden
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    >
      <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
      <path d="M13.5 2.5v3h-3" />
    </svg>
  );
}

function ReportSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-12 w-full rounded-xl" />
      <Skeleton className="h-52 w-full rounded-2xl" />
      <div className="grid gap-3 sm:grid-cols-3">
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
      </div>
      <Skeleton className="h-72 w-full rounded-2xl" />
    </div>
  );
}
