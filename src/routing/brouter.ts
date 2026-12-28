import { z } from 'zod';
import { userAgent } from '../user-agent';
import { RoutingError } from './types';
import type {
  BikeType,
  EngineResult,
  FetchLike,
  RidePreferences,
  RoadClass,
  RouteEdge,
  RoutePoint,
  RoutingProvider,
  Surface,
} from './types';

const Response = z.object({
  features: z
    .array(
      z.object({
        properties: z.object({
          'track-length': z.coerce.number(),
          'filtered ascend': z.coerce.number(),
          messages: z.array(z.array(z.string())).min(2),
        }),
        geometry: z.object({ coordinates: z.array(z.array(z.number()).min(2)).min(2) }),
      }),
    )
    .min(1),
});

const PAVED = new Set([
  'paved', 'asphalt', 'chipseal', 'concrete', 'concrete:plates', 'concrete:lanes',
  'paving_stones', 'sett', 'bricks', 'metal', 'wood',
]); // prettier-ignore
const UNPAVED = new Set([
  'unpaved', 'gravel', 'fine_gravel', 'compacted', 'pebblestone', 'dirt', 'earth', 'ground',
  'grass', 'sand', 'mud', 'rock', 'cobblestone', 'unhewn_cobblestone', 'woodchips', 'grass_paver',
]); // prettier-ignore

const ROAD_CLASS: Record<string, RoadClass> = {
  motorway: 'motorway',
  trunk: 'main',
  primary: 'main',
  secondary: 'secondary',
  tertiary: 'tertiary',
  unclassified: 'lane',
  road: 'lane',
  residential: 'street',
  living_street: 'street',
  service: 'street',
  cycleway: 'cycleway',
  track: 'track',
  path: 'path',
  bridleway: 'path',
  footway: 'footway',
  pedestrian: 'footway',
  steps: 'steps',
};

/** Turns one BRouter tag string, such as "highway=tertiary surface=asphalt", into road facts. */
export function edgeFromTags(tagString: string): RouteEdge {
  const tags = new Map<string, string>();
  for (const pair of tagString.split(' ')) {
    const at = pair.indexOf('=');
    if (at > 0) tags.set(pair.slice(0, at), pair.slice(at + 1));
  }

  const highway = (tags.get('highway') ?? '').replace(/_link$/, '');
  const road: RoadClass = tags.get('route') === 'ferry' ? 'ferry' : (ROAD_CLASS[highway] ?? 'unknown');

  const recorded = tags.get('surface');
  const trackType = tags.get('tracktype');
  let surface: Surface = 'unknown';
  if (recorded && PAVED.has(recorded)) surface = 'paved';
  else if (recorded && UNPAVED.has(recorded)) surface = 'unpaved';
  else if (trackType === 'grade1') surface = 'paved';
  else if (trackType) surface = 'unpaved';

  const alongside = ['cycleway', 'cycleway:left', 'cycleway:right', 'cycleway:both'].map((key) =>
    tags.get(key),
  );
  const separatedTrack = alongside.includes('track');
  const paintedLane = alongside.includes('lane') || alongside.includes('shoulder');

  const bicycle = tags.get('bicycle');
  const invited = bicycle === 'yes' || bicycle === 'designated' || bicycle === 'permissive';
  const rideable =
    road !== 'steps' &&
    road !== 'motorway' &&
    bicycle !== 'no' &&
    bicycle !== 'dismount' &&
    (road !== 'footway' || invited);

  const traffic = Number(tags.get('estimated_traffic_class'));
  return {
    road,
    surface,
    separatedTrack,
    paintedLane,
    rideable,
    traffic: Number.isInteger(traffic) && traffic > 0 ? traffic : null,
    name: null, // BRouter's map files don't include road names.
  };
}

const PROFILE: Record<BikeType, string> = {
  road: 'fastbike',
  hybrid: 'trekking',
  gravel: 'gravel',
  mountain: 'mtb',
};

function profileSettings({ bike, hills }: RidePreferences): Record<string, string> {
  const settings: Record<string, string> = { processUnusedTags: '1' };
  if (bike === 'gravel') {
    settings['consider_traffic_estimate'] = '1';
    if (hills === 'flat') settings['avoid_steep_inclines'] = '1';
  } else {
    // For road bikes this is a multiplier, and 1 is its documented maximum. A test with 3 did give
    // quieter loops, but by using gravel cycle paths, which this profile costs the same as paved ones:
    // around Girona the unpaved share went from about 4% to 10%.
    settings['consider_traffic'] = '1';
    if (bike !== 'mountain' && hills === 'flat') {
      // Uphill is free by default, which only discourages the descents that follow.
      settings['uphillcost'] = '80';
      settings['uphillcutoff'] = '0.5';
    }
    if (bike !== 'mountain' && hills === 'hilly') settings['consider_elevation'] = '0';
  }
  return settings;
}

