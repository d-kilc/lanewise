import { z } from 'zod';
import type { LimitStore } from './store';

/** The one Redis command needed, so tests can use any Redis client. */
export interface RedisEval {
  eval(script: string, keys: string[], args: string[]): Promise<unknown>;
}

/**
 * Redis runs a script to the end before starting anything else, which is what makes this atomic.
 * It checks every claim before writing any of them.
 *
 * ARGV: time now (ms), a unique id, then amount, max, window (ms) and kind for each key.
 * Returns the position of the first claim that doesn't fit (0 if all do) and how long to wait (ms).
 */
export const TAKE = `
local now = tonumber(ARGV[1])
local function arg(i, n) return ARGV[2 + (i - 1) * 4 + n] end
for i, key in ipairs(KEYS) do
  local amount, max, window = tonumber(arg(i, 1)), tonumber(arg(i, 2)), tonumber(arg(i, 3))
  local used, wait
  if arg(i, 4) == 'sliding' then
    redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
    used = redis.call('ZCARD', key)
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    wait = oldest[2] and (tonumber(oldest[2]) + window - now) or window
  else
    used = tonumber(redis.call('GET', key) or '0')
    wait = redis.call('PTTL', key)
    if wait < 0 then wait = window end
  end
  if used + amount > max then return { i, wait } end
end
for i, key in ipairs(KEYS) do
  local amount, window = tonumber(arg(i, 1)), tonumber(arg(i, 3))
  if arg(i, 4) == 'sliding' then
    for n = 1, amount do redis.call('ZADD', key, now, ARGV[2] .. ':' .. n) end
    redis.call('PEXPIRE', key, window)
  else
    redis.call('INCRBY', key, amount)
    if redis.call('PTTL', key) < 0 then redis.call('PEXPIRE', key, window) end
  end
end
return { 0, 0 }
`;

/** Leaves an expired counter alone, and never goes below zero. */
export const ADJUST = `
if redis.call('EXISTS', KEYS[1]) == 1 and redis.call('INCRBY', KEYS[1], ARGV[1]) < 0 then
  redis.call('INCRBY', KEYS[1], -tonumber(redis.call('GET', KEYS[1])))
end
return 0
`;

const Taken = z.tuple([z.coerce.number().int().min(0), z.coerce.number()]);

export function createRedisStore(redis: RedisEval, now: () => number = Date.now): LimitStore {
  return {
    async take(claims) {
      const args = claims.flatMap((c) => [c.amount, c.max, c.windowS * 1000, c.window].map(String));
      const answer = await redis.eval(
        TAKE,
        claims.map((c) => c.key),
        [String(now()), crypto.randomUUID(), ...args],
      );
      // An answer we don't understand must not count as permission.
      const [blocked, waitMs] = Taken.parse(answer);
      if (blocked === 0) return { ok: true };
      return { ok: false, key: claims[blocked - 1]!.key, retryAfterS: Math.max(1, Math.ceil(waitMs / 1000)) };
    },
    async adjust(key, by) {
      await redis.eval(ADJUST, [key], [String(Math.round(by))]);
    },
  };
}
