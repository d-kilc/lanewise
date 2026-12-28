import { describe, expect, it } from 'vitest';
import { convertUnits, formatClimb, formatDistance, formatMinutes, formatShare } from '../src/format';
import { rememberInMemory } from '../src/cache/memory';

describe('figures', () => {
  it('are written for people', () => {
    expect(formatDistance(42_949, 'km')).toBe('42.9 km');
    expect(formatDistance(42_949, 'mi')).toBe('26.7 mi');
    expect(formatClimb(1_029, 'km')).toBe('1,029 m');
    expect(formatClimb(1_029, 'mi')).toBe('3,376 ft');
    expect([0, 45, 60, 161.4].map(formatMinutes)).toEqual(['0 min', '45 min', '1 h', '2 h 41 min']);
    expect([0, 0.004, 0.714, 1].map(formatShare)).toEqual(['0%', 'under 1%', '71%', '100%']);
  });

  it('can be switched to miles inside a sentence', () => {
    const text = 'A climbs 1,029 m over 42.9 km, with 14% at 18 km. It takes 41 min on the M4.';
    expect(convertUnits(text, 'mi')).toBe(
      'A climbs 3,376 ft over 26.7 mi, with 14% at 11 mi. It takes 41 min on the M4.',
    );
    expect(convertUnits(text, 'km')).toBe(text);
  });
});

describe('saved answers', () => {
  it('are shared, expire, and never keep a failure', async () => {
    let now = 0;
    let loads = 0;
    const load = () => Promise.resolve(++loads);
    const remember = rememberInMemory<number>({ max: 2, ttlMs: 100, now: () => now });
    expect(await Promise.all([remember('a', load), remember('a', load)])).toEqual([1, 1]);
    now = 101;
    expect(await remember('a', load)).toBe(2);
    await expect(remember('b', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await remember('b', load)).toBe(3);
    // "a" was used least recently, so it makes room for "c".
    await remember('c', load);
    expect(await remember('b', load)).toBe(3);
    expect(await remember('a', load)).toBe(5);
  });
});
