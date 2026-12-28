/**
 * Measures how well requests and changes are understood, and what that costs.
 *
 *   npm run evaluate                                            shows the cost, and calls nothing
 *   npm run evaluate -- --run --model=stand-in                  free: the keyword reader
 *   npm run evaluate -- --run --model=claude-haiku-5-5          PAID: uses ANTHROPIC_API_KEY
 *   … --only=plain,castle    just these cases        --max-usd=2    stops before spending more
 *
 * Everything runs through the same code as a visitor's request. Map answers are saved on disk, so a
 * second model gets the same roads and uses hardly any quota.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CHANGES, REQUESTS } from '../evals/cases';
import type { ChangeCase, RequestCase } from '../evals/cases';
import { details, scoreRide, summarise, summaryTable } from '../evals/score';
import type { CaseResult } from '../evals/score';
import { createClaude } from '../src/assistant/claude';
import { changeFacts, rideFacts } from '../src/assistant/facts';
import { CLAUDE_MODELS, costMicros, maxCostMicros } from '../src/assistant/pricing';
import type { ClaudeModel } from '../src/assistant/pricing';
import { CHANGE, EXPLAIN, INTERPRET } from '../src/assistant/prompts';
import { createStandIn } from '../src/assistant/stand-in';
import type { Assistant, CallRecord, DraftExplanation, Interpreted, InterpretedChange } from '../src/assistant/types'; // prettier-ignore
import { rememberInMemory } from '../src/cache/memory';
import { EXAMPLES } from '../src/examples/list';
import type { ExampleId, SavedExample } from '../src/examples/list';
import { createTownCentres } from '../src/geocoding/centre';
import { createOrsGeocoder } from '../src/geocoding/ors';
import { readLimitConfig } from '../src/limits/config';
import { createLimits } from '../src/limits/limits';
import { createMemoryStore } from '../src/limits/memory-store';
import { rideFrom } from '../src/plan/from';
import type { PlanEvent } from '../src/plan/result';
import { runPlan } from '../src/plan/run';
import type { PlanRequest, PlannerParts } from '../src/plan/run';
import { createWikimediaGuide } from '../src/places/guide';
import { createOsmPlaces } from '../src/places/osm';
import { createOverpassRoads } from '../src/roads/overpass';
import { createOrs } from '../src/routing/ors';
import { cachedFetch } from './cached-fetch';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'evals', 'results');
const option = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = option('only')?.split(',');
const wanted = ({ id }: { id: string }) => !only || only.includes(id);
const requests = REQUESTS.filter(wanted);
const changes = CHANGES.filter(wanted);
/** A paid run stops once this many rides are spoiled by a map service that is down. */
const MOST_SPOILED = 3;
const maxUsd = Number(option('max-usd') ?? 2);
if (!(maxUsd > 0)) throw new Error('--max-usd needs a number above 0');

const examples = Object.fromEntries(
  await Promise.all(
    EXAMPLES.map(async ({ id }) => [id, JSON.parse(await readFile(join(ROOT, 'public', 'examples', `${id}.json`), 'utf8'))]), // prettier-ignore
  ),
) as Record<ExampleId, SavedExample>;

if (!process.argv.includes('--run')) {
  estimate();
} else {
  const model = option('model');
  if (model !== 'stand-in' && !CLAUDE_MODELS.includes(model as ClaudeModel))
    throw new Error(`--model has to be stand-in or one of ${CLAUDE_MODELS.join(', ')}`);
  await evaluate(model as ClaudeModel | 'stand-in');
}

/** Tokens are guessed from the length of the text, on the high side. Thinking counts as output. */
function estimate(): void {
  const tokens = (...texts: string[]) => Math.ceil(texts.join('').length / 3) + 1_200;
  const facts = JSON.stringify(rideFacts(examples.bath.ride));
  const now = JSON.stringify(changeFacts(rideFrom(examples.bath.ride, 'A')));
  const rides = requests.filter((r) => r.outcome === 'ride').length + changes.filter((c) => !c.outcome.includes('not-a-change')).length; // prettier-ignore
  const jobs = [
    { count: requests.length, input: INTERPRET, output: 700 },
    { count: changes.length, input: CHANGE + now, output: 700 },
    { count: rides, input: EXPLAIN + facts, output: 900 },
  ];
  console.log(`${requests.length} requests and ${changes.length} changes. Nothing was called.\n`);
  for (const model of CLAUDE_MODELS) {
    const sum = (price: (job: (typeof jobs)[number]) => number) =>
      `$${(jobs.reduce((all, job) => all + job.count * price(job), 0) / 1_000_000).toFixed(2)}`;
    const likely = sum((j) => costMicros(model, { input_tokens: tokens(j.input), output_tokens: j.output }));
    const most = sum((j) => maxCostMicros(model, j.input, 3_000));
    console.log(`${model.padEnd(18)} about ${likely}, and at most ${most} without retries`);
  }
  console.log(`\nA run stops at $${maxUsd} unless --max-usd says otherwise.`);
}

