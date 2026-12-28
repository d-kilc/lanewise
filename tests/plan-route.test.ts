import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assistant } from '../src/assistant/types';
import { AssistantError } from '../src/assistant/types';
import { LimitConfig } from '../src/limits/config';
import { createLimits } from '../src/limits/limits';
import { createMemoryStore } from '../src/limits/memory-store';
import type { PlanEvent } from '../src/plan/result';
import type { PlanRequest } from '../src/plan/run';
import { RoutingError } from '../src/routing/types';
import { handlePlan } from '../src/server/plan-handler';
import type { HandlerParts } from '../src/server/plan-handler';
import { NO_CHANGE, rideFrom } from '../src/plan/from';
import type { RideChange } from '../src/plan/change';
import type { PlannedRide } from '../src/plan/result';
import type { Place } from '../src/places/types';
import { destination } from '../src/geo/geometry';
import { BATH, fakeGeocoder, fakeGuide, fakeParts, fakePlaces, fakeRouting } from './fakes';

const SECRET = 'a-test-secret-that-is-long-enough-to-use';

function setUp(change: Partial<HandlerParts> = {}, limits: Record<string, string> = {}) {
  const config = LimitConfig.parse(limits);
  const parts: HandlerParts = {
    ...fakeParts({ config }),
    limits: createLimits(createMemoryStore(), config),
    visitorSecret: SECRET,
    ...change,
  };
  const send = (body: Partial<PlanRequest> | string, headers: Record<string, string> = {}) =>
    handlePlan(
      new Request('https://lanewise.test/api/plan', {
        method: 'POST',
        headers: { 'x-real-ip': '203.0.113.7', host: 'lanewise.test', ...headers },
        body:
          typeof body === 'string'
            ? body
            : JSON.stringify({ message: '40 km from Bath', mapCentre: null, speedKmh: null, carryOn: null, refine: null, ...body }), // prettier-ignore
      }),
      parts,
    );
  const plan = async (...args: Parameters<typeof send>) => {
    const response = await send(...args);
    const events = (await response.text())
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as PlanEvent);
    return { status: response.status, headers: response.headers, events };
  };
  return { plan, send, parts };
}

const find = <T extends PlanEvent['type']>(events: PlanEvent[], type: T) =>
  events.find((e): e is Extract<PlanEvent, { type: T }> => e.type === type);

