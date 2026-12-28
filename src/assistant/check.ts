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
    explanation: { summary: draft.summary.trim(), notes, writtenBy: 'claude', fallback: null },
  };
}

const MAX_SUMMARY = 420;
const MAX_NOTE = 320;

/** `loop` is null for text about all of them. */
function checkText(text: string, facts: RideFacts, loop: LoopFacts | null): string[] {
  const scope = strings(loop ? [facts.asked, loop] : facts);
  return [
    ...checkFigures(text, scope),
    ...checkNames(text, scope),
    ...checkTitles(text, facts, loop),
    ...checkUnknowable(text, scope),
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
}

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
    if (/^\p{Lu}/u.test(after)) continue;
    const unit = UNIT.exec(after)?.[1];
    found.push({
      value: Number(match[0].replaceAll(',', '')),
      unit: unit ? UNIT_NAME.find(([pattern]) => pattern.test(unit))![1] : null,
      text: match[0] + (unit ? ` ${unit}` : ''),
    });
  }
  const words = Object.keys(NUMBER_WORDS).join('|');
  const spelled = new RegExp(`\\b(${words})[\\s-](km|kilomet\\w+|met(?:re|er)s?|per ?cent|hours?|minutes?)\\b`, 'gi'); // prettier-ignore
  for (const match of text.matchAll(spelled)) {
    const unit = UNIT_NAME.find(([pattern]) => pattern.test(match[2]!))![1];
    found.push({ value: NUMBER_WORDS[match[1]!.toLowerCase()]!, unit, text: match[0] });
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
  return figures(text)
    .filter(
      ({ value, unit }) =>
        !known.some(
          // "About 43 km" is fine for 42.9 km. Anything looser isn't.
          (k) => (unit === null || k.unit === unit) && (k.value === value || Math.round(k.value) === value),
        ),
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
    'busiest is steepest steeper passes passing past stop stops now before after new distance time riding ride probably what when where which without'
  ).split(' '),
);

function checkNames(text: string, scope: string[]): string[] {
  const known = new Set(scope.flatMap(wordsOf).map((w) => w.toLowerCase()));
  const problems: string[] = [];
  for (const sentence of text.split(/(?<=[.!?:;])\s+/)) {
    wordsOf(sentence).forEach((word, i) => {
      if (!/^\p{Lu}/u.test(word) && !/^\p{L}+-?\d/u.test(word)) return;
      const plain = word.replace(/[’']s$/, '').toLowerCase();
      if (known.has(plain) || /^[abc]$/.test(plain) || plain === 'loop' || plain === 'loops') return;
      if (i === 0 && STARTERS.has(plain)) return;
      problems.push(`“${word}” isn’t in the data`);
    });
  }
  return problems;
}

const TITLE_WORDS: [RegExp, Title][] = [
  [/\b(quietest|calmest)\b|\b(least|fewest)\s+(traffic|busy)/i, 'quietest'],
  [/\bbusiest\b|\bmost\s+(traffic|busy)/i, 'busiest'],
  [/\bshortest\b/i, 'shortest'],
  [/\blongest\b(?!\s+(?:busy|stretch|single|continuous))/i, 'longest'],
  [
    /\b(flattest|easiest climbing)\b|\b(least|lowest)\s+climb|\bclimbs?\s+(?:the\s+)?least\b/i,
    'least climbing',
  ],
  [/\bhilliest\b|\bmost\s+climb|\bclimbs?\s+(?:the\s+)?most\b/i, 'most climbing'],
];

/** "Quietest" may only be said of the loop that is, by the figures. */
function checkTitles(text: string, facts: RideFacts, loop: LoopFacts | null): string[] {
  return TITLE_WORDS.flatMap(([pattern, title]) => {
    if (!pattern.test(text)) return [];
    const holder = facts.loops.find((l) => l.standsOutAs.includes(title));
    if (!holder) return [`no loop is clearly the ${title}`];
    if (loop && loop !== holder) return [`${holder.letter} is the ${title}, not ${loop.letter}`];
    if (!loop && !new RegExp(`\\b${holder.letter}\\b`).test(text)) return [`${title} isn’t tied to a loop`];
    return [];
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
      .filter(([word]) => !known.includes(word.toLowerCase()))
      .map(([word]) => `nothing in the data says “${word}”`),
    ...[...text.matchAll(NEVER)].map(([word]) => `“${word}” could be a claim about opening times`),
  ];
}
