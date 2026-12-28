import { formatClimb, formatDistance, formatShare } from '../format';
import type { Units } from '../format';
import { passes } from '../loops/design';
import { sameRoad } from '../roads/names';
import { roadsOf } from './from';
import type { PlannedLoop, PlannedRide, StopOnLoop } from './result';
import { KIND_WORDS } from './words';

export interface WhatChanged {
  figures: { label: string; before: string; after: string; same: boolean }[];
  /** Whole sentences about roads and stops. */
  notes: string[];
}

/** With many road types unknown, the quiet share is only what is certain. It isn't a drop from before. */
const MOSTLY_KNOWN = 0.1;
const quietShare = ({ calmShare }: PlannedLoop): string =>
  `${calmShare.unknown > MOSTLY_KNOWN ? 'at least ' : ''}${formatShare(calmShare.quiet)}`;

const nameOf = (stop: StopOnLoop): string => stop.name ?? `a ${KIND_WORDS[stop.kind]} with no name`;

/** Compares a loop with the one it came from. Worked out by code from the two loops, never written by Claude. */
export function whatChanged(
  before: PlannedLoop,
  after: PlannedLoop,
  avoiding: PlannedRide['avoiding'],
  units: Units,
): WhatChanged {
  const figure = (label: string, value: (loop: PlannedLoop) => string) => {
    const [from, to] = [value(before), value(after)];
    return { label, before: from, after: to, same: from === to };
  };
  const notes: string[] = [];

  const asked = (loop: PlannedLoop) => loop.stops.filter((s) => s.asked);
  const has = (loop: PlannedLoop, stop: StopOnLoop) => asked(loop).some((s) => s.id === stop.id);
  const added = asked(after).filter((s) => !has(before, s));
  const gone = asked(before).filter((s) => !has(after, s));
  for (const stop of added) {
    const instead = gone.findIndex((s) => s.kind === stop.kind);
    const old = instead >= 0 ? gone.splice(instead, 1)[0] : undefined;
    const where = `at ${formatDistance(stop.atM, units)}`;
    notes.push(old ? `Stops at ${nameOf(stop)} ${where}, instead of ${nameOf(old)}.` : `Now stops at ${nameOf(stop)}, ${where}.`); // prettier-ignore
  }
  for (const stop of gone) notes.push(`No longer stops at ${nameOf(stop)}.`);

  const on = (loop: PlannedLoop, name: string) =>
    roadsOf(loop)
      .filter((r) => sameRoad(r.name, name))
      .reduce((sum, r) => sum + r.metres, 0);
  for (const { name, spots } of avoiding) {
    const [from, to] = [on(before, name), on(after, name)];
    if (from < 50 && to < 50) {
      // A clicked road with no name can only be recognised by where it is.
      const uses = (loop: PlannedLoop) => spots.some((spot) => passes(loop.line, spot).offM < 15);
      if (uses(before)) notes.push(uses(after) ? `Still uses ${name}.` : `Keeps off ${name}.`);
      continue;
    }
    // Crossing a road takes a few metres of it.
    if (to < 100) notes.push(`Keeps off ${name}, which you had for ${formatDistance(from, units)}.`);
    else
      notes.push(
        `Still uses ${name} for ${formatDistance(to, units)}. It was ${formatDistance(from, units)}.`,
      );
  }

  return {
    figures: [
      figure('Distance', (l) => formatDistance(l.distanceM, units)),
      figure('Climbing', (l) => formatClimb(l.ascentM, units)),
      figure('Quiet roads', quietShare),
    ],
    notes,
  };
}
