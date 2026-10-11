import type { PushPreview } from '@bank-report/shared';
import { useI18n } from '../lib/i18n/index.js';
import { Button, Spinner } from './primitives.js';

/**
 * The confirmation step exists because of one asymmetry: Actual's fuzzy window
 * is seven days and this app's is three, so Actual will sometimes merge a row
 * the table shows as new. The preview is Actual's own answer, taken immediately
 * before the send, so the number on the button is the number that happens.
 */
export function PushPanel({
  preview,
  busy,
  onConfirm,
  onCancel,
}: {
  preview: PushPreview;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const total = preview.willAdd + preview.willMerge;

  return (
    <section className="rounded-lg border border-input bg-card">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold text-foreground">{t.push.title}</h2>
      </div>

      <div className="space-y-4 px-4 py-4">
        {total === 0 ? (
          <p className="text-sm text-muted-foreground">{t.push.nothing}</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {preview.willAdd > 0 && (
              <li className="flex items-baseline gap-2.5">
                <span className="tnum w-8 shrink-0 text-right font-semibold text-foreground">
                  {preview.willAdd}
                </span>
                <span className="text-muted-foreground">{t.push.willAdd}</span>
              </li>
            )}
            {preview.willLinkTransfers > 0 && (
              <li className="flex items-baseline gap-2.5">
                <span className="tnum w-8 shrink-0 text-right font-semibold text-foreground">
                  {preview.willLinkTransfers}
                </span>
                <span className="text-muted-foreground">
                  {t.push.willLink}
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {t.push.linkHint}
                  </span>
                </span>
              </li>
            )}
            {preview.willMerge > 0 && (
              <li className="flex items-baseline gap-2.5">
                <span className="tnum w-8 shrink-0 text-right font-semibold text-foreground">
                  {preview.willMerge}
                </span>
                <span className="text-muted-foreground">
                  {t.push.willMerge}
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {t.push.mergeHint}
                  </span>
                </span>
              </li>
            )}
          </ul>
        )}

        <div className="flex flex-wrap gap-2">
          <Button variant="primary" disabled={busy || total === 0} onClick={onConfirm}>
            {busy && <Spinner />}
            {busy ? t.push.sending : t.push.confirm(total)}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            {t.push.cancel}
          </Button>
        </div>
      </div>
    </section>
  );
}
