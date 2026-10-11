import { AnimatePresence, motion } from 'motion/react';
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useI18n } from '../lib/i18n/index.js';

export type ToastTone = 'success' | 'danger';

export interface Toast {
  readonly id: number;
  readonly tone: ToastTone;
  readonly message: string;
}

interface ToastApi {
  readonly show: (tone: ToastTone, message: string) => void;
  readonly dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** More than a few at once is a pile, not a notification. */
const MAX_VISIBLE = 3;
const SUCCESS_MS = 4000;

export function useToast(): ToastApi {
  const value = useContext(ToastContext);
  if (!value) throw new Error('useToast must be used inside ToastProvider');
  return value;
}

/**
 * Transient outcomes only.
 *
 * An error that explains why the thing in front of you looks the way it does —
 * a push refusal, a blocked file — belongs beside that thing and stays there.
 * This is for outcomes whose subject is not on screen, or is about to stop
 * being: an upload that failed before the file existed, a backup that was
 * written. Those have nowhere to live, and pushing the page down with a banner
 * to say so is worse than saying it out of the way.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<readonly Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const show = useCallback(
    (tone: ToastTone, message: string) => {
      const id = nextId.current++;
      setToasts((current) => [...current, { id, tone, message }].slice(-MAX_VISIBLE));

      // Successes disappear on their own; failures wait to be read and
      // dismissed, because a message you missed is a message that never
      // happened.
      if (tone === 'success') setTimeout(() => dismiss(id), SUCCESS_MS);
    },
    [dismiss],
  );

  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: readonly Toast[];
  onDismiss: (id: number) => void;
}) {
  const { t } = useI18n();

  return (
    // Always mounted, even when empty: a live region added to the page at the
    // same moment as its content is not reliably announced.
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-stretch gap-2 p-3 sm:inset-x-auto sm:right-0 sm:w-96 sm:items-end sm:p-4"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.15 }}
            // An error is assertive enough to interrupt; a success is not.
            role={toast.tone === 'danger' ? 'alert' : 'status'}
            className={`pointer-events-auto w-full rounded-md border px-3 py-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-8px_rgba(0,0,0,0.18)] ${
              toast.tone === 'danger'
                ? 'border-destructive/35 bg-destructive/10'
                : 'border-border bg-card'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <span
                aria-hidden
                className={`mt-1.5 size-1.5 shrink-0 rounded-full ${
                  toast.tone === 'danger' ? 'bg-destructive' : 'bg-success'
                }`}
              />
              <div className="min-w-0 flex-1 text-sm text-foreground">{toast.message}</div>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label={t.app.dismiss}
                className="-mr-1 -mt-0.5 shrink-0 rounded-sm px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                ×
              </button>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
