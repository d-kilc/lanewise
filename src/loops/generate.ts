import { distanceM as between, headingDifference } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import { RoutingError } from '../routing/types';
import type { AvoidArea, EngineResult, Route, RoutingErrorKind, RoutingProvider } from '../routing/types';
import { TYPICAL_DETOUR, passes, pickApart, plainRing } from './design';
import type { Design } from './design';
import { distancesAlong, measure } from './metrics';
import type { LoopMetrics } from './metrics';
import { judge } from './score';
import type { Judged, LoopTarget, Rejection } from './score';
import { REACHED_M, trimDetours } from './trim';
import type { Trim } from './trim';

export type Strategy = 'ring' | 'engine';

export interface Candidate extends Judged {
  /** What was asked of the engine, for "How this was planned". */
  recipe: string;
  waypoints: LonLat[];
  trims: Trim[];
  reported: EngineResult['reported'];
  /** Null for a loop made by the engine's own generator. */
  design: Design | null;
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
  /** Compass directions to keep to. All of them if left out. */
  headings?: number[];
  /** Loops to try instead of plain rings, best first. */
  designs?: Design[];
  /** Spots every route must keep out of. */
  avoid?: AvoidArea[];
  /** More reasons to turn a loop down, such as still using a road it should avoid. */
  rules?: (route: Route, metrics: LoopMetrics, stops: LonLat[]) => Rejection[];
  /** Where a route still uses what it should avoid. It is asked for again with those spots blocked. */
  stillOn?: (route: Route, stops: LonLat[]) => AvoidArea[];
}

export interface GenerateResult {
  candidates: Candidate[];
  failures: { recipe: string; kind: RoutingErrorKind; reason: string }[];
  calls: number;
}

interface Attempt {
  recipe: string;
  design: Design | null;
  /** Length of the outline asked for. */
  askM: number;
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
 * - a loop still on a road it should avoid is asked for again with more of it blocked;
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
  const { start, target, strategy, designs, avoid: shun = [] } = options;
  const maxCalls = options.maxCalls ?? 6;
  const parallel = options.parallel ?? 3;
  const ringPoints = options.ringPoints ?? 3;
  const firstHeading = options.firstHeading ?? 30;
  const { distanceM, bike, hills } = target;
  const prefs = { bike, hills };

  const candidates: Candidate[] = [];
  const failures: GenerateResult['failures'] = [];
  let calls = 0;

  const attempt = (design: Design, askM: number, note = '', extra: AvoidArea[] = []): Attempt => {
    const waypoints = design.points(askM);
    const avoid = [...shun, ...extra];
    return {
      recipe: `${design.recipe}${note}`,
      design,
      askM,
      waypoints,
      run: () =>
        provider.through({
          ...prefs,
          waypoints: [start, ...waypoints, start],
          ...(avoid.length && { avoid }),
        }),
    };
  };
  const attemptEngine = (seed: number, lengthM: number, note = ''): Attempt => ({
    recipe: `${provider.id} loop, seed ${seed}${note}`,
    design: null,
    askM: lengthM,
    waypoints: [],
    run: () => provider.roundTrip({ ...prefs, start, lengthM, seed }),
  });
  const ringTowards = (heading: number) => plainRing(start, heading, distanceM / TYPICAL_DETOUR, ringPoints);

