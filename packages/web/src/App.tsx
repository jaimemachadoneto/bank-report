import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useState } from 'react';
import { DropOverlay, useDocumentDrop } from './components/DropOverlay.js';
import { DropZone } from './components/DropZone.js';
import { LanguagePicker } from './components/LanguagePicker.js';
import { NeedsAccountPanel } from './components/NeedsAccountPanel.js';
import { StatementRow } from './components/StatementRow.js';
import { TransactionList } from './components/TransactionList.js';
import {
  Button,
  Metric,
  Notice,
  SectionHeading,
  Skeleton,
  Spinner,
  Status,
} from './components/primitives.js';
import { api } from './lib/api.js';
import { diagnosticText } from './lib/diagnostics.js';
import { formatDate } from './lib/format.js';
import { useI18n } from './lib/i18n/index.js';
import { needsAttention, statusView } from './lib/status.js';

type View = { name: 'inbox' } | { name: 'file'; id: number };

export function App() {
  const [view, setView] = useState<View>({ name: 'inbox' });
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const files = useQuery({ queryKey: ['files'], queryFn: api.listFiles });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.listAccounts });

  const upload = useMutation({
    mutationFn: api.upload,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['files'] }),
  });

  const onFiles = useCallback(
    (dropped: File[]) => {
      const accepted = dropped.filter((f) => /\.(xls|xlsx|csv)$/i.test(f.name));
      if (accepted.length > 0) upload.mutate(accepted);
    },
    [upload],
  );

  const dragging = useDocumentDrop(onFiles);
  const all = files.data?.files ?? [];
  const attention = all.filter((f) => needsAttention(f.status));
  const rest = all.filter((f) => !needsAttention(f.status));

  return (
    <div className="min-h-dvh">
      <DropOverlay visible={dragging} />

      <header className="sticky top-0 z-30 border-b border-line bg-canvas/85 backdrop-blur-sm">
        <div className="mx-auto flex h-12 max-w-3xl items-center gap-3 px-4 sm:px-6">
          {view.name === 'file' ? (
            <Button variant="ghost" size="sm" onClick={() => setView({ name: 'inbox' })}>
              ← {t.app.back}
            </Button>
          ) : (
            <span className="text-sm font-semibold tracking-tight">{t.app.name}</span>
          )}

          <div className="ml-auto flex items-center gap-1">
            <LanguagePicker />
            {upload.isPending && (
              <span className="flex items-center gap-1.5 text-xs text-fg-muted">
                <Spinner />
                {t.app.processing}
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-24 pt-8 sm:px-6">
        {upload.isError && (
          <div className="mb-6">
            <Notice tone="danger">
              {t.app.uploadFailed} {String(upload.error)}
            </Notice>
          </div>
        )}

        <AnimatePresence mode="wait">
          {view.name === 'inbox' ? (
            <motion.div
              key="inbox"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              {files.isLoading ? (
                <ListSkeleton />
              ) : all.length === 0 ? (
                <DropZone variant="full" onFiles={onFiles} />
              ) : (
                <div className="space-y-10">
                  {attention.length > 0 && (
                    <section>
                      <SectionHeading>{t.inbox.pending}</SectionHeading>
                      <div className="mt-1">
                        {attention.map((file) => (
                          <StatementRow
                            key={file.id}
                            file={file}
                            onOpen={() => setView({ name: 'file', id: file.id })}
                          />
                        ))}
                      </div>
                    </section>
                  )}

                  {rest.length > 0 && (
                    <section>
                      <SectionHeading>{t.inbox.history}</SectionHeading>
                      <div className="mt-1">
                        {rest.map((file) => (
                          <StatementRow
                            key={file.id}
                            file={file}
                            onOpen={() => setView({ name: 'file', id: file.id })}
                          />
                        ))}
                      </div>
                    </section>
                  )}

                  <DropZone variant="compact" onFiles={onFiles} />
                </div>
              )}
            </motion.div>
          ) : (
            <FileDetail
              key={`file-${view.id}`}
              id={view.id}
              accounts={accounts.data?.accounts ?? []}
            />
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="border-b border-line py-3.5">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="mt-2 h-3 w-64" />
        </div>
      ))}
    </div>
  );
}

