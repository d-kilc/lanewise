import { afterEach, describe, expect, it, vi } from 'vitest';
import { askOverpass, quoted } from '../src/overpass';
import { createWikimediaGuide, tidy } from '../src/places/guide';
import { createOsmPlaces } from '../src/places/osm';
import type { FetchLike } from '../src/routing/types';
import { userAgent } from '../src/user-agent';
import { START } from './shapes';

afterEach(() => vi.unstubAllEnvs());

const queryOf = (init: Parameters<FetchLike>[1]) => (init?.body as URLSearchParams).get('data')!;

describe('looking up places', () => {
  const answer = {
    elements: [
      { type: 'way', id: 7, center: { lat: 51.4, lon: -2.3 }, tags: { historic: 'castle', name: 'Keep', wikidata: 'Q7' } }, // prettier-ignore
      { type: 'node', id: 8, lat: 51.41, lon: -2.31, tags: { amenity: 'cafe', name: 'Kaffee', 'name:en': 'Coffee', opening_hours: 'Mo-Fr 08:00-17:00' } }, // prettier-ignore
      { type: 'node', id: 9, lat: 51.41, lon: -2.31, tags: { amenity: 'toilets', access: 'customers' } },
      { type: 'node', id: 10, tags: { amenity: 'cafe' } },
    ],
  };

  it('asks for the kinds wanted and always for sights, and leaves out private ones', async () => {
    let query = '';
    const places = createOsmPlaces({
      fetch: (_, init) => {
        query = queryOf(init);
        return Promise.resolve(Response.json(answer));
      },
    });
    const found = await places.around(START, 8_000, [{ kind: 'cafe', name: null }]);
    expect(query).toContain('"amenity"="cafe"');
    expect(query).toContain('"historic"="castle"');
    expect(query).not.toContain('"amenity"="pub"');
    expect(found).toEqual([
      { id: 'way/7', name: 'Keep', kind: 'castle', at: [-2.3, 51.4], openingHours: null, wikidata: 'Q7' },
      { id: 'node/8', name: 'Coffee', kind: 'cafe', at: [-2.31, 51.41], openingHours: 'Mo-Fr 08:00-17:00', wikidata: null }, // prettier-ignore
    ]);
  });

  it('can’t be made to run another query by a clever name', () => {
    expect(quoted('x"];node;out;//\n\\')).toBe('"x\\"];node;out;// \\\\"');
  });
});

describe('sharing the public map service', () => {
  it('tries once more when it is busy, and no more than that', async () => {
    const statuses = [429, 200];
    const fetch: FetchLike = vi.fn(() => Promise.resolve(Response.json({ elements: [] }, { status: statuses.shift() ?? 504 }))); // prettier-ignore
    await expect(askOverpass('q', 1_000, { fetch, retryAfterMs: 1 })).resolves.toEqual({ elements: [] });
    await expect(askOverpass('q', 1_000, { fetch, retryAfterMs: 1 })).rejects.toThrow('504');
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('gives up at once when there is no time for the pause a busy server asks for', async () => {
    const fetch: FetchLike = vi.fn(() => Promise.resolve(new Response('busy', { status: 504 })));
    await expect(askOverpass('q', 6_000, { fetch })).rejects.toThrow('504');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('never asks more than two things at once', async () => {
    let [now, most] = [0, 0];
    const fetch: FetchLike = async () => {
      most = Math.max(most, ++now);
      await new Promise((done) => setTimeout(done, 5));
      now--;
      return Response.json({ elements: [] });
    };
    await Promise.all(Array.from({ length: 7 }, () => askOverpass('q', 1_000, { fetch })));
    expect(most).toBe(2);
  });

  it('treats an answer that gave up halfway as a failure', async () => {
    const fetch: FetchLike = () => Promise.resolve(Response.json({ elements: [], remark: 'timed out' }));
    await expect(askOverpass('q', 1_000, { fetch })).rejects.toThrow('gave up');
  });

  it('says who is asking only if the owner filled that in', () => {
    vi.stubEnv('CONTACT', '');
    expect(userAgent()).toBe('bike-loop-planner/0.1');
    vi.stubEnv('CONTACT', 'https://example.org');
    expect(userAgent()).toBe('bike-loop-planner/0.1 (https://example.org)');
  });
});

describe('texts about places', () => {
  const guide = (body: unknown, status = 200) => createWikimediaGuide({ fetch: () => Promise.resolve(Response.json(body, { status })) }); // prettier-ignore

  it('takes one line from Wikidata and the right English article', async () => {
    const found = await guide({
      entities: {
        Q1: { descriptions: { en: { value: 'castle in Somerset' } }, sitelinks: { enwiki: { title: 'The Keep' } } }, // prettier-ignore
        Q2: { descriptions: [], sitelinks: [] },
      },
    }).brief(['Q1', 'Q2', 'not an id']);
    expect(found.get('Q1')).toEqual({
      brief: { text: 'castle in Somerset', source: 'Wikidata', url: 'https://www.wikidata.org/wiki/Q1' },
      article: 'The Keep',
    });
    expect(found.get('Q2')).toEqual({ brief: null, article: null });
  });

  it('ignores missing articles, lists of other pages and unsafe links', async () => {
    const page = (type: string, url = 'https://en.wikipedia.org/wiki/K') => ({ type, extract: 'A keep.', content_urls: { desktop: { page: url } } }); // prettier-ignore
    await expect(guide({}, 404).article('K')).resolves.toBeNull();
    await expect(guide(page('disambiguation')).article('K')).resolves.toBeNull();
    await expect(guide(page('standard')).article('K')).resolves.toMatchObject({ text: 'A keep.' });
    await expect(guide(page('standard', 'javascript:alert(1)')).article('K')).rejects.toThrow();
  });

  it('are cut at the end of a sentence', () => {
    const text = `${'The keep was built by J. Smith in 1370. '.repeat(3)}Then came a very long story.`;
    expect(tidy(text, 90)).toBe(`${'The keep was built by J. Smith in 1370. '.repeat(2)}`.trim());
    expect(tidy('word '.repeat(50), 42)).toMatch(/^(word ?)+…$/);
  });
});
