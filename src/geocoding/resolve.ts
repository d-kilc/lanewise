import { distanceM } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import type { PlaceMatch } from './types';

export type Resolved =
  | { kind: 'found'; place: PlaceMatch }
  /** `several`: more than one place has this name. `unsure`: none quite does, but these came up. */
  | { kind: 'choose'; why: 'several' | 'unsure'; options: PlaceMatch[] }
  | { kind: 'not-found' };

const MAX_OPTIONS = 5;
/** Matches this close together are one place, listed as a town and again as a district. */
const SAME_PLACE_M = 25_000;
/** A match this close to the map being looked at is the one that was meant. */
const IN_VIEW_M = 150_000;

const words = (text: string): string[] =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && w !== 'the');

/**
 * Decides which real place was meant. The search service reports full confidence even in poor
 * matches: "the Lake District" once came back as "The Valley, Anguilla". So its answers are only
 * trusted here if they contain the words that were asked for.
 */
export function resolvePlace(asked: string, matches: PlaceMatch[], mapCentre?: LonLat): Resolved {
  if (matches.length === 0) return { kind: 'not-found' };
  // "Bath, England": the search has already used the part after the comma.
  const wanted = words(asked.split(',')[0]!);
  const named = matches.filter((m) => {
    const label = words(m.label);
    return wanted.length > 0 && wanted.every((w) => label.includes(w));
  });
  if (named.length === 0) return { kind: 'choose', why: 'unsure', options: merge(matches).slice(0, MAX_OPTIONS).map((g) => g[0]!) }; // prettier-ignore

  const groups = merge(named);
  const exact = groups.filter((group) => group.some((m) => words(m.name).join(' ') === wanted.join(' ')));
  const options = (exact.length ? exact : groups).map((group) => group[0]!);
  if (options.length === 1) return { kind: 'found', place: options[0]! };
  if (mapCentre) {
    const inView = options.filter((m) => distanceM(m.at, mapCentre) < IN_VIEW_M);
    if (inView.length === 1) return { kind: 'found', place: inView[0]! };
  }
  return { kind: 'choose', why: 'several', options: options.slice(0, MAX_OPTIONS) };
}

/** Groups matches for the same place, each group and the list as a whole still best first. */
function merge(matches: PlaceMatch[]): PlaceMatch[][] {
  const groups: PlaceMatch[][] = [];
  for (const match of matches) {
    const group = groups.find((g) => distanceM(g[0]!.at, match.at) < SAME_PLACE_M);
    if (group) group.push(match);
    else groups.push([match]);
  }
  return groups;
}
