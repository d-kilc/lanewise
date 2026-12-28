import { describe, expect, it } from 'vitest';
import { destination, distanceM } from '../src/geo/geometry';
import { findFingers } from '../src/loops/fingers';
import { ring } from '../src/loops/design';
import { bypassFlaws, generateLoops, nextHeadings, spreadHeadings } from '../src/loops/generate';
import { ascent, calmOf, measure } from '../src/loops/metrics';
import { findRepeats, sharedShare } from '../src/loops/overlap';
import { judge, pickDifferent } from '../src/loops/score';
import type { LoopTarget, Verdict } from '../src/loops/score';
import { trimDetours } from '../src/loops/trim';
import type { RoutingProvider } from '../src/routing/types';
import { LANE, SQUARE, START, squareWith, thereAndBack, toRoute, walk } from './shapes';

const target: LoopTarget = { distanceM: 10_000, bike: 'hybrid', hills: 'any', quiet: true };
const pointsOf = (path: Parameters<typeof toRoute>[0]) => toRoute(path).points;

describe('finding repeated ground', () => {
  it('finds nothing in a clean loop', () => {
    expect(findRepeats(pointsOf(SQUARE))).toEqual([]);
  });

  it('finds an out-and-back spur and its one-way length', () => {
    const repeats = findRepeats(pointsOf(squareWith((j) => thereAndBack(walk([[270, 600]], j)))));
    expect(repeats).toHaveLength(1);
    expect(repeats[0]).toMatchObject({ kind: 'spur', direction: 'opposite' });
    expect(repeats[0]!.toM - repeats[0]!.fromM).toBeCloseTo(600, -2);
  });

  it('finds a road ridden out and back with a loop at the far end', () => {
    const stem = walk([[270, 1000]]);
    const path = [...stem, ...walk([[0, 1500], [270, 1500], [180, 1500], [90, 1500]], stem.at(-1)).slice(1), ...stem.slice(0, -1).reverse()]; // prettier-ignore
    const repeats = findRepeats(pointsOf(path));
    expect(repeats).toHaveLength(1);
    expect(repeats[0]!.kind).toBe('start');
    expect(repeats[0]!.toM - repeats[0]!.fromM).toBeCloseTo(1000, -2);
  });

  it('counts coming back on the other side of a dual carriageway', () => {
    const out = walk([[0, 3000]]);
    const across = destination(out.at(-1)!, 90, 15);
    const path = [...out, across, ...walk([[180, 3000]], across).slice(1)];
    const repeated = findRepeats(pointsOf(path)).reduce((s, r) => s + r.toM - r.fromM, 0);
    expect(repeated).toBeGreaterThan(2500);
  });

  it('does not mistake mountain hairpins for a spur', () => {
    const path = walk([[80, 400], [280, 400], [80, 400], [280, 400], [80, 400]]); // prettier-ignore
    expect(findRepeats(pointsOf(path))).toEqual([]);
  });

  it('does not count simply crossing its own path', () => {
    const path = walk([[0, 2000], [90, 1000], [180, 1000], [270, 2000], [180, 1000], [90, 1000]]); // prettier-ignore
    const repeated = findRepeats(pointsOf(path)).reduce((s, r) => s + r.toM - r.fromM, 0);
    expect(repeated).toBeLessThan(80);
  });
});

