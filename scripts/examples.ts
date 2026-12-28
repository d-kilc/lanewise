/**
 * Builds the example results visitors can open without using any quota.
 *
 *   npm run examples             from saved routing answers only
 *   npm run examples -- --live   also asks the routing service for anything not saved
 *
 * The loops go through the same code as a real request. Only two things differ: the plans below were
 * written by hand, and the comparison is the plain template. Both are labelled that way in the app.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rideFacts } from '../src/assistant/facts';
import { plainExplanation } from '../src/assistant/template';
import { EXAMPLES } from '../src/examples/list';
import type { ExampleId, SavedExample } from '../src/examples/list';
import { makeRide } from '../src/plan/make';
import { DEFAULT_SPEED_KMH } from '../src/plan/length';
import { RidePlan } from '../src/plan/plan';
import { describeStops } from '../src/plan/stops';
import { createWikimediaGuide } from '../src/places/guide';
import { createOsmPlaces } from '../src/places/osm';
import { createOverpassRoads } from '../src/roads/overpass';
import { createOrs } from '../src/routing/ors';
import { cachedFetch } from './cached-fetch';
import { RIDES } from './places';

const OUT = join(import.meta.dirname, '..', 'public', 'examples');
const offline = !process.argv.includes('--live');

const HYBRID = 'You didn’t say which bike, so this assumes a hybrid.';
const plans: Record<ExampleId, { label: string; plan: Partial<RidePlan> }> = {
  bath: {
    label: 'Bath, England, United Kingdom',
    plan: { length: { kind: 'distance', value: 40, unit: 'km' }, assumptions: [HYBRID] },
  },
  utrecht: {
    label: 'Utrecht, Netherlands',
    plan: { length: { kind: 'duration', minutes: 120 }, hills: 'flat', assumptions: [HYBRID] },
  },
  girona: {
    label: 'Girona, Catalonia, Spain',
    plan: { length: { kind: 'distance', value: 70, unit: 'km' }, bike: 'road', hills: 'hilly', quiet: false },
  },
  boulder: {
    label: 'Boulder, Colorado, United States',
    plan: { length: { kind: 'distance', value: 50, unit: 'km' }, bike: 'road', hills: 'flat' },
  },
};

const routes = cachedFetch({ inFlight: 2, gapMs: 3_000, offline });
const mapFetch = cachedFetch({ inFlight: 1, gapMs: 2_000, offline });
const ors = createOrs({ apiKey: process.env.ORS_API_KEY?.trim() || 'offline', fetch: routes });
const roads = createOverpassRoads({ fetch: mapFetch });
const places = createOsmPlaces({ fetch: mapFetch });
const guide = createWikimediaGuide({ fetch: mapFetch });

await mkdir(OUT, { recursive: true });
for (const { id, request } of EXAMPLES) {
  const { start, place } = RIDES.find((r) => r.id === id)!;
  const { label, plan: given } = plans[id];
  const plan = RidePlan.parse({
    place: { kind: 'named', name: place },
    bike: 'hybrid',
    hills: 'any',
    quiet: true,
    towards: 'any',
    stops: [],
    avoid: [],
    unmet: [],
    assumptions: [],
    ...given,
  });
  const ride = await makeRide({
    request,
    plan,
    readBy: 'example',
    place: { name: place.split(',')[0]!, label, at: start },
    startedFrom: 'town-centre',
    speedKmh: DEFAULT_SPEED_KMH[plan.bike],
    changed: null,
    routing: ors,
    roads,
    places,
    maxCalls: 6,
    parallel: 2,
    sightsWaitMs: 40_000,
  });
  ride.about = await describeStops(ride.loops, guide);
  const saved: SavedExample = { ride, explanation: plainExplanation(rideFacts(ride), null) };
  const text = JSON.stringify(saved);
  await writeFile(join(OUT, `${id}.json`), text);
  const loops = ride.loops.map((l) => `${l.letter} ${(l.distanceM / 1_000).toFixed(1)} km (${l.score})`);
  console.log(
    `${id}: ${ride.metRequest ? '' : 'near miss, '}${loops.join(', ')}; ${Math.round(text.length / 1_000)} kB`,
  );
  console.log(`  ${saved.explanation.summary}`);
  for (const stop of ride.loops.flatMap((l) => l.stops))
    console.log(`  ${stop.asked ? 'stop' : 'pass'} ${stop.name}: ${ride.about[stop.id]?.text ?? '-'}`);
  for (const [letter, note] of Object.entries(saved.explanation.notes)) console.log(`  ${letter}: ${note}`);
}
console.log(`${routes.live() + mapFetch.live()} live calls`);
