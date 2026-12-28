'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { formatClimb, formatDistance } from '../format';
import type { Units } from '../format';
import { savedInBrowser } from '../saved/browser';
import type { SavedRide, SavedRides } from '../saved/types';
import styles from './saved.module.css';

export interface Saved {
  rides: SavedRide[];
  /** What went wrong last, in plain words. */
  problem: string | null;
  save: (ride: SavedRide) => Promise<boolean>;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
}

const NOT_SAVED =
  'This browser has no room for another ride. Delete one, or download this one as a GPX file.';
const NO_STORAGE =
  'This browser doesn’t allow saving, so rides can’t be kept here. Download a GPX file instead.';

/** Saved rides and the calls that change them. Swapping `store` for a hosted one changes nothing here. */
export function useSaved(store?: SavedRides): Saved {
  const rides = useMemo(() => store ?? savedInBrowser(), [store]);
  const [list, setList] = useState<SavedRide[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(
    () =>
      rides.list().then(setList, () => {
        setProblem(NO_STORAGE);
      }),
    [rides],
  );
  useEffect(() => {
    void load();
    // Another tab saved or deleted something.
    const changed = () => void load();
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [load]);

  const attempt = useCallback(
    async (call: Promise<void>): Promise<boolean> => {
      try {
        await call;
        setProblem(null);
        return true;
      } catch {
        setProblem(NOT_SAVED);
        return false;
      } finally {
        await load();
      }
    },
    [load],
  );
  return {
    rides: list,
    problem,
    save: useCallback((ride) => attempt(rides.save(ride)), [attempt, rides]),
    rename: useCallback((id, name) => void attempt(rides.rename(id, name)), [attempt, rides]),
    remove: useCallback((id) => void attempt(rides.remove(id)), [attempt, rides]),
  };
}

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function SavedList({
  saved,
  units,
  onOpen,
  onClose,
}: {
  saved: Saved;
  units: Units;
  onOpen: (ride: SavedRide) => void;
  onClose: () => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  /** Kept until the list is closed, so a slip can be put right. */
  const [deleted, setDeleted] = useState<SavedRide | null>(null);
  const { rides, problem } = saved;

  const rename = (e: FormEvent<HTMLFormElement>, id: string) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    if (name) saved.rename(id, name);
    setRenaming(null);
  };

  return (
    <section className={styles.saved} aria-labelledby="saved-rides">
      <header>
        <h2 id="saved-rides" tabIndex={-1} ref={(el) => el?.focus()}>
          Saved rides
        </h2>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </header>
      <p>
        {rides.length === 0
          ? 'Nothing saved yet. Pick a loop you like and press Save.'
          : 'Kept in this browser only. Clearing its data deletes them.'}
      </p>
      {problem && <p role="alert">{problem}</p>}
      {deleted && (
        <p className={styles.deleted} role="status">
          <span>Deleted “{deleted.name}”.</span>
          <button
            type="button"
            onClick={() => {
              void saved.save(deleted);
              setDeleted(null);
            }}
          >
            Undo
          </button>
        </p>
      )}
      <ul>
        {rides.map((ride) => {
          const loop = ride.ride.loops[0]!;
          return (
            <li key={ride.id}>
              {renaming === ride.id ? (
                <form onSubmit={(e) => rename(e, ride.id)}>
                  <input
                    name="name"
                    aria-label="New name"
                    defaultValue={ride.name}
                    maxLength={80}
                    autoFocus
                    onFocus={(e) => e.target.select()}
                    onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                  />
                  <button type="submit">Save name</button>
                </form>
              ) : (
                <>
                  <button type="button" className={styles.open} onClick={() => onOpen(ride)}>
                    <strong>{ride.name}</strong>
                    <span>
                      {formatDistance(loop.distanceM, units)}, {formatClimb(loop.ascentM, units)} of climbing,
                      saved {DATE.format(new Date(ride.savedAt))}
                    </span>
                  </button>
                  <div>
                    <button type="button" onClick={() => setRenaming(ride.id)}>
                      Rename<span className="visually-hidden"> {ride.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        saved.remove(ride.id);
                        setDeleted(ride);
                      }}
                    >
                      Delete<span className="visually-hidden"> {ride.name}</span>
                    </button>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
