/** One counter to add to, and the most it may hold. */
export interface Claim {
  key: string;
  amount: number;
  max: number;
  windowS: number;
  /**
   * `fixed`: starts at the first use and empties all at once, like openrouteservice's daily quota.
   * `sliding`: never more than `max` in any window-long stretch, so a burst can't straddle two windows.
   */
  window: 'fixed' | 'sliding';
}

export type TakeResult = { ok: true } | { ok: false; key: string; retryAfterS: number };

/**
 * Where usage is counted. Every server instance shares one store, so each method must be atomic:
 * two simultaneous requests must never both take the last of something.
 */
export interface LimitStore {
  /** Adds every claim, or none of them if any would go over. */
  take(claims: Claim[]): Promise<TakeResult>;
  /** Corrects a `fixed` counter once the true amount is known. Does nothing if it has expired. */
  adjust(key: string, by: number): Promise<void>;
}
