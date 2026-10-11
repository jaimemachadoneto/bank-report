import type { TransactionRow } from '@bank-report/shared';
import type { MatchCandidate } from '../lib/api.js';
import { explainMatch } from '../lib/explain.js';
import { formatCents, formatDate, formatDateShort } from '../lib/format.js';
import { useI18n } from '../lib/i18n/index.js';
import { matchStateView } from '../lib/status.js';
import { Explain } from './Explain.js';
import { Button, Status } from './primitives.js';

type Row = TransactionRow & { id: number };
type Candidates = Record<number, MatchCandidate[]>;

export function TransactionList({
  rows,
  candidates = {},
  showStatus = true,
  onToggleInclude,
  busyRowId = null,
}: {
  rows: Row[];
  candidates?: Candidates;
  /** Before an account is resolved nothing has been compared, so the column
   *  would repeat "sin comprobar" on every row and mean nothing. */
  showStatus?: boolean;
  /** Absent until an account is resolved: there is nothing to send before that. */
  onToggleInclude?: ((row: Row) => void) | undefined;
  busyRowId?: number | null;
}) {
  const { t } = useI18n();

  if (rows.length === 0) {
    return <p className="py-12 text-center text-sm text-muted-foreground">{t.table.empty}</p>;
  }

  return (
    <>
      {/* Below sm the table becomes a two-line list rather than scrolling five
          financial columns sideways. */}
      <ul className="divide-y divide-border sm:hidden">
        {rows.map((row) => (
          <li key={row.id} className={`py-3 ${row.include ? '' : 'opacity-45'}`}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate font-medium text-foreground">
                {row.payeeName || row.conceptRaw}
              </span>
              <Amount cents={row.amountCents} locale={t.locale} />
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              <span className="tnum">{formatDate(row.postDate, t.locale)}</span>
              {showStatus && <MatchIndicator row={row} candidates={candidates[row.id] ?? []} />}
              <IncludeToggle
                row={row}
                onToggle={onToggleInclude}
                busy={busyRowId === row.id}
                className="ml-auto"
              />
            </div>
          </li>
        ))}
      </ul>

      <div className="hidden sm:block">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">{t.table.caption}</caption>
          <thead>
            <tr className="border-b border-border">
              <Th className="w-16">{t.table.date}</Th>
              <Th>{t.table.concept}</Th>
              <Th className="w-28 text-right">{t.table.amount}</Th>
              <Th className="hidden w-28 pl-6 text-right lg:table-cell">{t.table.balance}</Th>
              {showStatus && <Th className="w-32 pl-8 text-right">{t.table.status}</Th>}
              {onToggleInclude && <Th className="w-20 pl-3 text-right" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className={`group border-b border-border/70 transition-colors last:border-0 hover:bg-muted/60 ${
                  row.include ? '' : 'opacity-45'
                }`}
              >
                <td className="tnum py-2.5 pr-3 align-baseline text-muted-foreground">
                  {formatDateShort(row.postDate, t.locale)}
                </td>
                <td className="py-2.5 pr-3 align-baseline">
                  <div className="truncate font-medium text-foreground">
                    {row.payeeName || row.conceptRaw}
                  </div>
                  {row.payeeName !== row.conceptRaw && (
                    <div className="truncate text-xs text-muted-foreground">{row.conceptRaw}</div>
                  )}
                </td>
                <td className="py-2.5 pr-3 text-right align-baseline">
                  <Amount cents={row.amountCents} locale={t.locale} />
                </td>
                <td className="tnum hidden py-2.5 pl-6 text-right align-baseline text-muted-foreground lg:table-cell">
                  {row.balanceCents === null ? '—' : formatCents(row.balanceCents, t.locale)}
                </td>
                {showStatus && (
                  <td className="py-2.5 pl-8 text-right align-baseline">
                    <MatchIndicator row={row} candidates={candidates[row.id] ?? []} />
                  </td>
                )}
                {onToggleInclude && (
                  <td className="py-2.5 pl-3 text-right align-baseline">
                    <IncludeToggle
                      row={row}
                      onToggle={onToggleInclude}
                      busy={busyRowId === row.id}
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/**
 * The only per-row decision that changes what happens: send this one, or don't.
 * A row already in Actual has nothing left to decide, so it gets no control —
 * an inert button is worse than no button.
 */
function IncludeToggle({
  row,
  onToggle,
  busy,
  className = '',
}: {
  row: Row;
  onToggle?: ((row: Row) => void) | undefined;
  busy: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  if (!onToggle) return null;

  // 'superseded' counts as already there: the transaction is in the budget,
  // put there by an overlapping statement, so there is nothing to decide here
  // either.
  if (row.pushState === 'pushed' || row.pushState === 'superseded') {
    return <span className={`text-xs text-muted-foreground ${className}`}>&nbsp;</span>;
  }

  const payee = row.payeeName || row.conceptRaw;

  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={busy}
      onClick={() => onToggle(row)}
      title={row.include ? t.row.skipTitle(payee) : t.row.includeTitle(payee)}
      className={className}
    >
      {row.include ? t.row.skip : t.row.include}
    </Button>
  );
}

function Th({ children, className = '' }: { children?: React.ReactNode; className?: string }) {
  return (
    <th
      scope="col"
      className={`pb-2 text-left text-2xs font-medium uppercase tracking-[0.07em] text-muted-foreground ${className}`}
    >
      {children}
    </th>
  );
}

/**
 * Money is neutral by default; a bank statement is mostly debits and colouring
 * them all red says nothing. Only credits are tinted, because they are the
 * genuinely notable direction.
 */
function Amount({ cents, locale }: { cents: number; locale: string }) {
  return (
    <span className={`tnum font-medium ${cents > 0 ? 'text-success' : 'text-foreground'}`}>
      {formatCents(cents, locale)}
    </span>
  );
}

function MatchIndicator({ row, candidates }: { row: Row; candidates: MatchCandidate[] }) {
  const { t } = useI18n();
  const view = matchStateView(row.matchState, t);
  const explanation = explainMatch(row.matchState, row.matchScore, candidates, t);

  return (
    <Explain
      title={explanation.title}
      label={
        view.exceptional ? (
          <Status tone={view.tone}>{view.label}</Status>
        ) : (
          // The unremarkable majority: a quiet word, no dot, no pill.
          <span className="whitespace-nowrap text-muted-foreground">{view.label}</span>
        )
      }
    >
      {explanation.lines.map((line, i) => (
        <p key={i}>{line}</p>
      ))}

      {explanation.candidates.length > 0 && (
        <div className="mt-2.5 border-t border-border pt-2.5">
          <p className="mb-1.5 font-medium text-foreground">{t.table.comparedWith}</p>
          <ul className="space-y-1">
            {explanation.candidates.slice(0, 3).map((c) => (
              <li key={c.actualTxnId} className="flex items-baseline gap-2">
                <span className="tnum shrink-0 text-muted-foreground">
                  {formatDateShort(c.actualDate, t.locale)}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {c.actualPayee ?? t.table.noConcept}
                </span>
                <span className="tnum shrink-0 font-medium text-foreground">
                  {Math.round(c.score * 100)}%
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Explain>
  );
}
