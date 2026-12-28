import { destination, distanceM } from '../geo/geometry';
import type { LonLat } from '../geo/geometry';
import { passes } from '../loops/design';
import type { Wanted } from '../loops/design';
import type { About, Place, PlaceGuide } from '../places/types';
import type { RidePlan } from './plan';
import type { PlannedLoop, StopOnLoop } from './result';

const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Real places that would do for each stop that was asked for. */
export function placesFor(
  stops: RidePlan['stops'],
  found: Place[],
  now: { id: string; kind: Place['kind'] }[] = [],
): Wanted[] {
  return stops.map(({ kind, where, name }) => {
    let options = found.filter((p) => p.kind === kind);
    if (name) {
      const asked = plain(name);
      const named = found.filter((p) => p.name && plain(p.name).includes(asked));
      const exact = named.filter((p) => plain(p.name!) === asked);
      options = exact.length ? exact : named;
    }
    return { where, options, now: now.find((n) => options.some((p) => p.id === n.id))?.id };
  });
}

const NEAR_ROUTE_M = 250;
/** Town centres are full of listed buildings. They would crowd out everything else. */
const NEAR_START_M = 1_500;
const MOST_SIGHTS = 3;

/** The stops a loop was built around, then a few sights it happens to pass. */
export function stopsOn(line: LonLat[], visits: Place[], found: Place[]): StopOnLoop[] {
  const onLoop = (place: Place, asked: boolean): StopOnLoop => {
    const { atM, offM } = passes(line, place.at);
    const { id, name, kind, at, openingHours, wikidata } = place;
    return {
      id,
      name,
      kind,
      at,
      openingHours,
      wikidata,
      asked,
      atM: Math.round(atM),
      offM: Math.round(offM),
    };
  };
  const asked = visits.map((v) => onLoop(v, true));

  const box = around(line);
  const total = line.reduce((sum, p, i) => sum + (i ? distanceM(line[i - 1]!, p) : 0), 0);
  const sights = found
    .filter((p) => p.name && (p.kind === 'castle' || p.kind === 'historic' || p.kind === 'viewpoint'))
    .filter((p) => box(p.at) && !visits.some((v) => v.id === p.id || v.name === p.name))
    .map((p) => onLoop(p, false))
    .filter((s) => s.offM <= NEAR_ROUTE_M && s.atM > NEAR_START_M && s.atM < total - NEAR_START_M)
    // Somewhere with an entry in Wikidata can be described, so it is worth more to a rider.
    .sort((a, b) => Number(!a.wikidata) - Number(!b.wikidata) || a.offM - b.offM);
  const chosen: StopOnLoop[] = [];
  for (const sight of sights) {
    if (chosen.length >= MOST_SIGHTS) break;
    if (chosen.every((c) => Math.abs(c.atM - sight.atM) > 1_000 && c.name !== sight.name)) chosen.push(sight);
  }
  return [...asked, ...chosen].sort((a, b) => a.atM - b.atM);
}

/** A quick test that rules out most places before measuring the way to each. */
function around(line: LonLat[]): (at: LonLat) => boolean {
  const lons = line.map((p) => p[0]);
  const lats = line.map((p) => p[1]);
  const corner = (lon: number, lat: number, bearing: number) =>
    destination([lon, lat], bearing, NEAR_ROUTE_M);
  const [west, south] = [Math.min(...lons), Math.min(...lats)];
  const [east, north] = [Math.max(...lons), Math.max(...lats)];
  const [w, s] = [corner(west, south, 270)[0], corner(west, south, 180)[1]];
  const [e, n] = [corner(east, north, 90)[0], corner(east, north, 0)[1]];
  return ([lon, lat]) => lon >= w && lon <= e && lat >= s && lat <= n;
}

/** Wikipedia asks for one request after another, so only a few articles are read for each ride. */
const MOST_ARTICLES = 4;

/** Short sourced texts for the places on these loops. Whatever can't be found is simply left out. */
export async function describeStops(
  loops: Pick<PlannedLoop, 'stops'>[],
  guide: PlaceGuide,
): Promise<Record<string, About>> {
  const stops = loops.flatMap((l) => l.stops).filter((s) => s.wikidata);
  const unique = [...new Map(stops.map((s) => [s.id, s])).values()].sort((a, b) => Number(b.asked) - Number(a.asked)); // prettier-ignore
  const about: Record<string, About> = {};
  if (unique.length === 0) return about;
  const briefs = await guide.brief(unique.map((s) => s.wikidata!)).catch(() => new Map<string, never>());
  let read = 0;
  for (const stop of unique) {
    const entry = briefs.get(stop.wikidata!) as { brief: About | null; article: string | null } | undefined;
    if (entry?.brief) about[stop.id] = entry.brief;
    if (entry?.article && read < MOST_ARTICLES) {
      read++;
      const article = await guide.article(entry.article).catch(() => null);
      if (article) about[stop.id] = article;
    }
  }
  return about;
}
