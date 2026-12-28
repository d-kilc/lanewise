'use client';

import { convertUnits } from '../format';
import type { Units } from '../format';
import type { PlannedLoop } from '../plan/result';
import { whatChanged } from '../plan/what-changed';
import styles from './changed.module.css';
import type { Shown } from './use-planner';

/** Before and after, side by side, with the way back. */
export function Changed({
  shown,
  loop,
  units,
  onUndo,
}: {
  shown: Shown & { before: PlannedLoop };
  loop: PlannedLoop;
  units: Units;
  onUndo: () => void;
}) {
  const { figures, notes } = whatChanged(shown.before, loop, shown.ride.avoiding, units);
  return (
    <section className={styles.changed} aria-label="What changed">
      <header>
        <h3>{loop.own ? 'What changed' : `Loop ${loop.letter} is a new loop`}</h3>
        <button type="button" onClick={onUndo}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 6.5h6.5a3.5 3.5 0 0 1 0 7H6M3 6.5l3-3m-3 3 3 3" />
          </svg>
          Undo
        </button>
      </header>
      <dl>
        {figures.map(({ label, before, after, same }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {same ? (
                <>
                  {after}
                  <span className="visually-hidden">, unchanged</span>
                </>
              ) : (
                <>
                  <s>
                    <span className="visually-hidden">was </span>
                    {before}
                  </s>{' '}
                  <span className="visually-hidden">now </span>
                  <strong>{after}</strong>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {notes.length > 0 && (
        <ul>
          {notes.map((note) => (
            <li key={note}>{convertUnits(note, units)}</li>
          ))}
        </ul>
      )}
      <p className={styles.key}>
        <svg width="28" height="8" viewBox="0 0 28 8" aria-hidden="true">
          <path d="M2 4h24" />
        </svg>
        On the map: the loop before
      </p>
    </section>
  );
}
