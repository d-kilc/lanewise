import type { LonLat } from '../geo/geometry';
import type { Route } from '../routing/types';

/** The bigger roads in an area, used to fill in what a routing engine can't say about its route. */
export interface RoadIndex {
  /** The same route, with vague road types replaced by real ones. */
  refine(route: Route): Route;
  /** Spots along a road with this name or number, nearest first. Empty if there is none. */
  named(name: string): LonLat[];
}

export interface RoadSource {
  readonly attribution: string;
  /** Bigger roads within `reachM` of a point. Rejects if the source is down. */
  around(centre: LonLat, reachM: number): Promise<RoadIndex>;
}