let info: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  expect(error).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe('planning a ride', () => {
  it('goes from words to different loops, with every step reported', async () => {
    const { events, status, headers } = await setUp().plan({ message: '40 km from Bath, quiet roads' });
    expect(status).toBe(200);
    expect(headers.get('content-type')).toContain('ndjson');
    expect(events.map((e) => (e.type === 'step' ? e.step : e.type)).filter((t, i, all) => t !== all[i - 1])).toEqual(['read', 'read', 'locate', 'route', 'ride', 'explain', 'explained'].filter((t, i, all) => t !== all[i - 1])); // prettier-ignore
    const { ride } = find(events, 'ride')!;
    expect(ride.metRequest).toBe(true);
    expect(ride.loops.length).toBeGreaterThanOrEqual(2);
    expect(ride.place).toEqual(BATH);
    for (const loop of ride.loops) {
      expect(Math.abs(loop.distanceM / 40_000 - 1)).toBeLessThan(0.2);
      expect(loop.line).toHaveLength(loop.heights.length);
      expect(loop.calm.at(-1)![0]).toBe(loop.line.length - 1);
      expect(loop.calmShare.quiet).toBe(1);
    }
    expect(find(events, 'explained')!.explanation.writtenBy).toBe('template');
  });

  it('starts from the map when no place is named, and asks if the map is zoomed out', async () => {
    const { plan } = setUp();
    const here = await plan({ message: 'An hour on flat roads', mapCentre: [5.12, 52.09] });
    expect(find(here.events, 'ride')!.ride.place.at).toEqual([5.12, 52.09]);
    const lost = await plan({ message: 'An hour on flat roads' });
    expect(find(lost.events, 'problem')!.problem.kind).toBe('need-place');
  });

  it('asks which place was meant, then carries on without reading the request again', async () => {
    const other = { name: 'Bath', label: 'Bath, Maine, United States', at: [-69.82, 43.91] as const };
    const interpret = vi.fn(fakeParts().assistant!.interpret);
    const assistant: Assistant = { ...fakeParts().assistant!, interpret };
    const { plan } = setUp({ geocoder: fakeGeocoder([BATH, other]), assistant });
    const first = await plan({});
    const question = find(first.events, 'choose-place')!;
    expect(question.options).toEqual([BATH, other]);
    expect(find(first.events, 'ride')).toBeUndefined();

    const { plan: read, readBy } = question;
    const second = await plan({ carryOn: { plan: read, readBy, place: { ...other, at: [-69.82, 43.91] } } });
    expect(find(second.events, 'ride')!.ride.place.label).toContain('Maine');
    expect(interpret).toHaveBeenCalledTimes(1);
  });

  it('starts from the marked town centre, or from the search result if that fails', async () => {
    const centre = vi.fn(() => Promise.resolve([-2.36, 51.38] as const));
    const moved = await setUp({ centres: { find: centre } }).plan({});
    expect(centre).toHaveBeenCalledWith(['Bath', 'Bath'], BATH.at);
    expect(find(moved.events, 'ride')!.ride).toMatchObject({
      startedFrom: 'town-centre',
      place: { at: [-2.36, 51.38] },
    });
    const down = await setUp({ centres: { find: () => Promise.reject(new Error('down')) } }).plan({});
    expect(find(down.events, 'ride')!.ride).toMatchObject({ startedFrom: 'place-search', place: BATH });
  });

  it('says what it couldn’t do', async () => {
    const { events } = await setUp().plan({ message: '300 km from Bath with a café halfway' });
    const { ride } = find(events, 'ride')!;
    expect(ride.targetM).toBe(100_000);
    expect(ride.notDone.join(' ')).toMatch(/limit of 100 km.*café/);
  });

  it('offers near misses as near misses', async () => {
    const { provider } = fakeRouting((route) => ({
      ...route,
      // 15% of the way on a main road, all in one go: too much for "quiet", but not hopeless.
      edges: route.edges.map((e, i, all) => (i > all.length * 0.4 && i < all.length * 0.55 ? { ...e, road: 'main' } : e)), // prettier-ignore
    }));
    const { events } = await setUp({ routing: provider }).plan({ message: '20 km from Bath, quiet roads' });
    const { ride } = find(events, 'ride')!;
    expect(ride.metRequest).toBe(false);
    expect(ride.loops.length).toBeLessThanOrEqual(2);
    expect(ride.loops[0]!.misses.join()).toContain('main roads');
    expect(find(events, 'explained')!.explanation.summary).toContain('Nothing matched everything');
  });

  it('shows the loops even when the explanation fails or doesn’t pass its check', async () => {
    const stories: [Assistant['explain'], RegExp][] = [
      [() => Promise.reject(new AssistantError('timeout')), /took too long/],
      [(f) => Promise.resolve({ summary: 'All pass a lovely castle.', loops: f.loops.map((l) => ({ letter: l.letter, note: 'It is fine.' })) }), /fact check.*castle/], // prettier-ignore
    ];
    for (const [explain, reason] of stories) {
      const assistant: Assistant = { ...fakeParts().assistant!, id: 'claude', explain };
      const { events } = await setUp({ assistant }).plan({});
      expect(find(events, 'ride')!.ride.loops.length).toBeGreaterThan(0);
      const { explanation } = find(events, 'explained')!;
      expect(explanation.writtenBy).toBe('template');
      expect(explanation.fallback).toMatch(reason);
    }
  });

  it.each<[string, Partial<HandlerParts>, Partial<PlanRequest>, string]>([
    ['something that isn’t a ride', {}, { message: 'Write me a poem' }, 'not-a-ride'],
    ['an unknown place', { geocoder: fakeGeocoder([]) }, {}, 'place-not-found'],
    ['a long message', {}, { message: 'bike '.repeat(120) }, 'too-long'],
    ['no assistant', { assistant: null }, {}, 'assistant-down'],
    ['an assistant that fails', { assistant: { ...fakeParts().assistant!, interpret: () => Promise.reject(new AssistantError('unavailable')) } }, {}, 'assistant-down'], // prettier-ignore
    ['a routing service that is down', { routing: { ...fakeRouting().provider, through: () => Promise.reject(new RoutingError('unavailable', 'down')) } }, {}, 'routing-down'], // prettier-ignore
  ])('explains %s', async (_, change, body, kind) => {
    const { events } = await setUp(change).plan(body);
    expect(find(events, 'problem')!.problem.kind).toBe(kind);
    expect(find(events, 'ride')).toBeUndefined();
  });
});

