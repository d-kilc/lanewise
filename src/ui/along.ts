import { distanceM } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import type { Runs } from '../plan/result';

/** Turns a loop's line, heights and runs into what the profile and the map need to draw. */

/** Distance ridden at each point, in metres. */
export function measure(line: LonLat[]): number[] {
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1]! + distanceM(line[i - 1]!, line[i]!));
  return along;
}

/** The last point reached after riding `m` metres. */
export function indexAt(along: number[], m: number): number {
  let low = 0;
  let high = along.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (along[middle]! <= m) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The exact position after `m` metres, between two points if need be. */
export function positionAt(line: LonLat[], along: number[], m: number): LonLat {
  const i = Math.min(indexAt(along, m), line.length - 2);
  const [a, b] = [line[i]!, line[i + 1]!];
  const length = along[i + 1]! - along[i]!;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, (m - along[i]!) / length));
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function heightAt(heights: (number | null)[], along: number[], m: number): number | null {
  const i = Math.min(indexAt(along, m), heights.length - 2);
  const [a, b] = [heights[i], heights[i + 1]];
  if (typeof a !== 'number' || typeof b !== 'number') return a ?? b ?? null;
  const length = along[i + 1]! - along[i]!;
  return length === 0 ? a : a + ((b - a) * (m - along[i]!)) / length;
}

/** Slope around a point in percent, uphill positive. Averaged, because map heights are rough. */
export function slopeAt(heights: (number | null)[], along: number[], m: number, reachM = 100): number | null {
  const from = Math.max(0, m - reachM);
  const to = Math.min(along.at(-1)!, m + reachM);
  const [a, b] = [heightAt(heights, along, from), heightAt(heights, along, to)];
  return a === null || b === null || to === from ? null : ((b - a) / (to - from)) * 100;
}

export function valueAt<T>(runs: Runs<T>, edge: number): T | undefined {
  return runs.find(([end]) => edge < end)?.[1] ?? runs.at(-1)?.[1];
}

export interface Stretch {
  fromM: number;
  toM: number;
  from: number;
  to: number;
}

/** Where along the ride a value applies, such as "busy". `from` and `to` are point indexes. */
export function stretchesOf<T>(runs: Runs<T>, along: number[], wanted: T): Stretch[] {
  let from = 0;
  const found: Stretch[] = [];
  for (const [end, value] of runs) {
    if (value === wanted) found.push({ from, to: end, fromM: along[from]!, toM: along[end]! });
    from = end;
  }
  return found;
}

/**
 * The heights shown on the axis, in metres. At least 60 m tall, so a flat ride looks flat and isn't
 * stretched into mountains. `unitM` is a metre or a foot, and the ticks are round in that unit.
 */
export function heightScale(
  heights: (number | null)[],
  unitM = 1,
): { low: number; high: number; ticks: number[] } | null {
  const known = heights.filter((h): h is number => h !== null).map((h) => h / unitM);
  if (known.length === 0) return null;
  const min = Math.min(...known);
  const max = Math.max(...known);
  const least = 60 / unitM;
  const step = [20, 25, 50, 100, 200, 250, 500, 1_000, 2_000].find((s) => Math.max(least, max - min) / s <= 3.2) ?? 5_000; // prettier-ignore
  const low = Math.floor(min / step) * step;
  const high = Math.max(Math.ceil(max / step) * step, low + step * Math.ceil(least / step));
  const ticks: number[] = [];
  for (let h = low; h <= high; h += step) ticks.push(h * unitM);
  return { low: low * unitM, high: high * unitM, ticks };
}

/** Round distances for the bottom axis, in metres. `unitM` is a kilometre or a mile. */
export function distanceTicks(totalM: number, unitM: number, most: number): number[] {
  const total = totalM / unitM;
  const step = [1, 2, 5, 10, 20, 25, 50].find((s) => total / s <= most) ?? 50;
  const ticks: number[] = [];
  for (let d = 0; d <= total; d += step) ticks.push(d * unitM);
  return ticks;
}

/** The point furthest from the start, which is where a loop's label is easiest to tell apart. */
export function farthestPoint(line: LonLat[]): LonLat {
  const start = line[0]!;
  let best = start;
  let most = -1;
  for (const p of line) {
    const d = distanceM(start, p);
    if (d > most) [best, most] = [p, d];
  }
  return best;
}
