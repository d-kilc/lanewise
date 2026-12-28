import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { distanceM } from '../src/geo/geometry';
import { generateLoops } from '../src/loops/generate';
import { measure } from '../src/loops/metrics';
import { createBRouter, edgeFromTags, parseBRouter } from '../src/routing/brouter';
import { createOrs, parseOrs } from '../src/routing/ors';
import { RoutingError } from '../src/routing/types';
import type { RoutingProvider } from '../src/routing/types';
import { SQUARE, START, toRoute, walk } from './shapes';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const reply = (body: string, status = 200, headers = {}) =>
  vi.fn(async () => new Response(body, { status, headers }));
const ride = { bike: 'hybrid', hills: 'flat' } as const;
const between = { ...ride, waypoints: [START, [-2.36, 51.39]] as [number, number][] };

describe('BRouter', () => {
  it('reads a real recorded answer, matching its own distance', () => {
    const { route, reported } = parseBRouter(fixture('brouter-bath.json'));
    expect(route.edges).toHaveLength(route.points.length - 1);
    expect(measure(route).distanceM).toBeCloseTo(reported.distanceM, -2);
    expect(route.edges.every((e) => e.road !== 'unknown')).toBe(true);
  });

  it.each([
    [
      'highway=secondary surface=asphalt estimated_traffic_class=4',
      { road: 'secondary', surface: 'paved', traffic: 4, rideable: true },
    ],
    ['highway=primary_link cycleway:right=track', { road: 'main', separatedTrack: true }],
    ['highway=tertiary cycleway=lane', { road: 'tertiary', paintedLane: true, separatedTrack: false }],
    ['highway=track tracktype=grade3', { road: 'track', surface: 'unpaved' }],
    ['highway=footway', { road: 'footway', rideable: false }],
    ['highway=footway bicycle=designated', { road: 'footway', rideable: true }],
    ['highway=service bicycle=no', { road: 'street', rideable: false }],
    ['route=ferry', { road: 'ferry' }],
    ['', { road: 'unknown', surface: 'unknown' }],
  ])('reads "%s"', (tags, expected) => {
    expect(edgeFromTags(tags)).toMatchObject(expected);
  });

  it('always steers towards quiet roads, and towards flat ones when asked', async () => {
    const fetch = reply(fixture('brouter-bath.json'));
    await createBRouter({ fetch }).through(between);
    const url = new URL((fetch.mock.calls as unknown as [string][])[0]![0]);
    expect(url.searchParams.get('profile')).toBe('trekking');
    expect(url.searchParams.get('profile:consider_traffic')).toBe('1');
    expect(url.searchParams.get('profile:uphillcost')).toBe('80');
  });

  it.each([
    ['position not mapped in existing datafile', 400, 'no-route'],
    ['operation killed by thread-priority-watchdog after 0 seconds', 400, 'unavailable'],
    ['Please, retry later!', 403, 'unavailable'],
    ['{"features": []}', 200, 'bad-response'],
    ['<html>', 200, 'bad-response'],
  ])('turns "%s" into a clear failure', async (body, status, kind) => {
    await expect(createBRouter({ fetch: reply(body, status) }).through(between)).rejects.toMatchObject({
      kind,
    });
  });
});

