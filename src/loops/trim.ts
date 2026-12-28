import { distanceM } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import type { Route, RoutePoint } from '../routing/types';

export interface Trim {
  /** Where the detour left the loop, in metres along the trimmed route. */
  atM: number;
  removedM: number;
}

export interface TrimResult {
  route: Route;
  trims: Trim[];
}

export interface TrimOptions {
  /** Points the ride must keep visiting, such as a requested café. */
  keep?: LonLat[];
  /** If more than this share would go, there was no real loop, so leave the route as it is. */
  maxShare?: number;
}

const key = (p: RoutePoint): string => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`;
const lonLat = (p: RoutePoint): LonLat => [p.lon, p.lat];

/**
 * Cuts out-and-back detours from a loop.
 *
 * Loops are steered through points in open country, and the nearest road is often a dead end,
 * so the engine rides in, turns round and rides out. Both passes meet at one junction, so
 * everything in between can be dropped and what remains is still a continuous, real route.
 * No extra routing call is needed.
 *
 * A detour also counts when it has a small loop at its far end, as long as most of it is
 * ridden twice.
 */
export function trimDetours(input: Route, options: TrimOptions = {}): TrimResult {
  const maxShare = options.maxShare ?? 0.6;
  let route = input;
  let totalM: number | null = null;
  let removedM = 0;
  const trims: Trim[] = [];
  for (let round = 0; round < 40; round++) {
    const { cut, lengthM } = findLargestDetour(route, options.keep ?? []);
    totalM ??= lengthM;
    if (!cut) break;
    removedM += cut.lengthM;
    if (removedM > totalM * maxShare) return { route: input, trims: [] };
    trims.push({ atM: cut.atM, removedM: cut.lengthM });
    route = {
      points: [...route.points.slice(0, cut.from + 1), ...route.points.slice(cut.to + 1)],
      edges: [...route.edges.slice(0, cut.from), ...route.edges.slice(cut.to)],
    };
  }
  return { route, trims };
}

/** A castle can stand this far back from the nearest road. */
export const REACHED_M = 300;

interface Cut {
  /** The same junction, on the way out and on the way back. */
  from: number;
  to: number;
  atM: number;
  lengthM: number;
}

function findLargestDetour(route: Route, keep: LonLat[]): { cut: Cut | null; lengthM: number } {
  const { points } = route;
  const keys = points.map(key);
  const along: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    along.push(along[i - 1]! + distanceM(lonLat(points[i - 1]!), lonLat(points[i]!)));
  }
  const total = along.at(-1)!;

  // Every pair of edges that cover the same ground in opposite directions.
  const outward = new Map<string, number[]>();
  const pairs: { a: number; b: number; lengthM: number }[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    if (keys[i] === keys[i + 1]) continue;
    for (const a of outward.get(`${keys[i + 1]}|${keys[i]}`) ?? []) {
      pairs.push({ a, b: i, lengthM: along[i + 1]! - along[i]! });
    }
    const id = `${keys[i]}|${keys[i + 1]}`;
    const list = outward.get(id);
    if (list) list.push(i);
    else outward.set(id, [i]);
  }

  let best: Cut | null = null;
  for (const outer of pairs) {
    const lengthM = along[outer.b + 1]! - along[outer.a]!;
    if (best && lengthM <= best.lengthM) continue;
    let twice = 0;
    for (const inner of pairs) {
      if (inner.a >= outer.a && inner.b <= outer.b) twice += 2 * inner.lengthM;
    }
    if (twice / lengthM < 0.6) continue;
    const visitsKept = keep.some((k) => {
      const nearest = (from: number, to: number) =>
        Math.min(...points.slice(from, to + 1).map((p) => distanceM(lonLat(p), k)));
      const inside = nearest(outer.a, outer.b + 1);
      const outside = Math.min(nearest(0, outer.a), nearest(outer.b + 1, points.length - 1));
      // Fine to cut only if the rest of the ride gets just as close to the stop.
      return inside <= REACHED_M && outside > inside + 20;
    });
    if (visitsKept) continue;
    best = { from: outer.a, to: outer.b + 1, atM: along[outer.a]!, lengthM };
  }
  return { cut: best, lengthM: total };
}
