import type { StopKind } from './plan';

/** To follow "add" or "no loop passes". */
export const STOP_NAMES: Record<StopKind, string> = {
  cafe: 'a café',
  pub: 'a pub',
  viewpoint: 'a viewpoint',
  historic: 'a historic site',
  castle: 'a castle',
  water: 'drinking water',
  toilets: 'toilets',
  place: 'that place',
};

/** To describe a place by itself. */
export const KIND_WORDS: Record<StopKind, string> = {
  cafe: 'café',
  pub: 'pub',
  viewpoint: 'viewpoint',
  historic: 'historic site',
  castle: 'castle',
  water: 'drinking water',
  toilets: 'toilets',
  place: 'place',
};
