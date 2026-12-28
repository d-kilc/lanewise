'use client';

import { formatDistance } from '../format';
import type { Units } from '../format';
import type { PlaceMatch } from '../geocoding/types';
import type { Problem, StepId } from '../plan/result';
import styles from './notices.module.css';
import type { Choice, Planning } from './use-planner';

const STEPS: { id: StepId; waiting: string; done: string }[] = [
  { id: 'read', waiting: 'Read your request', done: 'Read your request' },
  { id: 'locate', waiting: 'Find the start', done: 'Found the start' },
  { id: 'route', waiting: 'Make and compare loops', done: 'Compared the loops' },
];

/** Real progress, one line for each step, in the server's own words. */
export function Progress({ planning, units }: { planning: Planning; units: Units }) {
  const now = STEPS.findIndex((s) => s.id === planning.now);
  return (
    <section className={styles.progress} aria-label="Planning your ride">
      <h2>{planning.request}</h2>
      <ol aria-live="polite">
        {STEPS.map((step, i) => {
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
  question: Choice;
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
