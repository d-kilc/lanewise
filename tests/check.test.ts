import { describe, expect, it } from 'vitest';
import { checkExplanation } from '../src/assistant/check';
import { standouts } from '../src/assistant/facts';
import type { LoopFacts, RideFacts } from '../src/assistant/facts';
import { plainExplanation } from '../src/assistant/template';

const loop = (letter: 'A' | 'B', change: Partial<LoopFacts>): LoopFacts => ({
  letter,
  distance: '42.9 km',
  climbing: '510 m',
  steepest: '11% at 18.2 km',
  setsOutTowards: 'north-east',
  roadsEstimated: { quiet: '71%', moderate: '20%', busy: '5%', notKnown: '4%' },
  longestBusyStretch: '1.2 km from 14.0 km on A367',
  biggerRoadsUsed: ['A367 for 1.2 km', 'Wellow Lane for 3.4 km'],
  probablyUnpaved: '3%',
  stops: [],
  yourLoopChanged: false,
  standsOutAs: [],
  notAsAsked: [],
  ...change,
});

const FACTS: RideFacts = {
  asked: { start: 'Bath, England, United Kingdom', distance: '40 km', bike: 'hybrid', hills: 'no preference', quietRoads: true }, // prettier-ignore
  metRequest: true,
  changed: null,
  couldNotDo: [],
  loops: [
    loop('A', { standsOutAs: ['least climbing'] }),
    loop('B', { distance: '39.6 km', climbing: '690 m', steepest: '14% at 7.5 km', longestBusyStretch: null, biggerRoadsUsed: [], standsOutAs: ['quietest'] }), // prettier-ignore
  ],
};

const check = (a: string, b = 'Quiet, but hilly.', summary = 'Both loops fit.') =>
  checkExplanation(
    {
      summary,
      loops: [
        { letter: 'A', note: a },
        { letter: 'B', note: b },
      ],
    },
    FACTS,
  );
const problems = (...args: Parameters<typeof check>) => {
  const result = check(...args);
  return result.ok ? [] : result.problems;
};

describe('checking an explanation', () => {
  it('accepts text that keeps to the facts', () => {
    expect(
      problems(
        'A climbs least, with 510 m over 42.9 km. Expect 1.2 km on the busy A367 from 14 km.',
        'B is the quietest by our estimate, but it climbs 690 m and reaches 14% near 7.5 km.',
        'B is the quietest, while A climbs least. Both are close to 40 km from Bath.',
      ),
    ).toEqual([]);
  });

  it.each([
    ['a made-up distance', 'It is 47 km long.', '47 km'],
    ['a figure with the wrong unit', 'It climbs 71 m.', '71 m'],
    ['a sum Claude did itself', 'It has 180 m less climbing.', '180 m'],
    ['a number written as a word', 'It takes about five hours.', 'five hours'],
    ['a road that isn’t on it', 'It follows Midford Road for a while.', 'Midford'],
    ['a road number that isn’t on it', 'It crosses the B3110 twice.', 'B3110'],
    ['a village in the middle of a sentence', 'It passes through Wellow and Norton.', 'Norton'],
    ['scenery', 'It is a scenic ride.', 'scenic'],
    ['a promise of safety', 'It is safe for children.', 'safe'],
    ['a café', 'There is a good café halfway.', 'café'],
    ['an opening time', 'The castle is open today.', 'open'],
    ['a closing time', 'It closes at 5.', 'closes'],
  ])('turns down %s', (_, text, quoted) => {
    expect(problems(text).join()).toContain(quoted);
  });

  it('turns down a true figure given to the wrong loop', () => {
    expect(problems('It climbs 690 m.')).toHaveLength(1);
    expect(problems('It is fine.', 'It uses the A367.')).toHaveLength(1);
  });

  it('only lets the quietest loop be called the quietest', () => {
    expect(problems('This is the quietest loop.').join()).toContain('B is the quietest, not A');
    expect(problems('It is fine.', 'It is fine.', 'A is the shortest.').join()).toContain(
      'no loop is clearly the shortest',
    );
    // The stretch is the longest here, not the loop.
    expect(problems('The longest busy stretch is 1.2 km.')).toEqual([]);
  });

  it('needs exactly one note for each loop', () => {
    const draft = { summary: 'Both fit.', loops: [{ letter: 'A', note: 'Fine.' }] };
    expect(checkExplanation(draft, FACTS).ok).toBe(false);
    draft.loops.push({ letter: 'A', note: 'Fine.' });
    expect(checkExplanation(draft, FACTS).ok).toBe(false);
  });

  it('turns down rambling', () => {
    expect(problems('It is fine. '.repeat(40))).toHaveLength(1);
  });

  it('passes the plain template, which uses the same facts', () => {
    const plain = plainExplanation(FACTS, null);
    expect(problems(plain.notes.A!, plain.notes.B, plain.summary)).toEqual([]);
  });
});

describe('titles', () => {
  it('aren’t given for differences nobody would notice', () => {
    const planned = (letter: 'A' | 'B', distance: number, ascentM: number, quiet: number) =>
      ({ letter, distanceM: distance, ascentM, calmShare: { quiet, moderate: 0, busy: 0, unknown: 0 } }) as Parameters<typeof standouts>[0][number]; // prettier-ignore
    const same = standouts([planned('A', 40_000, 500, 0.8), planned('B', 40_400, 510, 0.81)]);
    expect([...same.values()].flat()).toEqual([]);
    const apart = standouts([planned('A', 40_000, 300, 0.7), planned('B', 44_000, 500, 0.9)]);
    expect(apart.get('A')).toEqual(['busiest', 'least climbing', 'shortest']);
    expect(apart.get('B')).toEqual(['quietest', 'most climbing', 'longest']);
  });
});
