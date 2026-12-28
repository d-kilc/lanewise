import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { askIfGuessed } from '../src/assistant/claude';
import { createStandIn } from '../src/assistant/stand-in';
import { changeFacts } from '../src/assistant/facts';
import type { SavedExample } from '../src/examples/list';
import { destination, distanceM } from '../src/geo/geometry';
import type { LonLat } from '../src/geo/geometry';
import { passes, reshape } from '../src/loops/design';
import type { Place } from '../src/places/types';
import { blocks, stillUses } from '../src/plan/avoid';
import { RideChange, RideFrom, applyChange } from '../src/plan/change';
import { NO_CHANGE, isEmptyChange, rideFrom, roadsOf, sectionAt } from '../src/plan/from';
import { describeStops, placesFor, stopsOn } from '../src/plan/stops';
import { whatChanged } from '../src/plan/what-changed';
import { mentions, sameRoad, shortRoad } from '../src/roads/names';
import { readyChanges } from '../src/ui/change';
import { fakeGuide } from './fakes';
import { LANE, SQUARE, START, toRoute } from './shapes';

/** A real ride, as the app shows it. */
const { ride } = JSON.parse(
  readFileSync(new URL('../public/examples/bath.json', import.meta.url), 'utf8'),
) as SavedExample;
const from = rideFrom(ride, 'B');
const change = (more: Partial<RideChange>): RideChange => RideChange.parse({ ...NO_CHANGE, ...more });
const apply = (more: Partial<RideChange>, base = from) => applyChange(base, change(more), 16);
const place = (more: Partial<Place>): Place => ({ id: 'node/1', name: 'Spot', kind: 'castle', at: START, openingHours: null, wikidata: null, ...more }); // prettier-ignore

describe('what the browser sends back about a ride', () => {
  it('is small, and passes the server’s own check', () => {
    expect(RideFrom.parse(JSON.parse(JSON.stringify(from)))).toEqual(from);
    expect(JSON.stringify(from).length).toBeLessThan(25_000);
    expect(from.loops.every((l) => l.line.length <= 240 && l.roads.length <= 12)).toBe(true);
  });

  it('knows when a change says nothing', () => {
    expect(isEmptyChange(change({ loop: 'B', unmet: ['fewer sheep'] }))).toBe(true);
    expect(isEmptyChange(change({ hills: 'flatter' }))).toBe(false);
  });
});

