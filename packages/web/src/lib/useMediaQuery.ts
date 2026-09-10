import { useSyncExternalStore } from 'react';

/**
 * Reads a media query as React state.
 *
 * `useSyncExternalStore` rather than an effect with `useState`: the first paint
 * gets the real answer instead of a default that corrects itself a frame later,
 * which for a component that is a tooltip on desktop and a sheet on a phone
 * would be a visible flash of the wrong one.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    // Server-rendered HTML has no viewport. There is no SSR here, but the
    // snapshot is required and guessing "desktop" is the safer default.
    () => true,
  );
}

/** The one breakpoint the layout actually switches on, matching Tailwind's `sm`. */
export const DESKTOP = '(min-width: 640px)';
