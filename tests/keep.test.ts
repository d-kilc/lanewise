import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SavedExample } from '../src/examples/list';
import { gpxFileName, gpxName, toGpx } from '../src/gpx';
import { savedInBrowser } from '../src/saved/browser';
import { keepCurrent, readCurrent } from '../src/saved/current';
import { StorageFull, toSavedRide } from '../src/saved/types';

const { ride } = JSON.parse(
  readFileSync(new URL('../public/examples/bath.json', import.meta.url), 'utf8'),
) as SavedExample;
const loop = ride.loops[0]!;

/** Every element in order of appearance, as "parent>child". Fails on tags that don't match up. */
function elements(text: string): string[] {
  const open: string[] = [];
  const seen: string[] = [];
  for (const [, slash, name, , empty] of text.matchAll(/<(\/?)([a-z]\w*)((?:\s[^<>]*?)?)(\/?)>/gi)) {
    if (slash) {
      expect(open.pop()).toBe(name);
      continue;
    }
    seen.push(`${open.at(-1) ?? ''}>${name}`);
    if (!empty) open.push(name!);
  }
  expect(open).toEqual([]);
  return seen;
}
const childrenOf = (text: string, parent: string) => [
  ...new Set(elements(text).flatMap((e) => (e.startsWith(`${parent}>`) ? [e.slice(parent.length + 1)] : []))),
];

describe('GPX', () => {
  const now = new Date('2026-12-27T10:00:00Z');
  const gpx = toGpx(ride, loop, now);

  it('has every point of the loop, with its height', () => {
    const points = [...gpx.matchAll(/<trkpt lat="([-\d.]+)" lon="([-\d.]+)">(?:<ele>([-\d.]+)<\/ele>)?/g)];
    expect(points).toHaveLength(loop.line.length);
    expect(points.map(([, lat, lon]) => [Number(lon), Number(lat)])).toEqual(loop.line);
    expect(Number(points[10]![3])).toBe(loop.heights[10]);
  });

  it('keeps the order the GPX 1.1 format asks for', () => {
    const stop = { id: 'node/1', name: 'Keep', kind: 'castle', at: loop.line[50]!, atM: 1, offM: 1, asked: true, openingHours: null, wikidata: null } as const; // prettier-ignore
    const about = { 'node/1': { text: 'A keep.', source: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/K?a=1&b=2' } } as const; // prettier-ignore
    const full = toGpx({ ...ride, about }, { ...loop, stops: [stop] }, now);
    expect(full).toContain('<gpx version="1.1" creator="Lanewise" xmlns="http://www.topografix.com/GPX/1/1"');
    expect(childrenOf(full, 'gpx')).toEqual(['metadata', 'wpt', 'trk']);
    expect(childrenOf(full, 'metadata')).toEqual(['name', 'desc', 'copyright', 'time']);
    expect(childrenOf(full, 'copyright')).toEqual(['year', 'license']);
    expect(childrenOf(full, 'wpt')).toEqual(['name', 'desc', 'link', 'type']);
    expect(childrenOf(full, 'trk')).toEqual(['name', 'type', 'trkseg']);
    expect(full).toContain('a=1&#38;b=2');
  });

  it('carries its credit and licence', () => {
    expect(gpx).toMatch(/<copyright author="[^"]*OpenStreetMap[^"]*">.*by-sa\/4\.0/);
  });

  it('can’t be broken by a name', () => {
    const odd = { ...ride, place: { ...ride.place, name: '</name><script>"\u0000 & Söhne' } };
    const text = toGpx(odd, loop, now);
    elements(text);
    expect(text).not.toContain('<script>');
    expect(text).not.toContain('\u0000');
    expect(gpxFileName(odd, loop)).toBe('lanewise-name-script-sohne-43km.gpx');
  });

  it('leaves out heights that aren’t known', () => {
    const flat = toGpx(ride, { ...loop, heights: loop.heights.map(() => null) }, now);
    expect(flat).not.toContain('<ele>');
  });
});

/** A browser's storage, with a limit like the real one. */
function fakeStorage(room = Infinity) {
  const kept = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return kept.size;
    },
    key: (i) => [...kept.keys()][i] ?? null,
    getItem: (key) => kept.get(key) ?? null,
    setItem(key, value) {
      const used = [...kept].reduce((sum, [k, v]) => sum + (k === key ? 0 : v.length), 0);
      if (used + value.length > room) throw new DOMException('full', 'QuotaExceededError');
      kept.set(key, value);
    },
    removeItem: (key) => void kept.delete(key),
    clear: () => kept.clear(),
  };
  return { storage, kept };
}

