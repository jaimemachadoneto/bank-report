import type { AccountCandidate, SourceFile } from '@bank-report/shared';
import { useState } from 'react';
import type { AccountSummary } from '../lib/api.js';
import { formatCents, formatDateShort, formatPercent } from '../lib/format.js';
import { useI18n } from '../lib/i18n/index.js';
import { Button, Notice, SectionHeading, Spinner } from './primitives.js';

export function NeedsAccountPanel({
  file,
  accounts,
  onAssign,
  busy,
}: {
  file: SourceFile;
  accounts: AccountSummary[];
  onAssign: (accountId: string, remember: boolean) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<string>(file.candidates[0]?.accountId ?? '');
  const [remember, setRemember] = useState(true);

  const target = accounts.find((a) => a.id === selected);
  const cardIntoAccount =
    file.statementKind === 'card' &&
    target !== undefined &&
    !/tarjeta|card|credito/i.test(target.name);

  return (
    <section className="rounded-lg border border-warning/30 bg-warn-soft/40">
      <div className="border-b border-warning/25 px-4 py-3">
        <h2 className="text-sm font-semibold text-foreground">{t.needsAccount.title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {file.needsAccountReason
            ? t.needsAccount.reason[file.needsAccountReason]
            : t.needsAccount.reason.no_evidence}
        </p>
      </div>

      <div className="space-y-5 px-4 py-4">
        {file.candidates.length > 0 && (
          <div>
            <SectionHeading>{t.needsAccount.candidates}</SectionHeading>
            <ul className="mt-2 space-y-1.5">
              {file.candidates.slice(0, 3).map((candidate) => (
                <CandidateOption
                  key={candidate.accountId}
                  candidate={candidate}
                  locale={t.locale}
                  selected={selected === candidate.accountId}
                  onSelect={() => setSelected(candidate.accountId)}
                />
              ))}
            </ul>
          </div>
        )}

        <div>
          <label
            htmlFor="account-select"
            className="text-2xs font-medium uppercase tracking-[0.07em] text-muted-foreground"
          >
            {t.needsAccount.assignTo}
          </label>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <select
              id="account-select"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="h-8 flex-1 rounded-md border border-input bg-card px-2.5 text-sm text-foreground"
            >
              <option value="">{t.needsAccount.choosePlaceholder}</option>
              {accounts
                .filter((a) => !a.closed)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
            <Button
              variant="primary"
              disabled={!selected || busy}
              onClick={() => onAssign(selected, remember)}
            >
              {busy && <Spinner />}
              {busy ? t.needsAccount.assigning : t.needsAccount.assign}
            </Button>
          </div>
        </div>

        {cardIntoAccount && (
          <Notice tone="warn">{t.needsAccount.cardWarning(target?.name ?? '')}</Notice>
        )}

        <label className="flex cursor-pointer items-start gap-2.5 text-sm text-muted-foreground">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="mt-0.5 size-3.5 shrink-0 accent-[var(--color-accent)]"
          />
          <span>
            {t.needsAccount.remember}
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {t.needsAccount.rememberHint}
            </span>
          </span>
        </label>
      </div>
    </section>
  );
}

/**
 * Concrete matched pairs, side by side. A bare percentage does not make a human
 * confident; two rows that visibly line up do.
 */
function CandidateOption({
  candidate,
  locale,
  selected,
  onSelect,
}: {
  candidate: AccountCandidate;
  locale: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className={`w-full rounded-md border px-3 py-2.5 text-left transition-colors ${
          selected
            ? 'border-muted-foreground bg-card'
            : 'border-border bg-card/60 hover:border-input'
        }`}
      >
        <div className="flex items-baseline justify-between gap-3">
          <span className="truncate text-sm font-medium text-foreground">
            {candidate.accountName}
          </span>
          <span className="tnum shrink-0 text-xs text-muted-foreground">
            {formatPercent(candidate.score, locale)}
          </span>
        </div>
        {candidate.reasons[0] && (
          <p className="mt-0.5 text-xs text-muted-foreground">{candidate.reasons[0]}</p>
        )}
        {candidate.matchedPairs.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-xs">
            {candidate.matchedPairs.slice(0, 3).map((pair, i) => (
              <li key={i} className="flex items-baseline gap-2 text-muted-foreground">
                <span className="tnum shrink-0 text-muted-foreground">
                  {formatDateShort(pair.statementDate, locale)}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {pair.statementConcept}
                  <span className="mx-1 text-muted-foreground">↔</span>
                  {pair.actualPayee}
                </span>
                <span className="tnum shrink-0 text-foreground">
                  {formatCents(pair.amountCents, locale)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </button>
    </li>
  );
}
