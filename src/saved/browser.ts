import type { PlannedRide } from '../plan/result';
import { StorageFull } from './types';
import type { SavedRide, SavedRides } from './types';

/** Goes up when saved rides change shape, so old ones are never misread. */
const VERSION = 1;
const PREFIX = `lanewise.ride.v${VERSION}.`;

/**
 * Saved rides in this browser. Each has an entry of its own, so one damaged entry can't take the rest
 * with it, and two open tabs can't overwrite each other's list.
 */
export function savedInBrowser(storage: () => Storage = () => window.localStorage): SavedRides {
  const read = (key: string): SavedRide | null => {
    try {
      const saved = JSON.parse(storage().getItem(key) ?? 'null') as SavedRide | null;
      return saved && looksRight(saved) ? saved : null;
    } catch {
      return null;
    }
  };
  const write = (saved: SavedRide): void => {
    try {
      storage().setItem(PREFIX + saved.id, JSON.stringify(saved));
    } catch (cause) {
      throw new StorageFull('No room to save this ride', { cause });
    }
  };
  return {
    // `async`, so that a browser which forbids storage fails as a rejection and not on the spot.
    async list() {
      const store = storage();
      const keys = Array.from({ length: store.length }, (_, i) => store.key(i) ?? '');
      return keys
        .filter((key) => key.startsWith(PREFIX))
        .flatMap((key) => read(key) ?? [])
        .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    },
    async save(ride) {
      write(ride);
    },
    async rename(id, name) {
      const saved = read(PREFIX + id);
      if (saved) write({ ...saved, name });
    },
    async remove(id) {
      storage().removeItem(PREFIX + id);
    },
  };
}

/** Enough to draw it without failing. This app wrote it, but anything can edit a browser's storage. */
const looksRight = (saved: SavedRide): boolean =>
  typeof saved.id === 'string' &&
  typeof saved.name === 'string' &&
  typeof saved.savedAt === 'string' &&
  Array.isArray(saved.trail) &&
  rideLooksRight(saved.ride);

export const rideLooksRight = (ride: PlannedRide | undefined): boolean =>
  Array.isArray(ride?.place?.at) &&
  Array.isArray(ride.loops) &&
  ride.loops.length > 0 &&
  ride.loops.every(
    (loop) =>
      Array.isArray(loop?.line) &&
      loop.line.length > 1 &&
      loop.heights?.length === loop.line.length &&
      Array.isArray(loop.stops) &&
      Array.isArray(loop.names),
  );
