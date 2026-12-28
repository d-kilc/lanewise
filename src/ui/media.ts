import { useSyncExternalStore } from 'react';

/** Upright, the panel is a sheet over the map. On its side there is no height for that, so it stays beside it. */
export const PHONE = '(max-width: 767px) and (min-height: 501px), (max-width: 559px)';
/** A phone on its side, or a very low window. */
export const SHORT = '(max-height: 500px)';

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', changed);
      return () => list.removeEventListener('change', changed);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