function FileDetail({
  id,
  accounts,
}: {
  id: number;
  accounts: {
    id: string;
    name: string;
    offbudget: boolean;
    closed: boolean;
    note: string | null;
  }[];
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const detail = useQuery({ queryKey: ['file', id], queryFn: () => api.getFile(id) });
  const [showDiscarded, setShowDiscarded] = useState(false);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['file', id] });
    void queryClient.invalidateQueries({ queryKey: ['files'] });
  };

  const assign = useMutation({
    mutationFn: ({ accountId, remember }: { accountId: string; remember: boolean }) =>
      api.assignAccount(id, accountId, remember),
    onSuccess: invalidate,
  });
  const recheck = useMutation({ mutationFn: () => api.recheck(id), onSuccess: invalidate });

  if (detail.isLoading || !detail.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-4 w-80" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const { file, transactions, discarded, matchCandidates } = detail.data;
  const status = statusView(file.status, t);
  const blocking = file.diagnostics.filter((d) => d.blocksPush);
  const notes = file.diagnostics.filter((d) => !d.blocksPush);
  const compared = file.accountId !== null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className="space-y-8"
    >
      <header>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight">{file.filename}</h1>
            <p className="mt-1 text-sm text-fg-muted">
              {file.accountName ?? t.statement.noAccountAssigned}
              {file.periodFrom && file.periodTo && (
                <>
                  <span className="mx-1.5 text-fg-subtle">·</span>
                  <span className="tnum">
                    {formatDate(file.periodFrom, t.locale)} – {formatDate(file.periodTo, t.locale)}
                  </span>
                </>
              )}
            </p>
          </div>
          <div className="shrink-0 pt-1 text-xs">
            <Status tone={status.tone}>{status.label}</Status>
          </div>
        </div>

        {file.rowCount > 0 && (
          <div className="mt-6 grid grid-cols-2 gap-4 sm:flex sm:gap-x-10">
            <Metric label={t.file.metricMovements} value={String(file.rowCount)} />
            {/* The comparison only exists once an account is known; showing
                zeros before that would read as "none", not "not yet". */}
            {compared && (
              <>
                <Metric label={t.file.metricInActual} value={String(file.matchedCount)} />
                <Metric label={t.file.metricNew} value={String(file.newCount)} />
                {file.ambiguousCount > 0 && (
                  <Metric
                    label={t.file.metricReview}
                    value={String(file.ambiguousCount)}
                    tone="warn"
                  />
                )}
              </>
            )}
          </div>
        )}

        {file.accountId && (
          <div className="mt-6 flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={blocking.length > 0 || file.newCount === 0}
              title={
                blocking.length > 0
                  ? t.file.blockedByWarning
                  : file.newCount === 0
                    ? t.file.nothingNew
                    : undefined
              }
            >
              {t.file.send(file.newCount)}
            </Button>
            <Button onClick={() => recheck.mutate()} disabled={recheck.isPending}>
              {recheck.isPending && <Spinner />}
              {t.file.recheck}
            </Button>
          </div>
        )}
      </header>

      {file.status === 'needs_account' && (
        <NeedsAccountPanel
          file={file}
          accounts={accounts}
          busy={assign.isPending}
          onAssign={(accountId, remember) => assign.mutate({ accountId, remember })}
        />
      )}

      {file.status === 'parse_failed' && (
        <Notice tone="danger">
          <p className="font-medium">{t.file.parseFailedTitle}</p>
          <p className="mt-0.5 text-fg-muted">{t.file.parseFailedBody}</p>
        </Notice>
      )}

      {blocking.length > 0 && (
        <section className="space-y-2">
          {blocking.map((d, i) => (
            <Notice key={i} tone="warn">
              {diagnosticText(d, t)}
            </Notice>
          ))}
        </section>
      )}

      {transactions.length > 0 && (
        // The table headers name the content, so no section heading above them.
        <section>
          <TransactionList rows={transactions} candidates={matchCandidates} showStatus={compared} />
        </section>
      )}

      {notes.length > 0 && (
        <section>
          <SectionHeading>{t.file.readingNotes}</SectionHeading>
          <ul className="mt-2 space-y-1.5">
            {notes.map((d, i) => (
              <li key={i} className="flex gap-2.5 text-xs text-fg-muted">
                <span aria-hidden className="mt-1.5 size-1 shrink-0 rounded-full bg-fg-subtle/60" />
                <span>{diagnosticText(d, t)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {discarded.length > 0 && (
        <section>
          <SectionHeading
            trailing={
              <Button size="sm" variant="ghost" onClick={() => setShowDiscarded((v) => !v)}>
                {showDiscarded ? t.file.hide : t.file.show}
              </Button>
            }
          >
            {t.file.discarded(discarded.length)}
          </SectionHeading>
          <p className="mt-1 text-xs text-fg-subtle">{t.file.discardedBody}</p>
          {showDiscarded && (
            <ul className="mt-3 space-y-1 text-xs">
              {discarded.map((d, i) => (
                <li key={i} className="tnum flex gap-3 text-fg-muted">
                  <span className="w-16 shrink-0 text-fg-subtle">{t.file.row(d.sheetRow)}</span>
                  <span>
                    {t.discardReason[d.reason as keyof typeof t.discardReason] ?? d.reason}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </motion.div>
  );
}
