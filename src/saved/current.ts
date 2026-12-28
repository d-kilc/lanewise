import type { Explanation, Letter, PlannedRide } from '../plan/result';
import { rideLooksRight } from './browser';

/** The ride on screen, kept so that a reload or a tab the phone threw away doesn't lose it. */
export interface CurrentRide {
  ride: PlannedRide;
  explanation: Explanation | null;
  trail: string[];
  selected: Letter | null;
  saved: { id: string; name: string } | null;
}

const KEY = 'lanewise.current.v1';

/** Lasts as long as the tab. It is a convenience, so every failure is ignored. */
export function keepCurrent(current: CurrentRide | null, storage = () => window.sessionStorage): void {
  try {
    if (current) storage().setItem(KEY, JSON.stringify(current));
    else storage().removeItem(KEY);
  } catch {
    // No room, or storage isn't allowed.
  }
}

export function readCurrent(storage = () => window.sessionStorage): CurrentRide | null {
  try {
    const kept = JSON.parse(storage().getItem(KEY) ?? 'null') as CurrentRide | null;
    return kept && rideLooksRight(kept.ride) && Array.isArray(kept.trail) ? kept : null;
  } catch {
    return null;
  }
}
