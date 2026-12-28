import type { LonLat } from '../src/geo/geometry';
import type { Calm, LoopMetrics } from '../src/loops/metrics';
import type { LoopTarget, Penalty } from '../src/loops/score';
import type { Surface } from '../src/routing/types';

/** `[lastEdgeIndex + 1, value]` pairs: the value applies to every edge up to that index. */
export type Runs<T> = [until: number, value: T][];

export interface ReviewLoop {
  /** A, B or C when offered; otherwise null. */
  letter: string | null;
  recipe: string;
  line: LonLat[];
  ele: (number | null)[];
  calm: Runs<Calm>;
  surface: Runs<Surface>;
  waypoints: LonLat[];
  metrics: LoopMetrics;
  score: number;
  penalties: Penalty[];
  /** Why it wasn't offered. Empty for offered loops. */
  leftOut: string[];
  /** How an offered loop falls short, when it is only the closest match. */
  misses: string[];
  removedM: number;
  removedCount: number;
}

export interface ReviewRide {
  id: string;
  place: string;
  request: string;
  tests: string;
  start: LonLat;
  target: LoopTarget;
  calls: number;
  /** Calls that returned no route. */
  failed: number;
  loops: ReviewLoop[];
}

export interface ReviewEngine {
  id: string;
  name: string;
  attribution: string;
  rides: ReviewRide[];
}

export interface ReviewData {
  made: string;
  engines: ReviewEngine[];
}
