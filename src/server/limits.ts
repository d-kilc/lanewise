import 'server-only';
import { Redis } from '@upstash/redis';
import { createLimits } from '../limits/limits';
import type { Limits } from '../limits/limits';
import { createMemoryStore } from '../limits/memory-store';
import { createRedisStore } from '../limits/redis-store';
import type { LimitStore } from '../limits/store';
import { readEnv } from './env';

let limits: Limits | undefined;

/** The app's one set of limits. In production without a shared store, every paid call is refused. */
export function getLimits(): Limits {
  limits ??= createLimits(createStore(), readEnv().limits);
  return limits;
}

function createStore(): LimitStore | null {
  const env = readEnv();
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    const redis = new Redis({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN,
      enableTelemetry: false,
      // A repeated "take" would count twice, so a failure is reported instead of retried.
      retry: false,
    });
    return createRedisStore({ eval: (script, keys, args) => redis.eval(script, keys, args) });
  }
  return env.NODE_ENV === 'production' ? null : createMemoryStore();
}
