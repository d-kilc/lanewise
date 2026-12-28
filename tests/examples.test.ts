import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkExplanation } from '../src/assistant/check';
import { rideFacts } from '../src/assistant/facts';
import { EXAMPLES } from '../src/examples/list';
import type { SavedExample } from '../src/examples/list';

/** The examples are the first thing a visitor sees, and nobody looks at them again after a rebuild. */
describe.each(EXAMPLES.map(({ id }) => id))('the saved example %s', (id) => {
  const { ride, explanation } = JSON.parse(
    readFileSync(new URL(`../public/examples/${id}.json`, import.meta.url), 'utf8'),
  ) as SavedExample;

  it('was built with every lookup answered', () => {
    expect(ride.notDone).toEqual([]);
    expect(ride.placesFound).toBeGreaterThan(0);
    for (const loop of ride.loops) expect(loop.calmShare.unknown).toBeLessThan(0.1);
  });

  it('has a comparison that fits its own figures', () => {
    expect(ride.loops.map((l) => l.letter)).toEqual(Object.keys(explanation.notes));
    expect(explanation.writtenBy).toBe('claude');
    const loops = ride.loops.map(({ letter }) => ({ letter, note: explanation.notes[letter]! }));
    expect(checkExplanation({ summary: explanation.summary, loops }, rideFacts(ride))).toMatchObject({
      ok: true,
    });
  });
});
