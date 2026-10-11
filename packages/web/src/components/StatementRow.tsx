import type { SourceFile } from '@bank-report/shared';
import { diagnosticText } from '../lib/diagnostics.js';
import { explainFileStatus } from '../lib/explain.js';
import { formatDateShort } from '../lib/format.js';
import { useI18n } from '../lib/i18n/index.js';
import { statusView } from '../lib/status.js';
import { Explain } from './Explain.js';
import { Status } from './primitives.js';

/**
 * A row in a list, not a floating card. The whole row is the target; the status
 * sits above it so its explanation stays independently reachable.
 *
 * Fixed trailing columns on sm and up, so status and counts align down the list
 * whether or not a given row has a count to show.
 */
export function StatementRow({ file, onOpen }: { file: SourceFile; onOpen: () => void }) {
  const { t } = useI18n();
  const status = statusView(file.status, t);
  const explanation = explainFileStatus(file, t);
  const blocking = file.diagnostics.find((d) => d.blocksPush);

  return (
    <div className="group relative border-b border-border last:border-0">
      <button
        type="button"
        onClick={onOpen}
        aria-label={t.inbox.openFile(file.filename)}
        className="absolute inset-0 rounded-sm"
      />

      <div className="pointer-events-none relative flex flex-col gap-2 py-3.5 transition-colors group-hover:bg-muted/50 sm:flex-row sm:items-start sm:gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="truncate font-medium text-foreground">{file.filename}</span>
            {file.periodFrom && file.periodTo && (
              <span className="tnum shrink-0 text-xs text-muted-foreground">
                {formatDateShort(file.periodFrom, t.locale)}–
                {formatDateShort(file.periodTo, t.locale)}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {file.accountName ? (
              <span className="truncate">{file.accountName}</span>
            ) : (
              <span className="text-muted-foreground">{t.statement.noAccount}</span>
            )}
            {file.rowCount > 0 && (
              <>
                <Sep />
                <span className="tnum">{t.statement.movements(file.rowCount)}</span>
                {file.matchedCount > 0 && (
                  <>
                    <Sep />
                    <span className="tnum">{t.statement.alreadyInActual(file.matchedCount)}</span>
                  </>
                )}
                {file.ambiguousCount > 0 && (
                  <>
                    <Sep />
                    <span className="tnum text-foreground">
                      {t.statement.toReview(file.ambiguousCount)}
                    </span>
                  </>
                )}
              </>
            )}
          </div>

          {blocking && (
            <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">
              {diagnosticText(blocking, t)}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-baseline gap-4 text-xs sm:pt-0.5">
          <div className="pointer-events-auto sm:w-36 sm:text-right">
            {explanation ? (
              <Explain
                title={explanation.title}
                label={<Status tone={status.tone}>{status.label}</Status>}
              >
                {explanation.lines.map((line, i) => (
                  <p key={i}>{line}</p>
                ))}
              </Explain>
            ) : (
              <Status tone={status.tone}>{status.label}</Status>
            )}
          </div>

          {/* Reserved whether or not this row has a count, so the column holds. */}
          <div className="hidden w-20 text-right sm:block">
            {file.newCount > 0 && (
              <>
                <span className="tnum text-sm font-semibold text-foreground">{file.newCount}</span>
                <span className="ml-1 text-muted-foreground">{t.statement.newCount}</span>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Sep() {
  return (
    <span aria-hidden className="text-muted-foreground/50">
      ·
    </span>
  );
}
