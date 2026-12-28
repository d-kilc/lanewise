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
import { BATH, fakeGeocoder, fakeParts, fakeRouting } from './fakes';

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
            : JSON.stringify({ message: '40 km from Bath', mapCentre: null, speedKmh: null, carryOn: null, ...body }), // prettier-ignore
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
    const assistant: Assistant = { id: 'stand-in', interpret, explain: () => Promise.resolve(null) };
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
    ['an assistant that fails', { assistant: { id: 'claude', interpret: () => Promise.reject(new AssistantError('unavailable')), explain: () => Promise.resolve(null) } }, {}, 'assistant-down'], // prettier-ignore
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
      JSON.stringify({ message: 'x', mapCentre: null, speedKmh: null, carryOn: null, admin: true }),
    ],
    [
      'a place off the map',
      JSON.stringify({ message: 'x', mapCentre: [500, 0], speedKmh: null, carryOn: null }),
    ],
    [
      'a huge body',
      JSON.stringify({ message: 'x'.repeat(30_000), mapCentre: null, speedKmh: null, carryOn: null }),
    ],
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
