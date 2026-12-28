import { destination, distanceM as between, headingDifference } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import { RoutingError } from '../routing/types';
import type { AvoidArea, EngineResult, RoutingErrorKind, RoutingProvider } from '../routing/types';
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
 * Directions whose ring would lie in the sea or a lake are ruled out first, where the engine can
 * tell us that cheaply.
 *
 * The first wave tries evenly spread directions. The second uses what the first learned:
 *
 * - a decent loop with narrow detours or footpaths has them bypassed;
 * - a loop let down only by busy roads is asked for again with those roads blocked;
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

  const attemptAvoiding = (candidate: Candidate, heading: number, avoid: AvoidArea[]): Attempt => {
    // Going round busy roads adds distance, so a loop that is long already gets a smaller ring.
    const shrink = Math.min(1, Math.max(0.7, distanceM / (candidate.metrics.distanceM * AVOIDING_ADDS)));
    const waypoints = ring(start, heading, firstAsk * shrink, ringPoints);
    return {
      recipe: `${candidate.recipe}, avoiding its busy roads`,
      waypoints,
      run: () => provider.through({ ...prefs, waypoints: [start, ...waypoints, start], avoid }),
    };
  };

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

  /** Headings whose whole ring has roads nearby. All of them if that can't be found out. */
  async function onLand(options: number[]): Promise<number[]> {
    if (!provider.hasRoadNear) return options;
    const rings = options.map((h) => ring(start, h, distanceM / TYPICAL_DETOUR, ringPoints));
    try {
      const near = await provider.hasRoadNear(rings.flat(), ROAD_WITHIN_M, bike);
      const dry = options.filter((_, i) => near.slice(i * ringPoints, (i + 1) * ringPoints).every(Boolean));
      return dry.length ? dry : options;
    } catch (error) {
      if (error instanceof RoutingError && error.kind === 'unauthorised') throw error;
      return options;
    }
  }

  const firstCount = Math.ceil(maxCalls / 2);
  const firstAsk = strategy === 'ring' ? distanceM / TYPICAL_DETOUR : distanceM;
  const compassPoints = Array.from({ length: 12 }, (_, i) => (firstHeading + 30 * i) % 360);
  const usable = strategy === 'ring' ? await onLand(compassPoints) : compassPoints;
  const headings = spreadHeadings(usable, firstCount);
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
    usable,
  );
  const second = first.slice(0, maxCalls - firstCount).flatMap((candidate, i): Attempt[] => {
    if (candidate) {
      const lengthM = candidate.metrics.distanceM;
      const wasteM = candidate.metrics.fingers.reduce((sum, f) => sum + f.wasteM, 0);
      const bypassedM = lengthM - wasteM;
      const flawed = wasteM > lengthM * 0.025 || candidate.metrics.walkM > 150;
      const lasting = lastingProblems(candidate, target);
      // A detour often takes some busy or unpaved road with it, so a near miss is worth repairing.
      if (flawed && bypassedM > distanceM * 0.88 && lasting.every((r) => r.near)) {
        return [attemptBypass(candidate)];
      }
      const avoid = busySpots(candidate);
      if (strategy === 'ring' && avoid.length && lasting.length && lasting.every((r) => r.traffic)) {
        return [attemptAvoiding(candidate, headings[i]!, avoid)];
      }
      if (lasting.length === 0 && Math.abs(lengthM / distanceM - 1) > 0.08) {
        const resized = firstAsk * (distanceM / lengthM);
        return [
          strategy === 'ring'
            ? attemptRing(headings[i]!, resized, ', resized')
            : attemptEngine(i + 1, resized, ', resized'),
        ];
      }
    }
    const ask = distanceM / localRatio;
    if (strategy === 'engine') return [attemptEngine(firstCount + i + 1, ask)];
    // Hemmed in by water, there may be no new direction left worth a call.
    const heading = untried.shift();
    return heading === undefined ? [] : [attemptRing(heading, ask)];
  });
  await runAll(second);

  const broken = failures.find((f) => f.kind !== 'no-route');
  if (candidates.length === 0 && broken) throw new RoutingError(broken.kind, broken.reason);
  return { candidates, failures, calls };
}

/** A ring point further than this from any road is in the sea, a lake or trackless hills. */
const ROAD_WITHIN_M = 1_000;

/** Measured on the test places: 15 to 25% more. */
const AVOIDING_ADDS = 1.15;

/** The `count` headings that lie furthest apart, starting from the first one given if it can. */
export function spreadHeadings(options: number[], count: number): number[] {
  if (options.length <= count) return options;
  let best: number[] = [];
  let bestGap = -1;
  const choose = (chosen: number[], from: number) => {
    if (chosen.length === count) {
      const sorted = [...chosen].sort((a, b) => a - b);
      const gap = Math.min(...sorted.map((h, i) => (sorted[(i + 1) % count]! - h + 360) % 360 || 360));
      if (gap > bestGap) [best, bestGap] = [chosen, gap];
      return;
    }
    for (let i = from; i < options.length; i++) choose([...chosen, options[i]!], i + 1);
  };
  choose([], 0);
  return best;
}

/** What a direction counts for when its call failed: neither good nor bad. */
const UNKNOWN_WORTH = 40;

/**
 * Directions to try next, most promising first. Each lies halfway between two that were tried, so
 * it gives a different ride, and is ranked by how those two turned out. Once the first wave has run
 * into the sea or the mountains, this keeps later calls away from them.
 */
export function nextHeadings(tried: { heading: number; worth: number }[], usable?: number[]): number[] {
  const sorted = [...tried].sort((a, b) => a.heading - b.heading);
  return sorted
    .flatMap((from, i) => {
      const to = sorted[(i + 1) % sorted.length]!;
      const gap = (to.heading - from.heading + 360) % 360 || 360;
      const middle = (from.heading + gap / 2) % 360;
      const worth = from.worth + to.worth;
      if (!usable) return [{ heading: middle, worth }];
      // The usable direction nearest the middle, as long as it isn't one we have just been.
      const [nearest] = usable
        .filter((h) => (h - from.heading + 360) % 360 < gap && headingDifference(h, middle) < gap / 2 - 25)
        .sort((a, b) => headingDifference(a, middle) - headingDifference(b, middle));
      return nearest === undefined ? [] : [{ heading: nearest, worth }];
    })
    .sort((a, b) => b.worth - a.worth)
    .map((h) => h.heading);
}

/**
 * Small blocks along each busy stretch. They stop a route from following the road, while the gaps
 * between them still let it cross. Near the start there may be no other way out, so that part is left.
 */
export function busySpots({ route, metrics }: Pick<Candidate, 'route' | 'metrics'>): AvoidArea[] {
  const along = distancesAlong(route.points);
  const spots: AvoidArea[] = [];
  for (const { fromM, toM } of metrics.busyStretches) {
    if (toM - fromM < 500) continue;
    const count = Math.max(1, Math.round((toM - fromM) / 700));
    for (let k = 0; k < count; k++) {
      const m = fromM + ((k + 0.5) * (toM - fromM)) / count;
      if (m < 1_000 || m > metrics.distanceM - 1_000) continue;
      const i = along.findIndex((d) => d >= m);
      const [a, b] = [route.points[Math.max(0, i - 1)]!, route.points[i]!];
      spots.push({ at: [(a.lon + b.lon) / 2, (a.lat + b.lat) / 2], radiusM: 15 });
    }
  }
  return spots;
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
