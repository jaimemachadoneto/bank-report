import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { BackupsPanel } from './components/BackupsPanel.js';
import { useToast } from './components/Toasts.js';
import { DropOverlay, useDocumentDrop } from './components/DropOverlay.js';
import { DropZone } from './components/DropZone.js';
import { LanguagePicker } from './components/LanguagePicker.js';
import { LayoutPicker } from './components/LayoutPicker.js';
import { LoginScreen } from './components/LoginScreen.js';
import { ReportScreen } from './components/report/ReportScreen.js';
import { NeedsAccountPanel } from './components/NeedsAccountPanel.js';
import { PushPanel } from './components/PushPanel.js';
import { StatementRow } from './components/StatementRow.js';
import { TransactionList } from './components/TransactionList.js';
import { TransferNotes, transferRefusalText } from './components/TransferNotes.js';
import {
  Button,
  Metric,
  Notice,
  SectionHeading,
  Skeleton,
  Spinner,
  Status,
} from './components/primitives.js';
import { ApiError, api } from './lib/api.js';
import { diagnosticText } from './lib/diagnostics.js';
import { formatDate } from './lib/format.js';
import { useI18n } from './lib/i18n/index.js';
import { isReportHash } from './lib/report-view.js';
import { uploadFeedback } from './lib/upload.js';
import { canPush, canVerify, needsAttention, statusView } from './lib/status.js';

type View =
  { name: 'inbox' } | { name: 'file'; id: number } | { name: 'backups' } | { name: 'report' };