describe('limits on the route', () => {
  it('stop a visitor who asks too often, and only that visitor', async () => {
    const { plan } = setUp({}, { LIMIT_VISITOR_PER_MINUTE: '2' });
    await plan({});
    await plan({});
    const third = await plan({});
    expect(third.status).toBe(429);
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(find(third.events, 'problem')!.problem).toMatchObject({ kind: 'limit', limit: 'visitor-minute' });
    expect((await plan({}, { 'x-real-ip': '203.0.113.8' })).status).toBe(200);
  });

  it('hold when a visitor’s requests arrive together', async () => {
    const { send } = setUp({}, { LIMIT_VISITOR_PER_MINUTE: '3' });
    const answers = await Promise.all(Array.from({ length: 12 }, () => send({ message: 'x' })));
    expect(answers.filter((r) => r.status === 200)).toHaveLength(3);
    await Promise.all(answers.map((r) => r.text()));
  });

  it('refuse everything when visitors can’t be counted', async () => {
    const { plan } = setUp({ visitorSecret: null });
    expect(await plan({})).toMatchObject({ status: 503 });
    const broken = setUp({ limits: createLimits(null, LimitConfig.parse({})) });
    expect(await broken.plan({})).toMatchObject({ status: 503 });
  });

  it('stop routing calls for the day, and say so', async () => {
    const routing = fakeRouting();
    const { plan } = setUp({ routing: routing.provider }, { LIMIT_ROUTES_PER_DAY: '6' });
    expect(find((await plan({})).events, 'ride')).toBeDefined();
    expect(routing.calls.through).toBeLessThanOrEqual(6);
    const { events } = await plan({ message: '70 km from Bath' });
    expect(find(events, 'ride')).toBeUndefined();
    expect(find(events, 'problem')!.problem).toMatchObject({ limit: 'service-day' });
    expect(routing.calls.through).toBeLessThanOrEqual(6);
  });

  it('don’t count answers that were already saved', async () => {
    const geocoder = fakeGeocoder();
    const routing = fakeRouting();
    const { plan } = setUp({ geocoder, routing: routing.provider });
    await plan({});
    const before = routing.calls.through;
    const again = await plan({});
    expect(find(again.events, 'ride')).toBeDefined();
    expect(geocoder.asked).toEqual(['Bath']);
    expect(routing.calls.through).toBe(before);
  });
});

