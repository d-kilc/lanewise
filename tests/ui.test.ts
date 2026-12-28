import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LonLat } from '../src/geo/geometry';
import type { SavedExample } from '../src/examples/list';
import type { PlanEvent } from '../src/plan/result';
import { distanceTicks, heightAt, heightScale, indexAt, measure, positionAt, slopeAt, stretchesOf, valueAt } from '../src/ui/along'; // prettier-ignore
import { readEvents } from '../src/ui/stream';
import { plannerReducer } from '../src/ui/use-planner';
import type { PlannerState } from '../src/ui/use-planner';

describe('drawing a loop', () => {
  // Four points about 1,112 m apart, heading north.
  const line: LonLat[] = [0, 0.01, 0.02, 0.03].map((lat) => [0, lat]);
  const along = measure(line);
  const heights = [100, 200, 200, 150];

  it('finds the place, height and slope at any distance', () => {
    expect(along.at(-1)).toBeCloseTo(3_336, -1);
    expect(indexAt(along, 0)).toBe(0);
    expect(indexAt(along, 1_200)).toBe(1);
    expect(indexAt(along, 99_999)).toBe(3);
    expect(positionAt(line, along, 1_668)[1]).toBeCloseTo(0.015, 4);
    expect(heightAt(heights, along, along[1]! / 2)).toBeCloseTo(150, 5);
    expect(slopeAt(heights, along, along[1]! / 2)).toBeCloseTo(9, 0);
    expect(slopeAt(heights, along, along[3]!)).toBeCloseTo(-4.5, 1);
  });

  it('copes with missing heights', () => {
    expect(heightAt([null, 200, 200, 150], along, 10)).toBe(200);
    expect(heightScale([null, null])).toBeNull();
  });

  it('turns runs back into stretches', () => {
    const runs: [number, string][] = [
      [1, 'quiet'],
      [3, 'busy'],
    ];
    expect(valueAt(runs, 0)).toBe('quiet');
    expect(valueAt(runs, 2)).toBe('busy');
    expect(stretchesOf(runs, along, 'busy')).toMatchObject([{ from: 1, to: 3, fromM: along[1] }]);
  });

  it('keeps flat rides looking flat, with round numbers in either unit', () => {
    const flat = heightScale([1, 4, 2])!;
    expect(flat.high - flat.low).toBeGreaterThanOrEqual(60);
    expect(heightScale([10, 527])!.ticks).toEqual([0, 200, 400, 600]);
    const feet = heightScale([10, 211], 0.3048)!;
    expect(feet.ticks.every((t) => Number.isInteger(Number((t / 0.3048 / 50).toFixed(6))))).toBe(true);
    expect(distanceTicks(42_900, 1_000, 9)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40].map((k) => k * 1_000));
  });
});

describe('reading the server’s answer', () => {
  const stream = (...chunks: string[]) =>
    new Response(
      new ReadableStream({
        start(c) {
          for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk));
          c.close();
        },
      }),
    );
  const read = async (response: Response) => {
    const events: PlanEvent[] = [];
    await readEvents(response, (e) => events.push(e));
    return events;
  };
  const problem = JSON.stringify({ type: 'problem', problem: { kind: 'limit', title: 'x', detail: 'y' } });

  it('joins events that arrive in pieces', async () => {
    const step = JSON.stringify({ type: 'step', step: 'read', detail: 'Reading' });
    const events = await read(stream(step.slice(0, 12), `${step.slice(12)}\n${problem}`, '\n'));
    expect(events.map((e) => e.type)).toEqual(['step', 'problem']);
  });

  it('notices when the answer stops early', async () => {
    await expect(read(stream('{"type":"step","step":"read","detail":"x"}\n'))).rejects.toThrow('early');
  });
});

describe('the screen', () => {
  const saved = readFileSync(new URL('../public/examples/bath.json', import.meta.url), 'utf8');
  const { ride, explanation } = JSON.parse(saved) as SavedExample;
  const start: PlannerState = {
    shown: { ride, explanation, example: 'bath' },
    planning: null,
    problem: null,
    choice: null,
  };
  const run = (...actions: Parameters<typeof plannerReducer>[1][]) => actions.reduce(plannerReducer, start);
  const event = (e: PlanEvent) => ({ type: 'event', event: e }) as const;

  it('shows loops first and their comparison when it arrives', () => {
    const next = { ...ride, request: 'b' };
    const loops = run({ type: 'start', request: 'b' }, event({ type: 'ride', ride: next }));
    expect(loops).toMatchObject({ planning: null, shown: { ride: { request: 'b' }, explanation: null } });
    // Losing the connection now costs only the comparison, not the loops.
    expect(plannerReducer(loops, { type: 'failed', problem: { kind: 'connection', title: '', detail: '' } }).shown?.explanation?.writtenBy).toBe('template'); // prettier-ignore
  });

  it('keeps the earlier loops when a request fails', () => {
    const failed = run(
      { type: 'start', request: 'b' },
      event({ type: 'problem', problem: { kind: 'not-a-ride', title: 't', detail: 'd' } }),
    );
    expect(failed).toMatchObject({
      planning: null,
      problem: { kind: 'not-a-ride' },
      shown: { example: 'bath' },
    });
  });
});
