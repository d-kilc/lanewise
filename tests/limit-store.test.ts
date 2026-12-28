import { createClient } from 'redis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryStore } from '../src/limits/memory-store';
import { createRedisStore } from '../src/limits/redis-store';
import type { Claim, LimitStore } from '../src/limits/store';
import { connect, createSharedText } from '../src/server/store';

/** One set of rules for every store. CI sets REDIS_TEST_URL, so they also run on a real Redis server. */
const REDIS_URL = process.env.REDIS_TEST_URL;
/** `npm run test:upstash` sets this, to try the hosted service itself. Its test counters expire in a minute. */
const UPSTASH = process.env.TEST_UPSTASH === 'yes';

const MINUTE = 60_000;
/** Far from real time, so a test that forgot to use the injected clock would fail. */
let clock = Date.UTC(2030, 0, 1);
const now = () => clock;
let keys = 0;
const run = Math.random().toString(36).slice(2);
const newKey = () => `test:${run}:${++keys}`;
const fixed = (key: string, max: number, amount = 1): Claim => ({
  key,
  amount,
  max,
  windowS: 60,
  window: 'fixed',
});
const sliding = (key: string, max: number, amount = 1): Claim => ({
  ...fixed(key, max, amount),
  window: 'sliding',
});

function rules(make: () => LimitStore) {
  it('allows up to the limit, then says how long to wait', async () => {
    const store = make();
    const key = newKey();
    for (let i = 0; i < 3; i++) expect(await store.take([fixed(key, 3)])).toEqual({ ok: true });
    const refused = await store.take([fixed(key, 3)]);
    expect(refused).toMatchObject({ ok: false, key });
    expect((refused as { retryAfterS: number }).retryAfterS).toBeGreaterThan(55);
    expect((refused as { retryAfterS: number }).retryAfterS).toBeLessThanOrEqual(60);
  });

  it.each(['fixed', 'sliding'] as const)(
    'lets exactly 10 of 200 simultaneous requests through (%s)',
    async (kind) => {
      const store = make();
      const claim: Claim = { ...fixed(newKey(), 10), window: kind };
      const results = await Promise.all(Array.from({ length: 200 }, () => store.take([claim])));
      expect(results.filter((r) => r.ok)).toHaveLength(10);
    },
  );

  it('never lets simultaneous amounts add up to more than the limit', async () => {
    const store = make();
    const key = newKey();
    const amounts = Array.from({ length: 100 }, (_, i) => 10_000 + ((i * 7_919) % 90_000));
    const results = await Promise.all(amounts.map((amount) => store.take([fixed(key, 2_000_000, amount)])));
    const spent = amounts.reduce((sum, amount, i) => sum + (results[i]!.ok ? amount : 0), 0);
    expect(spent).toBeLessThanOrEqual(2_000_000);
    expect(spent).toBeGreaterThan(1_900_000);
  });

  it('takes all of a set of claims or none', async () => {
    const store = make();
    const [open, full] = [newKey(), newKey()];
    await store.take([fixed(full, 1)]);
    expect(await store.take([fixed(open, 1), fixed(full, 1)])).toMatchObject({ ok: false, key: full });
    // The refused attempt left the first counter alone.
    expect(await store.take([fixed(open, 1)])).toEqual({ ok: true });
  });

  it('does not let a burst straddle two sliding windows', async () => {
    const store = make();
    const key = newKey();
    clock += 50_000;
    await store.take([sliding(key, 5, 5)]);
    clock += 30_000;
    expect(await store.take([sliding(key, 5)])).toMatchObject({ ok: false, retryAfterS: 30 });
    clock += 30_001;
    expect(await store.take([sliding(key, 5)])).toEqual({ ok: true });
  });

  it('gives back what was reserved but not spent, and never more', async () => {
    const store = make();
    const key = newKey();
    await store.take([fixed(key, 100, 100)]);
    expect(await store.take([fixed(key, 100)])).toMatchObject({ ok: false });
    await store.adjust(key, -40);
    expect(await store.take([fixed(key, 100, 41)])).toMatchObject({ ok: false });
    expect(await store.take([fixed(key, 100, 40)])).toEqual({ ok: true });
    await store.adjust(key, -1_000);
    expect(await store.take([fixed(key, 100, 101)])).toMatchObject({ ok: false });
    expect(await store.take([fixed(key, 100, 100)])).toEqual({ ok: true });
  });

  it('ignores a correction to a counter that no longer exists', async () => {
    const store = make();
    const key = newKey();
    await store.adjust(key, -50);
    expect(await store.take([fixed(key, 10, 11)])).toMatchObject({ ok: false });
  });
}

describe('in-memory limit store', () => {
  rules(() => createMemoryStore(now));

  it('starts afresh once a fixed window ends', async () => {
    const store = createMemoryStore(now);
    const key = newKey();
    await store.take([fixed(key, 1)]);
    clock += MINUTE;
    expect(await store.take([fixed(key, 1)])).toEqual({ ok: true });
  });
});

describe.skipIf(!REDIS_URL)('Redis limit store', () => {
  const client = createClient({ url: REDIS_URL ?? 'redis://unused' });
  beforeAll(async () => void (await client.connect()));
  afterAll(() => client.close());
  const redis = { eval: (script: string, k: string[], args: string[]) => client.eval(script, { keys: k, arguments: args }) }; // prettier-ignore
  rules(() => createRedisStore(redis, now));

  it('sets every counter to expire, so none can block visitors for ever', async () => {
    const [a, b] = [newKey(), newKey()];
    await createRedisStore(redis, now).take([fixed(a, 5), sliding(b, 5)]);
    expect(await client.pTTL(a)).toBeGreaterThan(0);
    expect(await client.pTTL(b)).toBeGreaterThan(0);
  });
});

describe.skipIf(!UPSTASH)('Upstash limit store', { timeout: 30_000 }, () => {
  // The app's own connection, with its settings.
  const redis = UPSTASH ? connect()! : (null as never);
  const make = () => createRedisStore({ eval: (script, k, args) => redis.eval(script, k, args) }, now);
  rules(make);

  it('sets every counter to expire, so none can block visitors for ever', async () => {
    const [a, b] = [newKey(), newKey()];
    await make().take([fixed(a, 5), sliding(b, 5)]);
    expect(Number(await redis.pttl(a))).toBeGreaterThan(0);
    expect(Number(await redis.pttl(b))).toBeGreaterThan(0);
  });

  it('keeps a saved answer the size of a big city’s roads, for a limited time', async () => {
    const key = newKey();
    const text = 'aB3+/'.repeat(120_000);
    await createSharedText()!.set(key, text, 60);
    expect(await createSharedText()!.get(key)).toBe(text);
    expect(Number(await redis.pttl(key))).toBeGreaterThan(0);
    expect(await createSharedText()!.get(newKey())).toBeNull();
  });
});

describe('Redis limit store answers', () => {
  it('does not mistake a strange answer for permission', async () => {
    const store = createRedisStore({ eval: async () => null });
    await expect(store.take([fixed(newKey(), 1)])).rejects.toThrow();
  });
});
