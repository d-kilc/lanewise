import { describe, expect, it, vi } from 'vitest';
import { destination, distanceM } from '../src/geo/geometry';
import type { LonLat } from '../src/geo/geometry';
import { busySpots } from '../src/loops/generate';
import { measure } from '../src/loops/metrics';
import { createOverpassRoads, indexRoads, packWays, unpackWays } from '../src/roads/overpass';
import { withRoadTypes } from '../src/roads/refine';
import { createOrs } from '../src/routing/ors';
import type { RoutingProvider } from '../src/routing/types';
import { LANE, SQUARE, START, toRoute, walk } from './shapes';

const VAGUE = { ...LANE, road: 'road' as const };
const way = (path: LonLat[], tags: Record<string, string>) => ({
  tags,
  geometry: path.map(([lon, lat]) => ({ lon, lat })),
});
const north = walk([[0, 2000]]);

describe('keeping roads', () => {
  it('gives back the same roads to within a metre, without the tags nobody uses', () => {
    const tags = { highway: 'secondary', name: 'Wells Road', 'cycleway:left': 'lane' };
    const roads = [way(north, { ...tags, surface: 'asphalt' }), way(SQUARE, { highway: 'primary' })];
    const back = unpackWays(packWays(roads));
    expect(back.map((w) => w.tags)).toEqual([tags, { highway: 'primary' }]);
    back.forEach(({ geometry }, i) => {
      expect(geometry).toHaveLength(roads[i]!.geometry.length);
      geometry.forEach((p, j) => {
        const was = roads[i]!.geometry[j]!;
        expect(distanceM([p.lon, p.lat], [was.lon, was.lat])).toBeLessThan(1);
      });
    });
  });
});

describe('filling in road types', () => {
  it('tells a B-road from a lane, and brings its name', () => {
    const index = indexRoads([way(north.slice(0, 21), { highway: 'secondary', ref: 'B3110' })], START, 5_000);
    const { edges } = index.refine(toRoute(north, VAGUE));
    expect(edges[5]).toMatchObject({ road: 'secondary', name: 'B3110' });
    expect(edges[35]).toMatchObject({ road: 'lane', name: null });
  });

  it('is not fooled by a main road it only crosses', () => {
    const across = walk([[90, 400]], destination(destination(START, 0, 1_000), 270, 200));
    const { edges } = indexRoads([way(across, { highway: 'primary' })], START, 5_000).refine(
      toRoute(north, VAGUE),
    );
    expect(edges.every((e) => e.road === 'lane')).toBe(true);
  });

  it('leaves cycle paths beside a main road alone', () => {
    const index = indexRoads([way(north, { highway: 'primary' })], START, 5_000);
    const { edges } = index.refine(toRoute(north, { ...LANE, road: 'cycleway' }));
    expect(edges.every((e) => e.road === 'cycleway')).toBe(true);
  });

  it('claims nothing about roads outside the area it looked at', () => {
    const { edges } = indexRoads([], START, 1_000).refine(toRoute(north, VAGUE));
    expect(edges[5]!.road).toBe('lane');
    expect(edges[35]!.road).toBe('road');
  });

  it.each([
    ['an error page', new Response('busy', { status: 504 })],
    ['half an answer', Response.json({ remark: 'runtime error: Query timed out', elements: [] })],
  ])('keeps the route, still marked as unknown, after %s', async (_, response) => {
    const route = toRoute(SQUARE, VAGUE);
    const engine: RoutingProvider = {
      id: 'fake',
      attribution: '',
      through: async () => ({ route, reported: { distanceM: 10_000, ascentM: 0 } }),
      roundTrip: () => Promise.reject(new Error('not used')),
    };
    const provider = withRoadTypes(
      engine,
      createOverpassRoads({ fetch: async () => response, retryAfterMs: 1 }),
      START,
      10_000,
    );
    const result = await provider.through({ bike: 'hybrid', hills: 'any', waypoints: [START, START] });
    expect(result.route).toBe(route);
    expect(await provider.index).toBeNull();
  });
});

describe('avoiding busy roads', () => {
  it('blocks a busy road at intervals, leaving gaps to cross it and a way out of town', () => {
    const route = toRoute(SQUARE);
    route.edges.forEach((edge, i) => {
      if (i < 10 || (i >= 60 && i < 104)) edge.road = 'main'; // 0.5 km at the start, then 2.2 km
    });
    const spots = busySpots({ route, metrics: measure(route) });
    expect(spots).toHaveLength(3);
    expect(spots.every((s) => s.radiusM === 15)).toBe(true);
  });

  it('sends openrouteservice one closed shape per block', async () => {
    const fetch = vi.fn(async () => new Response('{}', { status: 404 }));
    const ride = { bike: 'hybrid', hills: 'any', waypoints: [START, START] } as const;
    const avoid = [{ at: START, radiusM: 15 }, { at: north[20]!, radiusM: 15 }]; // prettier-ignore
    await createOrs({ apiKey: 'k', fetch })
      .through({ ...ride, waypoints: [...ride.waypoints], avoid })
      .catch(() => undefined);
    const [, init] = (fetch.mock.calls as unknown as [string, RequestInit][])[0]!;
    const shapes = (JSON.parse(String(init.body)) as { options: { avoid_polygons: GeoJSON.MultiPolygon } })
      .options.avoid_polygons;
    expect(shapes.type).toBe('MultiPolygon');
    expect(shapes.coordinates).toHaveLength(2);
    for (const [ring] of shapes.coordinates) expect(ring![0]).toEqual(ring!.at(-1));
  });
});
