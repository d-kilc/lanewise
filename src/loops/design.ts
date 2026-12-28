import {
  compass,
  destination,
  distanceM,
  headingDifference,
  headingXY,
  makeProjection,
} from '../geo/geometry';
import type { LonLat, XY } from '../geo/geometry';
import type { Place } from '../places/types';

/** A plan for one loop, before any routing: which way it goes, and what it passes through. */
export interface Design {
  /** For "How this was planned", such as "ring towards north". */
  recipe: string;
  /** Rough direction, to keep the loops offered apart. */
  heading: number;
  /** Points to route through, for an outline this long. */
  points: (outlineM: number) => LonLat[];
  /** Length of the outline to try first. */
  outlineM: number;
  /** Real places it must reach. They are among its points. */
  visits: Place[];
  /** The rider's own loop, changed. It is offered first if it is good enough. */
  own: boolean;
}

/** A stop that was asked for, and the real places that would do. */
export interface Wanted {
  where: 'halfway' | 'anywhere';
  options: Place[];
  /** The place already used for this stop, which is kept if it can be. */
  now?: string | undefined;
}

/**
 * How much longer a finished loop usually is than the ring it follows, once dead ends and narrow
 * detours are cut. Measured on the test places. Raw routes come out nearer 1.3.
 */
export const TYPICAL_DETOUR = 1.16;

/** Points on a circle that passes through the start, with its centre towards `heading`. */
export function ring(start: LonLat, heading: number, perimeterM: number, count: number): LonLat[] {
  return Array.from({ length: count }, (_, i) => onRing(start, heading, perimeterM, (i + 1) / (count + 1)));
}

/** A loop with no stops, by the direction it sets out in. */
export const plainRing = (start: LonLat, heading: number, outlineM: number, count = 3): Design => ({
  recipe: `ring towards ${compass(heading)}`,
  heading,
  outlineM,
  points: (askM) => ring(start, heading, askM, count),
  visits: [],
  own: false,
});

/** The point this far round the circle, from 0 to 1, going clockwise from the start. */
function onRing(start: LonLat, heading: number, perimeterM: number, share: number): LonLat {
  const radius = perimeterM / (2 * Math.PI);
  return destination(destination(start, heading, radius), heading + 180 + 360 * share, radius);
}

/** A stop this near the start or the end isn't worth calling a stop. */
const EDGE = 0.12;
/** Ring points this close to a stop only pull the ride about. */
const CROWDED = 0.17;

/**
 * Rings that pass close to real places, best first. Every circle of the right size through the start
 * is a possible ride, so this looks for the ones that come nearest to a place for each stop. The ring
 * is then bent to go through them. Places far off every circle would need a ride of another length.
 */
