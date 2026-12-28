import { z } from 'zod';
import { checkExplanation } from '../assistant/check';
import { rideFacts } from '../assistant/facts';
import { plainExplanation } from '../assistant/template';
import { AssistantError } from '../assistant/types';
import type { Assistant, AssistantErrorKind, CallRecord } from '../assistant/types';
import type { Remember } from '../cache/memory';
import type { TownCentres } from '../geocoding/centre';
import { resolvePlace } from '../geocoding/resolve';
import type { Geocoder, PlaceMatch } from '../geocoding/types';
import type { LonLat } from '../geo/geometry';
import type { LimitConfig } from '../limits/config';
import { LimitError } from '../limits/limits';
import type { RequestAllowance } from '../limits/limits';
import { generateLoops } from '../loops/generate';
import type { GenerateResult } from '../loops/generate';
import { pickDifferent } from '../loops/score';
import { withRoadTypes } from '../roads/refine';
import type { RoadSource } from '../roads/types';
import { withLimits } from '../routing/limited';
import { RoutingError } from '../routing/types';
import type { EngineResult, RoutingProvider } from '../routing/types';
import { DEFAULT_SPEED_KMH, MAX_DISTANCE_M, MIN_DISTANCE_M, RidePlan, plannedDistance } from './plan';
import type { PlannedDistance } from './plan';
import { toPlannedLoop } from './loop';
import { PROBLEMS, limitProblem, placeNotFound, tooLong } from './problems';
import { LETTERS } from './result';
import type { Explanation, PlanEvent, PlannedRide, Problem, ReadBy } from './result';

const Position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).readonly();

/** What the browser sends. Checked in full, like anything else from outside. */
export const PlanRequest = z.strictObject({
  message: z.string().trim().max(5_000),
  /** Middle of the map, or null when it is zoomed out too far to mean a place. */
  mapCentre: Position.nullable(),
  /** The rider's own speed, or null for the usual one for their bike. */
  speedKmh: z.number().min(5).max(45).nullable(),
  /** Carries on from a plan already read: after picking a place, or with a different speed. */
  carryOn: z
    .strictObject({
      plan: RidePlan,
      readBy: z.enum(['claude', 'stand-in', 'example']),
      place: z.strictObject({ name: z.string().max(200), label: z.string().max(300), at: Position }),
    })
    .nullable(),
});
export type PlanRequest = z.infer<typeof PlanRequest>;

export interface PlannerParts {
  /** Null when none is set up. */
  assistant: Assistant | null;
  geocoder: Geocoder | null;
  centres: TownCentres;
  routing: RoutingProvider | null;
  roads: RoadSource;
  /** Saved answers. They sit in front of the limits, so only calls that really go out are counted. */
  saved: { places: Remember<PlaceMatch[]>; centres: Remember<LonLat | null>; routes: Remember<EngineResult> };
  config: LimitConfig;
}

export interface RunContext {
  allowance: RequestAllowance;
  emit: (event: PlanEvent) => void;
  signal?: AbortSignal;
  onCall?: (record: CallRecord) => void;
}

/** Ends planning with a message for the visitor. */
class Stop extends Error {
  constructor(readonly problem: Problem) {
    super(problem.kind);
  }
}

/**
 * One request, start to finish: read it, find the place, make and judge loops, explain them. Each
 * step reports real progress as it happens. The loops are sent as soon as they exist, and the
 * explanation follows, so nobody waits for prose to see a map.
 */
export async function runPlan(
  request: PlanRequest,
  parts: PlannerParts,
  context: RunContext,
): Promise<PlannedRide | null> {
  try {
    return await run(request, parts, context);
  } catch (error) {
    if (context.signal?.aborted) return null;
    context.emit({ type: 'problem', problem: explainFailure(error, parts.config) });
    if (error instanceof Stop || error instanceof LimitError) return null;
    if (error instanceof AssistantError || error instanceof RoutingError) return null;
    throw error;
  }
}

function explainFailure(error: unknown, config: LimitConfig): Problem {
  if (error instanceof Stop) return error.problem;
  if (error instanceof LimitError) return limitProblem(error, config);
  if (error instanceof AssistantError)
    return error.kind === 'refused' ? PROBLEMS.notARide : PROBLEMS.assistantDown;
  return PROBLEMS.routingDown;
}

