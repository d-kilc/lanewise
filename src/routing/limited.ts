import { LimitError } from '../limits/limits';
import type { RequestAllowance, Service } from '../limits/limits';
import { RoutingError } from './types';
import type { RoutingProvider } from './types';

/** The same engine, with every call counted first. A refused call never leaves the server. */
export function withLimits(provider: RoutingProvider, allowance: RequestAllowance): RoutingProvider {
  const counted = async <T>(service: Service, call: () => Promise<T>): Promise<T> => {
    try {
      await allowance.use(service);
    } catch (error) {
      if (error instanceof LimitError)
        throw new RoutingError('rate-limited', error.message, { cause: error });
      throw error;
    }
    return call();
  };
  const { hasRoadNear } = provider;
  return {
    id: provider.id,
    attribution: provider.attribution,
    through: (request) => counted('routes', () => provider.through(request)),
    roundTrip: (request) => counted('routes', () => provider.roundTrip(request)),
    ...(hasRoadNear && {
      hasRoadNear: (...args: Parameters<typeof hasRoadNear>) =>
        counted('snaps', () => hasRoadNear.apply(provider, args)),
    }),
  };
}
