import { z } from 'zod';
import { checkExplanation } from '../assistant/check';
import { changeFacts, rideFacts } from '../assistant/facts';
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
import type { PlaceFinder, PlaceGuide } from '../places/types';
import type { RoadSource } from '../roads/types';
import { withLimits } from '../routing/limited';
import { RoutingError } from '../routing/types';
import type { EngineResult, RoutingProvider } from '../routing/types';
import { RideChange, RideFrom, applyChange } from './change';
import type { Changed } from './change';
import { isEmptyChange } from './from';
import { makeRide } from './make';
import { DEFAULT_SPEED_KMH, plannedDistance } from './length';
import { RidePlan } from './plan';
import { PROBLEMS, Stop, cantChange, limitProblem, placeNotFound, tooLong } from './problems';
import type { Explanation, PlanEvent, PlannedRide, Problem, ReadBy } from './result';
import { describeStops } from './stops';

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
  /** The ride to change. With `change` filled in, by a button, there is nothing to read. */
  refine: z.strictObject({ from: RideFrom, change: RideChange.nullable() }).nullable(),
});
export type PlanRequest = z.infer<typeof PlanRequest>;

export interface PlannerParts {
  /** Null when none is set up. */
  assistant: Assistant | null;
  geocoder: Geocoder | null;
  centres: TownCentres;
  routing: RoutingProvider | null;
  roads: RoadSource;
  places: PlaceFinder;
  guide: PlaceGuide;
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

/**
 * One request or change, start to finish: read it, find the place, make and judge loops, explain them. Each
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

type Calls = Pick<RunContext, 'allowance' | 'signal' | 'onCall'>;

/** What there is to plan once the words have been read. */
interface Understood {
  plan: RidePlan;
  readBy: ReadBy;
  changed: Changed | null;
  /** Known already for a change, or after picking from a list. */
  place: PlaceMatch | null;
  startedFrom: PlannedRide['startedFrom'] | null;
}

/** Null when the visitor has to answer a question first. */
async function read(
  { message, carryOn, refine, speedKmh }: PlanRequest,
  assistant: Assistant | null,
  emit: RunContext['emit'],
  calls: Calls,
): Promise<Understood | null> {
  if (carryOn) return { ...carryOn, changed: null, startedFrom: null };
  const reader = () => {
    if (!assistant) throw new Stop(PROBLEMS.assistantDown);
    return assistant;
  };
  const fresh = (plan: RidePlan): Understood => ({
    plan,
    readBy: reader().id,
    changed: null,
    place: null,
    startedFrom: null,
  });

  if (!refine) {
    emit({ type: 'step', step: 'read', detail: 'Reading your request' });
    const answer = await reader().interpret(message, calls);
    if (answer.kind === 'not-a-ride') throw new Stop(PROBLEMS.notARide);
    return fresh(answer.plan);
  }

  const { from } = refine;
  let { change } = refine;
  let readBy: ReadBy = from.readBy;
  if (!change) {
    emit({ type: 'step', step: 'read', detail: 'Reading your change' });
    const answer = await reader().change(message, changeFacts(from), calls);
    if (answer.kind === 'not-a-change') throw new Stop(PROBLEMS.notAChange);
    if (answer.kind === 'new-ride') return fresh(answer.plan);
    ({ change } = answer);
    readBy = reader().id;
  }
  if (change.unclearRoad) {
    const letter = change.loop === 'selected' ? from.selected : change.loop;
    const roads = (from.loops.find((l) => l.letter === letter) ?? from.loops[0]!).roads;
    const bigger = roads.filter((r) => r.bigger);
    const options = (bigger.length ? bigger : roads)
      .slice(0, 5)
      .map(({ name, metres }) => ({ name, metres }));
    if (options.length === 0) throw new Stop(PROBLEMS.noNamedRoads);
    if (options.length > 1) {
      emit({ type: 'choose-road', change: { ...change, unclearRoad: false }, options });
      return null;
    }
    // There is only one road they can mean.
    change = { ...change, unclearRoad: false, avoid: [...change.avoid, options[0]!.name] };
  }
  if (isEmptyChange(change))
    throw new Stop(change.unmet.length ? cantChange(change.unmet) : PROBLEMS.notAChange);

  const bike = change.bike === 'same' ? from.plan.bike : change.bike;
  const changed = applyChange(from, change, speedKmh ?? DEFAULT_SPEED_KMH[bike]);
  return {
    plan: changed.plan,
    readBy,
    changed,
    ...(change.start
      ? { place: null, startedFrom: null }
      : { place: from.place, startedFrom: from.startedFrom }),
  };
}

/** The start, or null when the visitor has to pick from several places with that name. */
async function locate(
  { plan, readBy, place, startedFrom }: Understood,
  mapCentre: LonLat | null,
  parts: PlannerParts,
  { allowance, emit }: RunContext,
): Promise<{ place: PlaceMatch; startedFrom: PlannedRide['startedFrom'] } | null> {
  if (place && startedFrom) return { place, startedFrom };
  if (!place && plan.place.kind === 'map-area') {
    if (!mapCentre) throw new Stop(PROBLEMS.needPlace);
    const at: LonLat = mapCentre;
    return { place: { name: 'Map area', label: 'the middle of the map', at }, startedFrom: 'map' };
  }
  if (plan.place.kind === 'map-area') return { place: place!, startedFrom: 'map' };

  const { name } = plan.place;
  let match = place;
  if (!match) {
    const { geocoder } = parts;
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
    match = found.place;
  }
  const names = [match.name, name.split(',')[0]!.trim()];
  const { at } = match;
  const centre = await parts.saved
    .centres(`${names.join('|')}|${at.join()}`, () => parts.centres.find(names, at))
    // The search result is a fair start too, so this isn't worth stopping for.
    .catch(() => null);
  return {
    place: centre ? { ...match, at: centre } : match,
    startedFrom: centre ? 'town-centre' : 'place-search',
  };
}

/** Texts about the stops are worth a short wait, and no more. */
const WAIT_FOR_TEXTS_MS = 6_000;

async function run(
  request: PlanRequest,
  parts: PlannerParts,
  context: RunContext,
): Promise<PlannedRide | null> {
  const { assistant, geocoder, routing, config } = parts;
  const { allowance, emit, signal, onCall } = context;
  const { message } = request;
  if (!message) throw new Stop(PROBLEMS.empty);
  if (message.length > config.LIMIT_MESSAGE_CHARS) throw new Stop(tooLong(config.LIMIT_MESSAGE_CHARS));
  const calls = { allowance, ...(signal && { signal }), ...(onCall && { onCall }) };

  // 1. Read
  const understood = await read(request, assistant, emit, calls);
  if (!understood) return null;
  const { plan, readBy, changed } = understood;
  const speedKmh = request.speedKmh ?? DEFAULT_SPEED_KMH[plan.bike];
  const { distanceM } = plannedDistance(plan, speedKmh);
  emit({ type: 'read', plan, readBy, targetM: Math.round(changed?.targetM ?? distanceM), speedKmh });

  // 2. Locate
  const start = await locate(understood, request.mapCentre, parts, context);
  if (!start) return null;
  signal?.throwIfAborted();

  // 3 and 4. Find stops, make loops, judge them
  if (!routing) throw new Stop(PROBLEMS.routingDown);
  const { provider, limitHit } = watched(routing, parts, allowance, emit);
  const ride = await makeRide({
    request: message,
    plan,
    readBy,
    ...start,
    speedKmh,
    changed,
    routing: provider,
    roads: parts.roads,
    places: parts.places,
    maxCalls: config.LIMIT_ROUTES_PER_REQUEST,
    ...(geocoder && { attribution: [geocoder.attribution] }),
    onStep: (step, detail) => emit({ type: 'step', step, detail }),
  }).catch((error: unknown) => {
    throw limitHit() ?? error;
  });
  signal?.throwIfAborted();
  emit({ type: 'ride', ride });

  // 5. Explain
  if (ride.loops.some((l) => l.stops.some((s) => s.wikidata))) {
    emit({ type: 'step', step: 'explain', detail: 'Reading about the places on the way' });
    ride.about = await Promise.race([
      describeStops(ride.loops, parts.guide),
      new Promise<PlannedRide['about']>((done) => setTimeout(done, WAIT_FOR_TEXTS_MS, {})),
    ]);
    emit({ type: 'about', about: ride.about });
    signal?.throwIfAborted();
  }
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
