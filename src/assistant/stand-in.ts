import type { BikeType, HillPreference } from '../routing/types';
import type { RidePlan, STOP_KINDS } from '../plan/plan';
import type { Assistant, Interpreted } from './types';

/**
 * Reads simple requests by looking for keywords. It lets the app run without an API key, for
 * development and tests. It misses anything unusual, and the interface says when it was used.
 */
export function createStandIn(): Assistant {
  return {
    id: 'stand-in',
    interpret: (message) => Promise.resolve(readKeywords(message)),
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

const STOPS: [RegExp, (typeof STOP_KINDS)[number]][] = [
  [/(?<!\p{L})(coffee|caf[eé]s?|cake)(?!\p{L})/iu, 'cafe'],
  [/\bpub\b/i, 'pub'],
  [/\b(view|viewpoint)s?\b/i, 'viewpoint'],
  [/\bcastle\b/i, 'castle'],
  [/\b(historic|history|ruins)\b/i, 'historic'],
];

const CYCLING =
  /\b(bik(e|es|ing)|cycl\w+|rid(e|es|ing)|loops?|routes?|roads?|lanes?|gravel|km|kilomet\w+|mi|miles?|hours?|mins?|minutes?|hills?|hilly|flat|climb\w*|spin)\b/i;

function readKeywords(message: string): Interpreted {
  if (!CYCLING.test(message)) return { kind: 'not-a-ride' };
  const assumptions: string[] = [];

  let length: RidePlan['length'];
  const distance = /(\d+(?:\.\d+)?)\s*(km|k|kilomet\w+|mi|miles?)\b/i.exec(message);
  const hours = /\b(\d+(?:\.\d+)?|an?|one|two|three|four|five|six)(\s+and\s+a\s+half|\s+\w+)?\s+hours?\b/i.exec(message); // prettier-ignore
  const minutes = /(\d+)\s*min/i.exec(message);
  if (distance) {
    length = { kind: 'distance', value: Number(distance[1]), unit: /^mi/i.test(distance[2]!) ? 'mi' : 'km' };
  } else if (hours) {
    const half = /half/i.test(hours[2] ?? '') ? 0.5 : 0;
    length = { kind: 'duration', minutes: (amount(hours[1]!) + half) * 60 };
  } else if (minutes) {
    length = { kind: 'duration', minutes: Number(minutes[1]) };
  } else {
    length = { kind: 'duration', minutes: 120 };
    assumptions.push('You didn’t say how long, so this assumes 2 hours.');
  }

  const bike = BIKES.find(([pattern]) => pattern.test(message))?.[1];
  if (!bike) assumptions.push('You didn’t say which bike, so this assumes a hybrid.');

  const hills: HillPreference = /\b(flat|easy|gentle)\b/i.test(message)
    ? 'flat'
    : /\b(hilly|climb\w*)\b/i.test(message)
      ? 'hilly'
      : 'any';

  // A name is one or more capitalised words after "from", "near" and so on, as in "Stoke on Trent".
  const place =
    /\b(?:from|near|around|in|at)\s+(\p{Lu}[\p{L}’'-]*(?:[ ,]+(?:(?:de|la|le|upon|on|sur)\s+)*\p{Lu}[\p{L}’'-]*)*)/u.exec(
      message,
    )?.[1];

  const halfway = /\bhalf\s?way\b/i.test(message);
  return {
    kind: 'ride',
    plan: {
      place: place ? { kind: 'named', name: place } : { kind: 'map-area' },
      length,
      bike: bike ?? 'hybrid',
      hills,
      quiet: /\b(quiet|calm|traffic|safe)\b/i.test(message),
      stops: STOPS.filter(([pattern]) => pattern.test(message))
        .slice(0, 3)
        .map(([, kind]) => ({ kind, where: halfway ? 'halfway' : 'anywhere', name: null })),
      avoid: [],
      assumptions,
    },
  };
}
