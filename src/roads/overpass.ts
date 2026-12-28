import { z } from 'zod';
import { distanceM, headingDifference, headingXY, makeProjection, pointToSegmentM } from '../geo/geometry';
import type { LonLat, XY } from '../geo/geometry';
import { askOverpass, boxAround } from '../overpass';
import type { OverpassOptions } from '../overpass';
import type { RoadClass, Route, RouteEdge } from '../routing/types';
import { sameRoad } from './names';
import type { RoadIndex, RoadSource } from './types';

const Ways = z.object({
  elements: z.array(
    z.object({
      tags: z.record(z.string(), z.string()),
      geometry: z.array(z.object({ lat: z.number(), lon: z.number() })),
    }),
  ),
});
type Way = z.infer<typeof Ways>['elements'][number];

const CLASS: Record<string, RoadClass> = {
  trunk: 'main',
  primary: 'main',
  secondary: 'secondary',
  tertiary: 'tertiary',
};

/** Between blocks on a road to avoid. Close enough to stop a route following it, and still cross it. */
export const BLOCK_EVERY_M = 300;
export const BLOCK_RADIUS_M = 12;

const CELL_M = 200;
/** Engine geometry comes from the same map, so a matching road is almost exactly underneath. */
const MATCH_M = 9;

interface Segment {
  a: XY;
  b: XY;
  facts: Pick<RouteEdge, 'road' | 'name' | 'separatedTrack' | 'paintedLane'>;
}

export function indexRoads(ways: Way[], centre: LonLat, reachM: number): RoadIndex {
  const project = makeProjection(centre);
  const grid = new Map<string, Segment[]>();
  const cell = (n: number) => Math.floor(n / CELL_M);

  for (const { tags, geometry } of ways) {
    const road = CLASS[(tags['highway'] ?? '').replace(/_link$/, '')];
    if (!road) continue;
    const alongside = ['cycleway', 'cycleway:left', 'cycleway:right', 'cycleway:both'].map(
      (key) => tags[key],
    );
    const facts = {
      road,
      name: tags['name'] ?? tags['ref'] ?? null,
      separatedTrack: alongside.includes('track'),
      paintedLane: alongside.includes('lane') || alongside.includes('shoulder'),
    };
    const points = geometry.map((p) => project([p.lon, p.lat]));
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const segment = { a, b, facts };
      for (let x = cell(Math.min(a.x, b.x)); x <= cell(Math.max(a.x, b.x)); x++) {
        for (let y = cell(Math.min(a.y, b.y)); y <= cell(Math.max(a.y, b.y)); y++) {
          const key = `${x},${y}`;
          const list = grid.get(key);
          if (list) list.push(segment);
          else grid.set(key, [segment]);
        }
      }
    }
  }

  function under(from: XY, to: XY): Segment | null {
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const heading = headingXY(from, to);
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    let best: Segment | null = null;
    let bestM = MATCH_M;
    for (let x = cell(middle.x - MATCH_M); x <= cell(middle.x + MATCH_M); x++) {
      for (let y = cell(middle.y - MATCH_M); y <= cell(middle.y + MATCH_M); y++) {
        for (const segment of grid.get(`${x},${y}`) ?? []) {
          const metres = pointToSegmentM(middle, segment.a, segment.b);
          if (metres >= bestM) continue;
          // A road that is merely being crossed points another way. Tiny edges have no reliable heading.
          const turn = headingDifference(heading, headingXY(segment.a, segment.b));
          if (length > 8 && Math.min(turn, 180 - turn) > 25) continue;
          best = segment;
          bestM = metres;
        }
      }
    }
    return best;
  }

  const inArea = (p: XY) => Math.abs(p.x) <= reachM && Math.abs(p.y) <= reachM;

  return {
    named(name) {
      const spots: LonLat[] = [];
      for (const { tags, geometry } of ways) {
        const names = [tags['name'], tags['ref']].filter((n) => n !== undefined);
        if (!names.some((n) => sameRoad(n, name))) continue;
        let since = Infinity;
        for (let i = 1; i < geometry.length; i++) {
          const [a, b] = [geometry[i - 1]!, geometry[i]!];
          const length = distanceM([a.lon, a.lat], [b.lon, b.lat]);
          since += length;
          // Any point of a road can be a junction, so a block goes between two of them, and the ride
          // can still cross.
          if (since < BLOCK_EVERY_M || length < 4 * BLOCK_RADIUS_M) continue;
          const at: LonLat = [(a.lon + b.lon) / 2, (a.lat + b.lat) / 2];
          // The two sides of a dual carriageway need only one.
          if (spots.every((s) => distanceM(s, at) > BLOCK_EVERY_M * 0.6)) spots.push(at);
          since = 0;
        }
      }
      return spots.sort((a, b) => distanceM(centre, a) - distanceM(centre, b));
    },
    refine(route: Route): Route {
      const points = route.points.map((p) => project([p.lon, p.lat]));
      const edges = route.edges.map((edge, i): RouteEdge => {
        if (edge.road !== 'road' && edge.road !== 'main' && edge.road !== 'unknown') return edge;
        // Nothing is known about roads further out, so they stay as vague as they were.
        if (!inArea(points[i]!) || !inArea(points[i + 1]!)) return edge;
        const match = under(points[i]!, points[i + 1]!);
        if (match) return { ...edge, ...match.facts, name: edge.name ?? match.facts.name };
        // Every bigger road in the area is in the index, so what is left is a minor one.
        return edge.road === 'road' ? { ...edge, road: 'lane' } : edge;
      });
      return { points: route.points, edges };
    },
  };
}

export function createOverpassRoads(options: OverpassOptions = {}): RoadSource {
  return {
    attribution: '© OpenStreetMap contributors',
    async around(centre, reachM) {
      const query = `[out:json][timeout:15];way["highway"~"^(trunk|primary|secondary|tertiary)(_link)?$"](${boxAround(centre, reachM)});out tags geom qt;`;
      return indexRoads(Ways.parse(await askOverpass(query, 25_000, options)).elements, centre, reachM);
    },
  };
}
