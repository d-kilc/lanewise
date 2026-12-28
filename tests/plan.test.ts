import { describe, expect, it } from 'vitest';
import { plannedDistance, ridingMinutes } from '../src/plan/length';
import { RidePlan } from '../src/plan/plan';

const plan: RidePlan = {
  place: { kind: 'named', name: 'Bath' },
  length: { kind: 'duration', minutes: 120 },
  bike: 'hybrid',
  hills: 'flat',
  quiet: true,
  stops: [{ kind: 'cafe', where: 'halfway', name: null }],
  towards: 'any',
  avoid: [],
  unmet: [],
  assumptions: ['Hybrid bike'],
};

describe('ride plan', () => {
  it('accepts a normal request', () => {
    expect(RidePlan.parse(plan)).toEqual(plan);
  });

  it.each([
    ['coordinates slipped in', { ...plan, place: { ...plan.place, lat: 51.4, lon: -2.4 } }],
    ['a made-up climbing figure', { ...plan, climbingM: 400 }],
    ['an unknown bike', { ...plan, bike: 'unicycle' }],
    ['an empty place name', { ...plan, place: { kind: 'named', name: '  ' } }],
    ['a negative length', { ...plan, length: { kind: 'distance', value: -5, unit: 'km' } }],
    ['too many stops', { ...plan, stops: Array(4).fill(plan.stops[0]) }],
    ['a very long road name', { ...plan, avoid: ['x'.repeat(500)] }],
  ])('refuses %s', (_, bad) => {
    expect(RidePlan.safeParse(bad).success).toBe(false);
  });
});

describe('distance from a request', () => {
  const distance = (length: RidePlan['length'], bike: RidePlan['bike'] = 'hybrid', speed?: number) =>
    plannedDistance({ length, bike }, speed);

  it('turns time into distance with the speed for the bike, or one the rider set', () => {
    expect(distance({ kind: 'duration', minutes: 120 }).distanceM).toBe(32_000);
    expect(distance({ kind: 'duration', minutes: 120 }, 'road').distanceM).toBe(44_000);
    expect(distance({ kind: 'duration', minutes: 120 }, 'road', 25).distanceM).toBe(50_000);
  });

  it('converts miles', () => {
    expect(distance({ kind: 'distance', value: 25, unit: 'mi' })).toEqual({
      distanceM: 40_234,
      clampedFromM: null,
    });
  });

  it('says so when a request is outside what it can plan', () => {
    expect(distance({ kind: 'distance', value: 300, unit: 'km' })).toEqual({ distanceM: 100_000, clampedFromM: 300_000 }); // prettier-ignore
    expect(distance({ kind: 'distance', value: 1, unit: 'km' })).toEqual({
      distanceM: 5_000,
      clampedFromM: 1_000,
    });
    expect(distance({ kind: 'distance', value: 100, unit: 'km' }).clampedFromM).toBeNull();
  });

  it('estimates riding time', () => {
    expect(ridingMinutes(32_000, 16)).toBe(120);
  });
});
