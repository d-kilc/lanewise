import 'server-only';
import { Redis } from '@upstash/redis';
import { withRoom } from '../cache/shared';
import type { SharedText } from '../cache/shared';
import { createMemoryStore } from '../limits/memory-store';
import { createRedisStore } from '../limits/redis-store';
import type { LimitStore } from '../limits/store';
import { readEnv } from './env';

/** Kept for a week at most, so this stays below 200 MB of the free plan's 250. */
const SAVED_PER_DAY = 25_000_000;

export function connect(): Redis | null {
  const env = readEnv();
  if (!env.UPSTASH_REDIS_REST_URL || !env.UPSTASH_REDIS_REST_TOKEN) return null;
  return new Redis({
    url: env.UPSTASH_REDIS_REST_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN,
    enableTelemetry: false,
    // A repeated "take" would count twice, so a failure is reported instead of retried.
    retry: false,
    // Answers are read and checked by this app. The library would otherwise guess at their types.
    automaticDeserialization: false,
    responseEncoding: false,
  });
}

/** Where usage is counted. Null in production without a shared store, which blocks every paid call. */
export function createLimitStore(): LimitStore | null {
  const redis = connect();
  if (redis) return createRedisStore({ eval: (script, keys, args) => redis.eval(script, keys, args) });
  return readEnv().NODE_ENV === 'production' ? null : createMemoryStore();
}

/** Saved answers that all copies of the app share. Null without a shared store: each keeps its own. */
export function createSharedText(): SharedText | null {
  const redis = connect();
  const counters = createLimitStore();
  if (!redis || !counters) return null;
  const text: SharedText = {
    get: (key) => redis.get<string>(key),
    set: async (key, value, ttlS) => void (await redis.set(key, value, { ex: ttlS })),
  };
  return withRoom(text, counters, SAVED_PER_DAY);
}
