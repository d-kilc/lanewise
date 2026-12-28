import type { Geocoder, PlaceMatch } from '../src/geocoding/types';
import { rememberInMemory } from '../src/cache/memory';
import { LimitConfig } from '../src/limits/config';
import { createStandIn } from '../src/assistant/stand-in';
import type { PlannerParts } from '../src/plan/run';
import type { About, Place, PlaceFinder, PlaceGuide, PlaceQuery } from '../src/places/types';
import type { RoadSource } from '../src/roads/types';
import type { EngineResult, Route, RoutingProvider } from '../src/routing/types';
import { distanceM } from '../src/geo/geometry';
import type { LonLat } from '../src/geo/geometry';
import { START, toRoute } from './shapes';

export const BATH: PlaceMatch = { name: 'Bath', label: 'Bath, England, United Kingdom', at: START };

/** Joins the points it is given with straight lanes, so every loop is a tidy polygon. */
export function fakeRouting(change: (route: Route) => Route = (r) => r) {
  const calls = { through: 0 };
  const provider: RoutingProvider = {
    id: 'fake',
    attribution: 'Fake routes',
    through({ waypoints }): Promise<EngineResult> {
      calls.through++;
      const path: LonLat[] = [waypoints[0]!];
      for (const to of waypoints.slice(1)) {
        const from = path.at(-1)!;
        const n = Math.max(1, Math.round(distanceM(from, to) / 100));
        for (let k = 1; k <= n; k++)
          path.push([from[0] + ((to[0] - from[0]) * k) / n, from[1] + ((to[1] - from[1]) * k) / n]);
      }
      return Promise.resolve({ route: change(toRoute(path)), reported: { distanceM: 0, ascentM: null } });
    },
    roundTrip: () => Promise.reject(new Error('not used')),
  };
  return { provider, calls };
}

export const fakeGeocoder = (matches: PlaceMatch[] = [BATH]): Geocoder & { asked: string[] } => {
  const asked: string[] = [];
  return {
    attribution: 'Fake places',
    asked,
    search(name) {
      asked.push(name);
      return Promise.resolve(matches);
    },
  };
};

export const noNewRoads: RoadSource = {
  attribution: 'Fake roads',
  around: () => Promise.resolve({ refine: (route: Route) => route, named: () => [] }),
};

export const fakePlaces = (found: Place[] = []): PlaceFinder & { asked: PlaceQuery[][] } => {
  const asked: PlaceQuery[][] = [];
  return {
    attribution: 'Fake map data',
    asked,
    around(_, __, wanted) {
      asked.push(wanted);
      return Promise.resolve(found);
    },
  };
};

/** Knows one line about everything, and a longer text about whatever has an article. */
export const fakeGuide = (articles: Record<string, string> = {}): PlaceGuide => ({
  brief: (ids) =>
    Promise.resolve(
      new Map(
        ids.map((id) => [
          id,
          {
            brief: { text: `A brief about ${id}`, source: 'Wikidata', url: `https://www.wikidata.org/wiki/${id}` } satisfies About, // prettier-ignore
            article: articles[id] ? id : null,
          },
        ]),
      ),
    ),
  article: (title) =>
    Promise.resolve({
      text: articles[title]!,
      source: 'Wikipedia',
      url: `https://en.wikipedia.org/wiki/${title}`,
    }),
});

export function fakeParts(change: Partial<PlannerParts> = {}): PlannerParts {
  return {
    assistant: createStandIn(),
    geocoder: fakeGeocoder(),
    routing: fakeRouting().provider,
    centres: { find: () => Promise.resolve(null) },
    roads: noNewRoads,
    places: fakePlaces(),
    guide: fakeGuide(),
    saved: {
      centres: rememberInMemory({ max: 10, ttlMs: 60_000 }),
      places: rememberInMemory({ max: 10, ttlMs: 60_000 }),
      routes: rememberInMemory({ max: 50, ttlMs: 60_000 }),
    },
    config: LimitConfig.parse({}),
    ...change,
  };
}