export function ringsThrough(
  start: LonLat,
  outlineM: number,
  wanted: Wanted[],
  headings: number[],
): Design[] {
  const project = makeProjection(start);
  const radius = outlineM / (2 * Math.PI);
  const stops = wanted.map(({ options, ...rest }) => ({
    ...rest,
    options: options.map((place) => ({ place, xy: project(place.at) })),
  }));

  // A circle through both the start and a place exists on either side of the line between them.
  const exact = stops.flatMap(({ options }) =>
    options
      .map(({ xy }) => ({ far: Math.hypot(xy.x, xy.y), towards: headingXY({ x: 0, y: 0 }, xy) }))
      .filter(({ far }) => far > radius * 0.6)
      .slice(0, 40)
      .flatMap(({ far, towards }) => {
        const turn = (Math.acos(Math.min(1, far / (2 * radius))) * 180) / Math.PI;
        return [towards - turn, towards + turn];
      }),
  );

  const found = [...headings, ...exact].flatMap((raw) => {
    const heading = (raw + 360) % 360;
    const angle = (heading * Math.PI) / 180;
    const centre: XY = { x: radius * Math.sin(angle), y: radius * Math.cos(angle) };
    const chosen: { place: Place; share: number; at: XY }[] = [];
    let cost = 0;
    for (const { options, where, now } of stops) {
      let best: { place: Place; share: number; at: XY; cost: number } | null = null;
      for (const { place, xy } of options) {
        if (chosen.some((c) => c.place.id === place.id)) continue;
        const off = Math.abs(Math.hypot(xy.x - centre.x, xy.y - centre.y) - radius);
        if (off > radius * MAX_BEND) continue;
        const share = ((headingXY(centre, xy) - heading - 180 + 720) % 360) / 360;
        if (share < EDGE || share > 1 - EDGE) continue;
        const total = 2 * off + awkward(place, where, share, outlineM, now);
        if (!best || total < best.cost) best = { place, share, at: xy, cost: total };
      }
      if (!best) return [];
      chosen.push(best);
      cost += best.cost;
    }
    return [{ heading, cost, chosen: chosen.sort((a, b) => a.share - b.share) }];
  });

  found.sort((a, b) => a.cost - b.cost);
  return found
    .filter((f) => f.cost < found[0]!.cost + outlineM * 0.15)
    .map(({ heading, chosen }) => ({
      recipe: `ring towards ${compass(heading)}${chosen.length ? `, through ${chosen.map((c) => c.place.name ?? 'an unnamed stop').join(' and ')}` : ''}`,
      heading,
      outlineM,
      visits: chosen.map((c) => c.place),
      own: false,
      points: (perimeterM) =>
        [
          ...[0.25, 0.5, 0.75]
            .filter((share) => chosen.every((c) => Math.abs(c.share - share) > CROWDED))
            .map((share) => ({ share, at: onRing(start, heading, perimeterM, share) })),
          ...chosen.map(({ share, place }) => ({ share, at: place.at })),
        ]
          .sort((a, b) => a.share - b.share)
          .map((p) => p.at),
    }));
}

/** How far a place may be from the circle, as a share of its radius, and still be bent to. */
const MAX_BEND = 0.4;

/** The furthest a place can be from the start for a loop of this length to reach it. */
export const reachableM = (distanceM: number): number =>
  ((distanceM / TYPICAL_DETOUR) * (2 + MAX_BEND)) / (2 * Math.PI);

/**
 * The best designs that go different ways, in order. Whatever comes first in the list always stays.
 * When few directions are left, the same way round through another stop counts as different.
 */
export function pickApart(designs: Design[], count: number, tried: Design[] = []): Design[] {
  const picked: Design[] = [];
  const stops = (d: Design) => d.visits.map((v) => v.id).join();
  for (const apart of [75, 45, 20, 0]) {
    for (const design of designs) {
      if (picked.length >= count) return picked;
      if (picked.includes(design)) continue;
      const others = [...tried, ...picked];
      const differs = (d: Design) =>
        apart > 0
          ? headingDifference(d.heading, design.heading) >= apart
          : stops(d) !== stops(design) && headingDifference(d.heading, design.heading) >= 5;
      if (others.every(differs)) picked.push(design);
    }
  }
  return picked;
}

export interface Reshape {
  start: LonLat;
  /** The loop as it is now, from start to start. */
  line: LonLat[];
  /** How long it is now, and how long it should become. */
  lengthM: number;
  targetM: number;
  /** Places the new loop must keep off, such as a road to avoid. */
  shun: LonLat[];
  wanted: Wanted[];
}

/** Smaller changes of length than this happen by themselves. */
const SAME_LENGTH = 0.07;
/** A new road across a loop is about this much longer than a straight line. */
const WINDING = 1.3;

/**
 * The rider's own loop, changed, in one or more ways. It is pinned to points of the old loop, which
 * are on roads that lead somewhere, so what wasn't asked to change mostly stays:
 *
 * - the same length: held all the way round;
 * - shorter: followed out and home again, with a cut across somewhere in between;
 * - longer: followed out and home again, with its far side pushed further away.
 *
 * Empty if a stop can't be fitted.
 */
