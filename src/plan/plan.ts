import { z } from 'zod';
import { BIKE_TYPES } from '../routing/types';
import type { BikeType } from '../routing/types';

export const METRES_PER_MILE = 1_609.344;

/** Longest loop offered. Beyond this, looking up road types for the whole area gets slow. */
export const MIN_DISTANCE_M = 5_000;
export const MAX_DISTANCE_M = 100_000;

export const STOP_KINDS = ['cafe', 'pub', 'viewpoint', 'historic', 'castle', 'water', 'toilets'] as const;

const line = (max: number) => z.string().trim().min(1).max(max);

/**
 * A ride request, understood. Claude fills this in from the visitor's words, so it holds only what
 * they said or what was assumed for them. It has no field for coordinates, roads used or climbing:
 * those can only come from the routing engine and map data.
 */
export const RidePlan = z.strictObject({
  place: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('named'), name: line(120) }),
    z.strictObject({ kind: z.literal('map-area') }),
  ]),
  // Kept in the visitor's own unit. Code does the arithmetic.
  length: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('distance'), value: z.number().positive().max(10_000), unit: z.enum(['km', 'mi']) }), // prettier-ignore
    z.strictObject({ kind: z.literal('duration'), minutes: z.number().positive().max(10_000) }),
  ]),
  bike: z.enum(BIKE_TYPES),
  hills: z.enum(['flat', 'any', 'hilly']),
  quiet: z.boolean(),
  stops: z
    .array(
      z.strictObject({
        kind: z.enum(STOP_KINDS),
        where: z.enum(['halfway', 'anywhere']),
        name: line(120).nullable(),
      }),
    ) // prettier-ignore
    .max(3),
  /** Names of roads or places to keep away from, as the visitor wrote them. */
  avoid: z.array(line(120)).max(5),
  /** What was filled in because the visitor didn't say. Shown to them. */
  assumptions: z.array(line(200)).max(6),
});
export type RidePlan = z.infer<typeof RidePlan>;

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
