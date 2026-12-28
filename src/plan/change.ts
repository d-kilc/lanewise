import { z } from 'zod';
import { COMPASS } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import type { LoopMetrics } from '../loops/metrics';
import type { Rejection } from '../loops/score';
import { sameRoad } from '../roads/names';
import { BIKE_TYPES } from '../routing/types';
import { METRES_PER_MILE, MAX_DISTANCE_M, MIN_DISTANCE_M, plannedDistance } from './length';
import { RidePlan, STOP_KINDS } from './plan';
import { LETTERS } from './result';

const text = (max: number) => z.string().trim().min(1).max(max);
const HOW_MUCH = ['a-little', 'some', 'a-lot'] as const;

/**
 * A change to a ride, understood. Claude fills this in from words like "shorter, and skip that main
 * road". It says what should change and never by how many metres: code does the arithmetic. Buttons
 * send one ready-made, which costs no Claude call.
 */
export const RideChange = z.strictObject({
  /** The loop they are talking about. */
  loop: z.enum(['selected', ...LETTERS]),
  /** A new place to start from. */
  start: text(120).nullable(),
  length: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('same') }),
    z.strictObject({ kind: z.literal('shorter'), by: z.enum(HOW_MUCH) }),
    z.strictObject({ kind: z.literal('longer'), by: z.enum(HOW_MUCH) }),
    z.strictObject({ kind: z.literal('distance'), value: z.number().positive().max(10_000), unit: z.enum(['km', 'mi']) }), // prettier-ignore
    z.strictObject({ kind: z.literal('duration'), minutes: z.number().positive().max(10_000) }),
  ]),
  bike: z.enum(['same', ...BIKE_TYPES]),
  hills: z.enum(['same', 'flatter', 'hillier', 'any']),
  roads: z.enum(['same', 'quieter', 'any']),
  towards: z.enum(['same', 'any', ...COMPASS]),
  addStops: RidePlan.shape.stops,
  dropStops: z.array(z.enum([...STOP_KINDS, 'all'])).max(3),
  /** Roads to keep off, by the names given for this loop where one fits. */
  avoid: z.array(text(120)).max(3),
  /** They mean a road, and it isn't clear which. The app asks. */
  unclearRoad: z.boolean(),
  /** Roads that may be used again. */
  allow: z.array(text(120)).max(3),
  /** Words no field here can hold, quoted exactly. */
  unmet: z.array(text(120)).max(4),
});
export type RideChange = z.infer<typeof RideChange>;

const Position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).readonly();
const Spots = z.array(Position).max(80);

/** A road to keep off, and where to block it. */
const Avoided = z.strictObject({ name: text(200), spots: Spots });
export type Avoided = z.infer<typeof Avoided>;

const FromLoop = z.strictObject({
  letter: z.enum(LETTERS),
  /** The loop with fewer points, which is all its shape needs. */
  line: z.array(Position).min(4).max(260),
  distanceM: z.number().positive().max(500_000),
  ascentM: z.number().min(0).max(30_000),
  quietShare: z.number().min(0).max(1),
  /** The real places it goes to because they were asked for. */
  stops: z.array(z.strictObject({ id: text(40), kind: z.enum(STOP_KINDS), name: text(120).nullable() })).max(3), // prettier-ignore
  roads: z.array(z.strictObject({ name: text(200), metres: z.number().min(0), bigger: z.boolean(), spots: Spots })).max(16), // prettier-ignore
  /** Middle of each busy stretch. */
  busy: Spots,
});
export type FromLoop = z.infer<typeof FromLoop>;

/**
 * The ride being changed. The server keeps nothing between requests, so the browser sends back what
 * is needed: the plan and a compact form of the loops, never a growing chat history.
 */
export const RideFrom = z.strictObject({
  plan: RidePlan,
  readBy: z.enum(['claude', 'stand-in', 'example']),
  place: z.strictObject({ name: z.string().max(200), label: z.string().max(300), at: Position }),
  startedFrom: z.enum(['town-centre', 'place-search', 'map']),
  avoiding: z.array(Avoided).max(8),
  selected: z.enum(LETTERS),
  loops: z.array(FromLoop).min(1).max(3),
});
export type RideFrom = z.infer<typeof RideFrom>;

/** What "shorter" and "longer" mean, as a share of the loop they were said about. */
const RESIZE = {
  shorter: { 'a-little': 0.88, some: 0.75, 'a-lot': 0.55 },
  longer: { 'a-little': 1.12, some: 1.3, 'a-lot': 1.6 },
};

export interface Changed {
  plan: RidePlan;
  /** The loop the change starts from. */
  loop: FromLoop;
  avoiding: Avoided[];
  /** Length to aim for. The loop's own if that wasn't to change. */
  targetM: number | null;
  /** Length the ride before was planned for, whose map area is saved already. 0 for a new start. */
  beforeM: number;
  /** True to keep the loop's shape. A flatter ride or a new start needs different roads. */
  keepShape: boolean;
  /** Where to keep off this time only, to find quieter roads. */
  busy: LonLat[];
  /** Turns down a loop that isn't flatter when flatter was asked for, and so on. */
  rules: (metrics: LoopMetrics) => Rejection[];
  /** In plain words, for the screen and for the explanation. */
  asked: string[];
  /** How many stops were added, if that was the whole change. Otherwise 0. */
  onlyAdded: number;
}