describe('working a change into the plan', () => {
  const loopB = ride.loops[1]!;

  it('counts “shorter” from the loop that was meant, not from the first request', () => {
    const { plan, loop, asked } = apply({ length: { kind: 'shorter', by: 'some' } });
    expect(loop.letter).toBe('B');
    expect(plan.length).toEqual({ kind: 'distance', value: Math.round(loopB.distanceM * 0.00075), unit: 'km' }); // prettier-ignore
    expect(asked).toEqual(['shorter']);
    expect(apply({ loop: 'C', length: { kind: 'longer', by: 'a-lot' } }).loop.letter).toBe('C');
  });

  it('keeps a time as a time', () => {
    const timed = { ...from, plan: { ...from.plan, length: { kind: 'duration', minutes: 150 } as const } };
    const { plan } = apply({ length: { kind: 'shorter', by: 'a-lot' } }, timed);
    // 55% of 39.6 km at 16 km/h, to the nearest five minutes.
    expect(plan.length).toEqual({ kind: 'duration', minutes: 80 });
  });

  it('keeps the length and shape unless they were to change', () => {
    expect(apply({ hills: 'any' })).toMatchObject({ targetM: loopB.distanceM, keepShape: true });
    expect(apply({ towards: 'west' }).keepShape).toBe(false);
    expect(apply({ length: { kind: 'longer', by: 'some' } }).targetM).toBeNull();
  });

  it('remembers avoided roads, with where they are, until they are allowed again', () => {
    const road = from.loops[1]!.roads[0]!;
    const first = apply({ avoid: [road.name] });
    expect(first.avoiding).toEqual([{ name: road.name, spots: road.spots }]);
    const next = { ...from, avoiding: first.avoiding };
    expect(apply({ avoid: ['A4'] }, next).avoiding.map((a) => a.name)).toEqual([road.name, 'A4']);
    expect(apply({ allow: [road.name] }, next)).toMatchObject({ avoiding: [], asked: ['a road allowed again'] }); // prettier-ignore
  });

  it('turns down a loop that isn’t what the word said', () => {
    const metrics = (distM: number, ascentM: number) =>
      ({ distanceM: distM, ascentM, calmM: { quiet: distM / 2, moderate: 0, busy: 0, unknown: 0 } }) as never;
    const flatter = apply({ hills: 'flatter' });
    expect(flatter.rules(metrics(loopB.distanceM, loopB.ascentM))[0]!.reason).toContain('flatter');
    expect(flatter.rules(metrics(loopB.distanceM, loopB.ascentM * 0.7))).toEqual([]);
    const shorter = apply({ length: { kind: 'shorter', by: 'some' } });
    expect(shorter.rules(metrics(loopB.distanceM, 100))[0]!.reason).toContain('shorter');
  });

  it('adds and drops stops, and knows when that was all', () => {
    const castle = { kind: 'castle', where: 'anywhere', name: null } as const;
    const added = apply({ addStops: [castle] });
    expect(added).toMatchObject({ plan: { stops: [castle] }, onlyAdded: 1, asked: ['a stop added'] });
    expect(apply({ addStops: [castle], hills: 'flatter' }).onlyAdded).toBe(0);
    const with1 = { ...from, plan: added.plan };
    expect(apply({ addStops: [castle] }, with1).plan.stops).toHaveLength(1);
    expect(apply({ dropStops: ['all'] }, with1).plan.stops).toEqual([]);
  });
});

describe('reshaping the rider’s own loop', () => {
  // The 10 km square from the shapes file.
  const input = { start: START, line: SQUARE, lengthM: 10_000, targetM: 10_000, shun: [], wanted: [] };
  const outline = (points: LonLat[]) =>
    [START, ...points, START].reduce((sum, p, i, all) => sum + (i ? distanceM(all[i - 1]!, p) : 0), 0);

  it('holds it all the way round when the length stays', () => {
    const [held] = reshape(input);
    expect(held!.own).toBe(true);
    for (const p of held!.points(held!.outlineM)) expect(passes(SQUARE, p).offM).toBeLessThan(30);
  });

  it('keeps away from what is to be avoided', () => {
    const shun = [SQUARE[75]!];
    const [held] = reshape({ ...input, shun });
    expect(held!.points(held!.outlineM).every((p) => distanceM(p, shun[0]!) > 300)).toBe(true);
  });

  it('gets shorter by cutting across, and longer by going further out', () => {
    const measured = (targetM: number) => reshape({ ...input, targetM }).map((d) => outline(d.points(d.outlineM))); // prettier-ignore
    const [same] = measured(10_000);
    for (const m of measured(6_500)) expect(m).toBeLessThan(same! * 0.9);
    for (const m of measured(14_000)) expect(m).toBeGreaterThan(same!);
  });

  it('goes to a stop nearby', () => {
    const castle = place({ at: destination(SQUARE[75]!, 45, 400) });
    const designs = reshape({ ...input, wanted: [{ where: 'anywhere', options: [castle] }] });
    expect(designs[0]!.visits).toEqual([castle]);
    expect(designs[0]!.points(designs[0]!.outlineM)).toContainEqual(castle.at);
  });
});

