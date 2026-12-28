import type { LoopTarget } from '../src/loops/score';
import type { LonLat } from '../src/geo/geometry';

export interface TestRide {
  id: string;
  place: string;
  /** The kind of request this stands in for. */
  request: string;
  /** What this place is meant to expose. */
  tests: string;
  start: LonLat;
  target: LoopTarget;
}

/** Five varied places. Starts are public squares or stations, not anyone's home. */
export const RIDES: TestRide[] = [
  {
    id: 'bath',
    place: 'Bath, England',
    request: '40 km on quiet lanes, hybrid bike, hills are fine',
    tests: 'Steep hills, narrow lanes and A-roads squeezed into one valley',
    start: [-2.3571, 51.3777],
    target: { distanceM: 40_000, bike: 'hybrid', hills: 'any', quiet: true },
  },
  {
    id: 'utrecht',
    place: 'Utrecht, Netherlands',
    request: '2 easy hours, flat and quiet, hybrid bike (about 32 km)',
    tests: 'Dense cycle paths, canals to cross, and lots of small turns',
    start: [5.1214, 52.0907],
    target: { distanceM: 32_000, bike: 'hybrid', hills: 'flat', quiet: true },
  },
  {
    id: 'girona',
    place: 'Girona, Spain',
    request: '70 km road ride with some proper climbing',
    tests: 'Mountains, hairpins, and dirt tracks a road bike must avoid',
    start: [2.8214, 41.9794],
    // The request doesn't mention quiet roads, so traffic is judged less strictly.
    target: { distanceM: 70_000, bike: 'road', hills: 'hilly', quiet: false },
  },
  {
    id: 'boulder',
    place: 'Boulder, Colorado, USA',
    request: '50 km road ride, mostly flat, quiet roads',
    tests: 'American road grid, wide fast roads, and mountains on one side',
    start: [-105.2797, 40.0176],
    target: { distanceM: 50_000, bike: 'road', hills: 'flat', quiet: true },
  },
  {
    id: 'galway',
    place: 'Galway, Ireland',
    request: '45 km, quiet roads, hybrid bike',
    tests: 'Sea on one side, sparse roads and many dead-end lanes',
    start: [-9.0489, 53.2743],
    target: { distanceM: 45_000, bike: 'hybrid', hills: 'any', quiet: true },
  },
];
