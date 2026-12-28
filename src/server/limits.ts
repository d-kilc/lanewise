import 'server-only';
import { createLimits } from '../limits/limits';
import type { Limits } from '../limits/limits';
import { readEnv } from './env';
import { createLimitStore } from './store';

let limits: Limits | undefined;

/** The app's one set of limits. In production without a shared store, every paid call is refused. */
export function getLimits(): Limits {
  limits ??= createLimits(createLimitStore(), readEnv().limits);
  return limits;
}
