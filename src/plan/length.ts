import type { BikeType } from '../routing/types';
import type { RidePlan } from './plan';

/** Arithmetic on lengths and times. Used by the browser too, so it stays free of the checking library. */

export const METRES_PER_MILE = 1_609.344;

/** Longest loop offered. Beyond this, looking up road types for the whole area gets slow. */
export const MIN_DISTANCE_M = 5_000;
export const MAX_DISTANCE_M = 100_000;

/** Average moving speeds in km/h. Shown in the interface, where they can be changed. */
export const DEFAULT_SPEED_KMH: Record<BikeType, number> = { road: 22, hybrid: 16, gravel: 17, mountain: 12 };

export interface PlannedDistance {
  distanceM: number;
  /** What was asked for, when it was outside what the app can plan. */
  clampedFromM: number | null;
}

export function plannedDistance(plan: Pick<RidePlan, 'length' | 'bike'>, speedKmh?: number): PlannedDistance {
  const { length, bike } = plan;
  const askedM =
    length.kind === 'duration'
      ? (length.minutes / 60) * (speedKmh ?? DEFAULT_SPEED_KMH[bike]) * 1_000
      : length.value * (length.unit === 'mi' ? METRES_PER_MILE : 1_000);
  const distanceM = Math.round(Math.min(MAX_DISTANCE_M, Math.max(MIN_DISTANCE_M, askedM)));
  return { distanceM, clampedFromM: Math.abs(distanceM - askedM) > 1 ? Math.round(askedM) : null };
}

/** Riding time only. Stops aren't included. */
export function ridingMinutes(distanceM: number, speedKmh: number): number {
  return Math.round((distanceM / 1_000 / speedKmh) * 60);
}
