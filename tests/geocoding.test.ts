import { describe, expect, it, vi } from 'vitest';
import { createTownCentres } from '../src/geocoding/centre';
import { createOrsGeocoder } from '../src/geocoding/ors';
import { resolvePlace } from '../src/geocoding/resolve';
import type { PlaceMatch } from '../src/geocoding/types';

/** Real answers from openrouteservice's place search, recorded on 27 December 2026. */
const place = (label: string, lon: number, lat: number, name = label.split(',')[0]!): PlaceMatch => ({ name, label, at: [lon, lat] }); // prettier-ignore
const BATH = [
  place('Bath, England, United Kingdom', -2.37, 51.38),
  place('Bath, ME, USA', -69.83, 43.94),
  place('Bath, NY, USA', -77.32, 42.34),
  place('Bath Township, OH, USA', -81.64, 41.18),
  place('Bath, MI, USA', -84.39, 42.81),
];
const KYOTO = [
  place('Kyoto-shi, KY, Japan', 135.74, 34.99),
  place('Kyoto Prefecture, Japan', 135.58, 35.17),
  place('Kyoto, KY, Japan', 135.73, 35.11),
  place('Yawata, KY, Japan', 135.71, 34.86),
];
const NOT_THE_LAKES = [
  place('The Valley, Anguilla', -63.06, 18.24),
  place('South Lakeland District, England, United Kingdom', -2.79, 54.27),
  place('Theni, TN, India', 77.43, 9.89),
];

describe('deciding which place was meant', () => {
  it('asks when several places share the name, offering only exact ones', () => {
    const result = resolvePlace('Bath', BATH);
    expect(result).toMatchObject({ kind: 'choose', why: 'several' });
    expect((result as { options: PlaceMatch[] }).options.map((o) => o.label)).toEqual([
      'Bath, England, United Kingdom',
      'Bath, ME, USA',
      'Bath, NY, USA',
      'Bath, MI, USA',
    ]);
  });

  it('takes the one the map is already showing', () => {
    expect(resolvePlace('bath', BATH, [-70.2, 43.7])).toMatchObject({ kind: 'found', place: { label: 'Bath, ME, USA' } }); // prettier-ignore
    expect(resolvePlace('bath', BATH, [10, 50])).toMatchObject({ kind: 'choose' });
  });

  it('does not ask when the answer is clear', () => {
    expect(resolvePlace('Bath, England', BATH.slice(0, 1))).toMatchObject({ kind: 'found' });
    // The same city, listed three ways. The first is the best starting point.
    expect(resolvePlace('Kyoto', KYOTO)).toMatchObject({
      kind: 'found',
      place: { label: 'Kyoto-shi, KY, Japan' },
    });
  });

  it('never trusts a confident answer that does not contain the name', () => {
    expect(resolvePlace('the Lake District', NOT_THE_LAKES)).toMatchObject({ kind: 'choose', why: 'unsure' });
  });

  it('ignores accents and capitals', () => {
    expect(resolvePlace('munchen', [place('München, BY, Germany', 11.5, 48.1)])).toMatchObject({
      kind: 'found',
    });
  });

  it('says when there is nothing', () => {
    expect(resolvePlace('zzxqv', [])).toEqual({ kind: 'not-found' });
  });
});

describe('openrouteservice place search', () => {
  it('asks for towns and areas, with the key in a header and not in the address', async () => {
    const fetch = vi.fn(
      async (_url: string, _init?: RequestInit) =>
      Response.json({ features: [{ geometry: { coordinates: [-2.37, 51.38] }, properties: { name: 'Bath', label: 'Bath, England, United Kingdom', confidence: 1 } }] }), // prettier-ignore
    );
    const found = await createOrsGeocoder({ apiKey: 'test-key', fetch }).search('Bath & Wells');
    expect(found).toEqual([BATH[0]]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(new URL(url).searchParams.get('text')).toBe('Bath & Wells');
    expect(url).not.toContain('test-key');
    expect(init?.headers).toMatchObject({ Authorization: 'test-key' });
  });

  it('fails clearly instead of reporting no matches', async () => {
    const down = createOrsGeocoder({ apiKey: 'k', fetch: async () => new Response('', { status: 503 }) });
    await expect(down.search('Bath')).rejects.toThrow(/503/);
  });
});

describe('town centres', () => {
  const answer = (body: unknown) => {
    const sent: string[] = [];
    const centres = createTownCentres({
      fetch: (_url, init) => {
        sent.push((init?.body as URLSearchParams).get('data')!);
        return Promise.resolve(Response.json(body));
      },
    });
    return { centres, sent };
  };

  it('are the nearest one with that name', async () => {
    const elements = [
      { lat: 48.2, lon: 7.9 },
      { lat: 47.996, lon: 7.8494 },
    ];
    expect(await answer({ elements }).centres.find(['Freiburg'], [7.86, 47.99])).toEqual([7.8494, 47.996]);
    expect(await answer({ elements: [] }).centres.find(['Nowhere'], [0, 0])).toBeNull();
  });

  it('can’t have their query changed by a visitor’s words', async () => {
    const { centres, sent } = answer({ elements: [] });
    await centres.find(['Bath"];node(1);out;\\'], [0, 0]);
    expect(sent[0]).toContain(String.raw`["name"="Bath\"];node(1);out;\\"]`);
  });

  it('aren’t trusted when only part of the answer came back', async () => {
    const { centres } = answer({ elements: [], remark: 'runtime error: Query timed out' });
    await expect(centres.find(['Bath'], [0, 0])).rejects.toThrow('gave up');
  });
});
