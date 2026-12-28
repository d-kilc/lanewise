import type { Explanation, Letter } from '../plan/result';
import type { LoopFacts, RideFacts, Title } from './facts';
import type { DraftExplanation } from './types';

/**
 * Checks Claude's text against the facts it was given. Any figure, name or claim that isn't in them
 * fails the whole text, and the plain template is shown instead. A good text is sometimes turned
 * down this way. That is the cheaper mistake.
 */
export function checkExplanation(
  draft: DraftExplanation,
  facts: RideFacts,
): { ok: true; explanation: Explanation } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const notes: Partial<Record<Letter, string>> = {};

  if (!draft.summary.trim()) problems.push('the summary is empty');
  if (draft.summary.length > MAX_SUMMARY) problems.push('the summary is too long');
  problems.push(...checkText(draft.summary, facts, null).map((p) => `summary: ${p}`));
  const admits = NOT_MET.test(draft.summary);
  if (admits && facts.metRequest && !facts.couldNotDo.length)
    problems.push('the summary says the request wasn’t met, and it was');

  for (const loop of facts.loops) {
    const found = draft.loops.filter((l) => l.letter === loop.letter);
    if (found.length !== 1 || !found[0]!.note.trim()) {
      problems.push(`loop ${loop.letter} needs exactly one note`);
      continue;
    }
    const { note } = found[0]!;
    if (note.length > MAX_NOTE) problems.push(`the note for ${loop.letter} is too long`);
    // A note is only checked against its own loop, so a true figure can't land on the wrong one.
    problems.push(...checkText(note, facts, loop).map((p) => `${loop.letter}: ${p}`));
    notes[loop.letter] = note.trim();
  }
  if (draft.loops.length !== facts.loops.length) problems.push('there are notes for loops that don’t exist');

  if (problems.length) return { ok: false, problems };
  return {
    ok: true,
    explanation: {
      // Too important to leave to a text that might forget it.
      summary: `${facts.metRequest || admits ? '' : 'Nothing matched everything you asked for. '}${draft.summary.trim()}`,
      notes,
      writtenBy: 'claude',
      fallback: null,
    },
  };
}

const MAX_SUMMARY = 420;
const MAX_NOTE = 320;
const NOT_MET =
  /\b(nothing|none|no loops?|neither)\b[^.]{0,30}\b(match|matche[sd]|fits?|meets?|met|found)\b|\bclosest (loops?|match)/i;

