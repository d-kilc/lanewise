import type { CallRecord } from '../src/assistant/types';
import type { PlannedRide } from '../src/plan/result';

export interface CaseResult {
  id: string;
  tests: string;
  message: string;
  /** What happened, such as "ride" or "not-a-ride". */
  outcome: string;
  /** One yes or no for each thing it should have understood, and one for the outcome. */
  checks: Record<string, boolean>;
  /** Loops, compared with the distance asked for. Null when there was no ride. */
  ride: { metRequest: boolean; targetKm: number; loopsKm: number[]; stops: StopScore } | null;
  /** Null when Claude wrote nothing. `problems` lists what the fact check found. */
  text: { shown: string[]; rejected: string | null; draft: string[] } | null;
  calls: CallRecord[];
  /** Why the loops couldn't be measured fairly, such as a map service that was down. */
  broken: string | null;
}

/** Of the stops asked for that exist nearby, how many each loop passes. */
export interface StopScore {
  wanted: number;
  passed: number;
}

/** Close enough to stop at without looking for it. */
const PASSES_M = 100;

export function scoreRide(ride: PlannedRide): CaseResult['ride'] {
  const asked = ride.plan.stops.length;
  return {
    metRequest: ride.metRequest,
    targetKm: ride.targetM / 1_000,
    loopsKm: ride.loops.map((l) => l.distanceM / 1_000),
    stops: {
      wanted: asked * ride.loops.length,
      passed: ride.loops.reduce(
        (sum, l) => sum + Math.min(asked, l.stops.filter((s) => s.asked && s.offM <= PASSES_M).length),
        0,
      ),
    },
  };
}

export interface Summary {
  cases: number;
  understood: number;
  checks: { passed: number; all: number };
  /** Rides with loops that fit everything asked for, and not only near misses. */
  fits: { passed: number; all: number };
  /** Average gap between the loops and the distance asked for, as a share of it. */
  distanceOff: number | null;
  stops: StopScore;
  texts: { written: number; rejected: number };
  costUsd: { total: number; perCase: number };
  /** Seconds for one Claude call. */
  seconds: { typical: number | null; slowest: number | null };
  failedCalls: number;
  notMeasured: number;
}

export function summarise(results: CaseResult[]): Summary {
  const checks = results.flatMap((r) => Object.values(r.checks));
  // A busy map service says nothing about how well the words were read, so only the loops are left out.
  const rides = results.flatMap((r) => (r.ride && !r.broken ? r.ride : []));
  const off = rides.flatMap((r) => r.loopsKm.map((km) => Math.abs(km / r.targetKm - 1)));
  const calls = results.flatMap((r) => r.calls);
  const seconds = calls.map((c) => c.ms / 1_000).sort((a, b) => a - b);
  const total = calls.reduce((sum, c) => sum + c.costMicros, 0) / 1_000_000;
  const texts = results.flatMap((r) => r.text ?? []);
  return {
    cases: results.length,
    understood: results.filter((r) => Object.values(r.checks).every(Boolean)).length,
    checks: { passed: checks.filter(Boolean).length, all: checks.length },
    fits: { passed: rides.filter((r) => r.metRequest && r.loopsKm.length).length, all: rides.length },
    distanceOff: off.length ? off.reduce((a, b) => a + b, 0) / off.length : null,
    stops: {
      wanted: rides.reduce((sum, r) => sum + r.stops.wanted, 0),
      passed: rides.reduce((sum, r) => sum + r.stops.passed, 0),
    },
    texts: { written: texts.length, rejected: texts.filter((t) => t.rejected).length },
    costUsd: { total, perCase: results.length ? total / results.length : 0 },
    seconds: { typical: seconds[Math.floor(seconds.length / 2)] ?? null, slowest: seconds.at(-1) ?? null },
    failedCalls: calls.filter((c) => c.outcome !== 'ok').length,
    notMeasured: results.filter((r) => r.broken).length,
  };
}

const share = (part: number, all: number) => (all ? `${part} of ${all} (${Math.round((part / all) * 100)}%)` : '–'); // prettier-ignore
const fixed = (value: number | null, digits: number, unit: string) => value === null ? '–' : `${value.toFixed(digits)}${unit}`; // prettier-ignore

/** One column for each model. */
export function summaryTable(all: { name: string; summary: Summary }[]): string {
  const row = (label: string, value: (s: Summary) => string) =>
    `| ${[label, ...all.map((a) => value(a.summary))].join(' | ')} |`;
  return [
    `| ${['', ...all.map((a) => a.name)].join(' | ')} |`,
    `| ${['---', ...all.map(() => '---')].join(' | ')} |`,
    row('Understood completely', (s) => share(s.understood, s.cases)),
    row('Single points understood', (s) => share(s.checks.passed, s.checks.all)),
    row('Rides with loops that fit everything asked for', (s) => share(s.fits.passed, s.fits.all)),
    row('Loops off the distance asked for, on average', (s) => fixed(s.distanceOff && s.distanceOff * 100, 1, '%')), // prettier-ignore
    row('Stops asked for that loops pass', (s) => share(s.stops.passed, s.stops.wanted)),
    row('Texts turned down by the fact check', (s) => share(s.texts.rejected, s.texts.written)),
    row('Typical Claude call', (s) => fixed(s.seconds.typical, 1, ' s')),
    row('Slowest Claude call', (s) => fixed(s.seconds.slowest, 1, ' s')),
    row('Failed Claude calls', (s) => String(s.failedCalls)),
    row('Cost for each request', (s) => `$${s.costUsd.perCase.toFixed(4)}`),
    row('Cost of the whole run', (s) => `$${s.costUsd.total.toFixed(2)}`),
    row('Rides not measured, because a map service failed', (s) => String(s.notMeasured)),
  ].join('\n');
}

/** Everything worth reading by eye: what was missed, and every text, shown or not. */
export function details(results: CaseResult[]): string {
  return results
    .map((r) => {
      const missed = Object.entries(r.checks).filter(([, ok]) => !ok).map(([name]) => name); // prettier-ignore
      return [
        `### ${r.id}: ${missed.length ? 'missed something' : 'understood'}`,
        '',
        `> ${r.message}`,
        '',
        `${r.tests}. Outcome: ${r.outcome}.${missed.length ? ` **Missed:** ${missed.join(', ')}.` : ''}`,
        ...(r.broken ? ['', `Loops not measured: ${r.broken}.`] : []),
        ...(r.ride ? ['', `Asked for ${r.ride.targetKm.toFixed(1)} km, got ${r.ride.loopsKm.map((km) => km.toFixed(1)).join(', ') || 'no loop'}${r.ride.metRequest || !r.ride.loopsKm.length ? '' : ' (near misses)'}.`] : []), // prettier-ignore
        ...(r.text?.rejected ? ['', `**Turned down:** ${r.text.rejected}`, '', ...r.text.draft.map((t) => `- ${t}`)] : []), // prettier-ignore
        ...(r.text && !r.text.rejected ? ['', ...r.text.shown.map((t) => `- ${t}`)] : []),
      ].join('\n');
    })
    .join('\n\n');
}