describe('saved rides', () => {
  const saved = (id: string, day = 1) =>
    toSavedRide(ride, 'B', { id, now: new Date(Date.UTC(2026, 11, day)), name: gpxName(ride, ride.loops[1]!), trail: ['40 km', 'shorter'], note: 'Quiet.' }); // prettier-ignore

  it('hold only the loop that was saved, and still fit the screen', () => {
    const one = saved('a');
    expect(one.ride.loops.map((l) => l.letter)).toEqual(['B']);
    expect(Object.keys(one.ride.about).every((id) => one.ride.loops[0]!.stops.some((s) => s.id === id))).toBe(true); // prettier-ignore
    expect(JSON.stringify(one).length).toBeLessThan(60_000);
  });

  it('can be listed newest first, renamed and deleted', async () => {
    const rides = savedInBrowser(() => fake.storage);
    const fake = fakeStorage();
    await rides.save(saved('a', 1));
    await rides.save(saved('b', 2));
    await rides.rename('a', 'Sunday');
    expect((await rides.list()).map((r) => [r.id, r.name])).toEqual([['b', 'Bath loop, 40 km'], ['a', 'Sunday']]); // prettier-ignore
    await rides.remove('b');
    expect((await rides.list()).map((r) => r.id)).toEqual(['a']);
  });

  it('say so when the browser is full, and keep what was there', async () => {
    const fake = fakeStorage(JSON.stringify(saved('a')).length + 100);
    const rides = savedInBrowser(() => fake.storage);
    await rides.save(saved('a'));
    await expect(rides.save(saved('b'))).rejects.toBeInstanceOf(StorageFull);
    expect(await rides.list()).toHaveLength(1);
  });

  it('skip damaged entries and other sites’ data', async () => {
    const fake = fakeStorage();
    const rides = savedInBrowser(() => fake.storage);
    await rides.save(saved('a'));
    fake.kept.set('lanewise.ride.v1.bad', '{"id":');
    fake.kept.set('lanewise.ride.v1.odd', JSON.stringify({ ...saved('odd'), ride: { loops: [] } }));
    fake.kept.set('other', 'x');
    expect((await rides.list()).map((r) => r.id)).toEqual(['a']);
  });

  it('reject when the browser forbids storage', async () => {
    const rides = savedInBrowser(() => {
      throw new DOMException('no', 'SecurityError');
    });
    await expect(rides.list()).rejects.toThrow();
    await expect(rides.save(saved('a'))).rejects.toBeInstanceOf(StorageFull);
  });
});

describe('the ride on screen', () => {
  const current = {
    ride,
    explanation: null,
    trail: ['40 km from Bath'],
    selected: 'B',
    saved: null,
  } as const;
  const keep = (text: string | null) => {
    let held = text;
    const storage = { getItem: () => held, setItem: (_: string, v: string) => (held = v), removeItem: () => (held = null) }; // prettier-ignore
    return () => storage as unknown as Storage;
  };

  it('comes back after a reload, until an example takes its place', () => {
    const storage = keep(null);
    expect(readCurrent(storage)).toBeNull();
    keepCurrent({ ...current, trail: [...current.trail] }, storage);
    expect(readCurrent(storage)).toEqual(current);
    keepCurrent(null, storage);
    expect(readCurrent(storage)).toBeNull();
  });

  it('is left behind if it is damaged, and never gets in the way', () => {
    const oneBad = { ...current, ride: { ...ride, loops: [loop, { ...loop, line: null }] } };
    for (const text of ['{', '{}', '[]', '{"ride":{}}', JSON.stringify(oneBad)])
      expect(readCurrent(keep(text))).toBeNull();
    const forbidden = () => {
      throw new Error('SecurityError');
    };
    expect(readCurrent(forbidden)).toBeNull();
    expect(() => keepCurrent({ ...current, trail: [] }, forbidden)).not.toThrow();
  });
});
