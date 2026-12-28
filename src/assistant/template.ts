import type { Explanation, Letter } from '../plan/result';
import type { LoopFacts, RideFacts, Title } from './facts';

/** The explanation without a language model. Always available, always true, a little plain. */
export function plainExplanation(facts: RideFacts, fallback: string | null): Explanation {
  return {
    summary: summary(facts),
    notes: Object.fromEntries(facts.loops.map((loop) => [loop.letter, note(loop)])),
    writtenBy: 'template',
    fallback,
  };
}

function summary(facts: RideFacts): string {
  const { loops, metRequest, asked, couldNotDo, changed } = facts;
  if (loops.length === 0) return `No loop near ${asked.start} was good enough to offer.`;
  const own = loops.find((l) => l.yourLoopChanged);
  if (changed && metRequest) {
    const rest = loops.length - 1;
    const others = rest === 0 ? '' : rest === 1 ? ' The other one is new.' : ' The other two are new.';
    return own
      ? `${own.letter} is your loop, changed. It is now ${own.distance} with ${own.climbing} of climbing, from ${changed.before.distance} with ${changed.before.climbing}.${others}`
      : `Your loop couldn’t be changed that way, so ${loops.length === 1 ? 'this is a new one' : 'these are new ones'}.`;
  }
  if (!metRequest) {
    return loops.length === 1
      ? 'Nothing matched everything you asked for. This is the closest loop found.'
      : 'Nothing matched everything you asked for. These are the closest loops found.';
  }
  const wish = couldNotDo.length ? 'fit the rest of your request' : 'fit what you asked for';
  if (loops.length === 1) return `One loop ${wish.replace('fit', 'fits')}.`;
  const opening = `${loops.length === 2 ? 'Both loops' : 'All three loops'} ${wish}.`;
  const holder = (title: Title): Letter | undefined =>
    loops.find((l) => l.standsOutAs.includes(title))?.letter;
  const [quiet, easy] = [holder('quietest'), holder('least climbing')];
  if (quiet && quiet === easy) return `${opening} ${quiet} is the quietest and climbs least.`;
  if (quiet && easy) return `${opening} ${quiet} is the quietest and ${easy} climbs least.`;
  if (quiet) return `${opening} ${quiet} is the quietest.`;
  if (easy) return `${opening} ${easy} climbs least.`;
  return `${opening} They differ mostly in where they go.`;
}

function note(loop: LoopFacts): string {
  const parts: string[] = [];
  if (loop.notAsAsked.length) parts.push(`Not quite what you asked for: ${loop.notAsAsked.join('; ')}.`);
  parts.push(`Sets out ${loop.setsOutTowards}, with ${loop.roadsEstimated.quiet} on quiet roads.`);
  const stops = loop.stops.filter((s) => s.askedFor);
  if (stops.length) parts.push(`Stops: ${stops.map((s) => `${s.name} at ${s.at}`).join(', ')}.`);
  if (loop.longestBusyStretch) parts.push(`Longest busy stretch: ${loop.longestBusyStretch}.`);
  if (loop.steepest) parts.push(`Steepest climb: ${loop.steepest}.`);
  return parts.join(' ');
}