describe('openrouteservice', () => {
  it('reads a real recorded answer, matching its own distance', () => {
    const { route, reported } = parseOrs(fixture('ors-bath.json'));
    expect(route.edges).toHaveLength(route.points.length - 1);
    expect(measure(route).distanceM).toBeCloseTo(reported.distanceM, -2);
    expect(route.edges.filter((e) => e.name).length).toBeGreaterThan(100);
    // It has one class for everything from B-roads to farm lanes.
    expect(route.edges.some((e) => e.road === 'road')).toBe(true);
  });

  it('says which points have a road nearby', async () => {
    const fetch = reply(
      JSON.stringify({ locations: [{ location: [-9.05, 53.27], snapped_distance: 12 }, null] }),
    );
    const ors = createOrs({ apiKey: 'test-key', fetch });
    expect(
      await ors.hasRoadNear!(
        [
          [-9.05, 53.27],
          [-9.14, 53.21],
        ],
        1_000,
        'hybrid',
      ),
    ).toEqual([true, false]);
    // One answer for two points can't be matched up, so it must not be guessed at.
    const short = createOrs({ apiKey: 'test-key', fetch: reply(JSON.stringify({ locations: [null] })) });
    await expect(short.hasRoadNear!([[0, 0], [1, 1]], 1_000, 'hybrid')).rejects.toThrow(/unexpected shape/); // prettier-ignore
  });

  it('looks far enough for a road, and does not forbid steps', async () => {
    const fetch = reply(fixture('ors-bath.json'));
    await createOrs({ apiKey: 'test-key', fetch }).through(between);
    const [, init] = (fetch.mock.calls as unknown as [string, RequestInit][])[0]!;
    const body = JSON.parse(String(init.body)) as {
      radiuses: number[];
      options: { avoid_features: string[] };
    };
    expect(body.radiuses).toEqual([10_000, 10_000]);
    expect(body.options.avoid_features).not.toContain('steps');
  });

  it('reads road types, surfaces and names', () => {
    const { route, reported } = parseOrs(fixture('ors-documented-shape.json'));
    expect(route.edges.map((e) => e.road)).toEqual(['main', 'road', 'cycleway', 'cycleway']);
    expect(route.edges.map((e) => e.surface)).toEqual(['paved', 'paved', 'unpaved', 'unknown']);
    expect(route.edges.map((e) => e.name)).toEqual(['Quinckestraße', 'Quinckestraße', null, null]);
    expect(reported).toEqual({ distanceM: 412.3, ascentM: 7 });
  });

  it('sends the round trip options and keeps the key in a header', async () => {
    const fetch = reply(fixture('ors-documented-shape.json'));
    await createOrs({ apiKey: 'test-key', fetch }).roundTrip({
      ...ride,
      start: START,
      lengthM: 40_000,
      seed: 7,
    });
    const [url, init] = (fetch.mock.calls as unknown as [string, RequestInit][])[0]!;
    expect(url).toBe('https://api.heigit.org/openrouteservice/v2/directions/cycling-regular/geojson');
    expect(url).not.toContain('test-key');
    const body = JSON.parse(String(init.body)) as { options: Record<string, unknown> };
    expect(body.options['round_trip']).toEqual({ length: 40_000, points: 4, seed: 7 });
  });

  it.each([
    [401, {}, 'unauthorised'],
    [403, {}, 'unauthorised'],
    [403, { 'x-ratelimit-remaining': '0' }, 'rate-limited'],
    [429, {}, 'rate-limited'],
    [404, {}, 'no-route'],
    [400, {}, 'bad-response'],
    [503, {}, 'unavailable'],
  ])('turns status %i %o into "%s"', async (status, headers, kind) => {
    const engine = createOrs({ apiKey: 'test-key', fetch: reply('{}', status, headers) });
    await expect(engine.through(between)).rejects.toMatchObject({ kind });
  });
});

describe('generating loops', () => {
  const target = { ...ride, quiet: true, distanceM: 10_000 };
  const engine = (through: RoutingProvider['through']): RoutingProvider => ({
    id: 'fake',
    attribution: '',
    through,
    roundTrip: through as never,
  });
  const good = async () => ({ route: toRoute(SQUARE), reported: { distanceM: 10_000, ascentM: 0 } });

  it('never makes more routing calls than allowed', async () => {
    const through = vi.fn(good);
    for (const maxCalls of [1, 2, 5, 6]) {
      through.mockClear();
      const { calls } = await generateLoops(engine(through), {
        start: START,
        target,
        strategy: 'ring',
        maxCalls,
      });
      expect(through.mock.calls.length).toBeLessThanOrEqual(maxCalls);
      expect(calls).toBe(through.mock.calls.length);
    }
  });

  it('keeps going when one direction is in the sea', async () => {
    let n = 0;
    const through = vi.fn(async () => {
      if (n++ === 0) throw new RoutingError('no-route', 'sea');
      return good();
    });
    const { candidates, failures } = await generateLoops(engine(through), {
      start: START,
      target,
      strategy: 'ring',
    });
    expect(failures).toHaveLength(1);
    expect(candidates).toHaveLength(5);
  });

  it('is not thrown off by one direction that comes back three times too long', async () => {
    const far = toRoute(walk([[0, 7500], [90, 7500], [180, 7500], [270, 7500]])); // prettier-ignore
    let n = 0;
    const through = vi.fn(async (_: Parameters<RoutingProvider['through']>[0]) =>
      n++ === 1 ? { route: far, reported: { distanceM: 30_000, ascentM: 0 } } : good(),
    );
    await generateLoops(engine(through), { start: START, target, strategy: 'ring' });
    const across = through.mock.calls.map(([{ waypoints }]) => distanceM(waypoints[0]!, waypoints[2]!));
    // The far one is shrunk to a third. New directions keep the size that worked.
    expect(across[4]! / across[0]!).toBeCloseTo(1 / 3, 1);
    expect(across[3]).toBeCloseTo(across[0]!, -1);
    expect(across[5]).toBeCloseTo(across[0]!, -1);
  });

  it('says the engine is down instead of claiming there are no loops', async () => {
    const through = async () => {
      throw new RoutingError('unavailable', 'timed out');
    };
    await expect(
      generateLoops(engine(through), { start: START, target, strategy: 'ring' }),
    ).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('stops asking once the engine says it is over the limit', async () => {
    const through = vi.fn(async () => {
      throw new RoutingError('rate-limited', 'slow down');
    });
    await expect(
      generateLoops(engine(through), { start: START, target, strategy: 'ring', parallel: 1 }),
    ).rejects.toMatchObject({ kind: 'rate-limited' });
    expect(through).toHaveBeenCalledTimes(1);
  });
});