describe('road names', () => {
  it.each([
    ['Wells Road, A 367', 'A367', true],
    ['B 294;B 3', 'b3', true],
    ['the Wells road', 'Wells Road, A367', true],
    ['Königstraße', 'Konigstraße', true],
    ['A36', 'A367', false],
    ['Church Street', 'Church Lane', false],
  ])('%s and %s', (a, b, same) => {
    expect(sameRoad(a, b)).toBe(same);
  });

  it('are shortened to their number where there is one', () => {
    expect(shortRoad('Church Street, A366')).toBe('A366');
    expect(shortRoad('Lansdown Road')).toBe('Lansdown Road');
  });

  it.each([
    ['avoid that main road', 'Naishcombe Hill', false],
    ['avoid that main road', 'Main Street', false],
    ['not on that hill again', 'Naishcombe Hill', false],
    ['keep off main street', 'Main Street', true],
    ['skip landsdown rd', 'Lansdown Road', true],
    ['stay off the A 36', 'Beckford Road, A36', true],
    ['stay off the A3', 'Beckford Road, A36', false],
    ['nicht über die Schwarzwaldstrasse', 'Schwarzwaldstraße, L 133', true],
  ])('knows whether “%s” names %s', (message, road, named) => {
    expect(mentions(message, road)).toBe(named);
  });
});

describe('avoiding a road', () => {
  const named = toRoute(SQUARE);
  // The second side of the square is the A1.
  named.edges = named.edges.map((e, i) => (i >= 50 && i < 100 ? { ...e, name: 'High Street, A 1' } : e));

  it('blocks it where it was seen and all along, but never the start or a stop', () => {
    const index = { refine: <T>(r: T) => r, named: () => [START, SQUARE[60]!, SQUARE[90]!] } as never;
    const areas = blocks([{ name: 'A1', spots: [SQUARE[75]!] }], index, [START, SQUARE[90]!]);
    expect(areas.map((a) => a.at)).toEqual([SQUARE[75], SQUARE[60]]);
  });

  it('notices a loop that still uses it, unless a stop is on it', () => {
    const avoiding = [{ name: 'A1', spots: [] }];
    const { rejections, spots } = stillUses(named, avoiding, [START]);
    expect(rejections[0]!.reason).toBe('still uses A1 for 2.5 km');
    expect(spots.length).toBeGreaterThan(3);
    const crossing = { ...named, edges: named.edges.map((e, i) => (i < 53 || i > 55 ? LANE : e)) };
    expect(stillUses(crossing, avoiding, [START]).rejections).toEqual([]);
  });

  it('finds the road under a click, and copes with one that has no name', () => {
    const loop = ride.loops[0]!;
    const [longest] = roadsOf(loop);
    const edge = loop.names.findIndex(([, name]) => name === longest!.name);
    const start = edge ? loop.names[edge - 1]![0] : 0;
    const atM = passes(loop.line, loop.line[start + 1]!).atM - 1;
    expect(sectionAt(loop, atM)).toEqual({ named: true, road: longest });

    const bare = { ...loop, names: [[loop.line.length - 1, null]] as [number, null][] };
    const found = sectionAt(bare, 10_000)!;
    expect(found.named).toBe(false);
    expect(found.road.name).toBe('the unnamed road at 10.0 km');
    expect(found.road.metres).toBeLessThan(1_500);
    expect(found.road.spots.length).toBeGreaterThan(0);
  });
});

describe('stops', () => {
  it('match a name without its accents, and the exact one first', () => {
    const found = [
      place({ id: 'node/1', name: 'Château de Foix' }),
      place({ id: 'node/2', name: 'Café du Château de Foix', kind: 'cafe' }),
      place({ id: 'node/3', name: 'Other', kind: 'castle' }),
    ];
    const ask = (name: string | null) => placesFor([{ kind: 'castle', where: 'anywhere', name }], found)[0]!.options.map((p) => p.id); // prettier-ignore
    expect(ask('chateau de foix')).toEqual(['node/1']);
    expect(ask('Foix')).toEqual(['node/1', 'node/2']);
    expect(ask(null)).toEqual(['node/1', 'node/3']);
  });

  it('lists what was asked for, then a few sights well away from the start', () => {
    const near = (i: number, more: Partial<Place>) => place({ at: destination(SQUARE[i]!, 45, 100), ...more }); // prettier-ignore
    const cafe = near(50, { id: 'node/9', name: 'Café', kind: 'cafe' });
    const found = [
      cafe,
      near(10, { id: 'node/1', name: 'Too near the start' }),
      near(100, { id: 'node/2', name: 'Far castle' }),
      near(100, { id: 'node/3', name: 'Its neighbour', wikidata: 'Q3' }),
      near(80, { id: 'node/4', name: 'A pub', kind: 'pub' }),
      place({ id: 'node/5', name: 'Miles away', at: destination(START, 225, 9_000) }),
    ];
    const stops = stopsOn(SQUARE, [cafe], found);
    expect(stops.map((s) => [s.name, s.asked])).toEqual([['Café', true], ['Its neighbour', false]]); // prettier-ignore
    expect(stops[0]!.atM).toBeGreaterThan(2_300);
  });

  it('get a sourced text, a longer one if there is an article', async () => {
    const stops = stopsOn(SQUARE, [place({ at: SQUARE[75]!, wikidata: 'Q1' }), place({ id: 'node/2', at: SQUARE[100]!, wikidata: 'Q2' })], []); // prettier-ignore
    const about = await describeStops([{ stops }], fakeGuide({ Q2: 'A ruin.' }));
    expect(about).toMatchObject({ 'node/1': { source: 'Wikidata' }, 'node/2': { text: 'A ruin.', source: 'Wikipedia' } }); // prettier-ignore
    const down = { brief: () => Promise.reject(new Error('down')), article: () => Promise.resolve(null) };
    await expect(describeStops([{ stops }], down)).resolves.toEqual({});
  });
});

