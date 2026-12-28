import type { Letter, PlannedRide } from '../plan/result';

/** One loop someone kept, with everything needed to show it and to change it further. */
export interface SavedRide {
  id: string;
  name: string;
  /** ISO time. */
  savedAt: string;
  /** Holds the saved loop only. */
  ride: PlannedRide;
  /** What was asked, in order: the request, then each change. */
  trail: string[];
  note: string | null;
}

/**
 * Where saved rides live. Version 1 keeps them in this browser. A hosted database with a login can
 * take over by implementing these four calls, which is why they are asynchronous already.
 */
export interface SavedRides {
  /** Newest first. */
  list(): Promise<SavedRide[]>;
  /** Rejects with `StorageFull` when there is no room. */
  save(ride: SavedRide): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
}

export class StorageFull extends Error {}

export function toSavedRide(
  ride: PlannedRide,
  letter: Letter,
  details: { id: string; now: Date; name: string; trail: string[]; note: string | null },
): SavedRide {
  const loop = ride.loops.find((l) => l.letter === letter);
  if (!loop) throw new Error(`There is no loop ${letter}`);
  const about = Object.fromEntries(loop.stops.flatMap((s) => (ride.about[s.id] ? [[s.id, ride.about[s.id]!]] : []))); // prettier-ignore
  return {
    id: details.id,
    name: details.name,
    savedAt: details.now.toISOString(),
    // The loops that weren't chosen would only take up space.
    ride: { ...ride, loops: [loop], leftOut: [], about, change: null },
    trail: details.trail,
    note: details.note,
  };
}
