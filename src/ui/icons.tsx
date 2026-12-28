import type { StopKind } from '../plan/plan';

/** One line drawing for each kind of stop, on a 20 by 20 grid. Used in the list and on the map. */
export const ICONS: Record<StopKind, string> = {
  cafe: 'M4 7h9v4.5A3.5 3.5 0 0 1 9.5 15h-2A3.5 3.5 0 0 1 4 11.5V7Zm9 1h1.5a2 2 0 0 1 0 4H13',
  pub: 'M5.5 4.5h7V16h-7V4.5ZM12.5 7H15v5h-2.5M5.5 8h7',
  viewpoint: 'M2.5 15 7.5 6l3.2 5.6L12.5 9l5 6h-15Z',
  historic: 'M3.5 7.5 10 4l6.5 3.5h-13ZM5.5 8v6M10 8v6M14.5 8v6M3.5 16h13',
  castle: 'M4 16V5h2.4v2h2.2V5h2.8v2h2.2V5H16v11H4Zm4.2 0v-3a1.8 1.8 0 0 1 3.6 0v3',
  water: 'M10 3.5c2.6 3.2 4.3 5.5 4.3 8a4.3 4.3 0 0 1-8.6 0c0-2.5 1.7-4.8 4.3-8Z',
  toilets: 'M3 6l1.7 8L7 8l2.3 6L11 6M17 7.3a3.2 3.2 0 1 0 0 5.4',
  place: 'M10 17s5-4.8 5-8.5a5 5 0 0 0-10 0C5 12.2 10 17 10 17Zm0-6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
};

export function StopIcon({ kind }: { kind: StopKind }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d={ICONS[kind]} />
    </svg>
  );
}