describe('saying what changed', () => {
  const [a, , c] = ride.loops as [(typeof ride.loops)[0], (typeof ride.loops)[0], (typeof ride.loops)[0]];
  const stop = (more: object) => ({ ...stopsOn(a.line, [place({ at: a.line[200]! })], [])[0]!, ...more });

  it('puts the figures side by side, in the rider’s units', () => {
    const { figures } = whatChanged(a, c, [], 'mi');
    expect(figures[0]).toEqual({ label: 'Distance', before: '26.7 mi', after: '27.4 mi', same: false });
    expect(whatChanged(a, a, [], 'km').figures.every((f) => f.same)).toBe(true);
  });

  it('doesn’t call a failed road lookup a drop in quiet roads', () => {
    const blind = { ...a, calmShare: { quiet: 0.45, moderate: 0, busy: 0.05, unknown: 0.5 } };
    expect(whatChanged(a, blind, [], 'km').figures[2]!.after).toBe('at least 45%');
    expect(whatChanged(blind, a, [], 'km').figures[2]!.before).toBe('at least 45%');
  });

  it('names stops that came, went or were swapped', () => {
    const with1 = { ...a, stops: [stop({ id: 'node/1', name: 'Old Keep' })] };
    const with2 = { ...a, stops: [stop({ id: 'node/2', name: 'New Keep', atM: 5_000 })] };
    expect(whatChanged(a, with2, [], 'km').notes).toEqual(['Now stops at New Keep, at 5.0 km.']);
    expect(whatChanged(with1, with2, [], 'km').notes).toEqual(['Stops at New Keep at 5.0 km, instead of Old Keep.']); // prettier-ignore
    expect(whatChanged(with1, a, [], 'km').notes).toEqual(['No longer stops at Old Keep.']);
  });

  it('says whether an avoided road is really gone', () => {
    const road = roadsOf(a).find((r) => !roadsOf(c).some((other) => sameRoad(r.name, other.name)))!;
    const avoiding = [{ name: road.name, spots: road.spots }];
    expect(whatChanged(a, c, avoiding, 'km').notes[0]).toMatch(/^Keeps off .*, which you had for/);
    expect(whatChanged(a, a, avoiding, 'km').notes[0]).toMatch(/^Still uses/);
    const unnamed = [{ name: 'the unnamed road at 3.0 km', spots: road.spots }];
    expect(whatChanged(a, c, unnamed, 'km').notes).toEqual(['Keeps off the unnamed road at 3.0 km.']);
  });
});

