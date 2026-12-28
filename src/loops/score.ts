import type { RidePreferences, Route } from '../routing/types';
import type { LoopMetrics } from './metrics';
import { sharedShare } from './overlap';

export interface LoopTarget extends RidePreferences {
  distanceM: number;
  /** Quiet roads were asked for, so traffic is judged strictly. */
  quiet: boolean;
}

/** Most main road, and most busy road in one go, before a loop is rejected. */
export const trafficLimits = (quiet: boolean) =>
  quiet ? { mainShare: 0.1, busyInOneGoM: 3_000 } : { mainShare: 0.2, busyInOneGoM: 10_000 };

export interface Penalty {
  id: 'distance' | 'repeats' | 'fingers' | 'traffic' | 'hills' | 'surface' | 'turns' | 'shape' | 'walking';
  label: string;
  points: number;
}

export interface Rejection {
  /** Plain language, written to follow "this loop". */
  reason: string;
  /** Still a sensible ride, only not quite what was asked for. */
  near: boolean;
  /** About busy roads, which a different way round might avoid. */
  traffic: boolean;
}

export interface Verdict {
  /** 0 to 100. Only meaningful for comparing loops for the same request. */
  score: number;
  penalties: Penalty[];
  /** Why the loop doesn't meet the request. Empty means it passed. */
  rejected: Rejection[];
}

/** 0 at or below `free`, rising in a straight line to `max` points at `full`. */
function ramp(value: number, free: number, full: number, max: number): number {
  return Math.max(0, Math.min(1, (value - free) / (full - free))) * max;
}

const km = (m: number): string => `${(m / 1000).toFixed(1)} km`;
const pct = (share: number): string => `${Math.round(share * 100)}%`;

export function judge(metrics: LoopMetrics, target: LoopTarget): Verdict {
  const m = metrics;
  const share = (metres: number) => metres / m.distanceM;
  const distanceError = (m.distanceM - target.distanceM) / target.distanceM;
  const repeated = share(m.repeatedM);
  const main = share(m.mainRoadM);
  const busy = share(m.calmM.busy);
  const unpaved = share(m.likelyUnpavedM);
  const climbPerKm = m.ascentM / (m.distanceM / 1000);
  const wasted = share(m.fingers.reduce((sum, f) => sum + f.wasteM, 0));
  const longestSpur = Math.max(0, ...m.repeats.filter((r) => r.kind === 'spur').map((r) => r.toM - r.fromM));

  const rejected: Rejection[] = [];
  const reject = (reason: string, near = false, traffic = false) => rejected.push({ reason, near, traffic });
  if (Math.abs(distanceError) > 0.2) {
    reject(
      `${km(m.distanceM)} is ${pct(Math.abs(distanceError))} ${distanceError > 0 ? 'longer' : 'shorter'} than asked`,
      Math.abs(distanceError) <= 0.35,
    );
  }
  const limits = trafficLimits(target.quiet);
  if (main > limits.mainShare) {
    reject(`${pct(main)} is on main roads`, main <= limits.mainShare + 0.1, true);
  }
  if (m.longestBusyM > limits.busyInOneGoM) {
    reject(
      `has ${km(m.longestBusyM)} of busy road in one go`,
      m.longestBusyM <= limits.busyInOneGoM + 3_000,
      true,
    );
  }
  if (repeated > 0.15) reject(`${pct(repeated)} of the ride covers the same ground twice`);
  if (longestSpur > 400) reject(`has a ${km(longestSpur)} out-and-back spur`);
  if (m.ferryM > 0) reject('needs a ferry');
  if (m.walkM > 600) reject(`has ${km(m.walkM)} where bikes must be walked`);
  if (target.bike === 'road' && unpaved > 0.05) {
    reject(`${pct(unpaved)} is probably unpaved, which doesn't suit a road bike`, unpaved <= 0.1);
  }
  if (wasted > 0.3) reject(`${pct(wasted)} is narrow detours that come back close by`);
  if (m.roundness < 0.08) reject('is squashed almost into an out-and-back');

  const hills =
    target.hills === 'flat'
      ? ramp(climbPerKm, 4, 16, 22) + ramp(m.steepest?.percent ?? 0, 5, 12, 8)
      : target.hills === 'hilly'
        ? ramp(-climbPerKm, -14, -4, 20)
        : ramp(m.steepest?.percent ?? 0, 10, 18, 8);
  const surface = {
    road: ramp(unpaved, 0.005, 0.08, 30),
    hybrid: ramp(unpaved, 0.15, 0.6, 18),
    gravel: ramp(-unpaved, -0.35, 0, 15),
    mountain: ramp(-unpaved, -0.5, 0, 20),
  }[target.bike];

  const penalties: Penalty[] = [
    { id: 'distance', label: 'Distance off target', points: ramp(Math.abs(distanceError), 0.04, 0.2, 25) },
    { id: 'repeats', label: 'Same ground twice', points: ramp(repeated, 0.01, 0.15, 30) },
    { id: 'fingers', label: 'Narrow detours', points: ramp(wasted, 0.02, 0.2, 22) },
    {
      id: 'traffic',
      label: 'Busy roads (estimated)',
      points:
        // A road the engine can't classify isn't known to be quiet, so it gets no credit for it.
        (ramp(busy, 0, 0.2, 30) + ramp(share(m.calmM.moderate + m.calmM.unknown), 0.1, 0.6, 10)) *
        (target.quiet ? 1 : 0.6),
    },
    { id: 'hills', label: target.hills === 'hilly' ? 'Not hilly enough' : 'Climbing', points: hills },
    { id: 'surface', label: 'Surface for this bike', points: surface },
    { id: 'turns', label: 'Fiddly turns', points: ramp(m.turnsPerKm, 1.5, 5, 12) },
    { id: 'shape', label: 'Squashed shape', points: ramp(-m.roundness, -0.3, -0.08, 8) },
    {
      id: 'walking',
      label: 'Walking sections',
      points: ramp(m.walkM, 20, 600, 14) + ramp(m.walkNearStartM, 300, 1_500, 4),
    },
  ];
  const lost = penalties.reduce((sum, p) => sum + p.points, 0);
  return { score: Math.max(0, 100 - lost), penalties, rejected };
}

