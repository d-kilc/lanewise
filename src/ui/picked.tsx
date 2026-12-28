'use client';

import { formatDistance } from '../format';
import type { Units } from '../format';
import type { FromLoop } from '../plan/change';
import { sectionAt } from '../plan/from';
import type { PlannedLoop, PlannedRide } from '../plan/result';
import styles from './picked.module.css';
import { StopText } from './stops';

/** Something clicked on the map: a spot along the selected loop, or one of its stops. */
export type Pick = { kind: 'road'; atM: number } | { kind: 'stop'; id: string };

export type Section = FromLoop['roads'][number];

export function Picked({
  pick,
  loop,
  about,
  units,
  busy,
  onAvoid,
  onClose,
}: {
  pick: Pick;
  loop: PlannedLoop;
  about: PlannedRide['about'];
  units: Units;
  /** A change is already running. */
  busy: boolean;
  onAvoid: (road: Section) => void;
  onClose: () => void;
}) {
  const stop = pick.kind === 'stop' ? loop.stops.find((s) => s.id === pick.id) : undefined;
  const found = pick.kind === 'road' ? sectionAt(loop, pick.atM) : null;
  if (!stop && !found) return null;
  return (
    <section
      className={styles.picked}
      aria-label="Chosen on the map"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      {stop && <StopText {...{ stop, units }} text={about[stop.id]} />}
      {found && (
        <div>
          <p>
            <strong>{found.named ? found.road.name : 'Road with no name'}</strong>{' '}
            {formatDistance(found.road.metres, units)}
            {found.named ? ' of this loop' : ' around this spot'}
          </p>
          {!busy && (
            <button type="button" className={styles.avoid} onClick={() => onAvoid(found.road)}>
              {found.named ? 'Avoid this road' : 'Avoid this part'}
            </button>
          )}
        </div>
      )}
      <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="m2.5 2.5 9 9m0-9-9 9" />
        </svg>
      </button>
    </section>
  );
}
