import { formatClimb, formatDistance, formatShare } from '../format';
import type { RideFrom } from '../plan/change';
import type { RidePlan } from '../plan/plan';
import type { Letter, PlannedLoop, PlannedRide } from '../plan/result';
import { KIND_WORDS, STOP_NAMES } from '../plan/words';

/**
 * Everything an explanation may use, already written out as text. What isn't here can't be said:
 * the check afterwards compares each figure and name with this. Riding time is left out on purpose,
 * because the rider can change their speed after the text is written.
 */
export interface RideFacts {
  asked: {
    start: string;
    distance: string;
    /** Most rides are asked for as a time, or changed to "shorter". Then the kilometres are the app's own. */
    distanceIs: 'what they asked for' | 'what the app aimed for';
    bike: string;
    hills: string;
    quietRoads: boolean;
  };
  /** False when these are only the closest loops found. */
  metRequest: boolean;
  /** What a change was made to. Null for a first request. */
  changed: { wanted: string[]; before: { distance: string; climbing: string; quietRoads: string } } | null;
  /** Parts of the request the app couldn't do, such as a stop. The rider is told these separately. */
  couldNotDo: string[];
  loops: LoopFacts[];
}

export interface LoopFacts {
  letter: Letter;
  distance: string;
  climbing: string;
  steepest: string | null;
  setsOutTowards: string;
  roadsEstimated: { quiet: string; moderate: string; busy: string; notKnown: string };
  longestBusyStretch: string | null;
  biggerRoadsUsed: string[];
  probablyUnpaved: string;
  stops: { name: string; kind: string; askedFor: boolean; at: string; about: string | null }[];
  /** The loop they had, with the change made. False for a different loop. */
  yourLoopChanged: boolean;
  /** Titles this loop holds among those offered, such as "quietest". Worked out by code. */
  standsOutAs: Title[];
  notAsAsked: string[];
}

export type Title = 'quietest' | 'busiest' | 'shortest' | 'longest' | 'least climbing' | 'most climbing';

export function rideFacts(ride: PlannedRide): RideFacts {
  const titles = standouts(ride.loops);
  return {
    asked: {
      start: ride.place.label,
      distance: formatDistance(ride.targetM, 'km', 0),
      distanceIs:
        ride.plan.length.kind === 'distance' && !ride.change
          ? 'what they asked for'
          : 'what the app aimed for',
      bike: ride.plan.bike,
      hills: { flat: 'as flat as possible', any: 'no preference', hilly: 'hilly' }[ride.plan.hills],
      quietRoads: ride.plan.quiet,
    },
    metRequest: ride.metRequest,
    changed: ride.change && {
      wanted: ride.change.asked,
      before: {
        distance: formatDistance(ride.change.before.distanceM, 'km'),
        climbing: formatClimb(ride.change.before.ascentM, 'km'),
        quietRoads: formatShare(ride.change.before.quietShare),
      },
    },
    couldNotDo: ride.notDone,
    loops: ride.loops.map((loop) => ({
      letter: loop.letter,
      distance: formatDistance(loop.distanceM, 'km'),
      climbing: formatClimb(loop.ascentM, 'km'),
      steepest:
        loop.steepest && loop.steepest.percent >= 3
          ? `${Math.round(loop.steepest.percent)}% at ${formatDistance(loop.steepest.atM, 'km')}`
          : null,
      setsOutTowards: loop.towards,
      roadsEstimated: {
        quiet: formatShare(loop.calmShare.quiet),
        moderate: formatShare(loop.calmShare.moderate),
        busy: formatShare(loop.calmShare.busy),
        notKnown: formatShare(loop.calmShare.unknown),
      },
      longestBusyStretch: loop.longestBusy && describeBusy(loop.longestBusy),
      biggerRoadsUsed: loop.biggerRoads.map((r) => `${r.name} for ${formatDistance(r.metres, 'km')}`),
      probablyUnpaved: formatShare(loop.likelyUnpavedShare),
      stops: loop.stops
        .filter((s) => s.asked || s.name)
        .map((s) => ({
          name: s.name ?? STOP_NAMES[s.kind],
          kind: KIND_WORDS[s.kind],
          askedFor: s.asked,
          at: formatDistance(s.atM, 'km'),
          about: ride.about[s.id]?.text ?? null,
        })),
      yourLoopChanged: loop.own,
      standsOutAs: titles.get(loop.letter) ?? [],
      notAsAsked: loop.misses,
    })),
  };
}

/** What Claude needs to understand "avoid that main road": the ride as it is, and nothing older. */
export interface ChangeFacts {
  selected: Letter;
  plan: Omit<RidePlan, 'unmet' | 'assumptions' | 'avoid' | 'place'>;
  avoiding: string[];
  loops: {
    letter: Letter;
    distance: string;
    climbing: string;
    quietRoads: string;
    stops: string[];
    roads: { name: string; for: string; bigger: boolean }[];
  }[];
}

export function changeFacts(from: RideFrom): ChangeFacts {
  const { length, bike, hills, quiet, towards, stops } = from.plan;
  return {
    selected: from.selected,
    plan: { length, bike, hills, quiet, towards, stops },
    avoiding: from.avoiding.map((a) => a.name),
    loops: from.loops.map((loop) => ({
      letter: loop.letter,
      distance: formatDistance(loop.distanceM, 'km'),
      climbing: formatClimb(loop.ascentM, 'km'),
      quietRoads: formatShare(loop.quietShare),
      stops: loop.stops.map((s) => (s.name ? `${s.name} (${KIND_WORDS[s.kind]})` : KIND_WORDS[s.kind])),
      roads: loop.roads.map((r) => ({
        name: r.name,
        for: formatDistance(r.metres, 'km'),
        bigger: r.bigger,
      })),
    })),
  };
}

function describeBusy({ fromM, toM, road }: NonNullable<PlannedLoop['longestBusy']>): string {
  return `${formatDistance(toM - fromM, 'km')} from ${formatDistance(fromM, 'km')}${road ? ` on ${road}` : ''}`;
}

/** Who is quietest, shortest and so on. A title is only given when the gap is big enough to notice. */
export function standouts(loops: PlannedLoop[]): Map<Letter, Title[]> {
  const titles = new Map<Letter, Title[]>();
  if (loops.length < 2) return titles;
  const award = (value: (l: PlannedLoop) => number, gap: (n: number) => number, ...names: [Title, Title]) => {
    const [lowest, highest] = names;
    const sorted = [...loops].sort((a, b) => value(a) - value(b));
    const give = (loop: PlannedLoop, title: Title) =>
      titles.set(loop.letter, [...(titles.get(loop.letter) ?? []), title]);
    const apart = (low: PlannedLoop, high: PlannedLoop) => value(high) - value(low) >= gap(value(low));
    if (apart(sorted[0]!, sorted[1]!)) give(sorted[0]!, lowest);
    if (apart(sorted.at(-2)!, sorted.at(-1)!)) give(sorted.at(-1)!, highest);
  };
  award(
    (l) => l.calmShare.quiet + l.calmShare.moderate / 2,
    () => 0.05,
    'busiest',
    'quietest',
  );
  // 25 m more is a lot on a flat ride, and nothing in the mountains.
  award(
    (l) => l.ascentM,
    (low) => Math.max(20, low * 0.08),
    'least climbing',
    'most climbing',
  );
  award(
    (l) => l.distanceM,
    () => 1_500,
    'shortest',
    'longest',
  );
  return titles;
}
