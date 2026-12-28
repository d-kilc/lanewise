import { compass, distanceM } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import type { Candidate } from '../loops/generate';
import { calmOf, distancesAlong } from '../loops/metrics';
import type { Calm } from '../loops/metrics';
import type { RouteEdge, Surface } from '../routing/types';
import type { Place } from '../places/types';
import { ridingMinutes } from './length';
import type { Letter, PlannedLoop, Runs } from './result';
import { stopsOn } from './stops';

/** Shorter uses of a bigger road are mostly junctions and crossings. */
const WORTH_NAMING_M = 300;
const WORTH_WARNING_M = 200;

/** A candidate loop as the browser needs it: rounded, compressed and with its facts worked out. */
export function toPlannedLoop(
  candidate: Candidate,
  letter: Letter,
  speedKmh: number,
  places: Place[] = [],
): PlannedLoop {
  const { route, metrics: m, verdict } = candidate;
  const along = distancesAlong(route.points);
  const share = (metres: number) => (m.distanceM === 0 ? 0 : metres / m.distanceM);
  const shares = <K extends string>(metres: Record<K, number>) =>
    Object.fromEntries(Object.entries<number>(metres).map(([k, v]) => [k, round(share(v), 4)])) as Record<K, number>; // prettier-ignore

  const longest = m.busyStretches
    .filter((s) => s.toM - s.fromM >= WORTH_WARNING_M)
    .sort((a, b) => b.toM - b.fromM - (a.toM - a.fromM))[0];
  const line = route.points.map((p): LonLat => [round(p.lon, 5), round(p.lat, 5)]);
  return {
    letter,
    line,
    heights: route.points.map((p) => (p.ele === null ? null : round(p.ele, 1))),
    calm: toRuns<Calm>(route.edges.map(calmOf)),
    surface: toRuns<Surface>(route.edges.map((e) => e.surface)),
    names: toRuns(route.edges.map((e) => e.name)),
    distanceM: Math.round(m.distanceM),
    ascentM: Math.round(m.ascentM),
    minutes: ridingMinutes(m.distanceM, speedKmh),
    calmShare: shares(m.calmM),
    surfaceShare: shares(m.surfaceM),
    likelyUnpavedShare: round(share(m.likelyUnpavedM), 4),
    steepest: m.steepest && { percent: round(m.steepest.percent, 1), atM: Math.round(m.steepest.atM) },
    longestBusy: longest
      ? {
          fromM: Math.round(longest.fromM),
          toM: Math.round(longest.toM),
          road: roadsUsed(route.edges, along, longest)[0]?.name ?? null,
        }
      : null,
    biggerRoads: roadsUsed(route.edges, along)
      .filter((r) => r.metres >= WORTH_NAMING_M)
      .slice(0, 3),
    towards: direction(line),
    stops: stopsOn(line, candidate.design?.visits ?? [], places),
    own: candidate.design?.own ?? false,
    score: Math.round(verdict.score),
    penalties: verdict.penalties
      .filter((p) => p.points >= 0.5)
      .sort((a, b) => b.points - a.points)
      .map((p) => ({ label: p.label, points: Math.round(p.points) })),
    misses: verdict.rejected.map((r) => r.reason),
  };
}

export function toRuns<T>(values: T[]): Runs<T> {
  const runs: Runs<T> = [];
  values.forEach((value, i) => {
    const last = runs.at(-1);
    if (last && last[1] === value) last[0] = i + 1;
    else runs.push([i + 1, value]);
  });
  return runs;
}

const BIGGER = new Set<RouteEdge['road']>(['motorway', 'main', 'secondary', 'tertiary']);

/** Named bigger roads and how far the ride follows each, longest first. */
function roadsUsed(
  edges: RouteEdge[],
  along: number[],
  within?: { fromM: number; toM: number },
): { name: string; metres: number }[] {
  const metres = new Map<string, number>();
  edges.forEach((edge, i) => {
    if (!edge.name || !BIGGER.has(edge.road)) return;
    if (within && (along[i]! < within.fromM || along[i + 1]! > within.toM)) return;
    metres.set(edge.name, (metres.get(edge.name) ?? 0) + along[i + 1]! - along[i]!);
  });
  return [...metres]
    .map(([name, m]) => ({ name, metres: Math.round(m) }))
    .sort((a, b) => b.metres - a.metres);
}

/** Towards the middle of the loop, seen from the start. */
function direction(line: LonLat[]): string {
  const start = line[0]!;
  const middle: LonLat = [
    line.reduce((sum, p) => sum + p[0], 0) / line.length,
    line.reduce((sum, p) => sum + p[1], 0) / line.length,
  ];
  const east = distanceM(start, [middle[0], start[1]]) * Math.sign(middle[0] - start[0]);
  const north = distanceM(start, [start[0], middle[1]]) * Math.sign(middle[1] - start[1]);
  return compass((Math.atan2(east, north) * 180) / Math.PI);
}

const round = (n: number, digits: number): number => Number(n.toFixed(digits));
