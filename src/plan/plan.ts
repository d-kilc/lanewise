import { z } from 'zod';
import { COMPASS } from '../geo/geometry';
import { BIKE_TYPES } from '../routing/types';

/** `place` is any spot asked for by name, such as a village. */
export const STOP_KINDS = ['cafe', 'pub', 'viewpoint', 'historic', 'castle', 'water', 'toilets', 'place'] as const; // prettier-ignore
export type StopKind = (typeof STOP_KINDS)[number];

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
  /** Direction to set out in. */
  towards: z.enum(['any', ...COMPASS]),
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
  /** Words of the request that no field here can hold, quoted exactly. Shown to them. */
  unmet: z.array(line(120)).max(4),
  /** What was filled in because the visitor didn't say. Shown to them. */
  assumptions: z.array(line(200)).max(6),
});
export type RidePlan = z.infer<typeof RidePlan>;