/** Works a change into the plan. All arithmetic on what someone said happens here. */
export function applyChange(from: RideFrom, change: RideChange, speedKmh: number): Changed {
  const letter = change.loop === 'selected' ? from.selected : change.loop;
  const loop = from.loops.find((l) => l.letter === letter) ?? from.loops[0]!;
  const { plan } = from;
  const asked: string[] = [];

  const { length } = change;
  let newLength = plan.length;
  if (length.kind === 'shorter' || length.kind === 'longer') {
    const wantM = loop.distanceM * RESIZE[length.kind][length.by];
    newLength = inTheirUnit(Math.min(MAX_DISTANCE_M, Math.max(MIN_DISTANCE_M, wantM)), plan.length, speedKmh);
    asked.push(length.kind);
  } else if (length.kind !== 'same') {
    newLength = length;
    asked.push('a new length');
  }

  const stops = plan.stops.filter((s) => !change.dropStops.includes(s.kind) && !change.dropStops.includes('all')); // prettier-ignore
  if (stops.length < plan.stops.length) asked.push('a stop removed');
  const added = change.addStops.filter(
    (s) => !stops.some((old) => old.kind === s.kind && old.name === s.name),
  );
  if (added.length) asked.push(added.length === 1 ? 'a stop added' : 'stops added');

  const avoid = change.avoid.map((name) => {
    const road = loop.roads.find((r) => sameRoad(r.name, name));
    return { name: road?.name ?? name, spots: road?.spots ?? [] };
  });
  const kept = from.avoiding.filter(
    (old) => ![...change.allow, ...avoid.map((a) => a.name)].some((name) => sameRoad(name, old.name)),
  );
  asked.push(...avoid.map((a) => `avoiding ${a.name}`));
  if (kept.length + avoid.length < from.avoiding.length) asked.push('a road allowed again');

  if (change.hills !== 'same') asked.push(change.hills === 'any' ? 'any hills' : change.hills);
  if (change.roads !== 'same') asked.push(change.roads === 'any' ? 'any roads' : 'quieter roads');
  if (change.bike !== 'same' && change.bike !== plan.bike) asked.push(`a ${change.bike} bike`);
  if (change.towards !== 'same') asked.push(change.towards === 'any' ? 'any direction' : `towards the ${change.towards}`); // prettier-ignore
  if (change.start) asked.push(`starting from ${change.start}`);

  const next: RidePlan = {
    place: change.start ? { kind: 'named', name: change.start } : plan.place,
    length: newLength,
    bike: change.bike === 'same' ? plan.bike : change.bike,
    hills: { same: plan.hills, flatter: 'flat', hillier: 'hilly', any: 'any' }[
      change.hills
    ] as RidePlan['hills'],
    quiet: change.roads === 'same' ? plan.quiet : change.roads === 'quieter',
    towards: change.towards === 'same' ? plan.towards : change.towards,
    stops: [...stops, ...added].slice(-3),
    avoid: [...kept, ...avoid].map((a) => a.name.slice(0, 120)).slice(-5),
    unmet: change.unmet,
    assumptions: [],
  };

  const sameLength = length.kind === 'same' && (next.bike === plan.bike || plan.length.kind === 'distance');
  const per = (ascentM: number, distM: number) => (sameLength ? ascentM : ascentM / distM);
  const rules = (m: LoopMetrics): Rejection[] => {
    const out: Rejection[] = [];
    const no = (reason: string) => out.push({ reason, near: true, traffic: false });
    const [before, after] = [per(loop.ascentM, loop.distanceM), per(m.ascentM, m.distanceM)];
    if (change.hills === 'flatter' && after > before * 0.93) no('isn’t flatter than before');
    if (change.hills === 'hillier' && after < before * 1.07) no('isn’t hillier than before');
    if (length.kind === 'shorter' && m.distanceM > loop.distanceM * 0.96) no('isn’t shorter than before');
    if (length.kind === 'longer' && m.distanceM < loop.distanceM * 1.04) no('isn’t longer than before');
    const quiet = m.calmM.quiet / m.distanceM;
    if (change.roads === 'quieter' && quiet < Math.min(0.97, loop.quietShare + 0.02))
      no('isn’t quieter than before');
    return out;
  };

  return {
    plan: next,
    loop,
    avoiding: [...kept, ...avoid].slice(-8),
    targetM: sameLength ? loop.distanceM : null,
    beforeM: change.start ? 0 : plannedDistance(plan, speedKmh).distanceM,
    keepShape:
      !change.start && change.towards === 'same' && (change.hills === 'same' || change.hills === 'any'),
    busy: change.roads === 'quieter' ? loop.busy : [],
    rules,
    asked,
    onlyAdded: asked.length === 1 ? added.length : 0,
  };
}

/** Someone who asked for two hours gets an hour and a half, not 24 km. */
function inTheirUnit(metres: number, length: RidePlan['length'], speedKmh: number): RidePlan['length'] {
  if (length.kind === 'duration') {
    return { kind: 'duration', minutes: Math.max(5, Math.round(((metres / 1_000 / speedKmh) * 60) / 5) * 5) };
  }
  const value = metres / (length.unit === 'mi' ? METRES_PER_MILE : 1_000);
  return { kind: 'distance', value: Math.round(value), unit: length.unit };
}
