import { destination, distanceM as between } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import { RoutingError } from '../routing/types';
import type { EngineResult, RoutingErrorKind, RoutingProvider } from '../routing/types';
import { distancesAlong, measure } from './metrics';
import { judge } from './score';
import type { Judged, LoopTarget, Rejection } from './score';
import { trimDetours } from './trim';
import type { Trim } from './trim';

export type Strategy = 'ring' | 'engine';

export interface Candidate extends Judged {
  /** What was asked of the engine, for "How this was planned". */
  recipe: string;
  waypoints: LonLat[];
  trims: Trim[];
  reported: EngineResult['reported'];
}

export interface GenerateOptions {
  start: LonLat;
  target: LoopTarget;
  strategy: Strategy;
  maxCalls?: number;
  /** Calls made at the same time. */
  parallel?: number;
  /** Number of points placed on the ring, besides the start. */
  ringPoints?: number;
  firstHeading?: number;
}

export interface GenerateResult {
  candidates: Candidate[];
  failures: { recipe: string; kind: RoutingErrorKind; reason: string }[];
  calls: number;
}

/**
 * How much longer a finished loop usually is than the ring it follows, once dead ends and narrow
 * detours are cut. Measured on the test places. Raw routes come out nearer 1.3.
 */
const TYPICAL_DETOUR = 1.16;

/** Points on a circle that passes through the start, with its centre towards `heading`. */
export function ring(start: LonLat, heading: number, perimeterM: number, count: number): LonLat[] {
  const radius = perimeterM / (2 * Math.PI);
  const centre = destination(start, heading, radius);
  return Array.from({ length: count }, (_, i) =>
    destination(centre, heading + 180 + (360 * (i + 1)) / (count + 1), radius),
  );
}

interface Attempt {
  recipe: string;
  waypoints: LonLat[];
  run: () => Promise<EngineResult>;
}

/**
 * Makes candidate loops in two waves, within a fixed number of routing calls.
 *
 * The first wave tries evenly spread directions. The second uses what the first learned:
 *
 * - a decent loop with narrow detours or footpaths has them bypassed;
 * - a good loop of the wrong length is resized;
 * - otherwise a new direction is tried, next to whatever worked best, using the detour factor
 *   measured here.
 *
 * One failed call doesn't spoil the rest. It only throws when nothing at all came back because
 * of a problem with the engine, as opposed to there being no roads.
 */
export async function generateLoops(
  provider: RoutingProvider,
  options: GenerateOptions,
): Promise<GenerateResult> {
  const { start, target, strategy } = options;
  const maxCalls = options.maxCalls ?? 6;
  const parallel = options.parallel ?? 3;
  const ringPoints = options.ringPoints ?? 3;
  const firstHeading = options.firstHeading ?? 30;
  const { distanceM, bike, hills } = target;
  const prefs = { bike, hills };

  const candidates: Candidate[] = [];
  const failures: GenerateResult['failures'] = [];
  let calls = 0;

  const attemptRing = (heading: number, perimeterM: number, note = ''): Attempt => {
    const waypoints = ring(start, heading, perimeterM, ringPoints);
    return {
      recipe: `ring towards ${compass(heading)}${note}`,
      waypoints,
      run: () => provider.through({ ...prefs, waypoints: [start, ...waypoints, start] }),
    };
  };
  const attemptEngine = (seed: number, lengthM: number, note = ''): Attempt => ({
    recipe: `${provider.id} loop, seed ${seed}${note}`,
    waypoints: [],
    run: () => provider.roundTrip({ ...prefs, start, lengthM, seed }),
  });

  const attemptBypass = (candidate: Candidate): Attempt => {
    const waypoints = bypassFlaws(candidate);
    return {
      recipe: `${candidate.recipe}, improved`,
      waypoints,
      run: () => provider.through({ ...prefs, waypoints: [start, ...waypoints, start] }),
    };
  };

  async function runAll(attempts: Attempt[]): Promise<(Candidate | null)[]> {
    const results: (Candidate | null)[] = [];
    for (let i = 0; i < attempts.length; i += parallel) {
      if (failures.some((f) => f.kind === 'rate-limited')) break;
      const batch = attempts.slice(i, i + parallel);
      calls += batch.length;
      results.push(...(await Promise.all(batch.map(runOne))));
    }
    return results;
  }
  async function runOne(attempt: Attempt): Promise<Candidate | null> {
    try {
      const { route: raw, reported } = await attempt.run();
      const { route, trims } = trimDetours(raw);
      const metrics = measure(route);
      const candidate: Candidate = {
        recipe: attempt.recipe,
        waypoints: attempt.waypoints,
        route,
        trims,
        reported,
        metrics,
        verdict: judge(metrics, target),
      };
      candidates.push(candidate);
      return candidate;
    } catch (error) {
      if (!(error instanceof RoutingError) || error.kind === 'unauthorised') throw error;
      failures.push({ recipe: attempt.recipe, kind: error.kind, reason: error.message });
      return null;
    }
  }

  const firstCount = Math.ceil(maxCalls / 2);
  const headings = Array.from({ length: firstCount }, (_, i) => (firstHeading + (360 * i) / firstCount) % 360);
  const firstAsk = strategy === 'ring' ? distanceM / TYPICAL_DETOUR : distanceM;
  const first = await runAll(
    strategy === 'ring'
      ? headings.map((h) => attemptRing(h, firstAsk))
      : headings.map((_, i) => attemptEngine(i + 1, firstAsk)),
  );

  // The middle value, because one direction that ran into the sea can come back three times too long.
  const ratios = first.flatMap((c) => (c ? [c.metrics.distanceM / firstAsk] : [])).sort((a, b) => a - b);
  const localRatio = ratios[Math.floor((ratios.length - 1) / 2)] ?? TYPICAL_DETOUR;
  const untried = nextHeadings(
    first.map((c, i) => ({ heading: headings[i]!, worth: c?.verdict.score ?? UNKNOWN_WORTH })),
  );
  const second = first.slice(0, maxCalls - firstCount).map((candidate, i) => {
    if (candidate) {
      const lengthM = candidate.metrics.distanceM;
      const wasteM = candidate.metrics.fingers.reduce((sum, f) => sum + f.wasteM, 0);
      const bypassedM = lengthM - wasteM;
      const flawed = wasteM > lengthM * 0.025 || candidate.metrics.walkM > 150;
      const lasting = lastingProblems(candidate, target);
      // A detour often takes some busy or unpaved road with it, so a near miss is worth repairing.
      if (flawed && bypassedM > distanceM * 0.88 && lasting.every((r) => r.near)) {
        return attemptBypass(candidate);
      }
      if (lasting.length === 0 && Math.abs(lengthM / distanceM - 1) > 0.08) {
        const resized = firstAsk * (distanceM / lengthM);
        return strategy === 'ring'
          ? attemptRing(headings[i]!, resized, ', resized')
          : attemptEngine(i + 1, resized, ', resized');
      }
    }
    const ask = distanceM / localRatio;
    return strategy === 'ring'
      ? attemptRing(untried.shift()!, ask)
      : attemptEngine(firstCount + i + 1, ask);
  });
  await runAll(second);

  const broken = failures.find((f) => f.kind !== 'no-route');
  if (candidates.length === 0 && broken) throw new RoutingError(broken.kind, broken.reason);
  return { candidates, failures, calls };
}

