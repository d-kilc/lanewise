import { z } from 'zod';
import { destination, headingDifference, headingXY, makeProjection, pointToSegmentM } from '../geo/geometry';
import type { LonLat, XY } from '../geo/geometry';
import type { FetchLike, RoadClass, Route, RouteEdge } from '../routing/types';
import type { RoadIndex, RoadSource } from './types';

const Response = z.object({
  // Overpass answers 200 even when it gives up halfway, and says so here.
  remark: z.string().optional(),
  elements: z.array(
    z.object({
      tags: z.record(z.string(), z.string()),
      geometry: z.array(z.object({ lat: z.number(), lon: z.number() })),
    }),
  ),
});
type Way = z.infer<typeof Response>['elements'][number];

const CLASS: Record<string, RoadClass> = {
  trunk: 'main',
  primary: 'main',
  secondary: 'secondary',
  tertiary: 'tertiary',
};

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

export function createOverpassRoads(options: { baseUrl?: string; fetch?: FetchLike } = {}): RoadSource {
  const baseUrl = options.baseUrl ?? 'https://overpass-api.de/api/interpreter';
  const doFetch: FetchLike = options.fetch ?? fetch;
  return {
    attribution: '© OpenStreetMap contributors',
    async around(centre, reachM) {
      // Rounded outwards to about 1 km, so nearby requests can share a saved answer.
      const edge = (bearing: number, axis: 0 | 1, round: (n: number) => number) =>
        (round(destination(centre, bearing, reachM)[axis] * 100) / 100).toFixed(2);
      const box = [
        edge(180, 1, Math.floor),
        edge(270, 0, Math.floor),
        edge(0, 1, Math.ceil),
        edge(90, 0, Math.ceil),
      ];
      const query = `[out:json][timeout:15];way["highway"~"^(trunk|primary|secondary|tertiary)(_link)?$"](${box.join(',')});out tags geom qt;`;
      const response = await doFetch(baseUrl, {
        method: 'POST',
        headers: { 'User-Agent': 'lanewise/0.1' },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(18_000),
      });
      if (!response.ok) throw new Error(`Overpass answered ${response.status}`);
      const parsed = Response.parse(await response.json());
      // Half an answer would make missing main roads look like quiet lanes.
      if (parsed.remark) throw new Error(`Overpass gave up: ${parsed.remark.slice(0, 120)}`);
      return indexRoads(parsed.elements, centre, reachM);
    },
  };
}
