import { AnimatePresence, motion } from 'motion/react';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../lib/i18n/index.js';

/**
 * A bottom sheet, for the things that are a popover on a desktop.
 *
 * On a phone there is no hover to open a tooltip with and no room to float one
 * beside its trigger, so the same content arrives from the bottom edge, over a
 * backdrop, where a thumb can reach it and a tap anywhere else dismisses it.
 *
 * The slide is a transform, so `MotionConfig reducedMotion="user"` already
 * reduces it to a fade for anyone who asked for that.
 */
export function Sheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);

    // The page behind a sheet must not scroll under it.
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={onClose}
            className="absolute inset-0 bg-foreground/20"
          />

          <motion.div
            role="dialog"
            aria-label={title}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
            className="relative w-full rounded-t-lg border-t border-border bg-card pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-8px_32px_-12px_rgba(0,0,0,0.25)]"
          >
            {/* Reads as "drag me", which is what a sheet edge should look like. */}
            <div className="flex justify-center pb-1 pt-2.5">
              <span aria-hidden className="h-1 w-9 rounded-full bg-input" />
            </div>

            <div className="flex items-start gap-3 px-4 pb-2">
              <h2 className="min-w-0 flex-1 text-sm font-semibold text-foreground">{title}</h2>
              <button
                type="button"
                onClick={onClose}
                aria-label={t.app.dismiss}
                className="-mr-1 -mt-0.5 shrink-0 rounded-sm px-2 py-0.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                ×
              </button>
            </div>

            <div className="max-h-[60vh] overflow-y-auto px-4 pb-2">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
