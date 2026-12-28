import { distanceM, makeProjection } from '../geo/geometry';
import type { LonLat, XY } from '../geo/geometry';
import type { RoutePoint } from '../routing/types';

/**
 * A narrow detour: the ride goes out, turns, and comes back close to where it left, on
 * neighbouring roads. Nothing is ridden twice, but it feels like a pointless out-and-back.
 */
export interface Finger {
  fromM: number;
  toM: number;
  /** Straight-line distance between the two ends. */
  gapM: number;
  /** Roughly how much shorter the ride would be without it. */
  wasteM: number;
}

const STEP_M = 100;
const MIN_LENGTH_M = 1_200;
/**
 * The ends are close together compared with the distance ridden between them. At 0.2 the two
 * sides are within about 25 degrees of each other; anything wider is just a pointed corner,
 * often with a village at the tip, and pleasant enough to ride.
 */
const MAX_GAP_SHARE = 0.2;
/** Its tip is far from the line joining the ends. Mountain hairpins fail this, so they're kept. */
const MIN_REACH_SHARE = 0.35;

const lonLat = (p: RoutePoint): LonLat => [p.lon, p.lat];

export function findFingers(points: RoutePoint[]): Finger[] {
  const { xy, totalM } = resample(points);
  const maxSteps = Math.floor((totalM * 0.35) / STEP_M);
  const found: (Finger & { from: number; to: number })[] = [];
  for (let i = 0; i < xy.length; i++) {
    for (let j = i + MIN_LENGTH_M / STEP_M; j <= Math.min(xy.length - 1, i + maxSteps); j++) {
      const a = xy[i]!;
      const b = xy[j]!;
      const ridden = (j - i) * STEP_M;
      const gapM = Math.hypot(a.x - b.x, a.y - b.y);
      if (gapM > ridden * MAX_GAP_SHARE) continue;
      const wasteM = ridden - gapM * 1.3;
      found.push({ from: i, to: j, fromM: i * STEP_M, toM: j * STEP_M, gapM, wasteM });
    }
  }
  found.sort((a, b) => b.wasteM - a.wasteM);

  const kept: typeof found = [];
  for (const finger of found) {
    if (kept.some((k) => finger.from < k.to && finger.to > k.from)) continue;
    if (reach(xy, finger.from, finger.to) < (finger.toM - finger.fromM) * MIN_REACH_SHARE) continue;
    kept.push(finger);
  }
  return kept
    .sort((a, b) => a.from - b.from)
    .map(({ fromM, toM, gapM, wasteM }) => ({ fromM, toM, gapM, wasteM }));
}

/** Furthest the ride gets from the midpoint of the two ends. */
function reach(xy: XY[], from: number, to: number): number {
  const a = xy[from]!;
  const b = xy[to]!;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  let furthest = 0;
  for (let k = from; k <= to; k++) {
    furthest = Math.max(furthest, Math.hypot(xy[k]!.x - mid.x, xy[k]!.y - mid.y));
  }
  return furthest;
}

function resample(points: RoutePoint[]): { xy: XY[]; totalM: number } {
  const project = makeProjection(lonLat(points[0]!));
  const xy: XY[] = [project(lonLat(points[0]!))];
  let along = 0;
  for (let i = 1; i < points.length; i++) {
    const a = project(lonLat(points[i - 1]!));
    const b = project(lonLat(points[i]!));
    const length = distanceM(lonLat(points[i - 1]!), lonLat(points[i]!));
    while (length > 0 && xy.length * STEP_M <= along + length) {
      const t = (xy.length * STEP_M - along) / length;
      xy.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
    along += length;
  }
  return { xy, totalM: along };
}
