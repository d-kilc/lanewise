import { z } from 'zod';
import { RoutingError } from './types';
import type {
  BikeType,
  EngineResult,
  FetchLike,
  RidePreferences,
  RoadClass,
  RouteEdge,
  RoutingProvider,
  Surface,
} from './types';

/** Hosted limit for the `round_trip` option. Loops built from waypoints don't have it. */
export const ORS_ROUND_TRIP_MAX_M = 100_000;

const Extra = z.object({
  values: z.array(z.tuple([z.number().int(), z.number().int(), z.number()])),
});

const Response = z.object({
  features: z
    .array(
      z.object({
        geometry: z.object({ coordinates: z.array(z.array(z.number()).min(2)).min(2) }),
        properties: z.object({
          ascent: z.number().optional(),
          summary: z.object({ distance: z.number().optional() }),
          segments: z
            .array(
              z.object({
                steps: z
                  .array(
                    z.object({
                      name: z.string(),
                      way_points: z.tuple([z.number().int(), z.number().int()]),
                    }),
                  )
                  .default([]),
              }),
            )
            .default([]),
          extras: z
            .object({
              surface: Extra.optional(),
              // The docs show both spellings for this key.
              waytype: Extra.optional(),
              waytypes: Extra.optional(),
              waycategory: Extra.optional(),
            })
            .default({}),
        }),
      }),
    )
    .min(1),
});

/** https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/extra-info/waytype */
const WAY_TYPE: Record<number, RoadClass> = {
  1: 'main',
  2: 'road',
  3: 'street',
  4: 'path',
  5: 'track',
  6: 'cycleway',
  7: 'footway',
  8: 'steps',
  9: 'ferry',
};

/** https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/extra-info/surface */
function surfaceFrom(code: number): Surface {
  if ([1, 3, 4, 6, 7, 14].includes(code)) return 'paved';
  if ([2, 8, 10, 11, 12, 13, 15, 17, 18].includes(code)) return 'unpaved';
  return 'unknown';
}

const PROFILE: Record<BikeType, string> = {
  road: 'cycling-road',
  hybrid: 'cycling-regular',
  gravel: 'cycling-regular',
  mountain: 'cycling-mountain',
};

const STEEPNESS = { flat: 0, any: 1, hilly: 3 } as const;

export interface OrsOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchLike;
}

export function createOrs(options: OrsOptions): RoutingProvider {
  const baseUrl = options.baseUrl ?? 'https://api.heigit.org/openrouteservice';
  const doFetch: FetchLike = options.fetch ?? fetch;

  async function call(
    prefs: RidePreferences,
    coordinates: (readonly [number, number])[],
    extraOptions: Record<string, unknown> = {},
  ): Promise<EngineResult> {
    let response: Response;
    try {
      response = await doFetch(`${baseUrl}/v2/directions/${PROFILE[prefs.bike]}/geojson`, {
        method: 'POST',
        headers: { Authorization: options.apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coordinates,
          elevation: true,
          instructions: true, // carries the road names
          preference: 'recommended',
          extra_info: ['surface', 'waytype', 'waycategory', 'steepness', 'suitability'],
          options: {
            avoid_features: ['ferries', 'steps', 'fords'],
            profile_params: { weightings: { steepness_difficulty: STEEPNESS[prefs.hills] } },
            ...extraOptions,
          },
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new RoutingError('unavailable', `openrouteservice could not be reached: ${String(error)}`);
    }
    const body = await response.text();
    if (response.status === 401) throw new RoutingError('unauthorised', 'openrouteservice needs an API key');
    // HeiGIT uses 403 both for a bad key and for a used-up daily quota.
    if (response.status === 403) {
      const quotaGone = response.headers.get('x-ratelimit-remaining') === '0';
      throw quotaGone
        ? new RoutingError('rate-limited', 'openrouteservice daily quota is used up')
        : new RoutingError('unauthorised', 'openrouteservice rejected the API key');
    }
    if (response.status === 429) throw new RoutingError('rate-limited', 'openrouteservice minute limit reached');
    if (response.status === 404 || response.status === 400) {
      throw new RoutingError('no-route', `openrouteservice ${response.status}: ${body.slice(0, 200)}`);
    }
    if (!response.ok) throw new RoutingError('unavailable', `openrouteservice ${response.status}`);
    return parseOrs(body);
  }

  return {
    id: 'ors',
    attribution: '© openrouteservice by HeiGIT · Data © OpenStreetMap contributors',
    through: ({ waypoints, ...prefs }) => call(prefs, waypoints as [number, number][]),
    roundTrip: ({ start, lengthM, seed, ...prefs }) => {
      if (lengthM > ORS_ROUND_TRIP_MAX_M) {
        throw new RoutingError('no-route', 'openrouteservice loops are limited to 100 km');
      }
      return call(prefs, [start], {
        round_trip: { length: Math.round(lengthM), points: 4, seed },
      });
    },
  };
}

export function parseOrs(body: string): EngineResult {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new RoutingError('bad-response', `openrouteservice did not return JSON: ${body.slice(0, 120)}`);
  }
  const parsed = Response.safeParse(json);
  if (!parsed.success) throw new RoutingError('bad-response', parsed.error.message);

  const { geometry, properties } = parsed.data.features[0]!;
  const points = geometry.coordinates.map((c) => ({ lon: c[0]!, lat: c[1]!, ele: c[2] ?? null }));

  const edges: RouteEdge[] = points.slice(1).map(() => ({
    road: 'unknown',
    surface: 'unknown',
    separatedTrack: false,
    paintedLane: false,
    rideable: true,
    traffic: null,
    name: null,
  }));
  const paint = (extra: z.infer<typeof Extra> | undefined, apply: (e: RouteEdge, v: number) => void) => {
    for (const [from, to, value] of extra?.values ?? []) {
      for (const edge of edges.slice(from, to)) apply(edge, value);
    }
  };
  paint(properties.extras.waytype ?? properties.extras.waytypes, (edge, value) => {
    edge.road = WAY_TYPE[value] ?? 'unknown';
    if (edge.road === 'steps') edge.rideable = false;
  });
  paint(properties.extras.surface, (edge, value) => {
    edge.surface = surfaceFrom(value);
  });
  // A bit field: 1 is motorway, 8 is ferry.
  paint(properties.extras.waycategory, (edge, value) => {
    if (value & 1) {
      edge.road = 'motorway';
      edge.rideable = false;
    }
    if (value & 8) edge.road = 'ferry';
  });
  for (const segment of properties.segments) {
    for (const step of segment.steps) {
      if (step.name === '-' || step.name === '') continue;
      for (const edge of edges.slice(step.way_points[0], step.way_points[1])) edge.name = step.name;
    }
  }
  return {
    route: { points, edges },
    reported: { distanceM: properties.summary.distance ?? 0, ascentM: properties.ascent ?? null },
  };
}
