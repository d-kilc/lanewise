import { distanceM, headingDifference, headingXY, makeProjection } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import type { Route, RouteEdge, RoutePoint } from '../routing/types';
import { findFingers } from './fingers';
import type { Finger } from './fingers';
import { findRepeats } from './overlap';
import type { RepeatedSection } from './overlap';

/** How comfortable a stretch is likely to be. An estimate from road type, never measured traffic. */
export type Calm = 'quiet' | 'moderate' | 'busy' | 'unknown';

export function calmOf(edge: RouteEdge): Calm {
  if (edge.separatedTrack) return 'quiet';
  switch (edge.road) {
    case 'motorway':
    case 'main':
      return 'busy';
    case 'secondary':
      return edge.paintedLane || (edge.traffic !== null && edge.traffic <= 2) ? 'moderate' : 'busy';
    case 'tertiary':
      if (edge.traffic !== null && edge.traffic >= 5) return edge.paintedLane ? 'moderate' : 'busy';
      return edge.traffic !== null && edge.traffic <= 2 ? 'quiet' : 'moderate';
    case 'road': // openrouteservice: could be a B-road or a farm lane
    case 'unknown':
      return 'unknown';
    default:
      return 'quiet';
  }
}

export interface Stretch {
  fromM: number;
  toM: number;
}

export interface LoopMetrics {
  distanceM: number;
  ascentM: number;
  /** Second passes over ground already covered. */
  repeats: RepeatedSection[];
  repeatedM: number;
  fingers: Finger[];
  calmM: Record<Calm, number>;
  /** Trunk and primary roads without their own cycle track. */
  mainRoadM: number;
  busyStretches: Stretch[];
  longestBusyM: number;
  surfaceM: Record<RouteEdge['surface'], number>;
  /** Unpaved, or no surface recorded on a track or path, which usually means unpaved. */
  likelyUnpavedM: number;
  unpavedStretches: Stretch[];
  /** Stretches where bikes must be walked or aren't allowed. */
  walks: Stretch[];
  /** Total walking away from the start. */
  walkM: number;
  /** Walking within a kilometre of the start, which is normal in a town centre. */
  walkNearStartM: number;
  ferryM: number;
  steepest: { percent: number; atM: number } | null;
  turnsPerKm: number;
  /** 1 is a perfect circle; near 0 is a loop squashed into an out-and-back. */
  roundness: number;
}

const START_ZONE_M = 1_000;

const lonLat = (p: RoutePoint): LonLat => [p.lon, p.lat];

export function measure(route: Route): LoopMetrics {
  const along = distancesAlong(route.points);
  const lengthOf = (i: number) => along[i + 1]! - along[i]!;
  const distance = along.at(-1)!;

  const calmM: LoopMetrics['calmM'] = { quiet: 0, moderate: 0, busy: 0, unknown: 0 };
  const surfaceM: LoopMetrics['surfaceM'] = { paved: 0, unpaved: 0, unknown: 0 };
  let mainRoadM = 0;
  let likelyUnpavedM = 0;
  let ferryM = 0;
  const busy: Stretch[] = [];
  const loose: Stretch[] = [];
  const walks: Stretch[] = [];
  route.edges.forEach((edge, i) => {
    const length = lengthOf(i);
    const calm = calmOf(edge);
    calmM[calm] += length;
    surfaceM[edge.surface] += length;
    if (calm === 'busy' && (edge.road === 'main' || edge.road === 'motorway')) mainRoadM += length;
    if (
      edge.surface === 'unpaved' ||
      (edge.surface === 'unknown' && (edge.road === 'track' || edge.road === 'path'))
    ) {
      likelyUnpavedM += length;
      extend(loose, along[i]!, along[i + 1]!, 50);
    }
    if (!edge.rideable) extend(walks, along[i]!, along[i + 1]!, 50);
    if (edge.road === 'ferry') ferryM += length;
    if (calm === 'busy') extend(busy, along[i]!, along[i + 1]!, 100);
  });

  const repeats = findRepeats(route.points);
  const nearStart = (s: Stretch) => s.fromM < START_ZONE_M || s.toM > distance - START_ZONE_M;
  const total = (list: Stretch[]) => list.reduce((sum, s) => sum + (s.toM - s.fromM), 0);
  return {
    distanceM: distance,
    ascentM: ascent(route.points),
    repeats,
    repeatedM: repeats.reduce((sum, r) => sum + (r.toM - r.fromM), 0),
    fingers: findFingers(route.points),
    calmM,
    mainRoadM,
    busyStretches: busy,
    longestBusyM: Math.max(0, ...busy.map((b) => b.toM - b.fromM)),
    surfaceM,
    likelyUnpavedM,
    unpavedStretches: loose,
    walks,
    walkM: total(walks.filter((w) => !nearStart(w))),
    walkNearStartM: total(walks.filter(nearStart)),
    ferryM,
    steepest: steepestClimb(route.points, along),
    turnsPerKm: countTurns(route.points, along) / (distance / 1000),
    roundness: roundness(route.points, distance),
  };
}