export function App() {
  // The report has an address, so a month can be bookmarked or opened to print.
  const [view, setView] = useState<View>(() =>
    isReportHash(window.location.hash) ? { name: 'report' } : { name: 'inbox' },
  );
  useEffect(() => {
    if (view.name !== 'report' && window.location.hash !== '') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, [view.name]);
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();

  // Gates everything below. `required: false` means no password is configured,
  // which only happens outside production.
  const auth = useQuery({ queryKey: ['auth'], queryFn: api.authStatus, retry: false });
  const signedIn = auth.data !== undefined && auth.data.authenticated;

  const signIn = useMutation({
    mutationFn: api.login,
    onSuccess: () => queryClient.invalidateQueries(),
  });
  const signOut = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      // Clear every cached answer, not just the auth one: the next user of this
      // browser should not see the previous session's statements.
      queryClient.clear();
      setView({ name: 'inbox' });
    },
  });

  const files = useQuery({ queryKey: ['files'], queryFn: api.listFiles, enabled: signedIn });
  const accounts = useQuery({
    queryKey: ['accounts'],
    queryFn: api.listAccounts,
    enabled: signedIn,
  });

  const upload = useMutation({
    mutationFn: api.upload,
    // Every dropped file gets a word back. Re-dropping a file already imported
    // is the case this exists for: the list is unchanged, the page does not
    // move, and without this the drop is indistinguishable from one that failed.
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['files'] });
      for (const outcome of result.uploaded) {
        const [tone, message] = uploadFeedback(outcome, t);
        toast.show(tone, message);
      }
    },
    // The file it is about never made it into the list, so there is nowhere on
    // the page for this to live.
    onError: (error) => toast.show('danger', `${t.app.uploadFailed} ${String(error)}`),
  });

  const onFiles = useCallback(
    (dropped: File[]) => {
      const accepted = dropped.filter((f) => /\.(xls|xlsx|csv)$/i.test(f.name));
      if (accepted.length > 0) upload.mutate(accepted);
    },
    [upload],
  );

  const dragging = useDocumentDrop(onFiles);

  if (auth.isLoading) return <div className="min-h-dvh" />;
  if (!signedIn) {
    return (
      <LoginScreen
        onSubmit={(password) => signIn.mutate(password)}
        busy={signIn.isPending}
        failed={signIn.isError}
      />
    );
  }

  const all = files.data?.files ?? [];
  const attention = all.filter((f) => needsAttention(f.status));
  const rest = all.filter((f) => !needsAttention(f.status));

  return (
    <div className="min-h-dvh">
      <DropOverlay visible={dragging} />

      <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur-sm print:hidden">
        <div
          className={`mx-auto flex h-12 items-center gap-3 px-4 sm:px-6 ${view.name === 'report' ? 'max-w-6xl' : 'max-w-3xl'}`}
        >
          {view.name === 'inbox' ? (
            <span className="flex items-center gap-2 text-sm font-semibold tracking-tight">
              <span
                aria-hidden
                className="grid size-6 place-items-center rounded-sm bg-foreground text-xs font-bold text-background"
              >
                {t.app.name.charAt(0)}
              </span>
              {t.app.name}
            </span>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setView({ name: 'inbox' })}>
              ← {t.app.back}
            </Button>
          )}

          <div className="ml-auto flex items-center gap-1">
            {view.name !== 'report' && (
              <Button variant="ghost" size="sm" onClick={() => setView({ name: 'report' })}>
                {t.report.open}
              </Button>
            )}
            {view.name !== 'backups' && (
              <Button variant="ghost" size="sm" onClick={() => setView({ name: 'backups' })}>
                {t.backups.open}
              </Button>
            )}
            <LanguagePicker />
            {auth.data?.required === true && (
              <Button variant="ghost" size="sm" onClick={() => signOut.mutate()}>
                {t.login.signOut}
              </Button>
            )}
            {upload.isPending && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Spinner />
                {t.app.processing}
              </span>
            )}
          </div>
        </div>
      </header>

      <main
        className={`mx-auto px-4 pb-24 pt-8 sm:px-6 print:max-w-none print:p-0 ${view.name === 'report' ? 'max-w-6xl' : 'max-w-3xl'}`}
      >
        <AnimatePresence mode="wait">
          {view.name === 'report' ? (
            <motion.div
              key="report"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              <ReportScreen onOpenInbox={() => setView({ name: 'inbox' })} />
            </motion.div>
          ) : view.name === 'backups' ? (
            <motion.div
              key="backups"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              <BackupsPanel />
            </motion.div>
          ) : view.name === 'inbox' ? (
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

/** A refusal carries a code; anything else is unexpected and shown verbatim. */
function refusalText(error: unknown, t: ReturnType<typeof useI18n>['t']): string {
  if (error instanceof ApiError && error.code && error.code in t.push.refused) {
    return t.push.refused[error.code as keyof typeof t.push.refused];
  }
  return String(error instanceof Error ? error.message : error);
}

function ListSkeleton() {
  return (
    <div className="space-y-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="border-b border-border py-3.5">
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
  const toast = useToast();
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

  // Preview and send are two mutations on purpose: the preview is what the user
  // agrees to, and it is taken from Actual rather than from our own matcher.
  const preview = useMutation({ mutationFn: () => api.previewPush(id) });
  const send = useMutation({
    mutationFn: () => api.push(id),
    onSuccess: () => {
      preview.reset();
      invalidate();
    },
  });
  const verify = useMutation({ mutationFn: () => api.reconcile(id), onSuccess: invalidate });

  // A pair whose other half reached Actual after this file was sent. The send
  // links what it can on its own; this is the same act, asked for by hand.
  const link = useMutation({
    mutationFn: (rowId: number) => api.linkTransfers(id, rowId),
    onSuccess: (result) => {
      invalidate();
      for (const refusal of result.refused) {
        toast.show('danger', transferRefusalText(refusal.reason, t));
      }
      for (const error of result.errors) toast.show('danger', error);
    },
    onError: (error) => toast.show('danger', refusalText(error, t)),
  });

  // Excluding a row is the one per-row decision that changes what is sent, so it
  // clears the preview too: a stale add/merge count would be a lie.
  const setInclude = useMutation({
    mutationFn: ({ transactionId, include }: { transactionId: number; include: boolean }) =>
      api.setInclude(transactionId, include),
    onSuccess: () => {
      preview.reset();
      invalidate();
    },
  });

  if (detail.isLoading || !detail.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-4 w-80" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const { file, transactions, discarded, matchCandidates, transfers } = detail.data;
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
            <p className="mt-1 text-sm text-muted-foreground">
              {file.accountName ?? t.statement.noAccountAssigned}
              {file.periodFrom && file.periodTo && (
                <>
                  <span className="mx-1.5 text-muted-foreground">·</span>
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
              disabled={!canPush(file) || preview.isPending}
              onClick={() => preview.mutate()}
              title={
                blocking.length > 0
                  ? t.file.blockedByWarning
                  : file.pendingCount === 0
                    ? t.file.nothingNew
                    : undefined
              }
            >
              {preview.isPending && <Spinner />}
              {preview.isPending ? t.push.preparing : t.file.send(file.pendingCount)}
            </Button>
            <Button onClick={() => recheck.mutate()} disabled={recheck.isPending}>
              {recheck.isPending && <Spinner />}
              {t.file.recheck}
            </Button>
            {canVerify(file) && (
              <Button onClick={() => verify.mutate()} disabled={verify.isPending}>
                {verify.isPending && <Spinner />}
                {verify.isPending ? t.push.verifying : t.push.verify}
              </Button>
            )}
          </div>
        )}
      </header>

      {preview.data && !send.isSuccess && (
        <PushPanel
          preview={preview.data}
          busy={send.isPending}
          onConfirm={() => send.mutate()}
          onCancel={() => preview.reset()}
        />
      )}

      {(preview.isError || send.isError || verify.isError) && (
        <Notice tone="danger">{refusalText(preview.error ?? send.error ?? verify.error, t)}</Notice>
      )}

      {send.data && (
        <Notice tone={send.data.failed > 0 ? 'warn' : 'neutral'}>
          <p>{t.push.done(send.data.added, send.data.merged)}</p>
          {send.data.linkedTransfers > 0 && (
            <p className="mt-1 text-muted-foreground">{t.push.linked(send.data.linkedTransfers)}</p>
          )}
          {send.data.failed > 0 && (
            <p className="mt-1 text-muted-foreground">{t.push.partial(send.data.failed)}</p>
          )}
        </Notice>
      )}

      {verify.data && (
        <Notice>{t.push.verified(verify.data.confirmed, verify.data.reopened)}</Notice>
      )}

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
          <p className="mt-0.5 text-muted-foreground">{t.file.parseFailedBody}</p>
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

      {/*
        The one blocking diagnostic that has a way out. Everything else here is
        a statement of fact about the file; this one is a question, so it gets
        the answer next to it rather than an explanation of why the button is
        disabled.
      */}
      {file.diagnostics.some((d) => d.code === 'GENERIC_PROFILE_USED') && (
        <LayoutPicker fileId={file.id} />
      )}

      {transactions.length > 0 && (
        // The table headers name the content, so no section heading above them.
        <section>
          <TransactionList
            rows={transactions}
            candidates={matchCandidates}
            showStatus={compared}
            onToggleInclude={
              compared
                ? (row) => setInclude.mutate({ transactionId: row.id, include: !row.include })
                : undefined
            }
            busyRowId={setInclude.isPending ? setInclude.variables.transactionId : null}
          />
        </section>
      )}

      <TransferNotes
        transfers={transfers ?? []}
        rows={transactions}
        busyRowId={link.isPending ? link.variables : null}
        onLink={(rowId) => link.mutate(rowId)}
      />

      {notes.length > 0 && (
        <section>
          <SectionHeading>{t.file.readingNotes}</SectionHeading>
          <ul className="mt-2 space-y-1.5">
            {notes.map((d, i) => (
              <li key={i} className="flex gap-2.5 text-xs text-muted-foreground">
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
          <p className="mt-1 text-xs text-muted-foreground">{t.file.discardedBody}</p>
          {showDiscarded && (
            <ul className="mt-3 space-y-1 text-xs">
              {discarded.map((d, i) => (
                <li key={i} className="tnum flex gap-3 text-muted-foreground">
                  <span className="w-16 shrink-0 text-muted-foreground">
                    {t.file.row(d.sheetRow)}
                  </span>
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
