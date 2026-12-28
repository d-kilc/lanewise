import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { rememberShared, withRoom } from '../src/cache/shared';
import type { SharedText } from '../src/cache/shared';
import { createMemoryStore } from '../src/limits/memory-store';

function fakeStore() {
  const kept = new Map<string, string>();
  const shared: SharedText = {
    get: async (key) => kept.get(key) ?? null,
    set: async (key, text) => void kept.set(key, text),
  };
  return { kept, shared };
}
const Names = z.array(z.string()).nullable();
/** A new copy of the app, with nothing in its own memory. */
const copy = (shared: SharedText | null, patienceMs = 1_000) =>
  rememberShared({ name: 'names-1', schema: Names, shared, max: 10, ttlMs: 60_000, patienceMs });

describe('answers shared between copies of the app', () => {
  it('saves a second copy from asking again', async () => {
    const { kept, shared } = fakeStore();
    expect(await copy(shared)('Bath', async () => ['Bath', 'Söhne 🚲'])).toEqual(['Bath', 'Söhne 🚲']);
    await vi.waitFor(() => expect(kept.size).toBe(1));
    const load = vi.fn(async () => ['asked again']);
    expect(await copy(shared)('Bath', load)).toEqual(['Bath', 'Söhne 🚲']);
    expect(load).not.toHaveBeenCalled();
  });

  it('remembers that there was nothing to find', async () => {
    const { kept, shared } = fakeStore();
    await copy(shared)('nowhere', async () => null);
    await vi.waitFor(() => expect(kept.size).toBe(1));
    const load = vi.fn(async () => ['found']);
    expect(await copy(shared)('nowhere', load)).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('never shows what a visitor typed in the store’s keys', async () => {
    const { kept, shared } = fakeStore();
    await copy(shared)('12 private street', async () => []);
    await vi.waitFor(() => expect(kept.size).toBe(1));
    expect([...kept.keys()][0]).toMatch(/^saved:names-1:[0-9a-f]{32}$/);
  });

  const broken: [string, SharedText['get']][] = [
    ['is down', () => Promise.reject(new Error('down'))],
    ['never answers', () => new Promise(() => undefined)],
    ['holds nonsense', async () => 'not squeezed text'],
  ];
  it.each(broken)('asks the real service when the store %s', async (_, get) => {
    const shared: SharedText = { get, set: () => Promise.reject(new Error('down')) };
    expect(await copy(shared, 20)('Bath', async () => ['Bath'])).toEqual(['Bath']);
  });

  it('asks again when a saved answer has the wrong shape', async () => {
    const { kept, shared } = fakeStore();
    const old = rememberShared({ name: 'names-1', schema: z.number(), shared, max: 1, ttlMs: 60_000 });
    await old('Bath', async () => 7);
    await vi.waitFor(() => expect(kept.size).toBe(1));
    expect(await copy(shared)('Bath', async () => ['Bath'])).toEqual(['Bath']);
  });

  it('doesn’t save a failure', async () => {
    const { kept, shared } = fakeStore();
    await expect(copy(shared)('Bath', () => Promise.reject(new Error('busy')))).rejects.toThrow('busy');
    expect(kept.size).toBe(0);
  });

  it('stops saving once the day’s room is used, so the usage counters keep theirs', async () => {
    const { kept, shared } = fakeStore();
    const roomy = withRoom(shared, createMemoryStore(), 100);
    await Promise.all(['a', 'b', 'c'].map((key) => roomy.set(key, 'x'.repeat(40), 60)));
    expect(kept.size).toBe(2);
    expect(await roomy.get('a')).toHaveLength(40);
  });
});