async function run(
  request: PlanRequest,
  parts: PlannerParts,
  { allowance, emit, signal, onCall }: RunContext,
): Promise<PlannedRide | null> {
  const { assistant, geocoder, routing, config } = parts;
  const { message, carryOn, mapCentre } = request;
  if (!message) throw new Stop(PROBLEMS.empty);
  if (message.length > config.LIMIT_MESSAGE_CHARS) throw new Stop(tooLong(config.LIMIT_MESSAGE_CHARS));
  const calls = { allowance, ...(signal && { signal }), ...(onCall && { onCall }) };

  // 1. Read
  let plan: RidePlan;
  let readBy: ReadBy;
  if (carryOn) {
    ({ plan, readBy } = carryOn);
  } else {
    if (!assistant) throw new Stop(PROBLEMS.assistantDown);
    emit({ type: 'step', step: 'read', detail: 'Reading your request' });
    const read = await assistant.interpret(message, calls);
    if (read.kind === 'not-a-ride') throw new Stop(PROBLEMS.notARide);
    ({ plan } = read);
    readBy = assistant.id;
  }
  const speedKmh = request.speedKmh ?? DEFAULT_SPEED_KMH[plan.bike];
  const distance = plannedDistance(plan, speedKmh);
  emit({ type: 'read', plan, readBy, targetM: distance.distanceM, speedKmh });

  // 2. Locate
  let place: PlaceMatch;
  if (carryOn) {
    ({ place } = carryOn);
  } else if (plan.place.kind === 'map-area') {
    if (!mapCentre) throw new Stop(PROBLEMS.needPlace);
    place = { name: 'Map area', label: 'the middle of the map', at: mapCentre };
  } else {
    const { name } = plan.place;
    if (!geocoder) throw new Stop(PROBLEMS.routingDown);
    emit({ type: 'step', step: 'locate', detail: `Finding ${name}` });
    const matches = await parts.saved
      .places(name.toLowerCase(), async () => {
        await allowance.use('geocodes');
        return geocoder.search(name);
      })
      .catch((error: unknown) => {
        if (error instanceof LimitError) throw error;
        throw new Stop(PROBLEMS.routingDown);
      });
    const found = resolvePlace(name, matches, mapCentre ?? undefined);
    if (found.kind === 'not-found') throw new Stop(placeNotFound(name));
    if (found.kind === 'choose') {
      emit({ type: 'choose-place', why: found.why, asked: name, plan, readBy, options: found.options });
      return null;
    }
    ({ place } = found);
  }
  let startedFrom: PlannedRide['startedFrom'] = 'map';
  if (plan.place.kind === 'named') {
    const names = [place.name, plan.place.name.split(',')[0]!.trim()];
    const { at } = place;
    const centre = await parts.saved
      .centres(`${names.join('|')}|${at.join()}`, () => parts.centres.find(names, at))
      // The search result is a fair start too, so this isn't worth stopping for.
      .catch(() => null);
    startedFrom = centre ? 'town-centre' : 'place-search';
    if (centre) place = { ...place, at: centre };
  }
  signal?.throwIfAborted();

  // 3. Generate
  if (!routing) throw new Stop(PROBLEMS.routingDown);
  const target = { distanceM: distance.distanceM, bike: plan.bike, hills: plan.hills, quiet: plan.quiet };
  const { provider, limitHit } = watched(routing, parts, allowance, emit);
  const refined = withRoadTypes(provider, parts.roads, place.at, distance.distanceM);
  emit({ type: 'step', step: 'route', detail: 'Looking at the roads nearby' });
  const generated = await generateLoops(refined, {
    start: place.at,
    target,
    strategy: 'ring',
    maxCalls: config.LIMIT_ROUTES_PER_REQUEST,
  }).catch((error: unknown) => {
    throw limitHit() ?? error;
  });
  signal?.throwIfAborted();

  // 4. Judge
  const ride = judgeLoops({
    generated,
    request: message,
    plan,
    readBy,
    place,
    startedFrom,
    distance,
    speedKmh,
    roadTypesKnown: await refined.roadTypesKnown,
    attribution: [routing.attribution, parts.roads.attribution, ...(geocoder ? [geocoder.attribution] : [])],
  });
  emit({ type: 'ride', ride });

  // 5. Explain
  if (ride.loops.length && assistant)
    emit({ type: 'step', step: 'explain', detail: 'Writing the comparison' });
  emit({ type: 'explained', explanation: await explain(ride, assistant, calls) });
  return ride;
}