export function reshape({ start, line, lengthM, targetM, shun, wanted }: Reshape): Design[] {
  const project = makeProjection(start);
  const back = (p: XY): LonLat => {
    const far = Math.hypot(p.x, p.y);
    return far === 0 ? start : destination(start, headingXY({ x: 0, y: 0 }, p), far);
  };
  const old = line.map(project);
  const along = lengths(old);
  const total = along.at(-1)!;
  if (total === 0) return [];
  // The line sent back from the browser has fewer points, so it measures a little short.
  const real = lengthM / total;
  const shunned = shun.map(project);
  const at = (m: number): XY =>
    old[
      Math.max(
        0,
        along.findIndex((a) => a >= m),
      )
    ]!;

  interface Shape {
    path: XY[];
    /** Points to route through, by how far along `path` they are. */
    pins: { m: number; at: XY }[];
  }
  const every = Math.min(6_000, Math.max(3_000, total / 9));
  const pinsBetween = (from: number, to: number, shift = 0) => {
    const count = Math.round((to - from) / every);
    return Array.from({ length: count }, (_, i) => from + ((i + 0.5) * (to - from)) / count).map((m) => ({
      m: m + shift,
      at: at(m),
    }));
  };
  const hold = (): Shape => ({ path: old, pins: pinsBetween(0, total) });

  /** Leaves out the part around `middle`, a share of the way round. */
  const cut = (middle: number, wantM: number): Shape | null => {
    const want = wantM / real;
    const size = (half: number) => {
      const [a, b] = [at((middle - half) * total), at((middle + half) * total)];
      const across = Math.hypot(a.x - b.x, a.y - b.y);
      return { across, length: total * (1 - 2 * half) + across * WINDING };
    };
    const most = Math.min(middle, 1 - middle) - 0.04;
    let half = 0.05;
    while (half < most && size(half).length > want) half += 0.01;
    if (size(half).length > want * 1.12) return null;
    const [from, to] = [(middle - half) * total, (middle + half) * total];
    const { across } = size(half);
    const path = [
      ...old.filter((_, i) => along[i]! <= from),
      at(from),
      at(to),
      ...old.filter((_, i) => along[i]! >= to),
    ];
    const shift = from + across - to;
    return {
      path,
      pins: [
        ...pinsBetween(0, from),
        // Nothing at the ends of the cut. The nearest road across may leave a little earlier, and a
        // point beyond it would mean riding out to it and back.
        ...pinsBetween(to, total, shift),
      ],
    };
  };

  /** Moves the far side away from the start, and leaves the roads near home as they are. */
  const stretch = (wantM: number): Shape => {
    const want = wantM / real;
    const push = (by: number) =>
      old.map((p, i) => {
        const share = along[i]! / total;
        const much = Math.max(0, Math.min(1, (Math.min(share, 1 - share) - 0.15) / 0.2));
        return { x: p.x * (1 + by * much), y: p.y * (1 + by * much) };
      });
    let by = 0;
    while (by < 1.5 && lengths(push(by)).at(-1)! < want) by += 0.02;
    const path = push(by);
    const newAlong = lengths(path);
    const pin = (share: number) => {
      const i = along.findIndex((a) => a >= share * total);
      return { m: newAlong[i]!, at: path[i]! };
    };
    return { path, pins: [0.14, 0.38, 0.62, 0.86].map(pin) };
  };

  const ways: { recipe: string; shape: (wantM: number) => Shape | null }[] =
    Math.abs(targetM / lengthM - 1) <= SAME_LENGTH
      ? [{ recipe: 'your loop', shape: hold }]
      : targetM < lengthM
        ? [
            { recipe: 'your loop, cut short', shape: (m) => cut(0.5, m) },
            { recipe: 'your loop, without its first part', shape: (m) => cut(0.36, m) },
            { recipe: 'your loop, without its last part', shape: (m) => cut(0.64, m) },
          ]
        : [{ recipe: 'your loop, made longer', shape: stretch }];

  return ways.flatMap(({ recipe, shape }): Design[] => {
    const first = shape(targetM);
    const stops = first && fitStops(first.path, wanted, project);
    if (!first || !stops) return [];
    const middle = {
      x: first.path.reduce((sum, p) => sum + p.x, 0) / first.path.length,
      y: first.path.reduce((sum, p) => sum + p.y, 0) / first.path.length,
    };
    const names = stops.map((s) => s.place.name ?? 'an unnamed stop').join(' and ');
    return [
      {
        recipe: names ? `${recipe}, through ${names}` : recipe,
        heading: headingXY({ x: 0, y: 0 }, middle),
        outlineM: targetM,
        visits: stops.map((s) => s.place),
        own: true,
        points: (outlineM) => {
          const { pins } = shape(outlineM) ?? first;
          return [
            ...pins
              .filter(({ m }) => stops.every((s) => Math.abs(s.m - m) > s.off + every * 0.4))
              .filter((pin) => shunned.every((s) => Math.hypot(s.x - pin.at.x, s.y - pin.at.y) > 200))
              .map(({ m, at }) => ({ m, at: back(at) })),
            ...stops.map(({ m, place }) => ({ m, at: place.at })),
          ]
            .sort((a, b) => a.m - b.m)
            .map((p) => p.at);
        },
      },
    ];
  });
}

