import { describe, expect, it, vi } from 'vitest';
import { readLimitConfig } from '../src/limits/config';
import { createLimits, LimitError, usdToMicros } from '../src/limits/limits';
import type { LimitKind, Limits } from '../src/limits/limits';
import { createMemoryStore } from '../src/limits/memory-store';
import type { LimitStore } from '../src/limits/store';
import { withLimits } from '../src/routing/limited';
import type { RoutingProvider } from '../src/routing/types';
import { SQUARE, START, toRoute } from './shapes';

const config = (overrides: Record<string, string> = {}) => readLimitConfig(overrides);
const limitsWith = (overrides: Record<string, string> = {}, now?: () => number) =>
  createLimits(createMemoryStore(now), config(overrides), now);
/** Which limit stopped it, or "ok". */
const outcome = (work: Promise<unknown>): Promise<LimitKind | 'ok'> =>
  work.then(
    () => 'ok' as const,
    (error: unknown) => {
      if (error instanceof LimitError) return error.kind;
      throw error;
    },
  );
const count = async (work: Promise<LimitKind | 'ok'>[], kind: LimitKind | 'ok') =>
  (await Promise.all(work)).filter((k) => k === kind).length;

describe('settings', () => {
  it('starts from the agreed values', () => {
    expect(config()).toMatchObject({
      LIMIT_MESSAGE_CHARS: 500,
      LIMIT_VISITOR_PER_MINUTE: 5,
      LIMIT_VISITOR_PER_DAY: 20,
      LIMIT_CLAUDE_CALLS_PER_REQUEST: 2,
      LIMIT_CLAUDE_RETRIES_PER_REQUEST: 1,
      LIMIT_CLAUDE_USD_PER_DAY: 0.5,
      LIMIT_ROUTES_PER_REQUEST: 6,
      LIMIT_ROUTES_PER_DAY: 1_600,
      LIMIT_ROUTES_PER_MINUTE: 32,
    });
  });

  it('treats an empty value as not set, and refuses nonsense', () => {
    expect(config({ LIMIT_VISITOR_PER_DAY: ' ' }).LIMIT_VISITOR_PER_DAY).toBe(20);
    expect(() => config({ LIMIT_CLAUDE_USD_PER_DAY: 'unlimited' })).toThrow();
    expect(() => config({ LIMIT_ROUTES_PER_DAY: '-1' })).toThrow();
  });
});

describe('visitor limits', () => {
  it('allows five requests a minute each', async () => {
    const limits = limitsWith();
    const tries = Array.from({ length: 12 }, () => outcome(limits.admit('a')));
    expect(await count(tries, 'ok')).toBe(5);
    expect(await outcome(limits.admit('a'))).toBe('visitor-minute');
    expect(await outcome(limits.admit('b'))).toBe('ok');
  });

  it('allows twenty a day, however slowly they come', async () => {
    let clock = Date.UTC(2030, 0, 1);
    const limits = limitsWith({}, () => clock);
    for (let i = 0; i < 20; i++) {
      expect(await outcome(limits.admit('a'))).toBe('ok');
      clock += 61_000;
    }
    expect(await outcome(limits.admit('a'))).toBe('visitor-day');
  });
});

describe('Claude budget', () => {
  const spend = (limits: Limits, usd: number) => outcome(limits.allowance().reserveClaude(usdToMicros(usd)));

  it('cannot be exceeded by simultaneous requests', async () => {
    // 100 requests at once, each of which might cost 5 cents, against a $2 budget.
    const limits = limitsWith({ LIMIT_CLAUDE_USD_PER_DAY: '2' });
    const tries = Array.from({ length: 100 }, () => spend(limits, 0.05));
    expect(await count(tries, 'ok')).toBe(40);
    expect(await spend(limits, 0.05)).toBe('claude-budget');
  });

  it('frees what was reserved but not used, once', async () => {
    const limits = limitsWith({ LIMIT_CLAUDE_USD_PER_DAY: '0.10' });
    const reservation = await limits.allowance().reserveClaude(usdToMicros(0.1));
    expect(await spend(limits, 0.01)).toBe('claude-budget');
    await reservation.settle(usdToMicros(0.04));
    await reservation.settle(0);
    expect(await spend(limits, 0.07)).toBe('claude-budget');
    expect(await spend(limits, 0.06)).toBe('ok');
  });

  it('counts the overspend if a call somehow costs more than reserved', async () => {
    const limits = limitsWith({ LIMIT_CLAUDE_USD_PER_DAY: '0.10' });
    await (await limits.allowance().reserveClaude(usdToMicros(0.02))).settle(usdToMicros(0.09));
    expect(await spend(limits, 0.02)).toBe('claude-budget');
  });

  it('comes back at midnight UTC, without a late correction leaking into the new day', async () => {
    let clock = Date.UTC(2030, 0, 1, 23, 59, 30);
    const limits = limitsWith({ LIMIT_CLAUDE_USD_PER_DAY: '0.10' }, () => clock);
    const late = await limits.allowance().reserveClaude(usdToMicros(0.1));
    const refused = await limits.allowance().reserveClaude(1).catch((e: unknown) => e as LimitError); // prettier-ignore
    expect(refused).toMatchObject({ kind: 'claude-budget', retryAfterS: 30 });
    clock += 40_000;
    expect(await spend(limits, 0.06)).toBe('ok');
    await late.settle(0);
    expect(await spend(limits, 0.05)).toBe('claude-budget');
  });

  it('refuses a reservation without a real cost', async () => {
    const allowance = limitsWith().allowance();
    for (const bad of [0, -5, NaN, 1.5])
      await expect(allowance.reserveClaude(bad)).rejects.toThrow(RangeError);
  });
});