/** What a direction counts for when its call failed: neither good nor bad. */
const UNKNOWN_WORTH = 40;

/**
 * Directions to try next, most promising first. Each lies halfway between two that were tried, so
 * it gives a different ride, and is ranked by how those two turned out. Once the first wave has run
 * into the sea or the mountains, this keeps later calls away from them.
 */
export function nextHeadings(tried: { heading: number; worth: number }[]): number[] {
  const sorted = [...tried].sort((a, b) => a.heading - b.heading);
  return sorted
    .map((from, i) => {
      const to = sorted[(i + 1) % sorted.length]!;
      const gap = (to.heading - from.heading + 360) % 360 || 360;
      return { heading: (from.heading + gap / 2) % 360, worth: from.worth + to.worth };
    })
    .sort((a, b) => b.worth - a.worth)
    .map((h) => h.heading);
}

/** What would still be wrong with a loop once its length, narrow detours and footpaths were fixed. */
function lastingProblems(candidate: Candidate, target: LoopTarget): Rejection[] {
  const metrics = { ...candidate.metrics, fingers: [], walkM: 0 };
  return judge(metrics, { ...target, distanceM: metrics.distanceM }).rejected;
}

/**
 * Waypoints that follow the same loop but skip its narrow detours and the footpaths that ring
 * points sometimes land on. Every point is taken from the ride itself, so it is already on a road
 * that leads somewhere and can't cause a new dead end.
 */
export function bypassFlaws(candidate: Pick<Candidate, 'route' | 'metrics' | 'waypoints'>): LonLat[] {
  const { points } = candidate.route;
  const { fingers, walks, distanceM, walkM } = candidate.metrics;
  const along = distancesAlong(points);
  const at = (metres: number): LonLat => {
    const i = along.findIndex((m) => m >= metres);
    const p = points[i < 0 ? points.length - 1 : i]!;
    return [p.lon, p.lat];
  };
  // Leave the footpath well before it starts, or the shortest way back is the same footpath.
  const footpaths = (walkM > 150 ? walks : [])
    .map((w) => ({ fromM: w.fromM - 1_000, toM: w.toM + 1_000 }))
    .filter((w) => w.fromM > 0 && w.toM < distanceM);
  const flaws = [...fingers, ...footpaths];
  const inside = (m: number) => flaws.some((f) => m > f.fromM && m < f.toM);
  const anchors = candidate.waypoints.map((w) => {
    const gaps = points.map((p) => between([p.lon, p.lat], w));
    return along[gaps.indexOf(Math.min(...gaps))]!;
  });
  return [...anchors, ...flaws.flatMap((f) => [f.fromM, f.toM])]
    .filter((m) => !inside(m))
    .sort((a, b) => a - b)
    .map(at);
}

export function compass(heading: number): string {
  const names = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  return names[Math.round((((heading % 360) + 360) % 360) / 45) % 8]!;
}
