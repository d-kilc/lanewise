import type { RequestAllowance } from '../limits/limits';
import type { RideChange } from '../plan/change';
import type { RidePlan } from '../plan/plan';
import type { ChangeFacts, RideFacts } from './facts';

export type Interpreted = { kind: 'ride'; plan: RidePlan } | { kind: 'not-a-ride' };

/** What a message about the ride on screen turned out to be. */
export type InterpretedChange =
  { kind: 'change'; change: RideChange } | { kind: 'new-ride'; plan: RidePlan } | { kind: 'not-a-change' };

/** Text that hasn't been checked against the facts yet. */
export interface DraftExplanation {
  summary: string;
  loops: { letter: string; note: string }[];
}

/** One paid call, for the log. It never holds what the visitor wrote. */
export interface CallRecord {
  purpose: 'interpret' | 'change' | 'explain';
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
 * The jobs given to a language model. It reads a request, or a change to a ride, and it explains
 * results. It never supplies a distance, a road or a place.
 */
export interface Assistant {
  readonly id: 'claude' | 'stand-in';
  interpret(message: string, context: CallContext): Promise<Interpreted>;
  /** Gets the ride as it is now and the new message only, so a long chat costs no more than a short one. */
  change(message: string, ride: ChangeFacts, context: CallContext): Promise<InterpretedChange>;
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
  | 'rejected' // the call itself is wrong, or the account has no credit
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
