import { formatClimb, formatDistance, formatShare } from '../format';
import type { Letter, PlannedLoop, PlannedRide } from '../plan/result';

/**
 * Everything an explanation may use, already written out as text. What isn't here can't be said:
 * the check afterwards compares each figure and name with this. Riding time is left out on purpose,
 * because the rider can change their speed after the text is written.
 */
export interface RideFacts {
  asked: {
    start: string;
    distance: string;
    bike: string;
    hills: string;
    quietRoads: boolean;
  };
  /** False when these are only the closest loops found. */
  metRequest: boolean;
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
      bike: ride.plan.bike,
      hills: { flat: 'as flat as possible', any: 'no preference', hilly: 'hilly' }[ride.plan.hills],
      quietRoads: ride.plan.quiet,
    },
    metRequest: ride.metRequest,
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
      standsOutAs: titles.get(loop.letter) ?? [],
      notAsAsked: loop.misses,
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
  const award = (value: (l: PlannedLoop) => number, gap: number, lowest: Title, highest: Title) => {
    const sorted = [...loops].sort((a, b) => value(a) - value(b));
    const give = (loop: PlannedLoop, title: Title) =>
      titles.set(loop.letter, [...(titles.get(loop.letter) ?? []), title]);
    if (value(sorted[1]!) - value(sorted[0]!) >= gap) give(sorted[0]!, lowest);
    if (value(sorted.at(-1)!) - value(sorted.at(-2)!) >= gap) give(sorted.at(-1)!, highest);
  };
  award((l) => l.calmShare.quiet + l.calmShare.moderate / 2, 0.05, 'busiest', 'quietest');
  award((l) => l.ascentM, 40, 'least climbing', 'most climbing');
  award((l) => l.distanceM, 1_500, 'shortest', 'longest');
  return titles;
}