describe('trimming detours', () => {
  it('cuts a dead-end spur and leaves the original loop', () => {
    const { route, trims } = trimDetours(toRoute(squareWith((j) => thereAndBack(walk([[270, 600]], j)))));
    expect(trims).toHaveLength(1);
    expect(trims[0]!.removedM).toBeCloseTo(1200, -2);
    expect(route.points.map((p) => [p.lon, p.lat])).toEqual(SQUARE.map((p) => [...p]));
    expect(route.edges).toHaveLength(route.points.length - 1);
  });

  it('cuts a spur that ends in a small turning loop', () => {
    const detour = (j: Parameters<typeof walk>[1]) => {
      const stem = walk([[270, 800]], j);
      return [...stem, ...walk([[0, 100], [270, 100], [180, 100], [90, 100]], stem.at(-1)).slice(1), ...stem.slice(0, -1).reverse()]; // prettier-ignore
    };
    const { route } = trimDetours(toRoute(squareWith(detour)));
    expect(measure(route).distanceM).toBeCloseTo(10_000, -2);
    expect(findRepeats(route.points)).toEqual([]);
  });

  it('keeps a spur that reaches a stop the rider asked for', () => {
    const cafe = destination(SQUARE[25]!, 270, 600);
    const path = squareWith((j) => thereAndBack(walk([[270, 600]], j)));
    expect(trimDetours(toRoute(path), { keep: [cafe] }).trims).toEqual([]);
  });

  it('never leaves a jump between neighbouring points', () => {
    const path = squareWith((j) =>
      thereAndBack(
        walk(
          [
            [270, 300],
            [200, 250],
          ],
          j,
        ),
      ),
    );
    const { route } = trimDetours(toRoute(path));
    for (let i = 1; i < route.points.length; i++) {
      const a = route.points[i - 1]!;
      const b = route.points[i]!;
      expect(distanceM([a.lon, a.lat], [b.lon, b.lat])).toBeLessThan(60);
    }
  });

  it('leaves a pure out-and-back alone, so it is judged for what it is', () => {
    const route = toRoute(thereAndBack(walk([[0, 5000]])));
    expect(trimDetours(route)).toEqual({ route, trims: [] });
  });

  it('does not touch a clean loop', () => {
    const route = toRoute(SQUARE);
    expect(trimDetours(route)).toEqual({ route, trims: [] });
  });
});

describe('finding narrow detours', () => {
  /** 1.5 km up one road, 200 m across, and back down the next. */
  const withFinger = squareWith((j) => [...walk([[270, 1500], [0, 200], [90, 1500]], j)]); // prettier-ignore

  it('finds a ride up one road and back down its neighbour', () => {
    const fingers = findFingers(pointsOf(withFinger));
    expect(fingers).toHaveLength(1);
    expect(fingers[0]!.wasteM).toBeGreaterThan(2500);
    expect(fingers[0]!.gapM).toBeLessThan(300);
  });

  it('leaves ordinary corners and mountain hairpins alone', () => {
    expect(findFingers(pointsOf(SQUARE))).toEqual([]);
    const hairpins = walk([[80, 400], [280, 400], [80, 400], [280, 400], [80, 400], [280, 400], [80, 400]]); // prettier-ignore
    expect(
      findFingers(pointsOf([...walk([[90, 5000]]), ...hairpins.map((p) => [p[0] + 0.0718, p[1]] as const)])),
    ).toEqual([]);
  });

  it('bypasses the detour using points that are on the ride', () => {
    const route = toRoute(withFinger);
    const metrics = measure(route);
    const tip = destination(SQUARE[25]!, 270, 1500);
    const corner = SQUARE[100]!;
    const via = bypassFlaws({ route, metrics, waypoints: [tip, corner] });
    const onRide = new Set(withFinger.map((p) => p.join()));
    expect(via.every((p) => onRide.has(p.join()))).toBe(true);
    expect(via.some((p) => distanceM(p, tip) < 1000)).toBe(false);
    expect(via.some((p) => distanceM(p, corner) < 1)).toBe(true);
  });

  it('bypasses a footpath in open country but not the town centre at the start', () => {
    const route = toRoute(SQUARE);
    // Points are 50 m apart: walk the first 400 m, then a 500 m field path at 5 km.
    route.edges.forEach((edge, i) => {
      edge.rideable = !(i < 8 || (i >= 100 && i < 110));
    });
    const metrics = measure(route);
    expect(metrics.walkNearStartM).toBeCloseTo(400, -2);
    expect(metrics.walkM).toBeCloseTo(500, -2);
    const onPath = SQUARE[105]!;
    const corner = SQUARE[50]!;
    const via = bypassFlaws({ route, metrics, waypoints: [corner, onPath] });
    expect(via).toHaveLength(3);
    expect(Math.min(...via.map((p) => distanceM(p, onPath)))).toBeGreaterThan(900);
  });

  it('does not reject a loop for a short walk out of the town centre', () => {
    const route = toRoute(SQUARE);
    route.edges.forEach((edge, i) => {
      edge.rideable = i >= 14;
    });
    expect(judge(measure(route), target).rejected).toEqual([]);
  });
});

