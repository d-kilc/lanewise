'use client';

import { formatDistance } from '../format';
import type { Units } from '../format';
import type { PlaceMatch } from '../geocoding/types';
import type { PlanEvent, Problem, StepId } from '../plan/result';
import styles from './notices.module.css';
import type { Planning } from './use-planner';

type Asking<T extends PlanEvent['type']> = Extract<PlanEvent, { type: T }>;

const STEPS: { id: StepId; waiting: string; done: string }[] = [
  { id: 'read', waiting: 'Read your request', done: 'Read your request' },
  { id: 'locate', waiting: 'Find the start', done: 'Found the start' },
  { id: 'stops', waiting: 'Look for stops', done: 'Looked for stops' },
  { id: 'route', waiting: 'Make and compare loops', done: 'Compared the loops' },
];

/** Leaves out the steps this request doesn't need, so nothing is ticked off that never happened. */
function stepsFor({ changing, now, steps, read }: Planning): typeof STEPS {
  const wants = (id: StepId) => now === id || steps[id] !== undefined;
  return STEPS.filter(({ id }) => {
    if (id === 'read') return !changing || wants('read');
    if (id === 'locate') return !changing || wants('locate');
    if (id === 'stops') return wants('stops') || !!read?.plan.stops.length;
    return true;
  });
}

/** Real progress, one line for each step, in the server's own words. */
export function Progress({
  planning,
  units,
  onStop,
}: {
  planning: Planning;
  units: Units;
  onStop: () => void;
}) {
  const steps = stepsFor(planning);
  const now = steps.findIndex((s) => s.id === planning.now);
  return (
    <section
      className={styles.progress}
      aria-label={planning.changing ? 'Changing your ride' : 'Planning your ride'}
    >
      <h2>{planning.request}</h2>
      <ol aria-live="polite">
        {steps.map((step, i) => {
          const state = i < now ? 'done' : i === now ? 'now' : 'waiting';
          return (
            <li key={step.id} data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
              <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="10" cy="10" r="8" />
                {state === 'done' && <path d="m6.3 10.2 2.6 2.6 4.9-5.4" />}
              </svg>
              <span>
                {state === 'now' ? `${planning.steps[step.id] ?? step.waiting}…` : step[state]}
                {step.id === 'read' && planning.read && (
                  <small>Looking for about {formatDistance(planning.read.targetM, units, 0)}</small>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {/* A new ride is stopped with the button that started it. */}
      {planning.changing && (
        <button type="button" className={styles.none} onClick={onStop}>
          Stop and keep my ride
        </button>
      )}
    </section>
  );
}

export function ProblemNotice({ problem, onDismiss }: { problem: Problem; onDismiss: () => void }) {
  return (
    <section className={styles.notice} role="alert">
      <div>
        <h2>{problem.title}</h2>
        <p>{problem.detail}</p>
      </div>
      <button type="button" className={styles.close} aria-label="Close this message" onClick={onDismiss}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="m2.5 2.5 9 9m0-9-9 9" />
        </svg>
      </button>
    </section>
  );
}

export function ChoosePlace({
  question,
  onChoose,
  onDismiss,
}: {
  question: Asking<'choose-place'>;
  onChoose: (place: PlaceMatch) => void;
  onDismiss: () => void;
}) {
  return (
    <section className={styles.choose} aria-labelledby="choose-place">
      <h2 id="choose-place" tabIndex={-1} ref={(el) => el?.focus()}>
        {question.why === 'several' ? `Which ${question.asked}?` : `Is this the ${question.asked} you mean?`}
      </h2>
      <ul>
        {question.options.map((place) => (
          <li key={`${place.label}-${place.at.join()}`}>
            <button type="button" onClick={() => onChoose(place)}>
              {place.label}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className={styles.none} onClick={onDismiss}>
        None of these
      </button>
    </section>
  );
}

/** "Avoid that main road", when the loop uses more than one. */
export function ChooseRoad({
  question,
  units,
  onChoose,
  onDismiss,
}: {
  question: Asking<'choose-road'>;
  units: Units;
  onChoose: (name: string) => void;
  onDismiss: () => void;
}) {
  return (
    <section className={styles.choose} aria-labelledby="choose-road">
      <h2 id="choose-road" tabIndex={-1} ref={(el) => el?.focus()}>
        Which road do you want to avoid?
      </h2>
      <ul>
        {question.options.map(({ name, metres }) => (
          <li key={name}>
            <button type="button" onClick={() => onChoose(name)}>
              {name} <span>{formatDistance(metres, units)}</span>
            </button>
          </li>
        ))}
      </ul>
      <p>You can also click any part of the loop on the map.</p>
      <button type="button" className={styles.none} onClick={onDismiss}>
        None of these
      </button>
    </section>
  );
}