/** Adds a stretch, joining it to the last one if only a short gap, such as a junction, splits them. */
function extend(list: Stretch[], fromM: number, toM: number, joinM: number): void {
  const last = list.at(-1);
  if (last && fromM - last.toM < joinM) last.toM = toM;
  else list.push({ fromM, toM });
}

export function distancesAlong(points: RoutePoint[]): number[] {
  const along = [0];
  for (let i = 1; i < points.length; i++) {
    along.push(along[i - 1]! + distanceM(lonLat(points[i - 1]!), lonLat(points[i]!)));
  }
  return along;
}

/**
 * Total climbing. Elevation data wobbles by a few metres, and adding up every wobble greatly
 * overstates a flat ride, so a rise only counts once it exceeds `threshold`.
 */
export function ascent(points: RoutePoint[], threshold = 5): number {
  let total = 0;
  let low: number | null = null;
  let high: number | null = null;
  for (const { ele } of points) {
    if (ele === null) continue;
    if (low === null || high === null) {
      low = high = ele;
    } else if (ele > high) {
      high = ele;
    } else if (high - ele >= threshold) {
      if (high - low >= threshold) total += high - low;
      low = high = ele;
    } else if (ele < low && high - low < threshold) {
      low = high = ele;
    }
  }
  if (low !== null && high !== null && high - low >= threshold) total += high - low;
  return total;
}

/** Steepest sustained climb, averaged over 300 m so a single bad elevation reading can't dominate. */
function steepestClimb(points: RoutePoint[], along: number[]): LoopMetrics['steepest'] {
  const window = 300;
  let best: { percent: number; atM: number } | null = null;
  let j = 0;
  for (let i = 0; i < points.length; i++) {
    while (j < points.length && along[j]! - along[i]! < window) j++;
    if (j >= points.length) break;
    const a = points[i]!.ele;
    const b = points[j]!.ele;
    if (a === null || b === null) continue;
    const percent = ((b - a) / (along[j]! - along[i]!)) * 100;
    if (!best || percent > best.percent) best = { percent, atM: along[i]! };
  }
  return best;
}

/** Real changes of direction, comparing the heading 25 m before and after each point. */
function countTurns(points: RoutePoint[], along: number[]): number {
  const project = makeProjection(lonLat(points[0]!));
  const xy = points.map((p) => project(lonLat(p)));
  let turns = 0;
  let lastTurnAt = -Infinity;
  let before = 0;
  let after = 0;
  for (let i = 1; i < xy.length - 1; i++) {
    while (before + 1 < i && along[i]! - along[before + 1]! >= 25) before++;
    while (after < xy.length - 1 && (after <= i || along[after]! - along[i]! < 25)) after++;
    const change = headingDifference(headingXY(xy[before]!, xy[i]!), headingXY(xy[i]!, xy[after]!));
    if (change > 55 && along[i]! - lastTurnAt > 40) {
      turns++;
      lastTurnAt = along[i]!;
    }
  }
  return turns;
}

function roundness(points: RoutePoint[], perimeter: number): number {
  const project = makeProjection(lonLat(points[0]!));
  const xy = points.map((p) => project(lonLat(p)));
  let twiceArea = 0;
  xy.forEach((p, i) => {
    const q = xy[(i + 1) % xy.length]!;
    twiceArea += p.x * q.y - q.x * p.y;
  });
  return perimeter === 0 ? 0 : (2 * Math.PI * Math.abs(twiceArea)) / perimeter ** 2;
}
