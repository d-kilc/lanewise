import 'server-only';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { createClaude } from '../assistant/claude';
import { createStandIn } from '../assistant/stand-in';
import type { Assistant } from '../assistant/types';
import { rememberInMemory } from '../cache/memory';
import { rememberShared } from '../cache/shared';
import type { SharedText } from '../cache/shared';
import { createTownCentres } from '../geocoding/centre';
import { createOrsGeocoder } from '../geocoding/ors';
import { createWikimediaGuide } from '../places/guide';
import { createOsmPlaces } from '../places/osm';
import type { PlaceFinder, PlaceGuide } from '../places/types';
import { STOP_KINDS } from '../plan/plan';
import { SavedWays, createOverpassRoads } from '../roads/overpass';
import type { RoadIndex, RoadSource } from '../roads/types';
import { createOrs } from '../routing/ors';
import type { EngineResult } from '../routing/types';
import { readEnv } from './env';
import { getLimits } from './limits';
import type { HandlerParts } from './plan-handler';
import { createSharedText } from './store';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

// The shapes of saved answers. What comes back from the store is checked like anything else from outside.
const At = z.tuple([z.number(), z.number()]).readonly();
const Matches = z.array(z.object({ name: z.string(), label: z.string(), at: At }));
const Places = z.array(
  z.object({
    id: z.string(),
    name: z.string().nullable(),
    kind: z.enum(STOP_KINDS),
    at: At,
    openingHours: z.string().nullable(),
    wikidata: z.string().nullable(),
  }),
);
const Text = z.object({ text: z.string(), source: z.enum(['Wikidata', 'Wikipedia']), url: z.url({ protocol: /^https$/ }) }).nullable(); // prettier-ignore
const Briefs = z.array(z.tuple([z.string(), z.object({ brief: Text, article: z.string().nullable() })]));

let parts: HandlerParts | undefined;

/** The real services, set up once from the environment. */
export function getParts(): HandlerParts {
  parts ??= createParts();
  return parts;
}

function createParts(): HandlerParts {
  const env = readEnv();
  const production = env.NODE_ENV === 'production';
  const shared = createSharedText();
  return {
    assistant: chooseAssistant(env, production),
    geocoder: env.ORS_API_KEY
      ? createOrsGeocoder({ apiKey: env.ORS_API_KEY, baseUrl: env.GEOCODING_URL })
      : null,
    routing: env.ORS_API_KEY ? createOrs({ apiKey: env.ORS_API_KEY, baseUrl: env.ROUTING_URL }) : null,
    centres: createTownCentres({ baseUrl: env.ROADS_URL }),
    roads: rememberedRoads(
      createOverpassRoads({
        baseUrl: env.ROADS_URL,
        remember: rememberShared({ name: 'roads-1', schema: SavedWays, shared, max: 1, ttlMs: WEEK_MS }),
      }),
    ),
    places: rememberedPlaces(createOsmPlaces({ baseUrl: env.ROADS_URL }), shared),
    guide: rememberedGuide(createWikimediaGuide({ baseUrl: env.WIKIMEDIA_URL }), shared),
    saved: {
      // Place names hardly ever change.
      places: rememberShared({ name: 'matches-1', schema: Matches, shared, max: 500, ttlMs: WEEK_MS }),
      centres: rememberShared({ name: 'centres-1', schema: At.nullable(), shared, max: 500, ttlMs: WEEK_MS }),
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

/**
 * Rounds an area up to one of a few sizes, each a quarter wider than the last. Without this, a ride of 32 km and
 * one of 33 km from the same place would each need an answer of their own from a server that is often busy.
 */
export function areaSize(reachM: number): number {
  let size = 4_000;
  while (size < reachM) size *= 1.25;
  return Math.round(size);
}

/** Each index holds every bigger road for miles around, so only a few are kept. */
function rememberedRoads(roads: RoadSource): RoadSource {
  const remember = rememberInMemory<RoadIndex>({ max: 6, ttlMs: DAY_MS });
  return {
    attribution: roads.attribution,
    around: (centre, reachM) => {
      const areaM = areaSize(reachM);
      return remember(`${centre.join(',')}|${areaM}`, () => roads.around(centre, areaM));
    },
  };
}

/** Changing a ride asks about the same area again and again. */
function rememberedPlaces(places: PlaceFinder, shared: SharedText | null): PlaceFinder {
  const remember = rememberShared({ name: 'places-1', schema: Places, shared, max: 20, ttlMs: DAY_MS });
  return {
    attribution: places.attribution,
    around: (centre, reachM, wanted) => {
      const areaM = areaSize(reachM);
      const kinds = wanted.map((w) => `${w.kind}:${w.name?.toLowerCase() ?? ''}`).sort();
      return remember([centre.join(','), areaM, ...new Set(kinds)].join('|'), () =>
        places.around(centre, areaM, wanted),
      );
    },
  };
}

function rememberedGuide(guide: PlaceGuide, shared: SharedText | null): PlaceGuide {
  const briefs = rememberShared({ name: 'briefs-1', schema: Briefs, shared, max: 200, ttlMs: WEEK_MS });
  const articles = rememberShared({ name: 'articles-1', schema: Text, shared, max: 500, ttlMs: WEEK_MS });
  return {
    brief: async (ids) =>
      new Map(await briefs([...ids].sort().join('|'), async () => [...(await guide.brief(ids))])),
    article: (title) => articles(title, () => guide.article(title)),
  };
}
