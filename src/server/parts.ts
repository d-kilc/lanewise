import 'server-only';
import { randomBytes } from 'node:crypto';
import { createClaude } from '../assistant/claude';
import { createStandIn } from '../assistant/stand-in';
import type { Assistant } from '../assistant/types';
import { rememberInMemory } from '../cache/memory';
import { createTownCentres } from '../geocoding/centre';
import type { LonLat } from '../geo/geometry';
import { createOrsGeocoder } from '../geocoding/ors';
import type { PlaceMatch } from '../geocoding/types';
import { createWikimediaGuide } from '../places/guide';
import { createOsmPlaces } from '../places/osm';
import type { About, Place, PlaceFinder, PlaceGuide } from '../places/types';
import { createOverpassRoads } from '../roads/overpass';
import type { RoadIndex, RoadSource } from '../roads/types';
import { createOrs } from '../routing/ors';
import type { EngineResult } from '../routing/types';
import { readEnv } from './env';
import { getLimits } from './limits';
import type { HandlerParts } from './plan-handler';

const DAY_MS = 86_400_000;

let parts: HandlerParts | undefined;

/** The real services, set up once from the environment. */
export function getParts(): HandlerParts {
  parts ??= createParts();
  return parts;
}

function createParts(): HandlerParts {
  const env = readEnv();
  const production = env.NODE_ENV === 'production';
  return {
    assistant: chooseAssistant(env, production),
    geocoder: env.ORS_API_KEY
      ? createOrsGeocoder({ apiKey: env.ORS_API_KEY, baseUrl: env.GEOCODING_URL })
      : null,
    routing: env.ORS_API_KEY ? createOrs({ apiKey: env.ORS_API_KEY, baseUrl: env.ROUTING_URL }) : null,
    centres: createTownCentres({ baseUrl: env.ROADS_URL }),
    roads: rememberedRoads(createOverpassRoads({ baseUrl: env.ROADS_URL })),
    places: rememberedPlaces(createOsmPlaces({ baseUrl: env.ROADS_URL })),
    guide: rememberedGuide(createWikimediaGuide({ baseUrl: env.WIKIMEDIA_URL })),
    saved: {
      // Place names hardly ever change.
      places: rememberInMemory<PlaceMatch[]>({ max: 500, ttlMs: 7 * DAY_MS }),
      centres: rememberInMemory<LonLat | null>({ max: 500, ttlMs: 7 * DAY_MS }),
      routes: rememberInMemory<EngineResult>({ max: 120, ttlMs: DAY_MS }),
    },
    config: env.limits,
    limits: getLimits(),
    visitorSecret: env.VISITOR_HASH_SECRET ?? (production ? null : randomBytes(32).toString('hex')),
  };
}

/** Claude if there is a key. Without one, the stand-in only runs where nobody could mistake it. */
function chooseAssistant(env: ReturnType<typeof readEnv>, production: boolean): Assistant | null {
  if (env.ASSISTANT === 'stand-in') return createStandIn();
  if (env.ANTHROPIC_API_KEY) return createClaude({ apiKey: env.ANTHROPIC_API_KEY, model: env.CLAUDE_MODEL });
  return production ? null : createStandIn();
}

/** Each index holds every bigger road for miles around, so only a few are kept. */
function rememberedRoads(roads: RoadSource): RoadSource {
  const remember = rememberInMemory<RoadIndex>({ max: 6, ttlMs: DAY_MS });
  return {
    attribution: roads.attribution,
    around: (centre, reachM) =>
      remember(`${centre.join(',')}|${Math.round(reachM)}`, () => roads.around(centre, reachM)),
  };
}

/** Changing a ride asks about the same area again and again. */
function rememberedPlaces(places: PlaceFinder): PlaceFinder {
  const remember = rememberInMemory<Place[]>({ max: 20, ttlMs: DAY_MS });
  return {
    attribution: places.attribution,
    around: (centre, reachM, wanted) => {
      const kinds = wanted.map((w) => `${w.kind}:${w.name?.toLowerCase() ?? ''}`).sort();
      return remember([centre.join(','), Math.round(reachM / 1_000), ...new Set(kinds)].join('|'), () =>
        places.around(centre, reachM, wanted),
      );
    },
  };
}

function rememberedGuide(guide: PlaceGuide): PlaceGuide {
  const briefs = rememberInMemory<Awaited<ReturnType<PlaceGuide['brief']>>>({ max: 200, ttlMs: 7 * DAY_MS });
  const articles = rememberInMemory<About | null>({ max: 500, ttlMs: 7 * DAY_MS });
  return {
    brief: (ids) => briefs([...ids].sort().join('|'), () => guide.brief(ids)),
    article: (title) => articles(title, () => guide.article(title)),
  };
}
