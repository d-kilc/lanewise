import { z } from 'zod';

const count = (fallback: number) => z.coerce.number().int().positive().default(fallback);

/**
 * Every limit, with its starting value. Each can be changed with an environment variable of the
 * same name. A value that makes no sense stops the app from starting instead of being ignored.
 */
export const LimitConfig = z.object({
  LIMIT_MESSAGE_CHARS: count(500),
  LIMIT_VISITOR_PER_MINUTE: count(5),
  LIMIT_VISITOR_PER_DAY: count(20),
  LIMIT_CLAUDE_CALLS_PER_REQUEST: count(2),
  LIMIT_CLAUDE_RETRIES_PER_REQUEST: z.coerce.number().int().min(0).default(1),
  LIMIT_CLAUDE_USD_PER_DAY: z.coerce.number().positive().default(0.5),
  LIMIT_ROUTES_PER_REQUEST: count(6),
  // openrouteservice's free plan allows 2,000 routes and lookups a day, and 3,000 place searches.
  // These are 80% of that. https://account.heigit.org/info/plans
  LIMIT_ROUTES_PER_DAY: count(1_600),
  LIMIT_ROUTES_PER_MINUTE: count(32),
  LIMIT_SNAPS_PER_DAY: count(1_600),
  LIMIT_SNAPS_PER_MINUTE: count(80),
  LIMIT_GEOCODES_PER_DAY: count(2_400),
  LIMIT_GEOCODES_PER_MINUTE: count(80),
});
export type LimitConfig = z.infer<typeof LimitConfig>;

/** An empty value in an env file means "not set", not zero. */
export function readLimitConfig(env: Record<string, string | undefined>): LimitConfig {
  return LimitConfig.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value?.trim())));
}
