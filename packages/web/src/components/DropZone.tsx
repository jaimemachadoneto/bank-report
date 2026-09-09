import { useCallback, useRef, useState, type DragEvent } from 'react';
import { useI18n } from '../lib/i18n/index.js';
import { Button } from './primitives.js';

/**
 * The visible half of drag-and-drop.
 *
 * A document-level listener accepts a file dropped anywhere on the page, but an
 * invisible capability is not a feature: without something on screen saying so,
 * nobody discovers it. This is that affordance — prominent when the page is
 * empty and there is nothing else to look at, and a single quiet line once the
 * list has content.
 */
export function DropZone({
  variant,
  onFiles,
}: {
  variant: 'full' | 'compact';
  onFiles: (files: File[]) => void;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const accept = useCallback(
    (list: FileList | null) => {
      const files = Array.from(list ?? []).filter((f) => /\.(xls|xlsx|csv)$/i.test(f.name));
      if (files.length > 0) onFiles(files);
    },
    [onFiles],
  );

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    accept(e.dataTransfer?.files ?? null);
  };

  const dragProps = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop,
  };

  const input = (
    <input
      ref={inputRef}
      type="file"
      multiple
      accept=".xls,.xlsx,.csv"
      className="sr-only"
      onChange={(e) => {
        accept(e.target.files);
        e.target.value = '';
      }}
    />
  );

  if (variant === 'full') {
    return (
      <div
        {...dragProps}
        className={`rounded-lg border border-dashed px-6 py-12 text-center transition-colors ${
          over ? 'border-focus bg-focus/5' : 'border-line-strong'
        }`}
      >
        {input}
        <p className="text-base font-medium text-fg">{t.inbox.emptyTitle}</p>
        <p className="mx-auto mt-1.5 max-w-sm text-sm text-fg-muted">{t.inbox.emptyBody}</p>
        <div className="mt-5">
          <Button variant="primary" onClick={() => inputRef.current?.click()}>
            {t.inbox.chooseFile}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      {...dragProps}
      className={`mt-3 flex items-center justify-center gap-1.5 rounded-md border border-dashed py-3 text-xs transition-colors ${
        over
          ? 'border-focus bg-focus/5 text-fg'
          : 'border-line text-fg-subtle hover:border-line-strong'
      }`}
    >
      {input}
      <span>{t.inbox.dropHint}</span>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="rounded-sm font-medium text-fg-muted underline decoration-line-strong underline-offset-2 transition-colors hover:text-fg hover:decoration-fg-subtle"
      >
        {t.inbox.dropHintAction}
      </button>
    </div>
  );
}
