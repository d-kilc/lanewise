import { COMPASS, headingDifference } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import { TYPICAL_DETOUR, pickApart, plainRing, reshape, ringsThrough } from '../loops/design';
import type { Design, Wanted } from '../loops/design';
import type { Changed } from './change';
import type { RidePlan } from './plan';

export interface Designs {
  /** Loops to try, best first. Left out when plain rings will do. */
  designs?: Design[];
  /** Directions to keep to. Left out when any will do. */
  headings?: number[];
  /** Which stops, by position in the plan, no loop of this length can reach. */
  unreachable: number[];
}

/** Decides what to ask the routing engine for, from the plan and, for a change, from the loop so far. */
export function designsFor(input: {
  start: LonLat;
  targetM: number;
  towards: RidePlan['towards'];
  wanted: Wanted[];
  changed: Changed | null;
}): Designs {
  const { start, targetM, towards, wanted, changed } = input;
  const middle = towards === 'any' ? null : COMPASS.indexOf(towards) * 45;
  const near = middle === null ? null : [0, -30, 30, -15, 15].map((turn) => (middle + turn + 360) % 360);
  const headings = near ?? Array.from({ length: 24 }, (_, i) => i * 15);
  const outlineM = targetM / TYPICAL_DETOUR;
  const old = changed?.keepShape ? changed.loop : null;
  const shun = changed ? [...changed.avoiding.flatMap((a) => a.spots), ...changed.busy] : [];
  const keep = (stops: Wanted[]): Design[] =>
    old ? reshape({ start, line: old.line, lengthM: old.distanceM, targetM, shun, wanted: stops }) : [];

  // Stops are left out one at a time, the last one first, until there is a loop that reaches the rest.
  let stops = wanted.map((w, i) => ({ ...w, i })).filter((w) => w.options.length > 0);
  let own = keep(stops);
  let through = stops.length ? ringsThrough(start, outlineM, stops, headings) : [];
  while (stops.length && !own.length && !through.length) {
    stops = stops.slice(0, -1);
    own = keep(stops);
    through = stops.length ? ringsThrough(start, outlineM, stops, headings) : [];
  }
  const unreachable = wanted.flatMap((_, i) => (stops.some((s) => s.i === i) ? [] : [i]));

  if (!own.length) {
    return {
      unreachable,
      ...(through.length && { designs: through }),
      ...(near && { headings: near }),
    };
  }

  // The rider's own loop comes first, with new ones beside it in case it can't be changed that way.
  const fresh = stops.length
    ? through
    : (near ?? headings.filter((h) => h % 30 === 0)).map((h) => plainRing(start, h, outlineM));
  const [first, ...rest] = own as [Design, ...Design[]];
  const sameWay =
    Math.abs(targetM / old!.distanceM - 1) > 0.07
      ? [...fresh]
          .filter((d) => headingDifference(d.heading, first.heading) < 40)
          .sort(
            (a, b) =>
              headingDifference(a.heading, first.heading) - headingDifference(b.heading, first.heading),
          ) // prettier-ignore
          .slice(0, 1)
      : [];
  const others = pickApart(
    fresh.filter((d) => !sameWay.includes(d)),
    5,
    [first, ...sameWay],
  );
  return {
    unreachable,
    designs: [first, ...sameWay, ...others.slice(0, 1), ...rest.slice(0, 1), ...others.slice(1), ...rest.slice(1)], // prettier-ignore
  };
}