describe('changes in words, without Claude', () => {
  const facts = changeFacts(from);
  const read = async (message: string) => {
    const answer = await createStandIn().change(message, facts, {} as never);
    return answer.kind === 'change' ? answer.change : answer.kind;
  };

  it.each<[string, Partial<RideChange>]>([
    ['make it shorter', { length: { kind: 'shorter', by: 'some' } }],
    ['a bit longer please', { length: { kind: 'longer', by: 'a-little' } }],
    ['make it 25 miles', { length: { kind: 'distance', value: 25, unit: 'mi' } }],
    ['flatter and quieter', { hills: 'flatter', roads: 'quieter' }],
    ['add a castle', { addStops: [{ kind: 'castle', where: 'anywhere', name: null }] }],
    ['a café halfway', { addStops: [{ kind: 'cafe', where: 'halfway', name: null }] }],
    ['avoid that main road', { unclearRoad: true }],
    ['loop C but shorter', { loop: 'C', length: { kind: 'shorter', by: 'some' } }],
  ])('%s', async (message, wanted) => {
    expect(await read(message)).toEqual({ ...NO_CHANGE, ...wanted });
  });

  it('turns down what isn’t a change', async () => {
    expect(await read('what is the capital of France')).toBe('not-a-change');
  });
});

describe('the roads that can be meant', () => {
  it('always include the bigger ones, however short', () => {
    const [a] = ride.loops;
    const bigger = a!.biggerRoads.map((r) => r.name);
    expect(bigger.length).toBeGreaterThan(1);
    const { roads } = rideFrom(ride, 'A').loops[0]!;
    expect(roads.length).toBeLessThanOrEqual(12);
    expect(roads.filter((r) => r.bigger).map((r) => r.name)).toEqual(expect.arrayContaining(bigger));
    expect(roads).toEqual([...roads].sort((x, y) => y.metres - x.metres));
  });
});

describe('a road that Claude guessed', () => {
  const facts = changeFacts(from);
  const roads = [
    { name: 'Naishcombe Hill', for: '0.9 km', bigger: true },
    { name: 'Bannerdown Road', for: '0.9 km', bigger: true },
    { name: 'Wellow Lane', for: '3.0 km', bigger: false },
  ];
  const ask = (message: string, avoid: string[], on = roads) =>
    askIfGuessed(
      change({ avoid }),
      { ...facts, loops: facts.loops.map((l) => ({ ...l, roads: on })) },
      message,
    );

  it('is asked about instead, when it could be another one', () => {
    expect(ask('avoid that main road', ['Naishcombe Hill'])).toEqual({ ...NO_CHANGE, unclearRoad: true });
  });

  it('is kept when it was named, was the only one, or came with others', () => {
    const kept = (answer: RideChange) => !answer.unclearRoad && answer.avoid.length > 0;
    expect(kept(ask('avoid Naishcombe', ['Naishcombe Hill']))).toBe(true);
    expect(kept(ask('avoid that main road', ['Naishcombe Hill'], roads.slice(0, 1)))).toBe(true);
    expect(kept(ask('avoid the main roads', ['Naishcombe Hill', 'Bannerdown Road']))).toBe(true);
    expect(kept(ask('avoid the A36', ['A36']))).toBe(true);
  });
});

describe('ready-made changes', () => {
  it('are all valid, and leave out what makes no sense for the loop', () => {
    const [a, b] = ride.loops as [(typeof ride.loops)[0], (typeof ride.loops)[0]];
    for (const { change: ready } of readyChanges(ride, b)) RideChange.parse({ ...NO_CHANGE, ...ready });
    const labels = (loop: typeof a, r = ride) => readyChanges(r, loop).map((c) => c.label);
    expect(labels(b)).toEqual(expect.arrayContaining(['Shorter', 'Add a café', 'Flatter', 'Quieter']));
    const easy = { ...a, ascentM: 50, calmShare: { quiet: 1, moderate: 0, busy: 0, unknown: 0 } };
    expect(labels(easy)).not.toContain('Flatter');
    expect(labels(easy)).not.toContain('Quieter');
    // Each road is offered once.
    const [road] = b.biggerRoads;
    expect(labels(b)).toContain(`Avoid ${shortRoad(road!.name)}`);
    expect(labels(b, { ...ride, avoiding: [{ name: road!.name, spots: [] }] })).not.toContain(`Avoid ${shortRoad(road!.name)}`); // prettier-ignore
  });
});
