/**
 * Generates loops for the test places and builds a page for judging them.
 *
 *   npm run loops                      every engine that is set up
 *   npm run loops -- --engine=brouter  one engine
 *   npm run loops -- --places=bath     some places only
 *   npm run loops -- --offline         saved answers only, for retuning the scoring
 *   npm run loops -- --fetch-only      save answers without rebuilding the page
 *
 * Answers are saved as they arrive, so running it again picks up where it stopped.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import type { ReviewData, ReviewEngine, ReviewLoop, Runs } from '../review/types';
import { calmOf } from '../src/loops/metrics';
import { generateLoops } from '../src/loops/generate';
import type { Candidate, Strategy } from '../src/loops/generate';
import { pickDifferent } from '../src/loops/score';
import { createOverpassRoads } from '../src/roads/overpass';
import { withRoadTypes } from '../src/roads/refine';
import type { RoadSource } from '../src/roads/types';
import { createBRouter } from '../src/routing/brouter';
import { createOrs } from '../src/routing/ors';
import { RoutingError } from '../src/routing/types';
import type { RoutingProvider } from '../src/routing/types';
import { cachedFetch } from './cached-fetch';
import { RIDES } from './places';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'review', 'out');
const args = new Map(
  process.argv.slice(2).map((arg): [string, string] => {
    const [name = '', value = ''] = arg.replace(/^--/, '').split('=');
    return [name, value];
  }),
);
const offline = args.has('offline');

interface Engine {
  id: string;
  name: string;
  strategy: Strategy;
  /** Calls in flight at once. BRouter's public server is run by volunteers, so go one at a time. */
  parallel: number;
  provider: RoutingProvider;
  /** Fills in road types the engine doesn't give. */
  roads?: RoadSource;
  live: () => number;
}

function engines(): Engine[] {
  const list: Engine[] = [];
  const wanted = args.get('engine');
  if (!wanted || wanted === 'brouter') {
    const fetcher = cachedFetch({ inFlight: 1, gapMs: 2_000, offline });
    list.push({
      id: 'brouter',
      name: 'BRouter',
      strategy: 'ring',
      parallel: 1,
      provider: createBRouter({ fetch: fetcher }),
      live: fetcher.live,
    });
  }
  const apiKey = process.env.ORS_API_KEY?.trim();
  if ((!wanted || wanted === 'ors') && apiKey) {
    // 40 calls a minute are allowed; this stays under 30.
    const fetcher = cachedFetch({ inFlight: 2, gapMs: 3_000, offline });
    const provider = createOrs({ apiKey, fetch: fetcher });
    const roads = createOverpassRoads({ fetch: cachedFetch({ inFlight: 1, gapMs: 2_000, offline }) });
    list.unshift({
      id: 'ors-ring',
      name: 'openrouteservice, our loops',
      strategy: 'ring',
      parallel: 2,
      provider,
      roads,
      live: fetcher.live,
    });
    list.push({
      id: 'ors-own',
      name: 'openrouteservice, its own loops',
      strategy: 'engine',
      parallel: 2,
      provider,
      roads,
      live: fetcher.live,
    });
  } else if (wanted === 'ors') {
    throw new Error('ORS_API_KEY is empty. Add it to .env.local first.');
  }
  return list;
}

function runs<T>(values: T[]): Runs<T> {
  const out: Runs<T> = [];
  values.forEach((value, i) => {
    const last = out.at(-1);
    if (last && last[1] === value) last[0] = i + 1;
    else out.push([i + 1, value]);
  });
  return out;
}

const round = (n: number, digits: number): number => Number(n.toFixed(digits));

function toReview(c: Candidate, letter: string | null, leftOut: string[]): ReviewLoop {
  return {
    letter,
    recipe: c.recipe,
    line: c.route.points.map((p) => [round(p.lon, 5), round(p.lat, 5)]),
    ele: c.route.points.map((p) => (p.ele === null ? null : round(p.ele, 1))),
    calm: runs(c.route.edges.map(calmOf)),
    surface: runs(c.route.edges.map((e) => e.surface)),
    waypoints: c.waypoints.map(([lon, lat]) => [round(lon, 5), round(lat, 5)]),
    metrics: c.metrics,
    score: c.verdict.score,
    penalties: c.verdict.penalties,
    leftOut,
    misses: letter ? c.verdict.rejected.map((r) => r.reason) : [],
    removedM: c.trims.reduce((sum, t) => sum + t.removedM, 0),
    removedCount: c.trims.length,
  };
}