/** Counts each route against the limits and reports it as it comes back. */
function watched(
  routing: RoutingProvider,
  { saved, config }: PlannerParts,
  allowance: RequestAllowance,
  emit: RunContext['emit'],
): { provider: RoutingProvider; limitHit: () => LimitError | null } {
  let hit: LimitError | null = null;
  let back = 0;
  const limited = withLimits(routing, {
    ...allowance,
    use: (service) =>
      allowance.use(service).catch((error: unknown) => {
        if (error instanceof LimitError) hit = error;
        throw error;
      }),
  });
  const counted = async <T>(call: Promise<T>): Promise<T> => {
    try {
      return await call;
    } finally {
      back++;
      emit({
        type: 'step',
        step: 'route',
        detail: `Comparing loops: ${back} of up to ${config.LIMIT_ROUTES_PER_REQUEST} tried`,
      });
    }
  };
  return {
    provider: {
      ...limited,
      through: (request) =>
        counted(saved.routes(`through|${JSON.stringify(request)}`, () => limited.through(request))),
      roundTrip: (request) =>
        counted(saved.routes(`round|${JSON.stringify(request)}`, () => limited.roundTrip(request))),
    },
    limitHit: () => hit,
  };
}

/** Picks the loops worth offering and keeps the reasons the others weren't. */
export function judgeLoops(input: {
  generated: GenerateResult;
  request: string;
  plan: RidePlan;
  readBy: ReadBy;
  place: PlaceMatch;
  startedFrom: PlannedRide['startedFrom'];
  distance: PlannedDistance;
  speedKmh: number;
  roadTypesKnown: boolean;
  attribution: string[];
}): PlannedRide {
  const { generated, plan, distance, speedKmh } = input;
  const { picked, metRequest, tooSimilar } = pickDifferent(generated.candidates);
  return {
    request: input.request,
    plan,
    readBy: input.readBy,
    place: input.place,
    startedFrom: input.startedFrom,
    targetM: distance.distanceM,
    speedKmh,
    metRequest,
    loops: picked.map((c, i) => toPlannedLoop(c, LETTERS[i]!, speedKmh)),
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
    notDone: notDone(plan, distance, input.roadTypesKnown),
    attribution: [...new Set(input.attribution)],
  };
}

const STOP_NAMES: Record<RidePlan['stops'][number]['kind'], string> = {
  cafe: 'a café',
  pub: 'a pub',
  viewpoint: 'a viewpoint',
  historic: 'a historic site',
  castle: 'a castle',
  water: 'drinking water',
  toilets: 'toilets',
};

/** What was asked for and can't be done, said by code so it is never left out. */
function notDone(plan: RidePlan, distance: PlannedDistance, roadTypesKnown: boolean): string[] {
  const out: string[] = [];
  if (distance.clampedFromM !== null) {
    out.push(
      distance.clampedFromM > distance.distanceM
        ? `That is longer than Lanewise can plan, so these loops aim for its limit of ${MAX_DISTANCE_M / 1_000} km.`
        : `That is shorter than Lanewise can plan, so these loops aim for its minimum of ${MIN_DISTANCE_M / 1_000} km.`,
    );
  }
  if (plan.stops.length) {
    const wanted = [...new Set(plan.stops.map((s) => s.name ?? STOP_NAMES[s.kind]))].join(' or ');
    out.push(`Lanewise can’t look for stops yet, so these loops may not pass ${wanted}.`);
  }
  if (plan.avoid.length) {
    out.push(`Lanewise can’t avoid a named road yet, so check the map for ${plan.avoid.join(' and ')}.`);
  }
  if (!roadTypesKnown) {
    out.push('Road types couldn’t be looked up this time, so some busy roads may have been missed.');
  }
  return out;
}

const NOT_WRITTEN: Partial<Record<AssistantErrorKind, string>> = {
  refused: 'Claude declined to write one',
  'cut-off': 'Claude’s text was cut off',
  'bad-output': 'Claude’s answer wasn’t in the right format',
  timeout: 'Claude took too long',
};

async function explain(
  ride: PlannedRide,
  assistant: Assistant | null,
  calls: { allowance: RequestAllowance; signal?: AbortSignal; onCall?: (record: CallRecord) => void },
): Promise<Explanation> {
  const facts = rideFacts(ride);
  if (!ride.loops.length || !assistant) return plainExplanation(facts, null);
  try {
    const draft = await assistant.explain(facts, calls);
    if (!draft) return plainExplanation(facts, 'the built-in stand-in doesn’t write explanations');
    const checked = checkExplanation(draft, facts);
    if (checked.ok) return checked.explanation;
    return plainExplanation(facts, `Claude’s text failed its fact check (${checked.problems[0]})`);
  } catch (error) {
    // The loops are already on the map. A missing explanation is no reason to lose them.
    if (error instanceof LimitError) return plainExplanation(facts, 'a usage limit was reached');
    if (error instanceof AssistantError)
      return plainExplanation(facts, NOT_WRITTEN[error.kind] ?? 'Claude wasn’t available');
    throw error;
  }
}