describe('what the route accepts', () => {
  it.each([
    ['not JSON', 'nonsense'],
    [
      'an unknown field',
      JSON.stringify({
        message: 'x',
        mapCentre: null,
        speedKmh: null,
        carryOn: null,
        refine: null,
        admin: true,
      }),
    ],
    [
      'a place off the map',
      JSON.stringify({ message: 'x', mapCentre: [500, 0], speedKmh: null, carryOn: null, refine: null }),
    ],
    ['a huge body', JSON.stringify({ message: 'x', padding: 'x'.repeat(70_000) })],
    ['an empty message', { message: '  ' }],
  ])('refuses %s', async (_, body) => {
    expect((await setUp().plan(body)).status).toBe(400);
  });

  it('refuses other websites', async () => {
    const { plan } = setUp();
    expect((await plan({}, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await plan({}, { origin: 'https://elsewhere.test' })).status).toBe(403);
    expect((await plan({}, { origin: 'https://lanewise.test' })).status).toBe(200);
  });
});

describe('the log', () => {
  it('records cost and outcome, and never the words, the place or the address', async () => {
    const { plan } = setUp();
    const { events } = await plan({ message: '40 km from Bath for my birthday' });
    expect(find(events, 'ride')).toBeDefined();
    expect(info).toHaveBeenCalledTimes(1);
    const line = String(info.mock.calls[0]![0]);
    expect(JSON.parse(line)).toMatchObject({ event: 'plan', outcome: 'offered', costUsd: 0 });
    expect(line).not.toMatch(/bath|birthday|51\.3|203\.0/i);
  });

  it('stops working once the visitor has left', async () => {
    const routing = fakeRouting();
    const { send } = setUp({ routing: routing.provider });
    const response = await send({});
    await response.body!.cancel();
    await vi.waitFor(() => expect(info).toHaveBeenCalled());
    expect(JSON.parse(String(info.mock.calls[0]![0]))).toMatchObject({ outcome: 'left' });
  });
});

describe('changing a ride', () => {
  const castle = (km: number, bearing: number): Place => ({
    id: `way/${bearing}`,
    name: `Castle ${bearing}`,
    kind: 'castle',
    at: destination(BATH.at, bearing, km * 1_000),
    openingHours: null,
    wikidata: `Q${bearing}`,
  });
  const from = async (parts: Partial<HandlerParts> = {}) => {
    const { plan } = setUp(parts);
    const { ride } = find((await plan({ message: '40 km from Bath' })).events, 'ride')!;
    const refine = async (message: string, change: Partial<RideChange> | null = null, base: PlannedRide = ride) => // prettier-ignore
      (await plan({ message, refine: { from: rideFrom(base, 'A'), change: change && { ...NO_CHANGE, ...change } } })).events; // prettier-ignore
    return { ride, refine };
  };

  it('changes the rider’s own loop, from words or from a button', async () => {
    const { ride, refine } = await from();
    const before = ride.loops[0]!;
    for (const events of [
      await refine('make it shorter'),
      await refine('Make it shorter', { length: { kind: 'shorter', by: 'some' } }),
    ]) {
      // prettier-ignore
      const { ride: next } = find(events, 'ride')!;
      expect(next.change).toMatchObject({ asked: ['shorter'], from: 'A', before: { distanceM: before.distanceM } }); // prettier-ignore
      expect(next.loops[0]!.own).toBe(true);
      expect(next.loops[0]!.distanceM / before.distanceM).toBeLessThan(0.9);
      // It still starts in the same place, without searching for it again.
      expect(next.place).toEqual(ride.place);
      expect(events.some((e) => e.type === 'step' && e.step === 'locate')).toBe(false);
    }
  });

  it('needs no reader for a button', async () => {
    const { ride } = await from();
    const { plan } = setUp({ assistant: null });
    const refine = { from: rideFrom(ride, 'A'), change: { ...NO_CHANGE, hills: 'any' } as const };
    expect(find((await plan({ message: 'Any hills', refine })).events, 'ride')).toBeDefined();
    expect(find((await plan({ message: 'any hills', refine: { ...refine, change: null } })).events, 'problem')!.problem.kind).toBe('assistant-down'); // prettier-ignore
  });

  it('adds a real place, with its sourced text', async () => {
    const spot = castle(9, 20);
    const { refine } = await from({ places: fakePlaces([spot]), guide: fakeGuide({ Q20: 'Built in 1100.' }) }); // prettier-ignore
    const events = await refine('add a castle');
    const { ride } = find(events, 'ride')!;
    expect(ride.loops[0]!.stops).toMatchObject([{ id: spot.id, asked: true }]);
    expect(ride.loops[0]!.stops[0]!.offM).toBeLessThan(100);
    expect(find(events, 'about')!.about[spot.id]).toMatchObject({ text: 'Built in 1100.', source: 'Wikipedia' }); // prettier-ignore
    // The loops come first, then the texts, then the comparison.
    expect(events.map((e) => e.type).filter((t) => t !== 'step')).toEqual(['read', 'ride', 'about', 'explained']); // prettier-ignore
  });

  it('needs no new part of the map for a shorter ride', async () => {
    const asked: Record<'roads' | 'places', number[]> = { roads: [], places: [] };
    const roads: HandlerParts['roads'] = {
      attribution: '',
      around: (_, reachM) => {
        asked.roads.push(reachM);
        return Promise.resolve({ refine: (route) => route, named: () => [] });
      },
    };
    const places: HandlerParts['places'] = {
      attribution: '',
      around: (_, reachM) => {
        asked.places.push(reachM);
        return Promise.resolve([]);
      },
    };
    const { refine } = await from({ roads, places });
    expect(find(await refine('make it shorter'), 'ride')).toBeDefined();
    expect(asked.roads).toHaveLength(2);
    expect(asked.roads[1]).toBe(asked.roads[0]);
    expect(asked.places[1]).toBe(asked.places[0]);
  });

  it('leaves the ride alone when a stop can’t be added', async () => {
    const none = await from();
    const missing = find(await none.refine('add a castle'), 'problem')!.problem;
    expect(missing).toMatchObject({ kind: 'stop-not-found', detail: 'No castle was found within reach of this ride. Your ride is as it was.' }); // prettier-ignore
    const places = { attribution: '', around: () => Promise.reject(new Error('busy')) };
    const down = await from({ places });
    expect(find(await down.refine('add a castle'), 'problem')!.problem.kind).toBe('places-down');
    // A bigger change still goes ahead, and says what is missing.
    const both = find(await none.refine('shorter, and add a castle'), 'ride')!.ride;
    expect(both.notDone.join()).toContain('No castle');
  });

  it('asks which road is meant, then keeps off the one chosen', async () => {
    const { provider } = fakeRouting((route) => ({
      ...route,
      edges: route.edges.map((e, i, all) => {
        const share = i / all.length;
        const name = share > 0.3 && share < 0.4 ? 'High Street' : share > 0.6 && share < 0.7 ? 'Mill Road' : null; // prettier-ignore
        return name ? { ...e, name, road: 'secondary' as const } : e;
      }),
    }));
    const { ride, refine } = await from({ routing: provider });
    const events = await refine('avoid that main road');
    const question = find(events, 'choose-road')!;
    expect(question.options.map((o) => o.name).sort()).toEqual(['High Street', 'Mill Road']);
    expect(find(events, 'ride')).toBeUndefined();

    const next = find(await refine('avoid that main road', { ...question.change, avoid: ['Mill Road'] }), 'ride')!.ride; // prettier-ignore
    expect(next.avoiding).toMatchObject([{ name: 'Mill Road' }]);
    expect(next.avoiding[0]!.spots.length).toBeGreaterThan(0);
    // This fake uses Mill Road on every loop, so the app has to admit it didn't work.
    expect(next.metRequest).toBe(false);
    expect(next.loops[0]?.misses.join() ?? '').toMatch(/still uses Mill Road|^$/);
    expect(ride.avoiding).toEqual([]);
  });

  it('understands that some messages change nothing', async () => {
    const { refine } = await from();
    expect(find(await refine('who won the cup'), 'problem')!.problem.kind).toBe('not-a-change');
    const cant = find(await refine('fewer sheep', { unmet: ['fewer sheep'] }), 'problem')!.problem;
    expect(cant.detail).toContain('“fewer sheep”');
  });

  it('turns down a tampered ride', async () => {
    const { ride } = await from();
    const { plan } = setUp();
    const tampered = { ...rideFrom(ride, 'A'), place: { ...ride.place, at: [999, 0] as const } };
    expect((await plan({ message: 'shorter', refine: { from: tampered, change: null } })).status).toBe(400);
  });
});
