import { distanceM, headingDifference, headingXY, makeProjection, pointToSegmentM } from '../geo/geometry';
import type { LonLat, XY } from '../geo/geometry';
import type { RoutePoint } from '../routing/types';

/** Two passes this close, in line with each other, count as the same road corridor. */
const CORRIDOR_M = 20;
/** Two passes this close are the same carriageway. */
const SAME_ROAD_M = 3;
const ALIGNED_DEG = 30;
const PIECE_M = 15;
const CELL_M = 50;

/** A short piece of a route, with its position in metres along that route. */
interface Piece {
  a: XY;
  b: XY;
  mid: XY;
  heading: number;
  from: number;
  to: number;
}

const toLonLat = (p: RoutePoint): LonLat => [p.lon, p.lat];

function toPieces(points: RoutePoint[], project: (p: LonLat) => XY): Piece[] {
  const pieces: Piece[] = [];
  let along = 0;
  for (let i = 1; i < points.length; i++) {
    const p = toLonLat(points[i - 1]!);
    const q = toLonLat(points[i]!);
    const length = distanceM(p, q);
    if (length === 0) continue;
    const start = project(p);
    const end = project(q);
    const n = Math.ceil(length / PIECE_M);
    const at = (k: number): XY => ({
      x: start.x + ((end.x - start.x) * k) / n,
      y: start.y + ((end.y - start.y) * k) / n,
    });
    const heading = headingXY(start, end);
    for (let k = 0; k < n; k++) {
      pieces.push({
        a: at(k),
        b: at(k + 1),
        mid: at(k + 0.5),
        heading,
        from: along + (length * k) / n,
        to: along + (length * (k + 1)) / n,
      });
    }
    along += length;
  }
  return pieces;
}

class Grid {
  private readonly cells = new Map<string, number[]>();

  constructor(pieces: Piece[]) {
    pieces.forEach((piece, i) => {
      const key = this.key(piece.mid, 0, 0);
      const cell = this.cells.get(key);
      if (cell) cell.push(i);
      else this.cells.set(key, [i]);
    });
  }

  *near(p: XY): Generator<number> {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) yield* this.cells.get(this.key(p, dx, dy)) ?? [];
    }
  }

  private key(p: XY, dx: number, dy: number): string {
    return `${Math.floor(p.x / CELL_M) + dx},${Math.floor(p.y / CELL_M) + dy}`;
  }
}

export interface RepeatedSection {
  /** Position of the second pass, in metres from the start. */
  fromM: number;
  toM: number;
  /** Position of the first pass over the same ground. */
  firstFromM: number;
  firstToM: number;
  direction: 'opposite' | 'same';
  /**
   * - `spur`: out along a road, turn round, straight back.
   * - `start`: the loop leaves and returns along the same road.
   * - `doubling-back`: any other stretch covered twice.
   */
  kind: 'spur' | 'start' | 'doubling-back';
}

/** Finds stretches where the route covers ground it has already covered. */
export function findRepeats(points: RoutePoint[]): RepeatedSection[] {
  const project = makeProjection(toLonLat(points[0]!));
  const pieces = toPieces(points, project);
  const total = pieces.at(-1)?.to ?? 0;
  const grid = new Grid(pieces);

  interface Hit {
    piece: Piece;
    first: Piece;
    opposite: boolean;
  }
  const hits: Hit[] = [];
  pieces.forEach((piece, i) => {
    let best: { first: Piece; opposite: boolean; distance: number } | null = null;
    for (const j of grid.near(piece.mid)) {
      if (j >= i) continue;
      const first = pieces[j]!;
      const gap = piece.from - first.to;
      const turn = headingDifference(piece.heading, first.heading);
      const opposite = turn >= 180 - ALIGNED_DEG;
      if (!opposite && turn > ALIGNED_DEG) continue;
      const distance = pointToSegmentM(piece.mid, first.a, first.b);
      // Hairpins fold a road back close to itself without repeating it, so passes that are
      // near each other along the ride must be on exactly the same line to count.
      const sameRoad = distance <= SAME_ROAD_M && (opposite || gap > 100);
      const sameCorridor = distance <= CORRIDOR_M && gap > 300;
      if (!sameRoad && !sameCorridor) continue;
      if (!best || distance < best.distance) best = { first, opposite, distance };
    }
    if (best) hits.push({ piece, first: best.first, opposite: best.opposite });
  });

  const sections: RepeatedSection[] = [];
  let run: Hit[] = [];
  const flush = () => {
    const head = run[0];
    const tail = run.at(-1);
    run = [];
    if (!head || !tail || tail.piece.to - head.piece.from < 40) return;
    const direction = head.opposite ? 'opposite' : 'same';
    const firstFromM = Math.min(head.first.from, tail.first.from);
    const firstToM = Math.max(head.first.to, tail.first.to);
    const turnaround = head.piece.from - head.first.to;
    const touchesStart = firstFromM < 60 && total - tail.piece.to < 60;
    sections.push({
      fromM: head.piece.from,
      toM: tail.piece.to,
      firstFromM,
      firstToM,
      direction,
      kind: touchesStart
        ? 'start'
        : direction === 'opposite' && turnaround < 150
          ? 'spur'
          : 'doubling-back',
    });
  };
  for (const hit of hits) {
    const previous = run.at(-1);
    const continues =
      previous !== undefined &&
      hit.opposite === previous.opposite &&
      hit.piece.from - previous.piece.to < 30 &&
      Math.abs(hit.first.from - previous.first.from) < 90;
    if (!continues) flush();
    run.push(hit);
  }
  flush();
  return sections;
}

/** Share of route `a` that runs along the same roads as route `b`, from 0 to 1. */
export function sharedShare(a: RoutePoint[], b: RoutePoint[]): number {
  const project = makeProjection(toLonLat(a[0]!));
  const piecesA = toPieces(a, project);
  const piecesB = toPieces(b, project);
  const grid = new Grid(piecesB);
  let shared = 0;
  let total = 0;
  for (const piece of piecesA) {
    const length = piece.to - piece.from;
    total += length;
    for (const j of grid.near(piece.mid)) {
      const other = piecesB[j]!;
      const turn = headingDifference(piece.heading, other.heading);
      if (turn > ALIGNED_DEG && turn < 180 - ALIGNED_DEG) continue;
      if (pointToSegmentM(piece.mid, other.a, other.b) <= CORRIDOR_M) {
        shared += length;
        break;
      }
    }
  }
  return total === 0 ? 0 : shared / total;
}