  const attemptBypass = (candidate: Candidate): Attempt => {
    const waypoints = bypassFlaws(candidate);
    return {
      recipe: `${candidate.recipe}, improved`,
      design: candidate.design,
      askM: distanceM,
      waypoints,
      run: () =>
        provider.through({
          ...prefs,
          waypoints: [start, ...waypoints, start],
          ...(shun.length && { avoid: shun }),
        }),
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
  async function runOne({ recipe, design, waypoints, run }: Attempt): Promise<Candidate | null> {
    try {
      const { route: raw, reported } = await run();
      const visits = design?.visits ?? [];
      const stops = visits.map((v) => v.at);
      const { route, trims } = trimDetours(raw, { keep: stops });
      const line = route.points.map((p): LonLat => [p.lon, p.lat]);
      const reached = visits.map((place) => ({ place, ...passes(line, place.at) }));
      const metrics = forgiveStops(
        measure(route),
        reached.map((r) => r.atM),
      );
      const verdict = judge(metrics, target);
      verdict.rejected.push(
        ...reached
          .filter((r) => r.offM > REACHED_M)
          .map((r) => ({
            reason: `doesn’t get to ${r.place.name ?? 'the stop'}`,
            near: true,
            traffic: false,
          })),
        ...(options.rules?.(route, metrics, stops) ?? []),
      );
      const candidate: Candidate = {
        recipe,
        design,
        waypoints,
        route,
        trims,
        reported,
        metrics,
        verdict,
      };
      candidates.push(candidate);
      return candidate;
    } catch (error) {
      if (!(error instanceof RoutingError) || error.kind === 'unauthorised') throw error;
      failures.push({ recipe, kind: error.kind, reason: error.message });
      return null;
    }
  }

  /** Designs whose points all have roads nearby. All of them if that can't be found out. */
  async function onLand(list: Design[]): Promise<Design[]> {
    if (!provider.hasRoadNear) return list;
    const outlines = list.map((d) => d.points(d.outlineM));
    try {
      const near = await provider.hasRoadNear(outlines.flat(), ROAD_WITHIN_M, bike);
      let from = 0;
      const dry = list.filter((_, i) => {
        const count = outlines[i]!.length;
        from += count;
        return near.slice(from - count, from).every(Boolean);
      });
      return dry.length ? dry : list;
    } catch (error) {
      if (error instanceof RoutingError && error.kind === 'unauthorised') throw error;
      return list;
    }
  }

  const firstCount = Math.ceil(maxCalls / 2);
  // When a loop is being changed, whoever made the list has already put it in the best order.
  const changing = designs?.some((d) => d.own) ?? false;
  const choose = (list: Design[], count: number, tried?: Design[]) =>
    changing ? list.slice(0, count) : pickApart(list, count, tried);
  const plainAsk = strategy === 'ring' ? distanceM / TYPICAL_DETOUR : distanceM;
  const compassPoints = Array.from({ length: 12 }, (_, i) => (firstHeading + 30 * i) % 360);

  let usable: number[] = [];
  let dry: Design[] = [];
  let firstTries: Attempt[];
  if (strategy === 'engine') {
    firstTries = Array.from({ length: firstCount }, (_, i) => attemptEngine(i + 1, plainAsk));
  } else {
    dry = await onLand(
      (designs && choose(designs, MOST_DESIGNS)) ?? (options.headings ?? compassPoints).map(ringTowards),
    );
    usable = dry.map((d) => d.heading);
    const chosen = designs
      ? choose(dry, firstCount)
      : spreadHeadings(usable, firstCount).map((h) => dry.find((d) => d.heading === h)!);
    firstTries = chosen.map((d) => attempt(d, d.outlineM));
  }
  const first = await runAll(firstTries);

  // The middle value, because one direction that ran into the sea can come back three times too long.
  const ratios = first
    .flatMap((c, i) => (c && !c.design?.own ? [c.metrics.distanceM / firstTries[i]!.askM] : []))
    .sort((a, b) => a - b);
  const localRatio = ratios[Math.floor((ratios.length - 1) / 2)] ?? TYPICAL_DETOUR;
  const triedDesigns = firstTries.flatMap((t) => (t.design ? [t.design] : []));
  // A stop at the end of a long dead end is as bad from every other direction.
  const awkward = new Set(first.flatMap((c) => (c ? deadEndStops(c) : [])));
  const better = dry.filter((d) => d.visits.every((v) => !awkward.has(v.id)));
  const untried: Design[] = designs
    ? choose(
        (better.length ? better : dry).filter((d) => !triedDesigns.includes(d)),
        maxCalls - firstCount,
        triedDesigns,
      )
    : nextHeadings(
        firstTries.flatMap(({ design }, i) =>
          design ? [{ heading: design.heading, worth: first[i]?.verdict.score ?? UNKNOWN_WORTH }] : [],
        ),
        usable,
      ).map(ringTowards);

  const second = first.slice(0, maxCalls - firstCount).flatMap((candidate, i): Attempt[] => {
    const { design, askM } = firstTries[i]!;
    if (candidate) {
      const lengthM = candidate.metrics.distanceM;
      const wasteM = candidate.metrics.fingers.reduce((sum, f) => sum + f.wasteM, 0);
      const bypassedM = lengthM - wasteM;
      const flawed = wasteM > lengthM * 0.025 || candidate.metrics.walkM > 150;
      const lasting = lastingProblems(candidate, target);
      const stops = design?.visits.map((v) => v.at) ?? [];
      const still = options.stillOn?.(candidate.route, stops) ?? [];
      if (design && still.length) return [attempt(design, askM, ', with more of the road blocked', still)];
      // A detour often takes some busy or unpaved road with it, so a near miss is worth repairing.
      if (flawed && bypassedM > distanceM * 0.88 && lasting.every((r) => r.near)) {
        return [attemptBypass(candidate)];
      }
      const busy = busySpots(candidate);
      if (design && busy.length && lasting.length && lasting.every((r) => r.traffic)) {
        // Going round busy roads adds distance, so a loop that is long already gets a smaller ring.
        const shrink = Math.min(1, Math.max(0.7, distanceM / (lengthM * AVOIDING_ADDS)));
        return [attempt(design, askM * shrink, ', avoiding its busy roads', busy)];
      }
      // The rider's own loop is only resized when it is well off, because that also moves it.
      const wrong = design?.own ? 0.15 : 0.08;
      if (lasting.length === 0 && Math.abs(lengthM / distanceM - 1) > wrong) {
        const resized = askM * (distanceM / lengthM);
        return [design ? attempt(design, resized, ', resized') : attemptEngine(i + 1, resized, ', resized')];
      }
    }
    const ask = distanceM / localRatio;
    if (strategy === 'engine') return [attemptEngine(firstCount + i + 1, ask)];
    // Hemmed in by water, there may be no new direction left worth a call.
    const next = untried.shift();
    return next ? [attempt(next, designs ? next.outlineM : ask)] : [];
  });
  await runAll(second);

  const broken = failures.find((f) => f.kind !== 'no-route');
  if (candidates.length === 0 && broken) throw new RoutingError(broken.kind, broken.reason);
  return { candidates, failures, calls };
}

/** A ring point further than this from any road is in the sea, a lake or trackless hills. */
const ROAD_WITHIN_M = 1_000;

/** The lookup that rules out water takes a limited number of points. */
const MOST_DESIGNS = 12;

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
export function bypassFlaws(
  candidate: Pick<Candidate, 'route' | 'metrics' | 'waypoints'> & { design?: Design | null },
): LonLat[] {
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
  const nearest = (w: LonLat): number => {
    const gaps = points.map((p) => between([p.lon, p.lat], w));
    return along[gaps.indexOf(Math.min(...gaps))]!;
  };
  // A stop is the point of the ride, however awkward the way to it.
  const stops = (candidate.design?.visits ?? []).map((v) => nearest(v.at));
  const flaws = [...fingers, ...footpaths].filter((f) => stops.every((m) => m < f.fromM || m > f.toM));
  const inside = (m: number) => flaws.some((f) => m > f.fromM && m < f.toM);
  const anchors = candidate.waypoints.map(nearest);
  return [...anchors, ...flaws.flatMap((f) => [f.fromM, f.toM])]
    .filter((m) => !inside(m))
    .sort((a, b) => a - b)
    .map(at);
}

/** The stops this loop could only reach by riding a long way out and back. */
function deadEndStops({ design, route, metrics }: Candidate): string[] {
  const spurs = metrics.repeats.filter((r) => r.kind === 'spur' && r.toM - r.fromM > WORTH_A_SPUR_M);
  if (!design || !spurs.length) return [];
  const line = route.points.map((p): LonLat => [p.lon, p.lat]);
  return design.visits.flatMap((v) => {
    const { atM } = passes(line, v.at);
    return spurs.some((s) => atM > s.firstFromM - 200 && atM < s.toM + 200) ? [v.id] : [];
  });
}

/** Riding out to a stop and back the same way. Longer than this isn't worth it. */
const WORTH_A_SPUR_M = 1_500;

/** The way in and out of a stop that was asked for isn't a fault, unless it is very long. */
export function forgiveStops(metrics: LoopMetrics, stopsAtM: number[]): LoopMetrics {
  if (stopsAtM.length === 0) return metrics;
  const forStop = (fromM: number, toM: number, mostM: number) =>
    toM - fromM <= mostM && stopsAtM.some((m) => m >= fromM - 200 && m <= toM + 200);
  const repeats = metrics.repeats.filter(
    // The second pass starts where the first one ended, at the stop.
    (r) => !(r.kind === 'spur' && forStop(r.firstFromM, r.toM, 2 * WORTH_A_SPUR_M)),
  );
  return {
    ...metrics,
    repeats,
    repeatedM: repeats.reduce((sum, r) => sum + (r.toM - r.fromM), 0),
    fingers: metrics.fingers.filter((f) => !forStop(f.fromM, f.toM, 2 * WORTH_A_SPUR_M)),
  };
}