describe('what one request may use', () => {
  it('allows two Claude calls and one retry, even when asked for side by side', async () => {
    const allowance = limitsWith().allowance();
    const calls = Array.from({ length: 5 }, () => outcome(allowance.reserveClaude(1_000)));
    expect(await count(calls, 'ok')).toBe(2);
    const retries = Array.from({ length: 5 }, () => outcome(allowance.reserveClaude(1_000, { retry: true })));
    expect(await count(retries, 'ok')).toBe(1);
  });

  it('stops the engine being called a seventh time', async () => {
    const through = vi.fn(async () => ({ route: toRoute(SQUARE), reported: { distanceM: 1, ascentM: 0 } }));
    const engine: RoutingProvider = { id: 'fake', attribution: '', through, roundTrip: through };
    const limited = withLimits(engine, limitsWith().allowance());
    const ask = () => limited.through({ bike: 'hybrid', hills: 'any', waypoints: [START, START] });
    const results = await Promise.allSettled(Array.from({ length: 9 }, ask));
    expect(through).toHaveBeenCalledTimes(6);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(3);
    await expect(ask()).rejects.toMatchObject({
      kind: 'rate-limited',
      cause: { kind: 'routes-per-request' },
    });
  });
});

describe('shared service quotas', () => {
  it('keeps the whole app under the per-minute and daily limits', async () => {
    const limits = limitsWith({ LIMIT_ROUTES_PER_DAY: '40' });
    const use = () => outcome(limits.allowance().use('routes'));
    expect(await count(Array.from({ length: 100 }, use), 'ok')).toBe(32);
    expect(await use()).toBe('service-minute');
    expect(await outcome(limits.allowance().use('geocodes'))).toBe('ok');
  });

  it('counts the day too', async () => {
    let clock = Date.UTC(2030, 0, 1);
    const limits = limitsWith({ LIMIT_ROUTES_PER_DAY: '40' }, () => clock);
    const use = () => outcome(limits.allowance().use('routes'));
    await Promise.all(Array.from({ length: 32 }, use));
    clock += 61_000;
    expect(await count(Array.from({ length: 32 }, use), 'ok')).toBe(8);
    expect(await use()).toBe('service-day');
  });
});

describe('when usage cannot be counted', () => {
  const broken: LimitStore = {
    take: () => Promise.reject(new Error('connection refused')),
    adjust: () => Promise.reject(new Error('connection refused')),
  };

  it.each([
    ['no store is set up', null],
    ['the store is down', broken],
  ])('blocks everything that costs money if %s', async (_, store) => {
    const limits = createLimits(store, config());
    expect(await outcome(limits.admit('a'))).toBe('store-unavailable');
    expect(await outcome(limits.allowance().reserveClaude(1_000))).toBe('store-unavailable');
    expect(await outcome(limits.allowance().use('routes'))).toBe('store-unavailable');
  });

  it('does not fail a finished answer because the correction could not be saved', async () => {
    const good = createMemoryStore();
    const limits = createLimits({ take: good.take, adjust: broken.adjust }, config());
    const reservation = await limits.allowance().reserveClaude(1_000);
    await expect(reservation.settle(10)).resolves.toBeUndefined();
  });
});
