import { z } from 'zod';
import { distanceM } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import { askOverpass, quoted } from '../overpass';
import type { OverpassOptions } from '../overpass';

/**
 * Finds where a town's centre is. Place searches answer with the middle of the whole municipality,
 * which for Freiburg is a forest 6 km from the city. OpenStreetMap marks the centre itself.
 */
export interface TownCentres {
  /** The centre of the nearest town with one of these names, or null if none is marked. */
  find(names: string[], near: LonLat): Promise<LonLat | null>;
}

const REACH_M = 20_000;

const Nodes = z.object({ elements: z.array(z.object({ lat: z.number(), lon: z.number() })) });

export function createTownCentres(options: OverpassOptions = {}): TownCentres {
  return {
    async find(names, near) {
      const around = `(around:${REACH_M},${near[1].toFixed(4)},${near[0].toFixed(4)})`;
      const search = [...new Set(names)]
        .flatMap((name) => [`["name"=${quoted(name)}]`, `["name:en"=${quoted(name)}]`])
        .map((named) => `node["place"~"^(city|town|village)$"]${named}${around};`);
      const query = `[out:json][timeout:5];(${search.join('')});out skel;`;
      const found = Nodes.parse(await askOverpass(query, 6_000, options))
        .elements.map((e): LonLat => [e.lon, e.lat])
        .sort((a, b) => distanceM(near, a) - distanceM(near, b));
      return found[0] ?? null;
    },
  };
}
