import { COMPASS } from '../geo/geometry';
import { NO_CHANGE, isEmptyChange } from '../plan/from';
import type { RideChange } from '../plan/change';
import type { RidePlan, StopKind } from '../plan/plan';
import { sameRoad } from '../roads/names';
import type { BikeType, HillPreference } from '../routing/types';
import type { ChangeFacts } from './facts';
import type { Assistant, Interpreted, InterpretedChange } from './types';

/**
 * Reads simple requests by looking for keywords. It lets the app run without an API key, for
 * development and tests. It misses anything unusual, and the interface says when it was used.
 */
export function createStandIn(): Assistant {
  return {
    id: 'stand-in',
    interpret: (message) => Promise.resolve(readKeywords(message)),
    change: (message, ride) => Promise.resolve(readChange(message, ride)),
    explain: () => Promise.resolve(null),
  };
}

const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const amount = (text: string): number => NUMBERS[text.toLowerCase()] ?? Number(text);

const BIKES: [RegExp, BikeType][] = [
  [/\bgravel\b/i, 'gravel'],
  [/\b(mountain bike|mtb)\b/i, 'mountain'],
  [/\broad (bike|ride|cycl\w+)\b/i, 'road'],
  [/\b(hybrid|city bike|tourer|touring|e-?bike)\b/i, 'hybrid'],
];

const STOPS: [RegExp, StopKind][] = [
  [/(?<!\p{L})(coffee|caf[eé]s?|cake)(?!\p{L})/iu, 'cafe'],
  [/\bpubs?\b/i, 'pub'],
  [/\b(view|viewpoint)s?\b/i, 'viewpoint'],
  [/\bcastles?\b/i, 'castle'],
  [/\b(historic|history|ruins)\b/i, 'historic'],
  [/\b(drinking water|water (stop|tap|fountain))\b/i, 'water'],
  [/\b(toilets?|loos?)\b/i, 'toilets'],
];

const CYCLING =
  /\b(bik(e|es|ing)|cycl\w+|rid(e|es|ing)|loops?|routes?|roads?|lanes?|gravel|km|kilomet\w+|mi|miles?|hours?|mins?|minutes?|hills?|hilly|flat|climb\w*|spin)\b/i;

/** A name is one or more capitalised words, as in "Stoke on Trent". */
const NAME = "\\p{Lu}[\\p{L}’'-]*(?:[ ,]+(?:(?:de|la|le|upon|on|sur)\\s+)*\\p{Lu}[\\p{L}’'-]*)*";
const placeAfter = (words: string, message: string): string | undefined =>
  new RegExp(`(?<!\\p{L})(?:${words})\\s+(${NAME})`, 'u').exec(message)?.[1];

function readLength(message: string): RidePlan['length'] | null {
  const distance = /(\d+(?:\.\d+)?)\s*(km|k|kilomet\w+|mi|miles?)\b/i.exec(message);
  const hours = /\b(\d+(?:\.\d+)?|an?|one|two|three|four|five|six)(\s+and\s+a\s+half|\s+\w+)?\s+hours?\b/i.exec(message); // prettier-ignore
  const minutes = /(\d+)\s*min/i.exec(message);
  if (distance)
    return { kind: 'distance', value: Number(distance[1]), unit: /^mi/i.test(distance[2]!) ? 'mi' : 'km' };
  if (hours) {
    const half = /half/i.test(hours[2] ?? '') ? 0.5 : 0;
    return { kind: 'duration', minutes: (amount(hours[1]!) + half) * 60 };
  }
  return minutes ? { kind: 'duration', minutes: Number(minutes[1]) } : null;
}

function readStops(message: string): RidePlan['stops'] {
  const where = /\bhalf\s?way\b/i.test(message) ? 'halfway' : 'anywhere';
  const stops: RidePlan['stops'] = STOPS.filter(([pattern]) => pattern.test(message)).map(([, kind]) => ({ kind, where, name: null })); // prettier-ignore
  const via = placeAfter('via|through', message);
  return [...stops, ...(via ? [{ kind: 'place', where, name: via } as const] : [])].slice(0, 3);
}

/** What follows "avoid", up to the next wish. */
const readAvoid = (message: string): string | null =>
  /\b(?:avoid(?:ing)?|keep off|stay off|without)\s+(?:the\s+)?([^,.;!?]+?)(?=\s+(?:and|but|with|please)\b|[,.;!?]|$)/i.exec(message)?.[1] ?? null; // prettier-ignore

