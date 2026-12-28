/**
 * Builds the example results visitors can open without using any quota.
 *
 *   npm run examples             from saved routing answers only
 *   npm run examples -- --live   also asks the routing service for anything not saved
 *   … --claude                   PAID, about $0.12: Claude reads each request and writes the comparison
 *   … --only=bath                just that one
 *
 * The loops go through the same code as a real request. Without --claude, the plans written by hand
 * below are used, with the plain template. The app says which of the two it was.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkExplanation } from '../src/assistant/check';
import { createClaude } from '../src/assistant/claude';
import { rideFacts } from '../src/assistant/facts';
import { plainExplanation } from '../src/assistant/template';
import type { CallContext } from '../src/assistant/types';
import { EXAMPLES } from '../src/examples/list';
import type { ExampleId, SavedExample } from '../src/examples/list';
import { readLimitConfig } from '../src/limits/config';
import { createLimits } from '../src/limits/limits';
import { createMemoryStore } from '../src/limits/memory-store';
import { makeRide } from '../src/plan/make';
import { DEFAULT_SPEED_KMH } from '../src/plan/length';
import type { Explanation, PlannedRide } from '../src/plan/result';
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
const mapFetch = cachedFetch({ inFlight: 1, gapMs: 2_000, offline, patience: 2 });
const ors = createOrs({ apiKey: process.env.ORS_API_KEY?.trim() || 'offline', fetch: routes });
const roads = createOverpassRoads({ fetch: mapFetch });
const places = createOsmPlaces({ fetch: mapFetch });
const guide = createWikimediaGuide({ fetch: mapFetch });

const claudeKey = process.env.ANTHROPIC_API_KEY?.trim();
if (process.argv.includes('--claude') && !claudeKey) throw new Error('Add ANTHROPIC_API_KEY to .env.local');
// Everyone sees the examples and they are rarely rebuilt, so they get a stronger model than the app's own.
const claude = process.argv.includes('--claude') ? createClaude({ apiKey: claudeKey!, model: 'claude-opus-5-6' }) : null; // prettier-ignore
const limits = createLimits(createMemoryStore(), { ...readLimitConfig({}), LIMIT_CLAUDE_USD_PER_DAY: 1 });
let spent = 0;
const context = (): CallContext => ({
  allowance: limits.allowance(),
  onCall: (call) => (spent += call.costMicros),
});

async function read(request: string): Promise<RidePlan | null> {
  if (!claude) return null;
  const answer = await claude.interpret(request, context());
  if (answer.kind !== 'ride') throw new Error(`Claude didn’t see a ride in “${request}”`);
  return answer.plan;
}

/** These texts are shown to everyone, so a rejected one gets a second try before the template steps in. */
async function explain(ride: PlannedRide): Promise<Explanation> {
  const facts = rideFacts(ride);
  let rejected: string | null = null;
  for (let attempt = 1; claude && attempt <= 2; attempt++) {
    const draft = await claude.explain(facts, context());
    const checked = draft && checkExplanation(draft, facts);
    if (checked?.ok) return checked.explanation;
    rejected = `Claude’s text failed its fact check (${checked?.problems[0]})`;
    console.log(`  ${rejected}`);
  }
  return plainExplanation(facts, rejected);
}

await mkdir(OUT, { recursive: true });
const only = process.argv.find((a) => a.startsWith('--only='))?.slice('--only='.length);
for (const { id, request } of EXAMPLES.filter((e) => !only || e.id === only)) {
  const { start, place } = RIDES.find((r) => r.id === id)!;
  const { label, plan: given } = plans[id];
  const byClaude = await read(request);
  const byHand = RidePlan.parse({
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
  const plan = byClaude ?? byHand;
  const ride = await makeRide({
    request,
    plan,
    readBy: byClaude ? 'claude' : 'example',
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
  // The app shows what it can when a lookup fails. An example is kept for good, so it has to be complete.
  const missing = [...ride.notDone, ...(ride.placesFound === null ? ['Places couldn’t be looked up.'] : [])];
  if (missing.length) {
    console.log(`${id}: NOT SAVED, the old one stays. ${missing.join(' ')} Try again with --live.`);
    process.exitCode = 1;
    continue;
  }
  ride.about = await describeStops(ride.loops, guide);
  const saved: SavedExample = { ride, explanation: await explain(ride) };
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
console.log(`${routes.live() + mapFetch.live()} live calls, $${(spent / 1_000_000).toFixed(2)} for Claude`);
