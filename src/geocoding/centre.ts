import { z } from 'zod';
import { distanceM } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import type { FetchLike } from '../routing/types';

/**
 * Finds where a town's centre is. Place searches answer with the middle of the whole municipality,
 * which for Freiburg is a forest 6 km from the city. OpenStreetMap marks the centre itself.
 */
export interface TownCentres {
  /** The centre of the nearest town with one of these names, or null if none is marked. */
  find(names: string[], near: LonLat): Promise<LonLat | null>;
}

const REACH_M = 20_000;

const Answer = z.object({
  elements: z.array(z.object({ lat: z.number(), lon: z.number() })),
  remark: z.string().optional(),
});

export function createTownCentres(options: { baseUrl?: string; fetch?: FetchLike } = {}): TownCentres {
  const baseUrl = options.baseUrl ?? 'https://overpass-api.de/api/interpreter';
  const doFetch: FetchLike = options.fetch ?? fetch;
  return {
    async find(names, near) {
      const around = `(around:${REACH_M},${near[1].toFixed(4)},${near[0].toFixed(4)})`;
      const search = [...new Set(names)]
        .flatMap((name) => [`["name"=${quoted(name)}]`, `["name:en"=${quoted(name)}]`])
        .map((named) => `node["place"~"^(city|town|village)$"]${named}${around};`);
      const response = await doFetch(baseUrl, {
        method: 'POST',
        headers: { 'User-Agent': 'lanewise/0.1' },
        body: new URLSearchParams({ data: `[out:json][timeout:5];(${search.join('')});out skel;` }),
        signal: AbortSignal.timeout(6_000),
      });
      if (!response.ok) throw new Error(`Overpass answered ${response.status}`);
      const { elements, remark } = Answer.parse(await response.json());
      if (remark) throw new Error(`Overpass gave up: ${remark.slice(0, 120)}`);
      const found = elements
        .map((e): LonLat => [e.lon, e.lat])
        .sort((a, b) => distanceM(near, a) - distanceM(near, b));
      return found[0] ?? null;
    },
  };
}

/** Names come from visitors, so they must not be able to end the text and add to the query. */
const quoted = (name: string): string =>
  `"${name
    .replace(/\p{Cc}/gu, ' ')
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')}"`;
