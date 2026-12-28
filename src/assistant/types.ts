import type { RequestAllowance } from '../limits/limits';
import type { RidePlan } from '../plan/plan';
import type { RideFacts } from './facts';

export type Interpreted = { kind: 'ride'; plan: RidePlan } | { kind: 'not-a-ride' };

/** Text that hasn't been checked against the facts yet. */
export interface DraftExplanation {
  summary: string;
  loops: { letter: string; note: string }[];
}

/** One paid call, for the log. It never holds what the visitor wrote. */
export interface CallRecord {
  purpose: 'interpret' | 'explain';
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
  ms: number;
  outcome: 'ok' | AssistantErrorKind;
}

export interface CallContext {
  allowance: RequestAllowance;
  signal?: AbortSignal;
  onCall?: (record: CallRecord) => void;
}

/**
 * The two jobs given to a language model. It reads a request and it explains results. It never
 * supplies a distance, a road or a place.
 */
export interface Assistant {
  readonly id: 'claude' | 'stand-in';
  interpret(message: string, context: CallContext): Promise<Interpreted>;
  /** Null when this assistant doesn't write, and the plain template should be used. */
  explain(facts: RideFacts, context: CallContext): Promise<DraftExplanation | null>;
}

export type AssistantErrorKind =
  | 'refused'
  | 'cut-off' // reached the output limit
  | 'bad-output' // didn't match the format asked for
  | 'timeout'
  | 'cancelled' // the visitor left
  | 'unauthorised'
  | 'unavailable';

export class AssistantError extends Error {
  constructor(
    readonly kind: AssistantErrorKind,
    options?: ErrorOptions,
  ) {
    super(`Assistant: ${kind}`, options);
    this.name = 'AssistantError';
  }
}
