import type { LonLat } from '../geo/geometry';
import type { StopKind } from '../plan/plan';

export type { StopKind };

/** A real place from map data. Everything shown about it must come from here or from `About`. */
export interface Place {
  /** OpenStreetMap id, such as "node/123", so the source can always be opened. */
  id: string;
  /** Null for the many viewpoints and taps that have none. */
  name: string | null;
  kind: StopKind;
  at: LonLat;
  /** As written in OpenStreetMap, or null. Never a claim that somewhere is open. */
  openingHours: string | null;
  /** Such as "Q5435410". */
  wikidata: string | null;
}

/** A place to look for, and a name if one was given. */
export interface PlaceQuery {
  kind: StopKind;
  name: string | null;
}

export interface PlaceFinder {
  readonly attribution: string;
  /**
   * Places of the kinds asked for within about `reachM` of a point, and always the castles, historic
   * sites and named viewpoints there. Rejects if the source is down.
   */
  around(centre: LonLat, reachM: number, wanted: PlaceQuery[]): Promise<Place[]>;
}

/** A short text about a place, with its source. */
export interface About {
  text: string;
  source: 'Wikidata' | 'Wikipedia';
  url: string;
}

export interface PlaceGuide {
  /** One short line for each Wikidata id that has one, and its English Wikipedia article. */
  brief(ids: string[]): Promise<Map<string, { brief: About | null; article: string | null }>>;
  /** The opening of an article. */
  article(title: string): Promise<About | null>;
}