export interface BRouterOptions {
  baseUrl?: string;
  fetch?: FetchLike;
  userAgent?: string;
}

export function createBRouter(options: BRouterOptions = {}): RoutingProvider {
  const baseUrl = options.baseUrl ?? 'https://brouter.de/brouter';
  const doFetch: FetchLike = options.fetch ?? fetch;

  async function call(prefs: RidePreferences, params: Record<string, string>): Promise<EngineResult> {
    const url = new URL(baseUrl);
    url.search = new URLSearchParams({
      ...params,
      profile: PROFILE[prefs.bike],
      alternativeidx: '0',
      format: 'geojson',
    }).toString();
    for (const [key, value] of Object.entries(profileSettings(prefs))) {
      url.searchParams.set(`profile:${key}`, value);
    }

    let response: Response;
    try {
      response = await doFetch(url.toString(), {
        headers: { 'User-Agent': options.userAgent ?? userAgent() },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new RoutingError('unavailable', `BRouter could not be reached: ${String(error)}`);
    }
    const body = await response.text();
    if (response.status === 429) throw new RoutingError('rate-limited', 'BRouter is rate limiting');
    // BRouter reports "nothing rideable near that point" as plain text, not JSON.
    if (/not mapped|no track found|target island|isolated/i.test(body.slice(0, 400))) {
      throw new RoutingError('no-route', body.trim().slice(0, 160));
    }
    if (!response.ok) {
      throw new RoutingError('unavailable', `BRouter ${response.status}: ${body.slice(0, 160)}`);
    }
    return parseBRouter(body);
  }

  return {
    id: 'brouter',
    attribution: 'Routing by BRouter · Data © OpenStreetMap contributors',
    through: ({ waypoints, avoid = [], ...prefs }) =>
      call(prefs, {
        lonlats: waypoints.map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join('|'),
        ...(avoid.length && {
          nogos: avoid
            .map(({ at, radiusM }) => `${at[0].toFixed(6)},${at[1].toFixed(6)},${radiusM}`)
            .join('|'),
        }),
      }),
    roundTrip: ({ start, lengthM, seed, ...prefs }) =>
      call(prefs, {
        lonlats: `${start[0].toFixed(6)},${start[1].toFixed(6)}`,
        engineMode: '4',
        // BRouter takes a radius rather than a length. It fans out from the start, so the
        // straight-line outline is about 3.9 radii, and roads add roughly 30% to that.
        roundTripDistance: String(Math.round(lengthM / (3.9 * 1.3))),
        roundTripStartDirection: String((seed * 60) % 360),
      }),
  };
}

export function parseBRouter(body: string): EngineResult {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new RoutingError('bad-response', `BRouter did not return JSON: ${body.slice(0, 120)}`);
  }
  const parsed = Response.safeParse(json);
  if (!parsed.success) throw new RoutingError('bad-response', parsed.error.message);

  const feature = parsed.data.features[0]!;
  const points: RoutePoint[] = feature.geometry.coordinates.map((c) => ({
    lon: c[0]!,
    lat: c[1]!,
    ele: c[2] ?? null,
  }));

  // Each message row describes the stretch that ends at its coordinate, in microdegrees.
  const [header, ...rows] = feature.properties.messages;
  const column = (name: string): number => {
    const index = header!.indexOf(name);
    if (index < 0) throw new RoutingError('bad-response', `BRouter response has no ${name} column`);
    return index;
  };
  const lonAt = column('Longitude');
  const latAt = column('Latitude');
  const tagsAt = column('WayTags');

  const edges: RouteEdge[] = [];
  for (const row of rows) {
    const lon = Number(row[lonAt]);
    const lat = Number(row[latAt]);
    const edge = edgeFromTags(row[tagsAt] ?? '');
    let end = edges.length + 1;
    while (
      end < points.length &&
      !(Math.round(points[end]!.lon * 1e6) === lon && Math.round(points[end]!.lat * 1e6) === lat)
    ) {
      end++;
    }
    if (end === points.length) {
      throw new RoutingError('bad-response', 'BRouter road data does not line up with its geometry');
    }
    while (edges.length < end) edges.push(edge);
  }
  if (edges.length !== points.length - 1) {
    throw new RoutingError('bad-response', 'BRouter road data stops before the end of the route');
  }
  return {
    route: { points, edges },
    reported: {
      distanceM: feature.properties['track-length'],
      ascentM: feature.properties['filtered ascend'],
    },
  };
}
