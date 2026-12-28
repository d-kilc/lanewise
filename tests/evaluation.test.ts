import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHANGES, REQUESTS } from '../evals/cases';
import { details, scoreRide, summarise, summaryTable } from '../evals/score';
import type { CaseResult } from '../evals/score';
import type { SavedExample } from '../src/examples/list';
import { NO_CHANGE } from '../src/plan/from';

const { ride } = JSON.parse(
  readFileSync(new URL('../public/examples/bath.json', import.meta.url), 'utf8'),
) as SavedExample;

const result = (more: Partial<CaseResult>): CaseResult => ({
  id: 'x',
  tests: 'Something',
  message: 'words',
  outcome: 'ride',
  checks: { outcome: true },
  ride: null,
  text: null,
  calls: [],
  broken: null,
  ...more,
});
const call = (costMicros: number, ms: number) =>
  ({ purpose: 'interpret', model: 'm', inputTokens: 1, outputTokens: 1, costMicros, ms, outcome: 'ok' }) as const; // prettier-ignore

describe('the evaluation set', () => {
  it('has about 20 requests, each with something to check', () => {
    expect(REQUESTS).toHaveLength(20);
    const ids = [...REQUESTS, ...CHANGES].map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of REQUESTS) expect(c.outcome === 'not-a-ride' || c.plan, c.id).toBeTruthy();
    // A reader that understood nothing must not pass.
    const blank = { ...ride.plan, place: { kind: 'named', name: 'Nowhere' }, length: { kind: 'duration', minutes: 1 }, quiet: false, assumptions: [] } as const; // prettier-ignore
    for (const c of REQUESTS) if (c.plan) expect(Object.values(c.plan({ ...blank, assumptions: [] })), c.id).toContain(false); // prettier-ignore
    for (const c of CHANGES) if (c.change) expect(Object.values(c.change(NO_CHANGE)), c.id).toContain(false); // prettier-ignore
  });

  it('measures distances and stops from the loops themselves', () => {
    const [a] = ride.loops as [(typeof ride.loops)[0]];
    const at = { id: 'node/1', name: 'Keep', kind: 'castle', at: a.line[9]!, atM: 1, openingHours: null, wikidata: null, asked: true } as const; // prettier-ignore
    const plan = { ...ride.plan, stops: [{ kind: 'castle', where: 'anywhere', name: null }] as const };
    const loops = [
      { ...a, stops: [{ ...at, offM: 20 }] },
      { ...a, stops: [{ ...at, offM: 400 }] },
    ];
    expect(scoreRide({ ...ride, plan: { ...plan, stops: [...plan.stops] }, loops })).toMatchObject({
      targetKm: 40,
      loopsKm: [a.distanceM / 1_000, a.distanceM / 1_000],
      stops: { wanted: 2, passed: 1 },
    });
  });

  it('adds it all up, and leaves out loops that a map service spoiled', () => {
    const scored = { metRequest: true, targetKm: 40, loopsKm: [44, 38], stops: { wanted: 2, passed: 1 } };
    const results = [
      result({ ride: scored, calls: [call(20_000, 3_000)], text: { shown: ['fine'], draft: ['fine'], rejected: null } }), // prettier-ignore
      result({ checks: { outcome: true, 'spotted | it': false }, calls: [call(10_000, 9_000)], text: { shown: [], draft: ['99 km'], rejected: 'a wrong figure' } }), // prettier-ignore
      result({ ride: { ...scored, loopsKm: [80] }, broken: 'road types couldn’t be looked up' }),
    ];
    const summary = summarise(results);
    expect(summary).toMatchObject({
      cases: 3,
      understood: 2,
      checks: { passed: 3, all: 4 },
      fits: { passed: 1, all: 1 },
      stops: { wanted: 2, passed: 1 },
      texts: { written: 2, rejected: 1 },
      seconds: { slowest: 9 },
      notMeasured: 1,
    });
    expect(summary.distanceOff).toBeCloseTo(0.075);
    expect(summary.costUsd.total).toBeCloseTo(0.03);
    expect(summaryTable([{ name: 'Model', summary }])).toContain('| Understood completely | 2 of 3 (67%) |');
    expect(details(results)).toContain('**Turned down:** a wrong figure');
  });
});
