import type { PlaceMatch } from '../geocoding/types';
import type { LonLat } from '../geo/geometry';
import { reachableM } from '../loops/design';
import { generateLoops } from '../loops/generate';
import type { GenerateResult } from '../loops/generate';
import { pickDifferent } from '../loops/score';
import type { Place, PlaceFinder } from '../places/types';
import { withRoadTypes } from '../roads/refine';
import type { RoadSource } from '../roads/types';
import type { RoutingProvider } from '../routing/types';
import { blocks, metresOn, stillUses } from './avoid';
import { STOP_NAMES } from './words';
import type { Avoided, Changed } from './change';
import { designsFor } from './designs';
import { toPlannedLoop } from './loop';
import { MAX_DISTANCE_M, MIN_DISTANCE_M, plannedDistance } from './length';
import type { PlannedDistance } from './length';
import type { RidePlan } from './plan';
import { PROBLEMS, Stop, stopNotFound } from './problems';
import { LETTERS } from './result';
import type { PlannedRide, ReadBy, StepId } from './result';
import { placesFor } from './stops';

export interface MakeInput {
  request: string;
  plan: RidePlan;
  readBy: ReadBy;
  place: PlaceMatch;
  startedFrom: PlannedRide['startedFrom'];
  speedKmh: number;
  /** Null for a first request. */
  changed: Changed | null;
  routing: RoutingProvider;
  roads: RoadSource;
  places: PlaceFinder;
  maxCalls: number;
  parallel?: number;
  attribution?: string[];
  /** Sights are a bonus, so visitors wait only this long for them once the loops are ready. */
  sightsWaitMs?: number;
  onStep?: (step: StepId, detail: string) => void;
}

/** From an understood plan to judged loops: find real stops, make candidates, choose. No language model here. */
export async function makeRide(input: MakeInput): Promise<PlannedRide> {
  const { plan, place, changed, speedKmh, routing, roads, places } = input;
  const start = place.at;
  const distance = plannedDistance(plan, speedKmh);
  const targetM = changed?.targetM ?? distance.distanceM;
  const avoiding: Avoided[] = changed?.avoiding ?? plan.avoid.map((name) => ({ name, spots: [] }));

  const areaM = Math.max(targetM, changed?.beforeM ?? 0);
  const refined = withRoadTypes(routing, roads, start, areaM);
  const looking = places.around(start, reachableM(areaM), plan.stops).catch(() => null);

  let found: Place[] | null = [];
  if (plan.stops.length) {
    input.onStep?.('stops', `Looking for ${list(plan.stops.map(nameOf))}`);
    found = await looking;
    // Half a change would be worse than none: they still have the ride they came with.
    if (changed && !found) throw new Stop(PROBLEMS.placesDown);
  }
  const wanted = placesFor(plan.stops, found ?? [], changed?.loop.stops);
  if (plan.stops.length && found) {
    const options = new Set(wanted.flatMap((w) => w.options.map((p) => p.id))).size;
    input.onStep?.('stops', `${options} ${options === 1 ? 'place' : 'places'} to choose from`);
  }

  const { designs, headings, unreachable } = designsFor({ start, targetM, towards: plan.towards, wanted, changed }); // prettier-ignore
  const lost = missingStops(plan, wanted, found === null, unreachable);
  if (changed?.onlyAdded) {
    const added = plan.stops.map((_, i) => i).slice(-changed.onlyAdded);
    if (added.every((i) => unreachable.includes(i))) throw new Stop(stopNotFound(lost));
  }
  const index = avoiding.length ? await refined.index : null;
  const clear: LonLat[] = [start, ...(designs ?? []).slice(0, 8).flatMap((d) => d.visits.map((v) => v.at))];
  const avoid = [
    ...blocks(avoiding, index, clear),
    ...blocks([{ name: '', spots: changed?.busy ?? [] }], null, clear),
  ];

  input.onStep?.('route', 'Looking at the roads nearby');
  const generated = await generateLoops(refined, {
    start,
    target: { distanceM: targetM, bike: plan.bike, hills: plan.hills, quiet: plan.quiet },
    strategy: 'ring',
    maxCalls: input.maxCalls,
    ...(input.parallel && { parallel: input.parallel }),
    ...(designs && { designs }),
    ...(headings && { headings }),
    ...(avoid.length && { avoid }),
    rules: (route, metrics, visits) => [
      ...stillUses(route, avoiding, [start, ...visits]).rejections,
      ...(changed?.rules(metrics) ?? []),
    ],
    stillOn: (route, visits) => stillUses(route, avoiding, [start, ...visits]).spots,
  });

  const sights = plan.stops.length
    ? found
    : await Promise.race([
        looking,
        new Promise<null>((done) => setTimeout(done, input.sightsWaitMs ?? 1_500, null)),
      ]);
  const known = await refined.index;
  const unknownRoads = avoiding.filter(
    (a) =>
      known &&
      a.spots.length === 0 &&
      known.named(a.name).length === 0 &&
      generated.candidates.every((c) => metresOn(c.route, a.name) === 0),
  );
  return choose(input, generated, {
    distance,
    targetM,
    avoiding,
    sights,
    notDone: [
      ...tooFar(distance),
      ...lost,
      ...unknownRoads.map((a) => `No bigger road called “${a.name}” was found nearby. Check the map for it.`),
      ...(plan.unmet.length ? [`Lanewise can’t plan for ${list(plan.unmet.map((u) => `“${u}”`))}.`] : []),
      ...(known
        ? []
        : ['Road types couldn’t be looked up this time, so some busy roads may have been missed.']),
    ],
  });
}

