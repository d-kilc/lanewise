'use client';

import { useId } from 'react';
import { bindWords, convertUnits, formatClimb, formatDistance, formatMinutes, formatShare } from '../format';
import type { Units } from '../format';
import { ridingMinutes } from '../plan/length';
import type { RidePlan } from '../plan/plan';
import type { Letter, PlannedLoop } from '../plan/result';
import { STOP_NAMES } from '../plan/words';
import { shortRoad } from '../roads/names';
import type { Surface } from '../routing/types';
import { Changed } from './changed';
import { Jersey, LineSample, PATTERNS } from './jersey';
import styles from './results.module.css';
import { StopList } from './stops';
import type { Shown } from './use-planner';

export function Results({
  shown,
  units,
  speedKmh,
  onSpeed,
  onReplan,
  selected,
  onSelect,
  onUndo,
  onAvoid,
  actions,
  children,
}: {
  shown: Shown;
  units: Units;
  speedKmh: number;
  onSpeed: (speedKmh: number) => void;
  onReplan: () => void;
  selected: Letter | null;
  onSelect: (letter: Letter) => void;
  onUndo: () => void;
  onAvoid: (road: string) => void;
  /** Download and save, for the selected loop. */
  actions: React.ReactNode;
  /** The climb profile, on a phone. */
  children?: React.ReactNode;
}) {
  const { ride, explanation, example, trail, before, saved } = shown;
  const loop = ride.loops.find((l) => l.letter === selected);
  const note = loop && explanation?.notes[loop.letter];

  return (
    <section className={styles.results} aria-label="Results">
      <header>
        <h2 className={styles.asked}>{saved ? saved.name : `${example ? 'Example: ' : ''}${trail[0]}`}</h2>
        {trail.length > 1 && (
          <ol className={styles.trail} aria-label="Changes so far">
            {trail.slice(1).map((change, i) => (
              <li key={`${i}-${change}`}>{change}</li>
            ))}
          </ol>
        )}
        <p className={styles.read}>
          {describePlan(ride.plan)}, about {formatDistance(ride.targetM, units, 0)} from {ride.place.name}.{' '}
          {ride.plan.assumptions.map((a) => convertUnits(a, units)).join(' ')}
        </p>
      </header>

      {loop && before && <Changed {...{ loop, units, onUndo }} shown={{ ...shown, before }} />}

      <div
        className={styles.summary}
        data-short={!ride.metRequest || ride.notDone.length > 0 || undefined}
        aria-live="polite"
      >
        {ride.notDone.map((text) => (
          <p key={text}>{bindWords(convertUnits(text, units))}</p>
        ))}
        {explanation?.summary !== '' && (
          <p>
            {explanation ? bindWords(convertUnits(explanation.summary, units)) : 'Writing the comparison…'}
          </p>
        )}
        {ride.loops.length === 0 && noneReasons(shown, units).map((text) => <p key={text}>{text}</p>)}
      </div>

      {ride.loops.length > 0 && (
        <>
          <Comparison {...{ loops: ride.loops, units, speedKmh, selected, onSelect }} />
          <Speed {...{ units, speedKmh, onSpeed }}>
            {ride.plan.length.kind === 'duration' && speedKmh !== ride.speedKmh && (
              <button type="button" className={styles.replan} onClick={onReplan}>
                Find {formatMinutes(ride.plan.length.minutes)} loops at this speed
              </button>
            )}
          </Speed>
        </>
      )}

      {loop && (
        <section className={styles.detail} aria-label={`Loop ${loop.letter}`}>
          <h3>
            Loop {loop.letter} <LineSample letter={loop.letter} />
          </h3>
          {note && <p>{bindWords(convertUnits(note, units))}</p>}
          {actions}
          {children}
          <StopList {...{ loop, units }} about={ride.about} />
          <Breakdown
            title="Roads"
            note="Estimated from the type of road, not from measured traffic."
            parts={[
              ['Quiet', loop.calmShare.quiet, 'light'],
              ['Moderate', loop.calmShare.moderate, 'mid'],
              ['Busy', loop.calmShare.busy, 'dark'],
              ['Not known', loop.calmShare.unknown, 'none'],
            ]}
          />
          <Breakdown title="Surface" parts={surfaceParts(loop)} />
          {loop.biggerRoads.length > 0 && (
            <section className={styles.bigger}>
              <h4>Bigger roads used</h4>
              <ul>
                {loop.biggerRoads.map((road) => (
                  <li key={road.name}>
                    <span>
                      {road.name} <span>{formatDistance(road.metres, units)}</span>
                    </span>
                    <button type="button" onClick={() => onAvoid(road.name)}>
                      Avoid<span className="visually-hidden"> {shortRoad(road.name)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </section>
      )}
    </section>
  );
}

const BIKES: Record<RidePlan['bike'], string> = {
  road: 'Road bike',
  hybrid: 'Hybrid bike',
  gravel: 'Gravel bike',
  mountain: 'Mountain bike',
};

function describePlan(plan: RidePlan): string {
  const wants = [
    BIKES[plan.bike],
    plan.hills === 'flat' ? 'as flat as possible' : plan.hills === 'hilly' ? 'hilly' : null,
    plan.quiet ? 'quiet roads' : null,
    ...plan.stops.map((s) => `past ${s.name ?? STOP_NAMES[s.kind]}`),
    plan.towards === 'any' ? null : `towards the ${plan.towards}`,
    plan.avoid.length ? `avoiding ${plan.avoid.map(shortRoad).join(' and ')}` : null,
  ];
  return wants.filter(Boolean).join(', ');
}

/** Why nothing was offered, from the loops that came closest. */
function noneReasons({ ride }: Shown, units: Units): string[] {
  const best = ride.leftOut[0];
  return [
    ...(best
      ? [`The best try was ${formatDistance(best.distanceM, units)}: ${best.reasons.join('; ')}.`]
      : []),
    'Try another distance, a different start, or leave out “quiet” or “flat”.',
  ];
}

/** Real radio buttons, one in each row, so arrow keys move between loops. */
function Comparison({
  loops,
  units,
  speedKmh,
  selected,
  onSelect,
}: {
  loops: PlannedLoop[];
  units: Units;
  speedKmh: number;
  selected: Letter | null;
  onSelect: (letter: Letter) => void;
}) {
  const name = useId();
  return (
    <table className={styles.table}>
      <caption className="visually-hidden">The loops compared. Choose one to see its details.</caption>
      <thead>
        <tr>
          <th scope="col">Loop</th>
          <th scope="col">Distance</th>
          <th scope="col">Climbing</th>
          <th scope="col">Riding</th>
          <th scope="col">Quiet</th>
        </tr>
      </thead>
      <tbody>
        {loops.map((loop) => (
          <tr
            key={loop.letter}
            data-on={loop.letter === selected || undefined}
            data-loop={loop.letter}
            onClick={() => onSelect(loop.letter)}
          >
            <th scope="row">
              <label>
                <input
                  type="radio"
                  name={name}
                  checked={loop.letter === selected}
                  onChange={() => onSelect(loop.letter)}
                />
                <Jersey letter={loop.letter} size={34} />
                <span className="visually-hidden">
                  Loop {loop.letter}, {PATTERNS[loop.letter]} line
                </span>
              </label>
            </th>
            <td>{formatDistance(loop.distanceM, units)}</td>
            <td>{formatClimb(loop.ascentM, units)}</td>
            <td>{formatMinutes(ridingMinutes(loop.distanceM, speedKmh))}</td>
            <td>{formatShare(loop.calmShare.quiet)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const KMH_PER_MPH = 1.609_344;

function Speed({
  units,
  speedKmh,
  onSpeed,
  children,
}: {
  units: Units;
  speedKmh: number;
  onSpeed: (speedKmh: number) => void;
  children: React.ReactNode;
}) {
  const each = units === 'mi' ? KMH_PER_MPH : 1;
  const value = Math.round(speedKmh / each);
  const change = (by: number) => onSpeed(Math.min(45, Math.max(5, (value + by) * each)));
  return (
    <div className={styles.speed}>
      <span>
        Riding time at{' '}
        <output aria-live="polite">
          {value} {units === 'mi' ? 'mph' : 'km/h'}
        </output>
      </span>
      <button type="button" aria-label="Slower" onClick={() => change(-1)}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M2 7h10" />
        </svg>
      </button>
      <button type="button" aria-label="Faster" onClick={() => change(1)}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M2 7h10M7 2v10" />
        </svg>
      </button>
      {children}
    </div>
  );
}

type Tone = 'light' | 'mid' | 'dark' | 'none';

function surfaceParts(loop: PlannedLoop): [string, number, Tone][] {
  const names: [Surface, string, Tone][] = [
    ['paved', 'Paved', 'light'],
    ['unpaved', 'Unpaved', 'dark'],
    ['unknown', 'Not recorded', 'none'],
  ];
  return names.map(([key, label, tone]) => [label, loop.surfaceShare[key] ?? 0, tone]);
}

function Breakdown({
  title,
  note,
  parts,
}: {
  title: string;
  note?: string;
  parts: [string, number, Tone][];
}) {
  const present = parts.filter(([, share]) => share >= 0.005);
  return (
    <div className={styles.breakdown}>
      <h4>{title}</h4>
      <div className={styles.bar} aria-hidden="true">
        {present.map(([label, share, tone]) => (
          <span key={label} data-tone={tone} style={{ flexGrow: share }} />
        ))}
      </div>
      <ul>
        {present.map(([label, share, tone]) => (
          <li key={label}>
            <span data-tone={tone} aria-hidden="true" />
            {label} {formatShare(share)}
          </li>
        ))}
      </ul>
      {note && <p>{note}</p>}
    </div>
  );
}
