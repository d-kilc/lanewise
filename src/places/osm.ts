import { z } from 'zod';
import type { LonLat } from '../geo/geometry';
import { askOverpass, boxAround, quoted } from '../overpass';
import type { OverpassOptions } from '../overpass';
import type { Place, PlaceFinder, StopKind } from './types';

const Elements = z.object({
  elements: z.array(
    z.object({
      type: z.enum(['node', 'way', 'relation']),
      id: z.number(),
      lat: z.number().optional(),
      lon: z.number().optional(),
      center: z.object({ lat: z.number(), lon: z.number() }).optional(),
      tags: z.record(z.string(), z.string()).default({}),
    }),
  ),
});
type Element = z.infer<typeof Elements>['elements'][number];

const HISTORIC = 'fort|ruins|archaeological_site|manor|city_gate|tower|abbey|monastery|church|aqueduct|bridge|mine|windmill'; // prettier-ignore

/** Always looked up, because they are worth pointing out on any ride. */
const SIGHTS = [
  'nwr["historic"="castle"]["name"]',
  'nwr["tourism"="viewpoint"]["name"]',
  // A Wikidata entry is what separates a landmark from a boundary stone.
  `nwr["historic"~"^(${HISTORIC})$"]["name"]["wikidata"]`,
];

/** Extra lookups for stops that were asked for. */
const ASKED: Partial<Record<StopKind, string>> = {
  cafe: 'nwr["amenity"="cafe"]["name"]',
  pub: 'nwr["amenity"="pub"]["name"]',
  viewpoint: 'nwr["tourism"="viewpoint"]',
  water: 'node["amenity"="drinking_water"]["drinking_water"!="no"]',
  toilets: 'nwr["amenity"="toilets"]',
};

/** Any of these can be asked for by name. Without the list, "Castle" would also find Castle Street. */
const NAMED_KEYS = ['place', 'amenity', 'tourism', 'historic', 'leisure', 'natural', 'man_made'];

export function createOsmPlaces(options: OverpassOptions = {}): PlaceFinder {
  return {
    attribution: '© OpenStreetMap contributors',
    async around(centre, reachM, wanted) {
      const box = `(${boxAround(centre, reachM)})`;
      const named = wanted.flatMap(({ name }) => (name ? [name] : []));
      const lookups = [
        ...SIGHTS,
        ...new Set(wanted.flatMap(({ kind }) => ASKED[kind] ?? [])),
        ...named.flatMap((name) => NAMED_KEYS.map((key) => `nwr["${key}"]["name"~${pattern(name)},i]`)),
      ];
      const query = `[out:json][timeout:15];(${lookups.map((l) => `${l}${box};`).join('')});out tags center qt;`;
      const { elements } = Elements.parse(await askOverpass(query, 25_000, options));
      return elements.flatMap((e) => toPlace(e) ?? []);
    },
  };
}

/** Matches a name anywhere in a longer one. Every special character is taken literally. */
const pattern = (name: string): string => quoted(name.trim().replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'));

function toPlace({ type, id, lat, lon, center, tags }: Element): Place | null {
  const at: LonLat | null =
    lat !== undefined && lon !== undefined ? [lon, lat] : center ? [center.lon, center.lat] : null;
  if (!at || ['private', 'no', 'customers'].includes(tags['access'] ?? '')) return null;
  return {
    id: `${type}/${id}`,
    name: (tags['name:en'] ?? tags['name'] ?? '').slice(0, 120) || null,
    kind: kindOf(tags),
    at,
    openingHours: tags['opening_hours']?.slice(0, 200) ?? null,
    wikidata: /^Q\d+$/.exec(tags['wikidata'] ?? '')?.[0] ?? null,
  };
}

function kindOf(tags: Record<string, string>): StopKind {
  const { amenity } = tags;
  if (amenity === 'cafe' || amenity === 'pub' || amenity === 'toilets') return amenity;
  if (amenity === 'drinking_water') return 'water';
  if (tags['historic'] === 'castle') return 'castle';
  if (tags['tourism'] === 'viewpoint') return 'viewpoint';
  if (tags['historic'] && !tags['place']) return 'historic';
  return 'place';
}
