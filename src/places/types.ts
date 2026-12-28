import type { LonLat } from '../geo/geometry';
import type { RidePlan } from '../plan/plan';

export type StopKind = RidePlan['stops'][number]['kind'];

/** A real place from map data. Everything shown about it must come from here. */
export interface Stop {
  /** OpenStreetMap id, such as "node/123", so the source can always be opened. */
  id: string;
  name: string;
  kind: StopKind;
  at: LonLat;
  /** As written in OpenStreetMap, or null. Never a claim that somewhere is open. */
  openingHours: string | null;
  /** Such as "en:Bath Abbey", when the map links to an article. */
  wikipedia: string | null;
}

export interface PlaceFinder {
  readonly attribution: string;
  /** Places of the given kinds within `withinM` of a route. */
  along(route: LonLat[], kinds: StopKind[], withinM: number): Promise<Stop[]>;
}
