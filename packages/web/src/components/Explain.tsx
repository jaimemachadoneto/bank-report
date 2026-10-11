import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DESKTOP, useMediaQuery } from '../lib/useMediaQuery.js';
import { Sheet } from './Sheet.js';

const PANEL_WIDTH = 288;
const GAP = 8;
const EDGE = 8;

/**
 * An explanation attached to a status badge.
 *
 * On a pointer device it opens on hover and on keyboard focus, and pins on
 * click.
 *
 * The panel renders in a portal with fixed positioning: the desktop transaction
 * table is an overflow-x-auto scroll container, which would otherwise clip an
 * absolutely positioned child.
 *
 * On a phone none of that applies — there is no hover, and a 288px panel beside
 * a tap target on a 390px screen has nowhere to go — so the same content opens
 * as a bottom sheet instead.
 */
export function Explain({
  label,
  children,
  title,
}: {
  label: ReactNode;
  children: ReactNode;
  title: string;
}) {
  const desktop = useMediaQuery(DESKTOP);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;

    const left = Math.min(
      Math.max(EDGE, rect.right - PANEL_WIDTH),
      window.innerWidth - PANEL_WIDTH - EDGE,
    );

    // Flip above when the panel would run off the bottom of the viewport.
    const height = panelRef.current?.offsetHeight ?? 0;
    const below = rect.bottom + GAP;
    const fitsBelow = height === 0 || below + height + EDGE <= window.innerHeight;
    const top = fitsBelow ? below : Math.max(EDGE, rect.top - GAP - height);

    setPosition({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open || !desktop) return;
    // Twice: once to mount and measure, once to place with the real height.
    place();
    const frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [open, desktop, place]);

  useEffect(() => {
    if (!open || !desktop) return;
    // Anchored to the viewport, so it must follow scroll and resize.
    const onMove = () => place();
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open, desktop, place]);

  useEffect(() => {
    if (!pinned || !desktop) return;
    const close = () => {
      setPinned(false);
      setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (!triggerRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pinned, desktop]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        // Only on desktop: on a phone the described element is the sheet, which
        // names itself with aria-label, and this id belongs to a tooltip that
        // is not rendered at all.
        aria-describedby={desktop && open ? id : undefined}
        aria-expanded={open}
        onMouseEnter={() => desktop && setOpen(true)}
        onMouseLeave={() => desktop && !pinned && setOpen(false)}
        onFocus={() => desktop && setOpen(true)}
        onBlur={() => desktop && !pinned && setOpen(false)}
        onClick={() => {
          setPinned((p) => !p);
          setOpen(true);
        }}
        className="cursor-help text-left decoration-muted-foreground decoration-dotted underline-offset-[3px] transition-colors hover:underline focus-visible:underline"
      >
        {label}
      </button>

      {!desktop && (
        <Sheet
          open={open}
          title={title}
          onClose={() => {
            setPinned(false);
            setOpen(false);
          }}
        >
          <div className="space-y-2 pb-2 text-sm leading-relaxed text-muted-foreground">
            {children}
          </div>
        </Sheet>
      )}

      {desktop &&
        createPortal(
          <AnimatePresence>
            {open && position && (
              <motion.div
                ref={panelRef}
                id={id}
                role="tooltip"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.12 }}
                style={{ top: position.top, left: position.left, width: PANEL_WIDTH }}
                className="fixed z-50 rounded-lg border border-border bg-card p-3 text-left shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-8px_rgba(0,0,0,0.18)]"
              >
                <p className="text-xs font-semibold text-foreground">{title}</p>
                <div className="mt-1.5 space-y-1.5 text-xs leading-relaxed text-muted-foreground">
                  {children}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