/** "Head north-west", or "towards the west". */
function readTowards(message: string): RidePlan['towards'] {
  const said = /\b(?:head(?:ing)?|towards?|to)\s+(?:the\s+)?((?:north|south)?[\s-]?(?:east|west)|north|south)\b/i.exec(message)?.[1]; // prettier-ignore
  const plain = said?.toLowerCase().replace(/^(north|south)[\s-]?(east|west)$/, '$1-$2');
  return COMPASS.find((c) => c === plain) ?? 'any';
}

function readKeywords(message: string): Interpreted {
  if (!CYCLING.test(message)) return { kind: 'not-a-ride' };
  const assumptions: string[] = [];
  const length = readLength(message);
  if (!length) assumptions.push('You didn’t say how long, so this assumes 2 hours.');
  const bike = BIKES.find(([pattern]) => pattern.test(message))?.[1];
  if (!bike) assumptions.push('You didn’t say which bike, so this assumes a hybrid.');

  const hills: HillPreference = /\b(flat|easy|gentle)\b/i.test(message)
    ? 'flat'
    : /\b(hilly|climb\w*)\b/i.test(message)
      ? 'hilly'
      : 'any';
  const place = placeAfter('from|near|around|in|at', message);
  const avoid = readAvoid(message);
  // "Avoid main roads" is a wish for quiet, not the name of a road.
  const general = avoid !== null && /^(?:main|busy|big)\b|traffic|hills/i.test(avoid);
  return {
    kind: 'ride',
    plan: {
      place: place ? { kind: 'named', name: place } : { kind: 'map-area' },
      length: length ?? { kind: 'duration', minutes: 120 },
      bike: bike ?? 'hybrid',
      hills,
      quiet: general || /\b(quiet|calm|traffic|safe)\b/i.test(message),
      towards: readTowards(message),
      stops: readStops(message),
      avoid: avoid && !general ? [avoid] : [],
      unmet: [],
      assumptions,
    },
  };
}

function readChange(message: string, ride: ChangeFacts): InterpretedChange {
  const has = (pattern: RegExp) => pattern.test(message);
  const by = has(/\b(bit|little|slightly)\b/i)
    ? 'a-little'
    : has(/\b(much|lot|half|way)\b/i)
      ? 'a-lot'
      : 'some';
  const change: RideChange = { ...NO_CHANGE };

  const letter = /\b(?:loop\s+)?([ABC])\b(?!\s*\d)/.exec(message)?.[1];
  // "A" is far more often a word than a loop.
  if (letter && (letter !== 'A' || has(/\bloop\s+A\b/))) change.loop = letter as 'A' | 'B' | 'C';

  const length = readLength(message);
  if (has(/\bshort(er|en)?\b/i)) change.length = { kind: 'shorter', by };
  else if (has(/\blong(er)?\b|\blengthen\b/i)) change.length = { kind: 'longer', by };
  else if (length) change.length = length;

  if (has(/\b(flat(ter)?|less (climbing|hilly)|easier|fewer hills)\b/i)) change.hills = 'flatter';
  else if (has(/\b(hillier|more (climbing|hills))\b/i)) change.hills = 'hillier';
  if (has(/\b(quieter|calmer|less traffic|safer)\b/i)) change.roads = 'quieter';
  change.bike = BIKES.find(([pattern]) => pattern.test(message))?.[1] ?? 'same';
  const towards = readTowards(message);
  if (towards !== 'any') change.towards = towards;

  const stops = readStops(message);
  if (has(/\b(remove|drop|skip|no|without)\b/i)) change.dropStops = stops.map((s) => s.kind);
  else change.addStops = stops;
  change.start = placeAfter('from', message) ?? null;

  const avoid = change.dropStops.length ? null : readAvoid(message);
  if (avoid) {
    const roads = (ride.loops.find((l) => l.letter === (change.loop === 'selected' ? ride.selected : change.loop)) ?? ride.loops[0])?.roads ?? []; // prettier-ignore
    const named = roads.find((r) => sameRoad(r.name, avoid));
    if (named) change.avoid = [named.name];
    else if (/^(that|this|main|busy|big|a)\b/i.test(avoid)) change.unclearRoad = true;
    else change.avoid = [avoid];
  }
  const allow = /\b(?:allow|use)\s+(?:the\s+)?(.+?)(?:\s+again)?[.!]?$/i.exec(message)?.[1];
  if (allow) change.allow = ride.avoiding.filter((name) => sameRoad(name, allow));

  return isEmptyChange(change) && !change.unclearRoad ? { kind: 'not-a-change' } : { kind: 'change', change };
}