/** The real places closest to a loop, one for each stop. Null if there isn't one for all of them. */
function fitStops(
  path: XY[],
  wanted: Wanted[],
  project: (p: LonLat) => XY,
): { m: number; off: number; place: Place }[] | null {
  const along = lengths(path);
  const total = along.at(-1)!;
  const stops: { m: number; off: number; place: Place }[] = [];
  for (const { options, where, now } of wanted) {
    let best: { m: number; off: number; place: Place; cost: number } | null = null;
    for (const place of options) {
      if (stops.some((s) => s.place.id === place.id)) continue;
      const { m, off } = nearestOn(path, along, project(place.at));
      const share = m / total;
      if (share < EDGE || share > 1 - EDGE || off > total * 0.12) continue;
      const cost = 2 * off + awkward(place, where, share, total, now);
      if (!best || cost < best.cost) best = { m, off, place, cost };
    }
    if (!best) return null;
    stops.push(best);
  }
  return stops;
}

/** What counts against a place besides how far away it is, in metres. */
function awkward(
  place: Place,
  where: Wanted['where'],
  share: number,
  totalM: number,
  now: string | undefined,
): number {
  return (
    (where === 'halfway' ? Math.max(0, Math.abs(share - 0.5) - 0.1) * totalM : 0) +
    (place.name ? 0 : 400) +
    // Without an entry in Wikidata there is nothing to tell about it, and often not much to see.
    (place.wikidata || (place.kind !== 'castle' && place.kind !== 'historic') ? 0 : 400) -
    (place.id === now ? 2_000 : 0)
  );
}

function lengths(line: XY[]): number[] {
  const along = [0];
  for (let i = 1; i < line.length; i++) {
    along.push(along[i - 1]! + Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.y - line[i - 1]!.y));
  }
  return along;
}

function nearestOn(line: XY[], along: number[], p: XY): { m: number; off: number } {
  let best = { m: 0, off: Infinity };
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const squared = dx * dx + dy * dy;
    const t = squared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / squared));
    const off = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    if (off < best.off) best = { m: along[i - 1]! + t * (along[i]! - along[i - 1]!), off };
  }
  return best;
}

/** Where a loop passes closest to a place: how far along, and how far off the route. */
export function passes(line: LonLat[], place: LonLat): { atM: number; offM: number } {
  const project = makeProjection(place);
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1]! + distanceM(line[i - 1]!, line[i]!));
  const { m, off } = nearestOn(line.map(project), along, { x: 0, y: 0 });
  return { atM: m, offM: off };
}
