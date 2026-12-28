import type { Explanation, PlannedRide } from '../plan/result';

/** Requests a visitor can try with one click. Their results are saved, so they load at once and cost nothing. */
export const EXAMPLES = [
  { id: 'bath', request: '40 km of quiet lanes from Bath' },
  { id: 'utrecht', request: '2 easy hours from Utrecht, flat and quiet' },
  { id: 'girona', request: '70 km road ride from Girona with a proper climb' },
  { id: 'boulder', request: '50 km road ride from Boulder, flat and quiet' },
] as const;

export type ExampleId = (typeof EXAMPLES)[number]['id'];

/** What `public/examples/<id>.json` holds. Rebuild with `npm run examples`. */
export interface SavedExample {
  ride: PlannedRide;
  explanation: Explanation;
}
