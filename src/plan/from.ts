import { distanceM } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import type { FromLoop, RideChange, RideFrom } from './change';
import type { Letter, PlannedLoop, PlannedRide } from './result';

/** The browser's side of changing a ride. Kept apart so the checking library isn't sent to visitors. */

export const NO_CHANGE: RideChange = {
  loop: 'selected',
  start: null,
  length: { kind: 'same' },
  bike: 'same',
  hills: 'same',
  roads: 'same',
  towards: 'same',
  addStops: [],
  dropStops: [],
  avoid: [],
  unclearRoad: false,
  allow: [],
  unmet: [],
};

export const isEmptyChange = (change: RideChange): boolean =>
  JSON.stringify({ ...change, loop: 'selected', unmet: [] }) === JSON.stringify(NO_CHANGE);

const MOST_POINTS = 240;
/** Apart enough to block a road, close enough that a route can't slip past between two of them. */
const SPOT_EVERY_M = 300;

/** What the browser sends back about the ride on screen. */
export function rideFrom(
  ride: PlannedRide,
  selected: Letter,
  /** A part of the selected loop that was clicked. */
  section?: FromLoop['roads'][number],
): RideFrom {
  const { plan, readBy, place, startedFrom, avoiding } = ride;
  return {
    plan,
    readBy,
    place,
    startedFrom,
    avoiding,
    selected,
    loops: ride.loops.map((loop) => ({
      letter: loop.letter,
      line: thin(loop.line),
      distanceM: loop.distanceM,
      ascentM: loop.ascentM,
      quietShare: loop.calmShare.quiet,
      stops: loop.stops.filter((s) => s.asked).map(({ id, kind, name }) => ({ id, kind, name })).slice(0, 3), // prettier-ignore
      roads: [...(section && loop.letter === selected ? [section] : []), ...worthNaming(roadsOf(loop))],
      busy: spotsWhere(loop.line, loop.calm, (calm) => calm === 'busy').slice(0, 40),
    })),
  };
}

function thin(line: LonLat[]): LonLat[] {
  if (line.length <= MOST_POINTS) return line;
  const step = (line.length - 1) / (MOST_POINTS - 1);
  return Array.from({ length: MOST_POINTS }, (_, i) => line[Math.round(i * step)]!);
}

/** Every named road a loop follows, longest first. */
export function roadsOf(loop: Pick<PlannedLoop, 'line' | 'names' | 'biggerRoads'>): FromLoop['roads'] {
  const metres = new Map<string, number>();
  let i = 0;
  for (const [end, name] of loop.names) {
    for (; i < end; i++) {
      if (name) metres.set(name, (metres.get(name) ?? 0) + distanceM(loop.line[i]!, loop.line[i + 1]!));
    }
  }
  return [...metres]
    .sort((a, b) => b[1] - a[1])
    .map(([name, m]) => ({
      name,
      metres: Math.round(m),
      bigger: loop.biggerRoads.some((r) => r.name === name),
      spots: spotsWhere(loop.line, loop.names, (n) => n === name).slice(0, 30),
    }));
}

/** The dozen roads people are likeliest to mean. "That main road" can be a short one, so bigger roads come first. */
function worthNaming(roads: FromLoop['roads']): FromLoop['roads'] {
  const kept = [...roads.filter((r) => r.bigger), ...roads.filter((r) => !r.bigger)].slice(0, 12);
  return roads.filter((r) => kept.includes(r));
}

/** Points spread along the parts of a line whose value fits, each between two of its corners. */
export function spotsWhere<T>(line: LonLat[], runs: [number, T][], fits: (value: T) => boolean): LonLat[] {
  const spots: LonLat[] = [];
  let i = 0;
  for (const [end, value] of runs) {
    if (!fits(value)) {
      i = end;
      continue;
    }
    // The longest piece of each stretch is the least likely to touch a junction.
    let longest: { at: LonLat; m: number } | null = null;
    let since = 0;
    for (; i < end; i++) {
      const [a, b] = [line[i]!, line[i + 1]!];
      const m = distanceM(a, b);
      if (!longest || m > longest.m)
        longest = { m, at: [round((a[0] + b[0]) / 2), round((a[1] + b[1]) / 2)] };
      since += m;
      if (since >= SPOT_EVERY_M) {
        spots.push(longest.at);
        [longest, since] = [null, 0];
      }
    }
    if (longest && since > 40) spots.push(longest.at);
  }
  return spots;
}

const round = (n: number): number => Number(n.toFixed(5));

/** How much of an unnamed road is avoided on either side of a click. */
const AROUND_CLICK_M = 400;

/** The road at a distance along a loop, to offer to avoid it. A road with no name goes by where it is. */
export function sectionAt(
  loop: Pick<PlannedLoop, 'line' | 'names' | 'biggerRoads'>,
  atM: number,
): { named: boolean; road: FromLoop['roads'][number] } | null {
  const along = [0];
  for (let i = 1; i < loop.line.length; i++) {
    along.push(along[i - 1]! + distanceM(loop.line[i - 1]!, loop.line[i]!));
  }
  let from = 0;
  for (const [end, name] of loop.names) {
    if (atM > along[end]! && end < loop.line.length - 1) {
      from = end;
      continue;
    }
    if (name) {
      const road = roadsOf(loop).find((r) => r.name === name);
      return road ? { named: true, road } : null;
    }
    let [first, last] = [from, end];
    while (first < last - 1 && along[first + 1]! < atM - AROUND_CLICK_M) first++;
    while (last > first + 1 && along[last - 1]! > atM + AROUND_CLICK_M) last--;
    const line = loop.line.slice(first, last + 1);
    return {
      named: false,
      road: {
        name: `the unnamed road at ${(atM / 1_000).toFixed(1)} km`,
        metres: Math.round(along[last]! - along[first]!),
        bigger: false,
        spots: spotsWhere(line, [[line.length - 1, true]], Boolean).slice(0, 30),
      },
    };
  }
  return null;
}
