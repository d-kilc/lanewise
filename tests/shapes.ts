import { destination } from '../src/geo/geometry';
import type { LonLat } from '../src/geo/geometry';
import type { Route, RouteEdge } from '../src/routing/types';

export const START: LonLat = [-2.3571, 51.3777];

export const LANE: RouteEdge = {
  road: 'lane',
  surface: 'paved',
  separatedTrack: false,
  paintedLane: false,
  rideable: true,
  traffic: null,
  name: null,
};

/** Walks a path made of [bearing, metres] legs, adding a vertex about every 50 m. */
export function walk(legs: [bearing: number, metres: number][], start: LonLat = START): LonLat[] {
  const out: LonLat[] = [start];
  for (const [bearing, metres] of legs) {
    const from = out.at(-1)!;
    const n = Math.max(1, Math.round(metres / 50));
    for (let k = 1; k <= n; k++) out.push(destination(from, bearing, (metres * k) / n));
  }
  return out;
}

export function toRoute(path: LonLat[], edge: RouteEdge = LANE): Route {
  return {
    points: path.map(([lon, lat]) => ({ lon, lat, ele: 50 })),
    edges: path.slice(1).map(() => ({ ...edge })),
  };
}

/** A 10 km square loop, clockwise from its south-west corner. */
export const SQUARE = walk([[0, 2500], [90, 2500], [180, 2500], [270, 2500]]); // prettier-ignore

/** The same square, with `detour` inserted halfway up its first side. */
export function squareWith(detour: (junction: LonLat) => LonLat[]): LonLat[] {
  const at = 25; // 1250 m along the first side
  return [...SQUARE.slice(0, at + 1), ...detour(SQUARE[at]!).slice(1), ...SQUARE.slice(at + 1)];
}

export const thereAndBack = (path: LonLat[]): LonLat[] => [...path, ...path.slice(0, -1).reverse()];
