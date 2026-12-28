import type { Claim, LimitStore, TakeResult } from './store';

/**
 * For development and tests only. A hosted app runs as many separate copies, and each would count on
 * its own. Atomic because nothing here awaits: JavaScript finishes one call before the next starts.
 */
export function createMemoryStore(now: () => number = Date.now): LimitStore {
  const fixed = new Map<string, { used: number; endsAt: number }>();
  const sliding = new Map<string, number[]>();

  function room({ key, amount, max, windowS, window }: Claim): { fits: boolean; retryAfterMs: number } {
    if (window === 'fixed') {
      const counter = fixed.get(key);
      if (!counter || counter.endsAt <= now()) {
        fixed.delete(key);
        return { fits: amount <= max, retryAfterMs: windowS * 1000 };
      }
      return { fits: counter.used + amount <= max, retryAfterMs: counter.endsAt - now() };
    }
    const recent = (sliding.get(key) ?? []).filter((t) => t > now() - windowS * 1000);
    sliding.set(key, recent);
    return {
      fits: recent.length + amount <= max,
      retryAfterMs: (recent[0] ?? now()) + windowS * 1000 - now(),
    };
  }

  return {
    async take(claims): Promise<TakeResult> {
      for (const claim of claims) {
        const { fits, retryAfterMs } = room(claim);
        if (!fits)
          return { ok: false, key: claim.key, retryAfterS: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
      }
      for (const { key, amount, windowS, window } of claims) {
        if (window === 'sliding') {
          sliding.get(key)!.push(...Array.from({ length: amount }, now));
        } else {
          const counter = fixed.get(key);
          if (counter) counter.used += amount;
          else fixed.set(key, { used: amount, endsAt: now() + windowS * 1000 });
        }
      }
      return { ok: true };
    },
    async adjust(key, by) {
      const counter = fixed.get(key);
      if (counter && counter.endsAt > now()) counter.used = Math.max(0, counter.used + by);
    },
  };
}