/** Picks the loops worth offering and keeps the reasons the others weren't. */
function choose(
  {
    request,
    plan,
    readBy,
    place,
    startedFrom,
    speedKmh,
    changed,
    routing,
    roads,
    places,
    ...input
  }: MakeInput,
  generated: GenerateResult,
  made: { distance: PlannedDistance; targetM: number; avoiding: Avoided[]; sights: Place[] | null; notDone: string[] }, // prettier-ignore
): PlannedRide {
  const { picked, metRequest, tooSimilar } = pickDifferent(generated.candidates, {
    first: (c) => c.design?.own ?? false,
  });
  return {
    request,
    plan,
    readBy,
    place,
    startedFrom,
    targetM: Math.round(made.targetM),
    speedKmh,
    metRequest,
    loops: picked.map((c, i) => toPlannedLoop(c, LETTERS[i]!, speedKmh, made.sights ?? [])),
    leftOut: generated.candidates
      .filter((c) => !picked.includes(c))
      .sort((a, b) => b.verdict.score - a.verdict.score)
      .map((c) => {
        const twin = tooSimilar.find((t) => t.loop === c);
        return {
          recipe: c.recipe,
          distanceM: Math.round(c.metrics.distanceM),
          score: Math.round(c.verdict.score),
          reasons: twin
            ? [`${Math.round(twin.shared * 100)}% the same as ${LETTERS[picked.indexOf(twin.to)]}`]
            : c.verdict.rejected.length
              ? c.verdict.rejected.map((r) => r.reason)
              : ['passed, but better loops were found'],
        };
      }),
    routingCalls: generated.calls,
    avoiding: made.avoiding,
    change: changed && {
      asked: changed.asked,
      from: changed.loop.letter,
      before: {
        distanceM: changed.loop.distanceM,
        ascentM: changed.loop.ascentM,
        quietShare: changed.loop.quietShare,
      },
    },
    placesFound: made.sights?.length ?? null,
    about: {},
    notDone: made.notDone,
    attribution: [
      ...new Set([routing.attribution, roads.attribution, places.attribution, ...(input.attribution ?? [])]),
    ],
  };
}

const nameOf = (stop: RidePlan['stops'][number]): string => stop.name ?? STOP_NAMES[stop.kind];

const list = (items: string[]): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

function tooFar({ distanceM, clampedFromM }: PlannedDistance): string[] {
  if (clampedFromM === null) return [];
  return [
    clampedFromM > distanceM
      ? `That is longer than Lanewise can plan, so these loops aim for its limit of ${MAX_DISTANCE_M / 1_000} km.`
      : `That is shorter than Lanewise can plan, so these loops aim for its minimum of ${MIN_DISTANCE_M / 1_000} km.`,
  ];
}

/** What was asked for and can't be done is said by code, so it is never left out. */
function missingStops(
  plan: RidePlan,
  wanted: { options: Place[] }[],
  lookupFailed: boolean,
  unreachable: number[],
): string[] {
  if (plan.stops.length && lookupFailed) {
    return [`Stops couldn’t be looked up this time, so these loops may not pass ${list(plan.stops.map(nameOf))}.`]; // prettier-ignore
  }
  return unreachable.map((i) => {
    const stop = plan.stops[i]!;
    if (wanted[i]!.options.length) return `No loop of this length could be made through ${nameOf(stop)}.`;
    if (stop.name) return `“${stop.name}” wasn’t found within reach of this ride.`;
    const kind = nameOf(stop).replace(/^an? /, '');
    return `No ${kind} was found within reach of this ride.`.replace('No toilets was', 'No toilets were');
  });
}
