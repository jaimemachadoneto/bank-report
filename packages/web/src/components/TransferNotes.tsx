import type { TransactionRow } from '@bank-report/shared';
import type { DetectedTransfer } from '../lib/api.js';
import { formatCents, formatDateShort } from '../lib/format.js';
import { useI18n } from '../lib/i18n/index.js';
import { Notice, SectionHeading } from './primitives.js';

/**
 * Surfaces transfers between two of the user's own accounts without acting on
 * them. This app never invents or deletes transactions in the budget: it names
 * the pair and hands over the rule that makes Actual do the linking, in the
 * place the user already manages payees.
 */
export function TransferNotes({
  transfers,
  rows,
}: {
  transfers: DetectedTransfer[];
  rows: (TransactionRow & { id: number })[];
}) {
  const { t } = useI18n();
  if (transfers.length === 0) return null;

  const byId = new Map(rows.map((r) => [r.id, r]));

  return (
    <section>
      <SectionHeading>{t.transfers.title}</SectionHeading>
      <p className="mt-1 text-xs text-fg-subtle">{t.transfers.intro}</p>

      <ul className="mt-3 space-y-3">
        {transfers.map((transfer) => {
          const row = byId.get(transfer.rowId);
          if (!row) return null;

          return (
            <li key={transfer.rowId} className="rounded-md border border-line px-3 py-2.5 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-medium text-fg">
                  {row.conceptRaw}{' '}
                  <span className="font-normal text-fg-muted">
                    {t.transfers.toAccount(transfer.counterpartAccountName)}
                  </span>
                </span>
                <span className="tnum shrink-0 font-medium">
                  {formatCents(row.amountCents, t.locale)}
                </span>
              </div>

              <p className="mt-1 text-xs text-fg-muted">
                {transfer.counterpartRowId === null
                  ? t.transfers.waiting(transfer.counterpartAccountName)
                  : t.transfers.pairedWith(
                      formatCents(-row.amountCents, t.locale),
                      transfer.counterpartFilename ?? '',
                      formatDateShort(transfer.counterpartDate ?? row.postDate, t.locale),
                    )}
              </p>

              {transfer.beyondMergeWindow && transfer.deltaDays !== null && (
                <div className="mt-2">
                  <Notice tone="warn">
                    {t.transfers.beyondWindow(Math.abs(transfer.deltaDays))}
                  </Notice>
                </div>
              )}

              {transfer.token !== '' && (
                <div className="mt-2.5 border-t border-line pt-2">
                  <p className="text-2xs font-medium uppercase tracking-[0.07em] text-fg-subtle">
                    {t.transfers.ruleTitle}
                  </p>
                  <p className="mt-1.5 text-xs text-fg">
                    {t.transfers.ruleCondition(transfer.token)}
                    <br />
                    {t.transfers.ruleAction(transfer.counterpartAccountName)}
                  </p>
                  <p className="mt-1 text-xs text-fg-subtle">{t.transfers.ruleWhy}</p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
