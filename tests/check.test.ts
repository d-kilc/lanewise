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
  asked: { start: 'Bath, England, United Kingdom', distance: '40 km', distanceIs: 'what they asked for', bike: 'hybrid', hills: 'no preference', quietRoads: true }, // prettier-ignore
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
    expect(problems('This is the quietest loop.').join()).toContain(
      'B is the quietest, and the text says otherwise',
    );
    expect(problems('It is fine.', 'It is fine.', 'A is the shortest.').join()).toContain(
      'no loop is clearly the shortest',
    );
    // The stretch is the longest here, not the loop.
    expect(problems('The longest busy stretch is 1.2 km.')).toEqual([]);
  });

  it('ties a title in the summary to the right loop, not just to one mentioned somewhere', () => {
    const say = (summary: string) => problems('It is fine.', 'It is fine.', summary).join();
    expect(say('A is the quietest, while B has more climbing.')).toContain('B is the quietest');
    expect(say('Loop B is the quietest loop, while A has the least climbing.')).toBe('');
    expect(say('For the quietest roads, take B. A is flatter.')).toBe('');
  });

  it('judges “most quiet roads” by the figures, each time it is said', () => {
    const facts = { ...FACTS, loops: [FACTS.loops[0]!, { ...FACTS.loops[1]!, probablyUnpaved: 'under 1%', roadsEstimated: { quiet: '73%', moderate: '20%', busy: '7%', notKnown: '0%' } }] }; // prettier-ignore
    const say = (summary: string) => {
      const loops = [
        { letter: 'A', note: 'It is fine.' },
        { letter: 'B', note: 'It is fine.' },
      ];
      const result = checkExplanation({ summary, loops }, facts);
      return result.ok ? '' : result.problems.join();
    };
    expect(say('B has the most estimated quiet roads, and also the most busy ones.')).toBe('');
    expect(say('A has the most unpaved ground and the fewest busy roads.')).toBe('');
    expect(say('A has the most quiet roads.')).toContain('B is the one with most quiet roads');
    expect(say('B has the most quiet roads. A has the most quiet roads.')).toContain('B is the one');
    expect(say('A has the least unpaved ground.')).toContain('B is the one with least unpaved');
  });

  it('understands “over” and “under”, if they are close', () => {
    // A is 42.9 km with 510 m of climbing.
    expect(problems('It has over 500 m of climbing in under 45 km.')).toEqual([]);
    expect(problems('It has over 400 m of climbing.').join()).toContain('400 m');
    expect(problems('It has under 500 m of climbing.').join()).toContain('500 m');
    expect(problems('It has 500 m of climbing.').join()).toContain('500 m');
  });

  it('allows the plural of a kind of stop that is there', () => {
    const facts = { ...FACTS, loops: [loop('A', { stops: [{ name: 'Rhijnauwen', kind: 'Castle', askedFor: false, at: '5.6 km', about: null }] })] }; // prettier-ignore
    const say = (summary: string) => checkExplanation({ summary, loops: [{ letter: 'A', note: 'It is fine.' }] }, facts).ok; // prettier-ignore
    expect(say('A passes castles.')).toBe(true);
    expect(say('A passes pubs.')).toBe(false);
  });

  it('allows the earlier figures for the changed loop only', () => {
    const changed = { wanted: ['shorter'], before: { distance: '51.3 km', climbing: '802 m', quietRoads: '60%' } }; // prettier-ignore
    const facts = { ...FACTS, changed, loops: [loop('A', { yourLoopChanged: true }), loop('B', {})] };
    const say = (a: string, b: string) =>
      checkExplanation({ summary: 'Both fit.', loops: [{ letter: 'A', note: a }, { letter: 'B', note: b }] }, facts).ok; // prettier-ignore
    expect(say('It was 51.3 km before.', 'It is 42.9 km.')).toBe(true);
    expect(say('It is 42.9 km.', 'It was 51.3 km before.')).toBe(false);
  });

  it('knows a name again without its ending', () => {
    const facts = { ...FACTS, loops: [loop('A', { stops: [{ name: 'St Catherine’s Court', kind: 'Historic site', askedFor: false, at: '28.3 km', about: null }] })] }; // prettier-ignore
    const loops = [{ letter: 'A', note: 'It passes St. Catherine’s Court at 28.3 km.' }];
    expect(checkExplanation({ summary: 'A fits.', loops }, facts)).toMatchObject({ ok: true });
  });

  it('doesn’t let the summary get wrong whether the request was met', () => {
    const summary = 'Nothing matched everything you asked for. B is the quietest.';
    const loops = [
      { letter: 'A', note: 'It is fine.' },
      { letter: 'B', note: 'It is fine.' },
    ];
    expect(checkExplanation({ summary, loops }, FACTS).ok).toBe(false);
    // The app adds the sentence itself when it is true and missing.
    for (const text of [summary, 'B is the quietest.'])
      expect(checkExplanation({ summary: text, loops }, { ...FACTS, metRequest: false })).toMatchObject({
        ok: true,
        explanation: { summary },
      });
  });

  it('doesn’t say they asked for a distance when they gave a time', () => {
    const draft = {
      summary: 'A climbs least and B is the quietest.',
      loops: [
        { letter: 'A' as const, note: 'It climbs 510 m.' },
        { letter: 'B' as const, note: 'At 39.6 km it is just short of the 40 km you asked for.' },
      ],
    };
    expect(checkExplanation(draft, FACTS)).toMatchObject({ ok: true });
    const asked = { ...FACTS.asked, distanceIs: 'what the app aimed for' as const };
    expect(checkExplanation(draft, { ...FACTS, asked })).toEqual({
      ok: false,
      problems: ['B: they never asked for a distance'],
    });
  });

  it('turns down words that only mean something to this code', () => {
    expect(problems('It fits, since metRequest is true.').join()).toContain('metRequest');
  });

  it('knows ordinary words that start a sentence', () => {
    expect(problems('Has 510 m of climbing. Estimated 71% quiet. Probably 3% unpaved.')).toEqual([]);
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
    // 29 m decides which of two flat rides is flatter. In the hills nobody would feel it.
    expect(standouts([planned('A', 15_000, 45, 0.7), planned('B', 15_000, 74, 0.7)]).get('A')).toEqual(['least climbing']); // prettier-ignore
    expect(standouts([planned('A', 40_000, 900, 0.7), planned('B', 40_000, 929, 0.7)]).size).toBe(0);
  });
});