describe('measuring', () => {
  it('ignores elevation wobble but counts real climbs', () => {
    const at = (eles: number[]) => eles.map((ele) => ({ lon: 0, lat: 0, ele }));
    expect(ascent(at([10, 12, 10, 12, 10, 12, 10]))).toBe(0);
    expect(ascent(at([10, 60, 20, 70]))).toBe(100);
    expect(ascent(at([10, 40, 38, 80, 10]))).toBe(70);
  });

  it('only calls a road quiet when the data supports it', () => {
    expect(calmOf({ ...LANE, road: 'lane' })).toBe('quiet');
    expect(calmOf({ ...LANE, road: 'tertiary' })).toBe('moderate');
    expect(calmOf({ ...LANE, road: 'tertiary', traffic: 6 })).toBe('busy');
    expect(calmOf({ ...LANE, road: 'secondary' })).toBe('busy');
    expect(calmOf({ ...LANE, road: 'secondary', paintedLane: true })).toBe('moderate');
    expect(calmOf({ ...LANE, road: 'main', paintedLane: true })).toBe('busy');
    expect(calmOf({ ...LANE, road: 'main', separatedTrack: true })).toBe('quiet');
    // openrouteservice can't tell a B-road from a lane, so we don't pretend to know.
    expect(calmOf({ ...LANE, road: 'road' })).toBe('unknown');
  });

  it('joins busy stretches split only by a junction', () => {
    const route = toRoute(SQUARE);
    route.edges.forEach((edge, i) => {
      if (i < 40 && i !== 20) edge.road = 'main';
    });
    const metrics = measure(route);
    expect(metrics.busyStretches).toHaveLength(1);
    expect(metrics.longestBusyM).toBeCloseTo(2000, -2);
    expect(metrics.mainRoadM).toBeCloseTo(1950, -2);
  });

  it('gives a square loop a high roundness and an out-and-back none', () => {
    expect(measure(toRoute(SQUARE)).roundness).toBeCloseTo(Math.PI / 4, 1);
    expect(measure(toRoute(thereAndBack(walk([[0, 5000]])))).roundness).toBeCloseTo(0, 2);
  });
});

describe('judging', () => {
  const reasons = (verdict: Verdict) => verdict.rejected.map((r) => r.reason).join('; ');

  it('passes a clean, quiet loop of the right length with full marks', () => {
    const verdict = judge(measure(toRoute(SQUARE)), target);
    expect(verdict.rejected).toEqual([]);
    expect(verdict.score).toBeGreaterThan(95);
  });

  it.each([
    ['wrong length', toRoute(SQUARE), { ...target, distanceM: 20_000 }, /shorter than asked/],
    ['an out-and-back', toRoute(thereAndBack(walk([[0, 5000]]))), target, /same ground twice/],
    ['a main road', toRoute(SQUARE, { ...LANE, road: 'main' }), target, /main roads/],
    [
      'a dirt track on a road bike',
      toRoute(SQUARE, { ...LANE, surface: 'unpaved' }),
      { ...target, bike: 'road' as const },
      /unpaved/,
    ],
    ['a ferry', toRoute(SQUARE, { ...LANE, road: 'ferry' }), target, /ferry/],
  ])('rejects %s and says why', (_, route, wanted, reason) => {
    expect(reasons(judge(measure(route), wanted))).toMatch(reason);
  });

  it('is stricter about traffic when quiet roads were asked for', () => {
    const route = toRoute(SQUARE);
    route.edges.forEach((edge, i) => {
      if (i < 30) edge.road = 'main'; // 1.5 of 10 km
    });
    const metrics = measure(route);
    const strict = judge(metrics, target);
    const relaxed = judge(metrics, { ...target, quiet: false });
    expect(reasons(strict)).toBe('15% is on main roads');
    expect(relaxed.rejected).toEqual([]);
    expect(relaxed.score).toBeGreaterThan(strict.score);
  });

  it('minds gravel on a road bike but not on a hybrid', () => {
    const route = toRoute(SQUARE);
    route.edges.forEach((edge, i) => {
      if (i >= 60 && i < 76) edge.surface = 'unpaved'; // 0.8 of 10 km
    });
    const metrics = measure(route);
    expect(metrics.unpavedStretches).toHaveLength(1);
    expect(judge(metrics, target).rejected).toEqual([]);
    expect(judge(metrics, { ...target, bike: 'road' }).rejected).toEqual([
      { reason: "8% is probably unpaved, which doesn't suit a road bike", near: true, traffic: false },
    ]);
  });

  it('offers only loops that differ', () => {
    const make = (path: Parameters<typeof toRoute>[0]) => {
      const route = toRoute(path);
      const metrics = measure(route);
      return { route, metrics, verdict: judge(metrics, target) };
    };
    const north = make(SQUARE);
    const sameButReversed = make([...SQUARE].reverse());
    const south = make(walk([[180, 2500], [270, 2500], [0, 2500], [90, 2500]])); // prettier-ignore
    expect(sharedShare(north.route.points, sameButReversed.route.points)).toBeCloseTo(1, 1);
    const { picked, metRequest, tooSimilar } = pickDifferent([north, sameButReversed, south]);
    expect(picked).toEqual([north, south]);
    expect(metRequest).toBe(true);
    expect(tooSimilar).toHaveLength(1);
  });

  describe('when nothing fits the request', () => {
    /** A square loop with this many metres of main road at its start. */
    const withMainRoad = (metres: number) => {
      const route = toRoute(SQUARE);
      route.edges.forEach((edge, i) => {
        if (i * 50 < metres) edge.road = 'main';
      });
      const metrics = measure(route);
      return { route, metrics, verdict: judge(metrics, target) };
    };

    it('offers the closest loop, and says it falls short', () => {
      const near = withMainRoad(1500);
      expect(reasons(near.verdict)).toBe('15% is on main roads');
      expect(pickDifferent([near])).toMatchObject({ picked: [near], metRequest: false });
    });

    it('never puts a near miss beside a loop that passed', () => {
      const good = withMainRoad(0);
      expect(pickDifferent([withMainRoad(1500), good]).picked).toEqual([good]);
    });

    it('offers nothing rather than a loop that is mostly main road', () => {
      expect(pickDifferent([withMainRoad(4000)]).picked).toEqual([]);
    });
  });
});

