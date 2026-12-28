import 'server-only';
import type { CallRecord } from '../assistant/types';

export interface RequestLog {
  /** Such as "offered", "near-miss", "none", or the kind of problem. */
  outcome: string;
  ms: number;
  loops: number;
  routingCalls: number;
  claude: CallRecord[];
}

/**
 * One line for each request: what it cost and how it went. It has no field for the visitor's words,
 * their location or their address, so none of those can end up in a log by accident.
 */
export function logRequest({ claude, ...rest }: RequestLog): void {
  const cost = claude.reduce((sum, call) => sum + call.costMicros, 0);
  // eslint-disable-next-line no-console
  console.info(JSON.stringify({ event: 'plan', ...rest, costUsd: cost / 1_000_000, claude }));
}

/** An unexpected failure. Only its type and code location, because messages can quote the input. */
export function logFailure(error: unknown): void {
  const name = error instanceof Error ? error.name : typeof error;
  const stack = error instanceof Error ? error.stack?.split('\n').filter((l) => /^\s+at /.test(l)) : [];
  // eslint-disable-next-line no-console
  console.error(JSON.stringify({ event: 'plan-failed', name, at: stack?.slice(0, 4).map((l) => l.trim()) }));
}