async function evaluate(model: ClaudeModel | 'stand-in'): Promise<void> {
  const claudeKey = process.env.ANTHROPIC_API_KEY?.trim();
  const routingKey = process.env.ORS_API_KEY?.trim();
  if (!routingKey) throw new Error('Add ORS_API_KEY to .env.local first');
  if (model !== 'stand-in' && !claudeKey) throw new Error('Add ANTHROPIC_API_KEY to .env.local first');
  const reader = model === 'stand-in' ? createStandIn() : createClaude({ apiKey: claudeKey!, model });

  // Saved answers come back at once. New ones are asked for slowly, below the free quota's limits.
  const routes = cachedFetch({ inFlight: 2, gapMs: 3_000, patience: 2 });
  const maps = cachedFetch({ inFlight: 2, gapMs: 500, patience: 4 });
  const texts = cachedFetch({ inFlight: 1, gapMs: 200, patience: 1 });
  const osm = { fetch: maps, waitMs: 300_000 };
  const config = {
    ...readLimitConfig({}),
    LIMIT_CLAUDE_USD_PER_DAY: maxUsd,
    // Saved answers count too, and come back fast. The pauses above keep real calls within the quota.
    LIMIT_ROUTES_PER_MINUTE: 10_000,
    LIMIT_SNAPS_PER_MINUTE: 10_000,
    LIMIT_GEOCODES_PER_MINUTE: 10_000,
  };
  const limits = createLimits(createMemoryStore(), config);
  const parts: Omit<PlannerParts, 'assistant'> = {
    geocoder: createOrsGeocoder({ apiKey: routingKey, fetch: routes }),
    centres: createTownCentres(osm),
    routing: createOrs({ apiKey: routingKey, fetch: routes }),
    roads: createOverpassRoads(osm),
    places: createOsmPlaces(osm),
    guide: createWikimediaGuide({ fetch: texts }),
    saved: {
      places: rememberInMemory({ max: 500, ttlMs: 3_600_000 }),
      centres: rememberInMemory({ max: 500, ttlMs: 3_600_000 }),
      routes: rememberInMemory({ max: 500, ttlMs: 3_600_000 }),
    },
    config,
  };

  const one = async (test: RequestCase | ChangeCase): Promise<CaseResult> => {
    let read: Interpreted | InterpretedChange | null = null;
    let draft: DraftExplanation | null = null;
    const watched: Assistant = {
      id: reader.id,
      interpret: async (...given) => (read = await reader.interpret(...given)),
      change: async (...given) => (read = await reader.change(...given)),
      explain: async (...given) => (draft = await reader.explain(...given)),
    };
    const events: PlanEvent[] = [];
    const calls: CallRecord[] = [];
    let broken: string | null = null;
    /** The app carries on without these lookups. Loops made that way can't be compared fairly. */
    const noted =
      <Given extends unknown[], T>(what: string, look: (...given: Given) => Promise<T>) =>
      (...given: Given) =>
        look(...given).catch((failed: unknown) => {
          broken ??= `${what} couldn’t be looked up (${failed instanceof Error ? failed.message : String(failed)})`;
          throw failed;
        });
    const roads = { ...parts.roads, around: noted('road types', parts.roads.around) };
    const places = { ...parts.places, around: noted('places', parts.places.around) };
    const go = (request: Partial<PlanRequest>) =>
      runPlan(
        { message: test.message, mapCentre: null, speedKmh: null, carryOn: null, refine: null, ...request },
        { ...parts, roads, places, assistant: watched },
        { allowance: limits.allowance(), emit: (e) => events.push(e), onCall: (c) => calls.push(c) },
      );
    const last = <T extends PlanEvent['type']>(type: T) =>
      events.findLast((e): e is Extract<PlanEvent, { type: T }> => e.type === type);

    try {
      if ('on' in test) {
        await go({ refine: { from: rideFrom(examples[test.on].ride, 'A'), change: null } });
      } else {
        await go({ mapCentre: test.mapCentre ?? null });
        const question = last('choose-place');
        // Someone would pick from the list. The first is taken here, so the loops can be measured too.
        if (question && test.outcome === 'ride') {
          const { plan, readBy, options } = question;
          await go({ carryOn: { plan, readBy, place: options[0]! } });
        }
      }
    } catch (failed) {
      broken = String(failed);
    }

    const ride = last('ride')?.ride ?? null;
    const problem = last('problem')?.problem ?? null;
    const understood = read as Interpreted | InterpretedChange | null;
    if (['routing-down', 'places-down', 'limit'].includes(problem?.kind ?? '')) broken ??= problem!.title;
    const outcome = ride ? 'ride' : (problem?.kind ?? (last('choose-place') ? 'choose-place' : last('choose-road') ? 'choose-road' : 'nothing')); // prettier-ignore
    const right =
      'on' in test
        ? (test.outcome as string[]).includes(understood?.kind ?? '')
        : test.outcome === 'ride'
          ? understood?.kind === 'ride'
          : outcome === test.outcome;
    const plan = understood && 'plan' in understood ? understood.plan : null;
    const change = understood?.kind === 'change' ? understood.change : null;
    const nothing = (name: string) => ({ [name]: false });
    const explanation = last('explained')?.explanation;
    const text = draft as DraftExplanation | null;
    return {
      id: test.id,
      tests: test.tests,
      message: test.message,
      outcome,
      checks: {
        outcome: right,
        ...(test.plan && (plan ? test.plan(plan) : nothing('plan'))),
        ...('change' in test && test.change && (change ? test.change(change) : nothing('change'))),
      },
      ride: ride && scoreRide(ride),
      text: text && {
        draft: [text.summary, ...text.loops.map((l) => `${l.letter}: ${l.note}`)],
        shown: explanation ? [explanation.summary, ...Object.entries(explanation.notes).map(([l, note]) => `${l}: ${note}`)] : [], // prettier-ignore
        rejected: explanation?.writtenBy === 'template' ? explanation.fallback : null,
      },
      calls,
      broken,
    };
  };

  const queue = [...requests, ...changes].map((test, i) => ({ test, i }));
  const results: CaseResult[] = [];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      // Paying for texts about loops that can't be compared would be a waste.
      if (model !== 'stand-in' && results.filter((r) => r?.broken).length >= MOST_SPOILED) return;
      const result = await one(next.test);
      results[next.i] = result;
      const missed = Object.entries(result.checks).filter(([, ok]) => !ok).map(([name]) => name); // prettier-ignore
      const failed = result.calls.filter((c) => c.outcome !== 'ok').map((c) => c.outcome);
      console.log(
        `${missed.length ? 'missed' : 'ok    '} ${result.id}: ${missed.join(', ') || result.outcome}${result.broken ? ` (loops not measured: ${result.broken})` : ''}${failed.length ? ` (Claude: ${failed.join(', ')})` : ''}`,
      );
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const spoiled = results.filter((r) => r?.broken).length;
  if (model !== 'stand-in' && spoiled >= MOST_SPOILED)
    throw new Error(`Stopped to save money: the map services failed for ${spoiled} rides. Try again later.`);

  const summary = summarise(results);
  const name = model === 'stand-in' ? 'Keyword reader' : model;
  console.log(`\n${summaryTable([{ name, summary }])}`);
  // Part of the set would overwrite a full result.
  if (only) return;
  await mkdir(OUT, { recursive: true });
  const report = [`# Evaluation: ${name}`, `Run on ${new Date().toISOString().slice(0, 10)}.`, summaryTable([{ name, summary }]), '## Every case', details(results)]; // prettier-ignore
  await writeFile(join(OUT, `${model}.md`), `${report.join('\n\n')}\n`);
  await writeFile(join(OUT, `${model}.json`), `${JSON.stringify({ name, summary }, null, 2)}\n`);
  console.log(
    `\nSaved in evals/results/${model}.md. ${routes.live() + maps.live() + texts.live()} map calls went out.`,
  );
}