describe('choosing where to look next', () => {
  it('goes between the directions that worked and away from the ones that did not', () => {
    // North-east was good, west was fair and south-east was the sea.
    const next = nextHeadings([{ heading: 30, worth: 70 }, { heading: 150, worth: 0 }, { heading: 270, worth: 45 }]); // prettier-ignore
    expect(next).toEqual([330, 90, 210]);
  });

  it('stays on land, and gives up on a gap that is all water', () => {
    const tried = [{ heading: 30, worth: 50 }, { heading: 90, worth: 50 }, { heading: 330, worth: 50 }]; // prettier-ignore
    expect(nextHeadings(tried, [0, 30, 60, 90, 120, 330]).sort((a, b) => a - b)).toEqual([0, 60, 120]);
    expect(nextHeadings(tried, [30, 60, 90, 330])).toEqual([60]);
  });

  it('spreads the first directions as far apart as the land allows', () => {
    const everywhere = Array.from({ length: 12 }, (_, i) => (30 + 30 * i) % 360);
    expect(spreadHeadings(everywhere, 3)).toEqual([30, 150, 270]);
    expect(spreadHeadings([30, 60, 90, 300, 330, 0], 3)).toEqual([30, 90, 300]);
    expect(spreadHeadings([60, 90], 3)).toEqual([60, 90]);
  });

  it('spends no routing calls on directions that end in the sea', async () => {
    const asked: number[] = [];
    const provider: RoutingProvider = {
      id: 'fake',
      attribution: '',
      through: async ({ waypoints }) => {
        asked.push(Math.sign(waypoints[2]![0] - START[0]));
        return { route: toRoute(SQUARE), reported: { distanceM: 10_000, ascentM: 0 } };
      },
      roundTrip: () => Promise.reject(new Error('not used')),
      // Everything west of the start is water.
      hasRoadNear: async (points) => points.map(([lon]) => lon > START[0] - 0.02),
    };
    await generateLoops(provider, {
      start: START,
      target: { ...target, distanceM: 30_000 },
      strategy: 'ring',
    });
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.length).toBeLessThanOrEqual(6);
    expect(asked.every((side) => side > 0)).toBe(true);
  });
});

describe('ring points', () => {
  it('sit on a circle through the start with the requested perimeter', () => {
    const points = ring(START, 90, 30_000, 3);
    const radius = 30_000 / (2 * Math.PI);
    const centre = destination(START, 90, radius);
    for (const p of [START, ...points]) expect(distanceM(p, centre)).toBeCloseTo(radius, -1);
    // The middle point is the far side of the circle, in the direction asked for.
    expect(distanceM(START, points[1]!)).toBeCloseTo(2 * radius, -1);
    expect(points[1]![0]).toBeGreaterThan(START[0]);
  });
});
