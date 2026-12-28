import { afterEach, describe, expect, it, vi } from 'vitest';
import { readEnv } from '../src/server/env';
import { areaSize } from '../src/server/parts';
import { visitorId } from '../src/server/visitor';

const SECRET = 'a-test-secret-that-is-long-enough-to-use';

describe('visitor codes', () => {
  const id = (address: string, day = '2030-01-01') =>
    visitorId(address, SECRET, new Date(`${day}T12:00:00Z`));

  it('are steady for a day, then change, and never contain the address', () => {
    expect(id('203.0.113.7')).toBe(id('203.0.113.7'));
    expect(id('203.0.113.7')).not.toBe(id('203.0.113.8'));
    expect(id('203.0.113.7')).not.toBe(id('203.0.113.7', '2030-01-02'));
    expect(id('203.0.113.7')).toMatch(/^[0-9a-f]{24}$/);
  });

  it('count a block of IPv6 addresses as one visitor', () => {
    expect(id('2001:db8:1:2::1')).toBe(id('2001:0db8:0001:0002:ffff:aaaa:bbbb:cccc'));
    expect(id('2001:db8:1:2::1')).not.toBe(id('2001:db8:1:3::1'));
    expect(id('::ffff:203.0.113.7')).toBe(id('203.0.113.7'));
  });
});

describe('settings', () => {
  it('names a bad setting without printing its value', () => {
    const read = () => readEnv({ UPSTASH_REDIS_REST_URL: 'oops-secret-value' });
    expect(read).toThrow(/UPSTASH_REDIS_REST_URL/);
    expect(read).not.toThrow(/oops-secret-value/);
  });

  it('ignores settings left empty', () => {
    expect(readEnv({ ORS_API_KEY: '', LIMIT_ROUTES_PER_DAY: '' }).limits.LIMIT_ROUTES_PER_DAY).toBe(1_600);
  });
});

describe('the app’s limits', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  const reserve = async (env: Record<string, string>) => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    const { getLimits } = await import('../src/server/limits');
    return getLimits().allowance().reserveClaude(1_000);
  };

  it('refuse paid calls in production when no shared store is set up', async () => {
    await expect(reserve({ NODE_ENV: 'production' })).rejects.toMatchObject({ kind: 'store-unavailable' });
  });

  it('count in memory during development', async () => {
    await expect(reserve({ NODE_ENV: 'development' })).resolves.toBeDefined();
  });
});

describe('the area looked up on the map', () => {
  it('comes in a few sizes, so that rides of nearly the same length share one', () => {
    expect(areaSize(10_900)).toBe(areaSize(11_300));
    for (const reachM of [500, 4_000, 9_999, 34_000]) {
      expect(areaSize(reachM)).toBeGreaterThanOrEqual(reachM);
      expect(areaSize(reachM)).toBeLessThanOrEqual(Math.max(4_000, reachM * 1.25));
    }
  });
});