/** Below this, a loop is only worth showing if there is nothing better. */
const POOR_SCORE = 35;

export interface Judged {
  route: Route;
  metrics: LoopMetrics;
  verdict: Verdict;
}

export interface Selection<T> {
  picked: T[];
  /** False when nothing passed and `picked` holds the closest matches, to be offered as such. */
  metRequest: boolean;
  /** Good loops left out because they mostly follow one already picked. */
  tooSimilar: { loop: T; to: T; shared: number }[];
}

export interface PickOptions<T> {
  count?: number;
  maxShared?: number;
  /** The best of these leads the list, whatever the others score. */
  first?: (loop: T) => boolean;
}

/**
 * Best loops first, skipping any that mostly follow the same roads as a better one. When nothing
 * passes, up to two near misses are picked instead. A loop that isn't worth riding never is.
 */
export function pickDifferent<T extends Judged>(
  loops: T[],
  { count = 3, maxShared = 0.5, first = () => false }: PickOptions<T> = {},
): Selection<T> {
  const passed = loops.filter((l) => l.verdict.rejected.length === 0);
  const metRequest = passed.length > 0;
  const pool = metRequest ? passed : loops.filter((l) => l.verdict.rejected.every((r) => r.near));
  const limit = metRequest ? count : Math.min(count, 2);

  const best = [...pool].sort((a, b) => b.verdict.score - a.verdict.score);
  const own = best.findIndex(first);
  if (own > 0) best.unshift(...best.splice(own, 1));

  const picked: T[] = [];
  const tooSimilar: Selection<T>['tooSimilar'] = [];
  for (const loop of best) {
    let closest: { to: T; shared: number } | null = null;
    for (const other of picked) {
      const shared = Math.max(
        sharedShare(loop.route.points, other.route.points),
        sharedShare(other.route.points, loop.route.points),
      );
      if (!closest || shared > closest.shared) closest = { to: other, shared };
    }
    if (closest && closest.shared > maxShared) tooSimilar.push({ loop, ...closest });
    // One good loop is a better answer than a good one and a poor one.
    else if (picked.length && loop.verdict.score < POOR_SCORE) continue;
    else if (picked.length < limit) picked.push(loop);
  }
  return { picked, metRequest, tooSimilar };
}