const NAMED_DISTANCE =
  /\bkm\b(?: that)? (?:you|they)(?:[’']d| had| have)? (?:asked|wanted|requested|named|planned)\b/i;

/** `loop` is null for text about all of them. */
function checkText(text: string, facts: RideFacts, loop: LoopFacts | null): string[] {
  // How the loop was before belongs to the changed loop's own story, and to no other.
  const before = loop?.yourLoopChanged ? facts.changed?.before : null;
  const scope = strings(loop ? [facts.asked, loop, before] : facts);
  return [
    ...checkFigures(text, scope),
    ...checkNames(text, scope),
    ...checkTitles(text, facts, loop),
    ...checkUnknowable(text, scope),
    ...(facts.asked.distanceIs === 'what the app aimed for' && NAMED_DISTANCE.test(text)
      ? ['they never asked for a distance']
      : []),
    // Such as "metRequest", which means something to this code and nothing to a rider.
    ...(text.match(/(?<![\p{L}\d])\p{Ll}+\p{Lu}\p{L}*/gu) ?? []).map(
      (word) => `“${word}” isn’t a word for riders`,
    ),
  ];
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

interface Figure {
  value: number;
  unit: string | null;
  text: string;
  /** "Over 400 m" is true of 431 m, and "under 40 km" of 38.8 km. */
  side: 'over' | 'under' | null;
}

const OVER = /\b(over|more than|above)\s+$/i;
const UNDER = /\b(under|less than|below|nearly|almost)\s+$/i;
/** How far from the real figure "over" and "under" may be. "Over 100 m" says little about 431 m. */
const LOOSE = 0.1;

const UNIT = /^\s?(km|kilomet(?:re|er)s?|m|met(?:re|er)s?|%|per ?cent|h|hrs?|hours?|min(?:ute)?s?)(?![a-z])/i;
const UNIT_NAME: [RegExp, string][] = [
  [/^k/i, 'km'],
  [/^(%|per)/i, '%'],
  [/^h/i, 'h'],
  [/^min/i, 'min'],
  [/^m/i, 'm'],
];

/** Numbers with their units. Digits inside a road name, such as "A367", belong to the name. */
function figures(text: string): Figure[] {
  const found: Figure[] = [];
  for (const match of text.matchAll(/(?<![\p{L}\d.,-])\d[\d,]*(?:\.\d+)?/gu)) {
    const after = text.slice(match.index + match[0].length);
    const before = text.slice(0, match.index);
    if (/^\p{Lu}/u.test(after)) continue;
    const unit = UNIT.exec(after)?.[1];
    found.push({
      value: Number(match[0].replaceAll(',', '')),
      unit: unit ? UNIT_NAME.find(([pattern]) => pattern.test(unit))![1] : null,
      text: match[0] + (unit ? ` ${unit}` : ''),
      side: OVER.test(before) ? 'over' : UNDER.test(before) ? 'under' : null,
    });
  }
  const words = Object.keys(NUMBER_WORDS).join('|');
  const spelled = new RegExp(`\\b(${words})[\\s-](km|kilomet\\w+|met(?:re|er)s?|per ?cent|hours?|minutes?)\\b`, 'gi'); // prettier-ignore
  for (const match of text.matchAll(spelled)) {
    const unit = UNIT_NAME.find(([pattern]) => pattern.test(match[2]!))![1];
    found.push({ value: NUMBER_WORDS[match[1]!.toLowerCase()]!, unit, text: match[0], side: null });
  }
  return found;
}

const NUMBER_WORDS: Record<string, number> = Object.fromEntries([
  ...'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'
    .split(' ')
    .map((word, i) => [word, i + 1]),
  ...'thirty forty fifty sixty seventy eighty ninety'.split(' ').map((word, i) => [word, (i + 3) * 10]),
  ['hundred', 100],
]);

function checkFigures(text: string, scope: string[]): string[] {
  const known = scope.flatMap(figures);
  const fits = ({ value, side }: Figure, real: number) =>
    // "About 43 km" is fine for 42.9 km. Anything looser isn't.
    real === value ||
    Math.round(real) === value ||
    (side === 'over' && real > value && real <= value * (1 + LOOSE)) ||
    (side === 'under' && real < value && real >= value * (1 - LOOSE));
  return figures(text)
    .filter(
      (figure) =>
        !known.some((k) => (figure.unit === null || k.unit === figure.unit) && fits(figure, k.value)),
    )
    .map(({ text: figure }) => `“${figure}” isn’t in the data`);
}

const wordsOf = (text: string): string[] => text.match(/[\p{L}\d]+(?:[-’'][\p{L}\d]+)*/gu) ?? [];

/** Words that may start a sentence. Any other capitalised word has to be a name from the data. */
const STARTERS = new Set(
  (
    'a all although an and as at avoid best better between both but by choose closest compared despite each either ' +
    'every everything expect few fewer first flat for from go good half here hills however if in it its just ' +
    'least less like longest longer loop loops lower mainly more most mostly much near nearly neither no none not ' +
    'nothing of on one only opt or otherwise out overall pick quiet quieter quietest roads roughly set sets short ' +
    'shorter shortest since so some still take that the their there these they this those though three to two ' +
    'under unlike up use while with worth you your about almost another any climbing climb climbs busy busier ' +
    'busiest estimated probably also because too starts heading along after around early late including through towards has have gives offers goes runs reaches includes uses keeps ends finishes adds there that’s is steepest steeper passes passing past stop stops now before after new distance time riding ride what when where which without'
  ).split(' '),
);

function checkNames(text: string, scope: string[]): string[] {
  const bare = (word: string) => word.replace(/[’']s$/, '').toLowerCase();
  const known = new Set(scope.flatMap(wordsOf).map(bare));
  const problems: string[] = [];
  for (const sentence of text.split(/(?<=[.!?:;])\s+/)) {
    wordsOf(sentence).forEach((word, i) => {
      if (!/^\p{Lu}/u.test(word) && !/^\p{L}+-?\d/u.test(word)) return;
      const plain = bare(word);
      if (known.has(plain) || /^[abc]$/.test(plain) || plain === 'loop' || plain === 'loops') return;
      if (i === 0 && STARTERS.has(plain)) return;
      problems.push(`“${word}” isn’t in the data`);
    });
  }
  return problems;
}

/** Claims that rank a loop above the others, and which loops they are true of. */
interface Rank {
  words: RegExp;
  name: string;
  holders: (loops: LoopFacts[]) => LoopFacts[];
}

const titled = (words: RegExp, title: Title): Rank => ({
  words,
  name: title,
  holders: (loops) => loops.filter((l) => l.standsOutAs.includes(title)),
});

/** "Under 1%" is less than 1% and more than none. */
const percent = (share: string): number => (share.startsWith('under') ? 0.5 : parseFloat(share));

/** The most of something by the figures shown, or the least. Loops that tie share the claim. */
const byShare = (words: RegExp, name: string, share: (l: LoopFacts) => string, most = true): Rank => ({
  words,
  name,
  holders: (loops) => {
    const all = loops.map((l) => percent(share(l)));
    const best = most ? Math.max(...all) : Math.min(...all);
    return loops.filter((_, i) => all[i] === best);
  },
});

const RANKS: Rank[] = [
  titled(/\b(quietest|calmest)\b|\b(least|fewest)\s+(\w+\s+)?traffic/i, 'quietest'),
  titled(/\bbusiest\b|\bmost\s+(\w+\s+)?traffic/i, 'busiest'),
  titled(/\bshortest\b/i, 'shortest'),
  titled(/\blongest\b(?!\s+(?:busy|stretch|single|continuous))/i, 'longest'),
  titled(
    /\b(flattest|easiest climbing)\b|\b(least|lowest)\s+climb|\bclimbs?\s+(?:the\s+)?least\b/i,
    'least climbing',
  ),
  titled(/\bhilliest\b|\bmost\s+climb|\bclimbs?\s+(?:the\s+)?most\b/i, 'most climbing'),
  byShare(/\bmost\s+(\w+\s+)?quiet/i, 'one with most quiet roads', (l) => l.roadsEstimated.quiet),
  byShare(/\bmost\s+(\w+\s+)?busy/i, 'one with most busy roads', (l) => l.roadsEstimated.busy),
  byShare(/\b(least|fewest)\s+(\w+\s+)?busy/i, 'one with least busy roads', (l) => l.roadsEstimated.busy, false), // prettier-ignore
  byShare(/\bmost\s+(\w+\s+)?unpaved/i, 'one with most unpaved ground', (l) => l.probablyUnpaved),
  byShare(/\bleast\s+(\w+\s+)?unpaved/i, 'one with least unpaved ground', (l) => l.probablyUnpaved, false), // prettier-ignore
];

/** "Quietest" may only be said of the loop that is, by the figures. */
function checkTitles(text: string, facts: RideFacts, loop: LoopFacts | null): string[] {
  return RANKS.flatMap(({ words, name, holders }) => {
    if (!words.test(text)) return [];
    const rightful = holders(facts.loops).map((l) => l.letter as string);
    if (!rightful.length) return [`no loop is clearly the ${name}`];
    const about = loop ? [[loop.letter as string]] : titledLoops(text, words);
    return about.some((letters) => !letters.some((l) => rightful.includes(l)))
      ? [`${rightful.join(' and ')} is the ${name}, and the text says otherwise`]
      : [];
  });
}

/** For each time a claim is made, the loops named in that part of the sentence, or else the part before. */
function titledLoops(text: string, words: RegExp): string[][] {
  const parts = text.split(/[.;](?=\s|$)|\b(?:while|whereas|but|although|though)\b/i);
  const loopsIn = (part = '') => part.match(/\b[ABC]\b/g) ?? [];
  return parts.flatMap((part, i) => {
    if (!words.test(part)) return [];
    const here = loopsIn(part);
    return [here.length ? here : loopsIn(parts[i - 1])];
  });
}

/** Things a rider would love to know and the data doesn't say. */
// Not `\b`, which doesn't see accented letters as part of a word and would miss "café".
const UNKNOWABLE =
  /(?<!\p{L})(scenic|scenery|picturesque|beautiful|pretty|stunning|charming|views?|river(?:side)?|canal|coast(?:al)?|seaside|lakes?|forests?|woods|woodland|villages?|caf[eé]s?|coffee|pubs?|castles?|church|abbey|safe|safer|safest|traffic-free|car-free|smooth|potholes?|popular|famous)(?!\p{L})/giu;

/** Opening hours in the data can be years old, so no text may ever say this, whatever the data says. */
const NEVER =
  /(?<!\p{L})(open(?:s|ed|ing)?|closed|closes|closing|close(?=\s+(?:at|on|early|before|after)(?!\p{L})))(?!\p{L})/giu;

function checkUnknowable(text: string, scope: string[]): string[] {
  const known = scope.join(' ').toLowerCase();
  return [
    ...[...text.matchAll(UNKNOWABLE)]
      // "Two castles" is fine when there is a castle.
      .filter(([word]) => !known.includes(word.toLowerCase().replace(/(?<=\p{L}{3})s$/u, '')))
      .map(([word]) => `nothing in the data says “${word}”`),
    ...[...text.matchAll(NEVER)].map(([word]) => `“${word}” could be a claim about opening times`),
  ];
}
