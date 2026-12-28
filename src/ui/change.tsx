'use client';

import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import type { RideChange } from '../plan/change';
import { NO_CHANGE } from '../plan/from';
import type { PlannedLoop, PlannedRide } from '../plan/result';
import { sameRoad, shortRoad } from '../roads/names';
import styles from './change.module.css';

interface Ready {
  label: string;
  /** What it says in the ride's history, as if it had been typed. */
  message: string;
  change: Partial<RideChange>;
}

/** Changes worth offering for this loop. They are ready-made, so they work without Claude. */
export function readyChanges(ride: PlannedRide, loop: PlannedLoop): Ready[] {
  const road = loop.biggerRoads.find((r) => !ride.avoiding.some((a) => sameRoad(a.name, r.name)));
  const has = (kind: string) => ride.plan.stops.some((s) => s.kind === kind);
  const stop = (kind: 'cafe' | 'castle') => ({
    addStops: [{ kind, where: 'anywhere', name: null } as const],
  });
  return [
    { label: 'Shorter', message: 'Make it shorter', change: { length: { kind: 'shorter', by: 'some' } } },
    { label: 'Longer', message: 'Make it longer', change: { length: { kind: 'longer', by: 'some' } } },
    ...(road
      ? [{ label: `Avoid ${shortRoad(road.name)}`, message: `Avoid ${road.name}`, change: { avoid: [road.name.slice(0, 120)] } }] // prettier-ignore
      : []),
    ...(has('cafe') ? [] : [{ label: 'Add a café', message: 'Add a café', change: stop('cafe') }]),
    ...(has('castle') ? [] : [{ label: 'Add a castle', message: 'Add a castle', change: stop('castle') }]),
    // Dead flat rides can't get flatter, and all-quiet ones can't get quieter.
    ...(loop.ascentM / (loop.distanceM / 1_000) > 4
      ? [{ label: 'Flatter', message: 'Make it flatter', change: { hills: 'flatter' } as const }]
      : []),
    ...(loop.calmShare.quiet < 0.95
      ? [{ label: 'Quieter', message: 'Find quieter roads', change: { roads: 'quieter' } as const }]
      : []),
  ];
}

/** Always in reach at the bottom of the panel, because changing the ride is the point of the app. */
export function ChangeBar({
  ride,
  loop,
  maxChars,
  onChange,
  onFocus,
}: {
  ride: PlannedRide;
  loop: PlannedLoop;
  maxChars: number;
  onChange: (message: string, change: RideChange | null) => void;
  onFocus: () => void;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    onChange(text.trim(), null);
    setText('');
  };
  return (
    <form className={styles.bar} onSubmit={submit} aria-label={`Change loop ${loop.letter}`}>
      <ul className={styles.ready} aria-label="Quick changes">
        {readyChanges(ride, loop).map(({ label, message, change }) => (
          <li key={label}>
            <button type="button" onClick={() => onChange(message, { ...NO_CHANGE, ...change })}>
              {label}
            </button>
          </li>
        ))}
      </ul>
      <div className={styles.row}>
        <label htmlFor={id} className="visually-hidden">
          Change loop {loop.letter} in your own words
        </label>
        <input
          id={id}
          type="text"
          value={text}
          maxLength={maxChars}
          autoComplete="off"
          enterKeyHint="send"
          placeholder={`Change loop ${loop.letter}: shorter, past a pub…`}
          onChange={(e) => setText(e.target.value)}
          onFocus={onFocus}
        />
        <button type="submit" disabled={!text.trim()}>
          Change
        </button>
      </div>
    </form>
  );
}
