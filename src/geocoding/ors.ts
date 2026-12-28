import { z } from 'zod';
import type { FetchLike } from '../routing/types';
import type { Geocoder } from './types';

const Answer = z.object({
  features: z.array(
    z.object({
      geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]).rest(z.number()) }),
      properties: z.object({ name: z.string(), label: z.string() }),
    }),
  ),
});

/** Areas and towns only. Without this, "Bath" can also find a bathroom shop. */
const LAYERS = 'locality,localadmin,borough,neighbourhood,county,region,macroregion';

/** openrouteservice's place search. It has its own address and its own daily quota. */
export function createOrsGeocoder(options: {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchLike;
}): Geocoder {
  const baseUrl = options.baseUrl ?? 'https://api.heigit.org/pelias/v1';
  const doFetch: FetchLike = options.fetch ?? fetch;
  return {
    attribution:
      'Place search © openrouteservice, OpenStreetMap contributors, OpenAddresses, GeoNames, Who’s On First',
    async search(name) {
      const query = new URLSearchParams({ text: name, size: '10', layers: LAYERS });
      const response = await doFetch(`${baseUrl}/search?${query}`, {
        headers: { Authorization: options.apiKey },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Place search answered ${response.status}`);
      return Answer.parse(await response.json()).features.map(({ geometry, properties }) => ({
        name: properties.name,
        label: properties.label,
        at: [geometry.coordinates[0], geometry.coordinates[1]],
      }));
    },
  };
}