async function run(engine: Engine): Promise<ReviewEngine> {
  const rides: ReviewEngine['rides'] = [];
  const only = args.get('places')?.split(',');
  for (const ride of RIDES.filter((r) => !only || only.includes(r.id))) {
    const provider = engine.roads
      ? withRoadTypes(engine.provider, engine.roads, ride.start, ride.target.distanceM)
      : engine.provider;
    const result = await generateLoops(provider, {
      start: ride.start,
      target: ride.target,
      strategy: engine.strategy,
      parallel: engine.parallel,
    }).catch((error: unknown) => {
      if (!(error instanceof RoutingError) || error.kind === 'unauthorised') throw error;
      console.log(`${ride.id.padEnd(8)} nothing back: ${error.message.trim()}`);
      return { candidates: [], failures: [], calls: 0 };
    });
    const { picked, metRequest, tooSimilar } = pickDifferent(result.candidates);
    const letters = 'ABC';
    const loops = picked.map((c, i) => toReview(c, letters[i]!, []));
    const rest = result.candidates
      .filter((c) => !picked.includes(c))
      .sort((a, b) => b.verdict.score - a.verdict.score)
      .map((c) => {
        const twin = tooSimilar.find((t) => t.loop === c);
        const reasons = twin
          ? [`${Math.round(twin.shared * 100)}% the same as ${letters[picked.indexOf(twin.to)]}`]
          : c.verdict.rejected.length
            ? c.verdict.rejected.map((r) => r.reason)
            : ['passed, but three better loops were found'];
        return toReview(c, null, reasons);
      });
    const list = picked
      .map((c) => `${(c.metrics.distanceM / 1000).toFixed(1)} km (${Math.round(c.verdict.score)})`)
      .join(', ');
    console.log(
      `${ride.id.padEnd(8)} ${metRequest ? 'offered' : 'closest'} ${list || 'none'}; left out ${rest.length}; failed ${result.failures.length}${result.failures.map((f) => ` [${f.kind}]`).join('')}`,
    );
    rides.push({ ...ride, calls: result.calls, failed: result.failures.length, loops: [...loops, ...rest] });
  }
  return { id: engine.id, name: engine.name, attribution: engine.provider.attribution, rides };
}

async function buildPage(data: ReviewData): Promise<string> {
  const bundle = await build({
    entryPoints: [join(ROOT, 'review', 'page.ts')],
    bundle: true,
    format: 'esm',
    minify: true,
    write: false,
    legalComments: 'none',
  });
  const read = (...path: string[]) => readFile(join(ROOT, ...path), 'utf8');
  const [template, pageCss, mapCss, worker] = await Promise.all([
    read('review', 'template.html'),
    read('review', 'page.css'),
    read('node_modules', 'maplibre-gl', 'dist', 'maplibre-gl.css'),
    read('node_modules', 'maplibre-gl', 'dist', 'maplibre-gl-worker.mjs'),
  ]);
  // Inside a script element only "</script" and "<!--" can end the text early.
  const safe = (s: string) => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
  const parts: Record<string, string> = {
    '/*CSS*/': `${mapCss}\n${pageCss}`,
    '/*DATA*/': JSON.stringify(data).replace(/</g, '\\u003c'),
    '/*WORKER*/': safe(worker.replace(/\n?\/\/# sourceMappingURL=.*$/m, '')),
    '/*JS*/': safe(bundle.outputFiles[0]!.text),
  };
  return Object.entries(parts).reduce((html, [slot, value]) => html.replace(slot, () => value), template);
}

const started = Date.now();
const list = engines();
const done: ReviewEngine[] = [];
for (const engine of list) {
  console.log(`\n${engine.name}`);
  try {
    done.push(await run(engine));
  } catch (error) {
    if (!(error instanceof RoutingError)) throw error;
    console.error(`stopped: ${error.message}`);
    process.exitCode = 1;
  }
}
if (done.length > 0 && !args.has('fetch-only')) {
  const made = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  await mkdir(OUT, { recursive: true });
  const file = join(OUT, 'index.html');
  const html = await buildPage({ made, engines: done });
  await writeFile(file, html);
  console.log(`\nPage: ${file} (${(html.length / 1e6).toFixed(1)} MB)`);
}
console.log(
  `${[...new Set(list.map((e) => e.live))].reduce((s, live) => s + live(), 0)} live calls, ${Math.round((Date.now() - started) / 1000)} s`,
);
if (!process.env.ORS_API_KEY?.trim()) {
  console.log('openrouteservice was skipped: ORS_API_KEY in .env.local is empty.');
}
