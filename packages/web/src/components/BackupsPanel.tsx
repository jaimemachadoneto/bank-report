import type { BackupListing, CandidateSummary } from '@bank-report/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useRef, useState } from 'react';
import { ApiError, api } from '../lib/api.js';
import { formatBytes, formatInstant } from '../lib/format.js';
import { useI18n } from '../lib/i18n/index.js';
import { Button, Notice, SectionHeading, Skeleton, Spinner, Status } from './primitives.js';
import { useToast } from './Toasts.js';

/**
 * Backups, and the staged half of a restore.
 *
 * A restore is never one click. Choosing one stages a validated candidate and
 * shows what it would replace beside what it holds; only the confirmation in
 * that panel commits, and even then the swap happens on the next boot. The
 * database being replaced is kept, which is what makes the confirmation
 * honestly reassuring rather than merely stern.
 */
export function BackupsPanel() {
  const { t } = useI18n();
  const locale = t.locale;
  const queryClient = useQueryClient();
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const [restarting, setRestarting] = useState(false);

  const backups = useQuery({ queryKey: ['backups'], queryFn: api.listBackups });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['backups'] });

  // Outcomes of an action, not explanations of what is on screen, so they go to
  // the toast rather than pushing the panel down.
  const failed = (e: unknown) => toast.show('danger', refusalText(e, t));
  const succeeded = () => void refresh();

  const runBackup = useMutation({
    mutationFn: api.runBackup,
    onSuccess: () => {
      // Otherwise the only feedback is a new row appearing among others that
      // look exactly like it.
      toast.show('success', t.backups.backedUp);
      succeeded();
    },
    onError: failed,
  });
  const stage = useMutation({
    mutationFn: api.stageRestore,
    onSuccess: succeeded,
    onError: failed,
  });
  const upload = useMutation({
    mutationFn: api.uploadRestore,
    onSuccess: succeeded,
    onError: failed,
  });
  const cancel = useMutation({
    mutationFn: api.cancelRestore,
    onSuccess: succeeded,
    onError: failed,
  });
  const confirm = useMutation({
    mutationFn: api.confirmRestore,
    // The server stops itself immediately after answering, so a failure here is
    // as likely to mean "it worked and the socket closed" as a real problem.
    onSettled: () => setRestarting(true),
  });

  const pending = backups.data?.pending ?? null;
  const busy = runBackup.isPending || stage.isPending || upload.isPending;

  return (
    <div className="space-y-8">
      <div>
        <SectionHeading
          trailing={
            <Button
              size="sm"
              disabled={busy || pending !== null}
              onClick={() => runBackup.mutate()}
            >
              {runBackup.isPending && <Spinner />}
              {runBackup.isPending ? t.backups.running : t.backups.runNow}
            </Button>
          }
        >
          {t.backups.title}
        </SectionHeading>
        <p className="mt-3 max-w-prose text-sm text-muted-foreground">{t.backups.intro}</p>
      </div>

      <AnimatePresence>
        {restarting && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.15 }}
          >
            <Notice tone="warn">{t.backups.confirmed}</Notice>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {pending !== null && !restarting && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            <PendingRestorePanel
              source={pending.source}
              after={pending.summary}
              before={backups.data?.current}
              onConfirm={() => confirm.mutate()}
              onCancel={() => cancel.mutate()}
              busy={confirm.isPending || cancel.isPending}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <section>
        {backups.isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : backups.data && backups.data.backups.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.backups.empty}</p>
        ) : (
          <ul className="divide-y divide-border/70">
            {backups.data?.backups.map((backup) => (
              <BackupRow
                key={backup.name}
                backup={backup}
                locale={locale}
                disabled={busy || pending !== null}
                onRestore={() => stage.mutate(backup.name)}
              />
            ))}
          </ul>
        )}
      </section>

      <section>
        <SectionHeading>{t.backups.uploadTitle}</SectionHeading>
        <p className="mt-3 text-sm text-muted-foreground">{t.backups.uploadHint}</p>
        <input
          ref={fileInput}
          type="file"
          accept=".db,application/octet-stream"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) upload.mutate(file);
            event.target.value = '';
          }}
        />
        <Button
          className="mt-3"
          disabled={busy || pending !== null}
          onClick={() => fileInput.current?.click()}
        >
          {upload.isPending && <Spinner />}
          {t.backups.uploadChoose}
        </Button>
      </section>
    </div>
  );
}

function BackupRow({
  backup,
  locale,
  disabled,
  onRestore,
}: {
  backup: BackupListing;
  locale: string;
  disabled: boolean;
  onRestore: () => void;
}) {
  const { t } = useI18n();

  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm text-foreground">
          {formatInstant(backup.modified, locale)}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <Status tone={backup.kind === 'replaced' ? 'warn' : 'neutral'}>
            {t.backups.kind[backup.kind]}
          </Status>
          <span className="tnum">{formatBytes(backup.bytes, locale)}</span>
          {backup.kind === 'actual-cache' && (
            <span className="text-muted-foreground">{t.backups.cacheHint}</span>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {/* A link rather than fetch: the browser owns downloads. */}
        <a
          href={api.backupDownloadUrl(backup.name)}
          download={backup.name}
          className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {t.backups.download}
        </a>
        {backup.restorable && (
          <Button size="sm" variant="danger" disabled={disabled} onClick={onRestore}>
            {t.backups.restore}
          </Button>
        )}
      </div>
    </li>
  );
}

/** Both sides of the swap, because "are you sure" on its own tells you nothing. */
function PendingRestorePanel({
  source,
  before,
  after,
  onConfirm,
  onCancel,
  busy,
}: {
  source: string;
  before: CandidateSummary | undefined;
  after: CandidateSummary;
  onConfirm: () => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const { t } = useI18n();

  return (
    <div className="rounded-md border border-warning/35 bg-warning/10 px-4 py-3.5">
      <div className="text-sm font-medium text-foreground">{t.backups.pendingTitle}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{t.backups.pendingFrom(source)}</div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {before && (
          <Side label={t.backups.now} note={t.backups.pendingNothingChanged} summary={before} />
        )}
        <Side label={t.backups.pendingAfter} summary={after} />
      </div>

      <p className="mt-4 max-w-prose text-xs text-muted-foreground">{t.backups.pendingKept}</p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="danger" disabled={busy} onClick={onConfirm}>
          {busy && <Spinner />}
          {t.backups.confirm}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          {t.backups.cancel}
        </Button>
      </div>
    </div>
  );
}

function Side({
  label,
  note,
  summary,
}: {
  label: string;
  note?: string;
  summary: CandidateSummary;
}) {
  const { t } = useI18n();

  return (
    <div>
      <div className="text-2xs font-medium uppercase tracking-[0.07em] text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 text-sm text-foreground">
        {t.backups.counts(summary.files, summary.transactions)}
      </div>
      <div className="mt-0.5 text-xs text-muted-foreground">{t.backups.pushed(summary.pushed)}</div>
      {note && <div className="mt-0.5 text-xs text-muted-foreground">{note}</div>}
    </div>
  );
}

function refusalText(error: unknown, t: ReturnType<typeof useI18n>['t']): string {
  if (error instanceof ApiError && error.code && error.code in t.backups.refused) {
    return t.backups.refused[error.code as keyof typeof t.backups.refused];
  }
  return `${t.backups.failed} ${String(error instanceof Error ? error.message : error)}`;
}
