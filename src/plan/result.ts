import type { LonLat } from '../geo/geometry';
import type { PlaceMatch } from '../geocoding/types';
import type { LimitKind } from '../limits/limits';
import type { Calm } from '../loops/metrics';
import type { Surface } from '../routing/types';
import type { RidePlan } from './plan';

/** What the server sends and the browser shows. Every figure here was worked out by code. */

/** Values that repeat along a route, as [first edge after the run, value]. */
export type Runs<T> = [end: number, value: T][];

export type Letter = 'A' | 'B' | 'C';
export const LETTERS: readonly Letter[] = ['A', 'B', 'C'];

export interface PlannedLoop {
  letter: Letter;
  line: LonLat[];
  /** Height of each point in `line`, in metres. */
  heights: (number | null)[];
  /** One value for each stretch between two points. */
  calm: Runs<Calm>;
  surface: Runs<Surface>;
  distanceM: number;
  ascentM: number;
  minutes: number;
  /** Shares of the distance, from 0 to 1. */
  calmShare: Record<Calm, number>;
  surfaceShare: Record<Surface, number>;
  /** Unpaved, or a track with no surface recorded. */
  likelyUnpavedShare: number;
  steepest: { percent: number; atM: number } | null;
  longestBusy: { fromM: number; toM: number; road: string | null } | null;
  /** Bigger roads the loop uses for more than a moment, longest first. */
  biggerRoads: { name: string; metres: number }[];
  /** Compass direction the loop sets out towards, such as "north-east". */
  towards: string;
  score: number;
  /** Where the score was lost, biggest first. */
  penalties: { label: string; points: number }[];
  /** Why this isn't quite what was asked for. Empty when it is. */
  misses: string[];
}

/** A loop that was made and not offered. */
export interface LeftOut {
  recipe: string;
  distanceM: number;
  score: number;
  reasons: string[];
}

export interface Explanation {
  summary: string;
  notes: Partial<Record<Letter, string>>;
  /** `template` is plain text from code, used whenever Claude's text is missing or fails its check. */
  writtenBy: 'claude' | 'template';
  /** For "How this was planned": why the template was used. */
  fallback: string | null;
}

export type ReadBy = 'claude' | 'stand-in' | 'example';

export interface PlannedRide {
  request: string;
  plan: RidePlan;
  readBy: ReadBy;
  place: PlaceMatch;
  /** Where the exact start came from. */
  startedFrom: 'town-centre' | 'place-search' | 'map';
  targetM: number;
  speedKmh: number;
  /** False when nothing met the request and `loops` holds near misses, or nothing. */
  metRequest: boolean;
  loops: PlannedLoop[];
  leftOut: LeftOut[];
  routingCalls: number;
  /** What was asked for and couldn't be done, in plain language. */
  notDone: string[];
  attribution: string[];
}

export type ProblemKind =
  | 'bad-request'
  | 'too-long'
  | 'not-a-ride'
  | 'need-place'
  | 'place-not-found'
  | 'limit'
  | 'assistant-down'
  | 'routing-down'
  | 'connection';

export interface Problem {
  kind: ProblemKind;
  title: string;
  detail: string;
  limit?: LimitKind;
}

export type StepId = 'read' | 'locate' | 'route' | 'explain';

export type PlanEvent =
  /** `detail` is real progress, such as "3 of 6 routes back". */
  | { type: 'step'; step: StepId; detail: string }
  | { type: 'read'; plan: RidePlan; readBy: ReadBy; targetM: number; speedKmh: number }
  | { type: 'choose-place'; why: 'several' | 'unsure'; asked: string; plan: RidePlan; readBy: ReadBy; options: PlaceMatch[] } // prettier-ignore
  | { type: 'ride'; ride: PlannedRide }
  | { type: 'explained'; explanation: Explanation }
  | { type: 'problem'; problem: Problem };
