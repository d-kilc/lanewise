import { distanceM } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import { distancesAlong } from '../loops/metrics';
import type { Rejection } from '../loops/score';
import { sameRoad } from '../roads/names';
import { BLOCK_RADIUS_M } from '../roads/overpass';
import type { RoadIndex } from '../roads/types';
import type { AvoidArea, Route } from '../routing/types';
import type { Avoided } from './change';
import { spotsWhere } from './from';

/** More blocks than this make the routing service slow. */
const MOST_BLOCKS = 60;
/** The start and the stops have to stay reachable, even if they are on the road. */
const KEEP_CLEAR_M = 150;
/** A castle on the road can't be reached without riding this much of it. */
const ON_THE_ROAD_M = 500;
/** Shorter uses are crossings and junctions. */
const STILL_USED_M = 250;

/** The roads to keep off, blocked where the current loop uses them and all along where they are known. */
export function blocks(avoiding: Avoided[], roads: RoadIndex | null, clear: LonLat[]): AvoidArea[] {
  const spots: LonLat[] = [];
  const add = (at: LonLat) => {
    if (clear.some((c) => distanceM(c, at) < KEEP_CLEAR_M)) return;
    if (spots.every((s) => distanceM(s, at) > 60)) spots.push(at);
  };
  // What the rider saw on their loop matters most, then the rest of each road, shared out fairly.
  avoiding.forEach((a) => a.spots.forEach(add));
  const along = avoiding.map((a) => roads?.named(a.name) ?? []);
  for (let i = 0; i < MOST_BLOCKS; i++) {
    for (const list of along) {
      const at = list[i];
      if (at) add(at);
    }
  }
  return spots.slice(0, MOST_BLOCKS).map((at) => ({ at, radiusM: BLOCK_RADIUS_M }));
}

/** How far a route follows a road, leaving out what it needs to reach the start or a stop on it. */
export function metresOn(route: Route, name: string, clear: LonLat[] = []): number {
  const along = distancesAlong(route.points);
  return route.edges.reduce((sum, edge, i) => {
    if (!edge.name || !sameRoad(edge.name, name)) return sum;
    const at: LonLat = [route.points[i]!.lon, route.points[i]!.lat];
    return clear.some((c) => distanceM(c, at) < ON_THE_ROAD_M) ? sum : sum + along[i + 1]! - along[i]!;
  }, 0);
}

export function stillUses(
  route: Route,
  avoiding: Avoided[],
  clear: LonLat[],
): { rejections: Rejection[]; spots: AvoidArea[] } {
  const used = avoiding
    .map((a) => ({ ...a, metres: metresOn(route, a.name, clear) }))
    .filter((a) => a.metres > STILL_USED_M);
  const line = route.points.map((p): LonLat => [p.lon, p.lat]);
  return {
    rejections: used.map((a) => ({
      reason: `still uses ${a.name} for ${(a.metres / 1_000).toFixed(1)} km`,
      near: true,
      traffic: false,
    })),
    spots: used
      .flatMap(
        (a) =>
        spotsWhere(line, route.edges.map((e, i): [number, string | null] => [i + 1, e.name]), (n) => n !== null && sameRoad(n, a.name)), // prettier-ignore
      )
      .filter((at) => clear.every((c) => distanceM(c, at) >= KEEP_CLEAR_M))
      .slice(0, 20)
      .map((at) => ({ at, radiusM: BLOCK_RADIUS_M })),
  };
}
