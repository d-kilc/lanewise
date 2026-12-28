import type { LimitConfig } from './config';
import type { Claim, LimitStore } from './store';

export type LimitKind =
  | 'visitor-minute'
  | 'visitor-day'
  | 'claude-calls'
  | 'claude-budget'
  | 'routes-per-request'
  | 'service-minute'
  | 'service-day'
  /** Usage can't be counted, so nothing that costs money may run. */
  | 'store-unavailable';

export class LimitError extends Error {
  constructor(
    readonly kind: LimitKind,
    /** Null when waiting won't help. */
    readonly retryAfterS: number | null,
  ) {
    super(`Limit reached: ${kind}`);
    this.name = 'LimitError';
  }
}

/** Services with their own quota. */
export type Service = 'routes' | 'snaps' | 'geocodes';

/** Money is counted in millionths of a dollar, because whole numbers can't drift. */
export const usdToMicros = (usd: number): number => Math.ceil(usd * 1_000_000);

const DAY_S = 86_400;

export interface ClaudeReservation {
  /** Replaces the reserved maximum with what the call really cost. Only the first use counts. */
  settle(actualMicros: number): Promise<void>;
}

/** What one request may still use. Make a new one for each request. */
export interface RequestAllowance {
  /** Call right before each Claude call. Throws a `LimitError` if it may not run. */
  reserveClaude(maxMicros: number, options?: { retry?: boolean }): Promise<ClaudeReservation>;
  /** Call right before each call to a service. Throws a `LimitError` if it may not run. */
  use(service: Service): Promise<void>;
}

export interface Limits {
  /** Counts one request by a visitor, or throws a `LimitError`. */
  admit(visitorId: string): Promise<void>;
  allowance(): RequestAllowance;
}

/**
 * All usage limits. `store` is null when none is set up, and then every paid call is refused.
 * The same happens whenever the store fails: not knowing what was spent is treated as overspent.
 */
export function createLimits(
  store: LimitStore | null,
  config: LimitConfig,
  now: () => number = Date.now,
): Limits {
  async function take(claims: (Claim & { kind: LimitKind })[]): Promise<void> {
    if (!store) throw new LimitError('store-unavailable', null);
    const result = await store.take(claims.map(({ kind: _, ...claim }) => claim)).catch(() => {
      throw new LimitError('store-unavailable', null);
    });
    if (result.ok) return;
    const { kind } = claims.find((c) => c.key === result.key)!;
    // The budget is kept per calendar day, so it comes back at midnight UTC and not when its key expires.
    const wait = kind === 'claude-budget' ? DAY_S - (Math.floor(now() / 1000) % DAY_S) : result.retryAfterS;
    throw new LimitError(kind, wait);
  }

  const service = (name: Service): (Claim & { kind: LimitKind })[] => {
    const [perMinute, perDay] = {
      routes: [config.LIMIT_ROUTES_PER_MINUTE, config.LIMIT_ROUTES_PER_DAY],
      snaps: [config.LIMIT_SNAPS_PER_MINUTE, config.LIMIT_SNAPS_PER_DAY],
      geocodes: [config.LIMIT_GEOCODES_PER_MINUTE, config.LIMIT_GEOCODES_PER_DAY],
    }[name] as [number, number];
    return [
      { kind: 'service-day', key: `${name}:day`, amount: 1, max: perDay, windowS: DAY_S, window: 'fixed' },
      {
        kind: 'service-minute',
        key: `${name}:min`,
        amount: 1,
        max: perMinute,
        windowS: 60,
        window: 'sliding',
      },
    ];
  };

  return {
    admit: (visitorId) =>
      take([
        { kind: 'visitor-day', key: `visitor:${visitorId}:day`, amount: 1, max: config.LIMIT_VISITOR_PER_DAY, windowS: DAY_S, window: 'fixed' }, // prettier-ignore
        { kind: 'visitor-minute', key: `visitor:${visitorId}:min`, amount: 1, max: config.LIMIT_VISITOR_PER_MINUTE, windowS: 60, window: 'sliding' }, // prettier-ignore
      ]),

    allowance() {
      let claudeCalls = config.LIMIT_CLAUDE_CALLS_PER_REQUEST;
      let claudeRetries = config.LIMIT_CLAUDE_RETRIES_PER_REQUEST;
      let routes = config.LIMIT_ROUTES_PER_REQUEST;

      return {
        async reserveClaude(maxMicros, { retry = false } = {}) {
          if (!Number.isSafeInteger(maxMicros) || maxMicros <= 0)
            throw new RangeError('A reservation needs a cost');
          if ((retry ? claudeRetries : claudeCalls) <= 0) throw new LimitError('claude-calls', null);
          // Counted before waiting for the store, so calls made side by side can't share one place.
          if (retry) claudeRetries--;
          else claudeCalls--;
          const day = new Date(now()).toISOString().slice(0, 10);
          const key = `claude:${day}`;
          const max = usdToMicros(config.LIMIT_CLAUDE_USD_PER_DAY);
          // Kept for two days, so a call that ends after midnight is still settled on its own day.
          await take([
            { kind: 'claude-budget', key, amount: maxMicros, max, windowS: 2 * DAY_S, window: 'fixed' },
          ]);
          let settled = false;
          return {
            async settle(actualMicros) {
              if (settled) return;
              settled = true;
              // If this fails, the full reservation stays counted. That errs on the safe side.
              await store!.adjust(key, Math.ceil(actualMicros) - maxMicros).catch(() => undefined);
            },
          };
        },

        async use(name) {
          if (name === 'routes') {
            if (routes <= 0) throw new LimitError('routes-per-request', null);
            routes--;
          }
          await take(service(name));
        },
      };
    },
  };
}
