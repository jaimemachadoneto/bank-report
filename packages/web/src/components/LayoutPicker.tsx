import type { ColumnMap } from '@bank-report/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, api } from '../lib/api.js';
import { useI18n } from '../lib/i18n/index.js';
import { Button, Notice, SectionHeading, Skeleton } from './primitives.js';
import { useToast } from './Toasts.js';

const ROLES = ['booked', 'value', 'concept', 'amount', 'debit', 'credit', 'balance'] as const;
type Role = (typeof ROLES)[number];

const EMPTY: ColumnMap = {
  booked: null,
  value: null,
  concept: null,
  amount: null,
  debit: null,
  credit: null,
  balance: null,
};

/**
 * The way out of a quarantined file: say which column is which, once.
 *
 * The grid is shown rather than described, because the only person who can
 * answer this is looking at their own bank's export and the labels in it are in
 * their language, not ours. Picking a role for a column is the whole
 * interaction — no drag, no spreadsheet, just a select per column.
 */
export function LayoutPicker({ fileId }: { fileId: number }) {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();

  const grid = useQuery({ queryKey: ['grid', fileId], queryFn: () => api.getGrid(fileId) });
  const [draft, setDraft] = useState<ColumnMap | null>(null);
  const [label, setLabel] = useState('');

  // The guessed map is the starting point: it is usually nearly right, and
  // correcting two columns is a different job from filling in seven.
  const columnMap = draft ?? grid.data?.columnMap ?? EMPTY;

  const apply = useMutation({
    mutationFn: () => api.applyLayout(fileId, columnMap, label.trim() || null),
    onSuccess: () => {
      toast.show('success', t.layout.applied);
      void queryClient.invalidateQueries({ queryKey: ['file', fileId] });
      void queryClient.invalidateQueries({ queryKey: ['files'] });
      void queryClient.invalidateQueries({ queryKey: ['grid', fileId] });
    },
    onError: (error) => toast.show('danger', refusalText(error, t)),
  });

  const setRole = (column: number, role: Role | null) => {
    // A column holds one role and a role sits in one column, so assigning
    // either end has to clear whatever else claimed it.
    const next: ColumnMap = { ...columnMap };
    for (const key of ROLES) if (next[key] === column) next[key] = null;
    if (role) next[role] = column;
    setDraft(next);
  };

  const roleOf = (column: number): Role | null =>
    ROLES.find((role) => columnMap[role] === column) ?? null;

  // Enough to produce a row: when it lands, this is what the parser needs.
  const usable =
    columnMap.booked !== null &&
    (columnMap.amount !== null || (columnMap.debit !== null && columnMap.credit !== null));

  if (grid.isLoading) return <Skeleton className="h-64 w-full" />;
  if (grid.isError) {
    return <Notice tone="danger">{refusalText(grid.error, t)}</Notice>;
  }
  if (!grid.data) return null;

  const columnCount = grid.data.rows.reduce((widest, row) => Math.max(widest, row.length), 0);

  return (
    <section>
      <SectionHeading
        trailing={
          <a
            href={api.rawFileUrl(fileId)}
            className="inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {t.layout.downloadOriginal}
          </a>
        }
      >
        {t.layout.title}
      </SectionHeading>

      <p className="mt-3 max-w-prose text-sm text-muted-foreground">{t.layout.body}</p>
      <p className="mt-1 text-xs text-muted-foreground">{t.layout.sheet(grid.data.sheetName)}</p>

      <div className="mt-4 overflow-x-auto rounded-md border border-border">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/50">
              {Array.from({ length: columnCount }, (_, column) => (
                <th key={column} className="p-1.5 text-left align-top font-normal">
                  <label className="sr-only" htmlFor={`role-${column}`}>
                    {t.layout.column(column)}
                  </label>
                  <select
                    id={`role-${column}`}
                    value={roleOf(column) ?? ''}
                    onChange={(e) => setRole(column, (e.target.value || null) as Role | null)}
                    className="w-full min-w-24 cursor-pointer rounded-sm border border-input bg-card px-1.5 py-1 text-xs text-foreground"
                  >
                    <option value="">{t.layout.unused}</option>
                    {ROLES.map((role) => (
                      <option key={role} value={role}>
                        {t.layout.roles[role]}
                      </option>
                    ))}
                  </select>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.data.rows.map((row, index) => (
              <tr
                key={index}
                className={`border-b border-border/60 last:border-0 ${
                  index === grid.data!.headerRow ? 'bg-muted/40 font-medium text-foreground' : ''
                }`}
              >
                {Array.from({ length: columnCount }, (_, column) => (
                  <td
                    key={column}
                    className={`max-w-48 truncate px-1.5 py-1 align-top ${
                      roleOf(column) ? 'text-foreground' : 'text-muted-foreground'
                    }`}
                  >
                    {row[column] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {grid.data.truncated && (
        <p className="mt-2 text-xs text-muted-foreground">{t.layout.truncated}</p>
      )}

      <div className="mt-5 max-w-sm">
        <label htmlFor="layout-label" className="text-xs font-medium text-foreground">
          {t.layout.labelLabel}
        </label>
        <input
          id="layout-label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={120}
          className="mt-1.5 w-full rounded-md border border-input bg-card px-2.5 py-1.5 text-sm text-foreground"
        />
        <p className="mt-1 text-xs text-muted-foreground">{t.layout.labelHint}</p>
      </div>

      {!usable && (
        <div className="mt-4">
          <Notice tone="warn">{t.layout.needsDateAndAmount}</Notice>
        </div>
      )}

      <Button
        variant="primary"
        className="mt-4"
        disabled={!usable || apply.isPending}
        onClick={() => apply.mutate()}
      >
        {apply.isPending ? t.layout.applying : t.layout.apply}
      </Button>
    </section>
  );
}

function refusalText(error: unknown, t: ReturnType<typeof useI18n>['t']): string {
  if (error instanceof ApiError && error.code && error.code in t.layout.refused) {
    return t.layout.refused[error.code as keyof typeof t.layout.refused];
  }
  return String(error instanceof Error ? error.message : error);
}
