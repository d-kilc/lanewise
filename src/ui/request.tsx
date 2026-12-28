'use client';

import { useId } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { EXAMPLES } from '../examples/list';
import type { ExampleId } from '../examples/list';
import styles from './request.module.css';

export function RequestForm({
  text,
  onText,
  maxChars,
  busy,
  example,
  onPlan,
  onStop,
  onExample,
  onFocus,
}: {
  text: string;
  onText: (text: string) => void;
  maxChars: number;
  busy: boolean;
  /** The example now on the map, if any. */
  example: ExampleId | null;
  onPlan: () => void;
  onStop: () => void;
  onExample: (id: ExampleId) => void;
  onFocus: () => void;
}) {
  const id = useId();
  const left = maxChars - text.length;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) onStop();
    else onPlan();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends, as in any chat. Shift and Enter starts a new line.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (!busy) onPlan();
  };

  return (
    <form className={styles.form} onSubmit={submit}>
      <label htmlFor={id} className={styles.label}>
        Describe your ride
      </label>
      <textarea
        id={id}
        className={styles.text}
        rows={2}
        value={text}
        placeholder="2 hours from Bath, mostly flat, quiet roads"
        aria-describedby={`${id}-hint`}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={(e) => {
          onFocus();
          if (EXAMPLES.some((x) => x.request === text)) e.target.select();
        }}
      />
      <div className={styles.row}>
        <button type="submit" className={styles.go}>
          {busy ? 'Stop' : 'Plan my ride'}
        </button>
        <p id={`${id}-hint`} className={styles.hint} data-over={left < 0 || undefined}>
          {left < 100
            ? left < 0
              ? `${-left} characters too long`
              : `${left} characters left`
            : 'No town named? It starts from the middle of the map.'}
        </p>
      </div>
      <div className={styles.examples}>
        <span id={`${id}-examples`}>
          Try<span className="visually-hidden"> an example</span>
        </span>
        <ul aria-labelledby={`${id}-examples`}>
          {EXAMPLES.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                aria-pressed={example === e.id}
                title={e.request}
                onClick={() => onExample(e.id)}
              >
                {e.id[0]!.toUpperCase() + e.id.slice(1)}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </form>
  );
}
