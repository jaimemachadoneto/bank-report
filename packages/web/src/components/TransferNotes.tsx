import type { TransactionRow } from '@bank-report/shared';
import type { DetectedTransfer, TransferLinkRefusal } from '../lib/api.js';
import { formatCents, formatDateShort, formatInstant } from '../lib/format.js';
import { useI18n } from '../lib/i18n/index.js';
import { Button, Notice, SectionHeading, Spinner, Status } from './primitives.js';

/**
 * Transfers between two of the user's own accounts.
 *
 * The app acts on these now rather than explaining how to: once both legs are in
 * Actual, the pair is joined into one real transfer — a send does it on its own,
 * and the button here is for the pair whose other half only arrived later.
 *
 * Nothing is invented and nothing is deleted: linking edits two transactions
 * that already exist. The Actual rule is still offered for the one case the app
 * cannot act on — a counterpart statement that was never uploaded.
 */
export function TransferNotes({
  transfers,
  rows,
  busyRowId,
  onLink,
}: {
  transfers: DetectedTransfer[];
  rows: (TransactionRow & { id: number })[];
  busyRowId: number | null;
  onLink: (rowId: number) => void;
}) {
  const { t } = useI18n();
  if (transfers.length === 0) return null;

  const byId = new Map(rows.map((r) => [r.id, r]));

  return (
    <section>
      <SectionHeading>{t.transfers.title}</SectionHeading>
      <p className="mt-1 text-xs text-muted-foreground">{t.transfers.intro}</p>

      <ul className="mt-3 space-y-3">
        {transfers.map((transfer) => {
          const row = byId.get(transfer.rowId);
          if (!row) return null;

          return (
            <li
              key={transfer.rowId}
              className="rounded-md border border-border px-3 py-2.5 text-sm"
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-medium text-foreground">
                  {row.conceptRaw}{' '}
                  <span className="font-normal text-muted-foreground">
                    {t.transfers.toAccount(transfer.counterpartAccountName)}
                  </span>
                </span>
                <span className="tnum shrink-0 font-medium">
                  {formatCents(row.amountCents, t.locale)}
                </span>
              </div>

              <p className="mt-1 text-xs text-muted-foreground">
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

              {transfer.linkState === 'linked' && (
                <p className="mt-2 text-xs">
                  <Status tone="success">
                    {t.transfers.linked}
                    {transfer.linkedAt !== null && (
                      <span className="ml-1 text-muted-foreground">
                        {t.transfers.linkedOn(formatInstant(transfer.linkedAt, t.locale))}
                      </span>
                    )}
                  </Status>
                </p>
              )}

              {transfer.linkState === 'not_in_actual' && (
                <p className="mt-2 text-xs text-muted-foreground">{t.transfers.willLink}</p>
              )}

              {transfer.linkState === 'linkable' && (
                <div className="mt-2.5 border-t border-border pt-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      disabled={busyRowId !== null}
                      onClick={() => onLink(transfer.rowId)}
                    >
                      {busyRowId === transfer.rowId && <Spinner />}
                      {busyRowId === transfer.rowId ? t.transfers.linking : t.transfers.link}
                    </Button>
                  </div>
                  <p className="mt-1.5 text-xs text-muted-foreground">{t.transfers.linkHint}</p>
                </div>
              )}

              {/*
                The rule is the way out of the one case this app cannot act on:
                with no counterpart statement there is no second transaction to
                link, so Actual has to make one.
              */}
              {transfer.linkState === 'no_counterpart' && transfer.token !== '' && (
                <div className="mt-2.5 border-t border-border pt-2">
                  <p className="text-2xs font-medium uppercase tracking-[0.07em] text-muted-foreground">
                    {t.transfers.ruleTitle}
                  </p>
                  <p className="mt-1.5 text-xs text-foreground">
                    {t.transfers.ruleCondition(transfer.token)}
                    <br />
                    {t.transfers.ruleAction(transfer.counterpartAccountName)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">{t.transfers.ruleWhy}</p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * A refusal is a fact about the budget rather than a fault, so it is said in
 * words. An unknown one is still said — a newer server must not go quiet here.
 */
export function transferRefusalText(
  reason: TransferLinkRefusal,
  t: ReturnType<typeof useI18n>['t'],
): string {
  const known: Record<string, string | undefined> = t.transfers.refused;
  return known[reason] ?? t.transfers.linkFailed;
}
