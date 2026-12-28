import type { LonLat } from '../geo/geometry';
import type { EngineResult, RoutingProvider } from '../routing/types';
import type { RoadIndex, RoadSource } from './types';

/** How far from the start a loop of this length can reach: the far side of the ring, and a bit. */
export const reachOf = (distanceM: number): number => distanceM * 0.34;

/**
 * The same engine, with real road types filled in, and the index they came from (null if that failed). The lookup starts now and runs beside the first
 * routing calls. If it fails, routes come back as the engine described them.
 */
export function withRoadTypes(
  provider: RoutingProvider,
  source: RoadSource,
  start: LonLat,
  distanceM: number,
): RoutingProvider & { index: Promise<RoadIndex | null> } {
  const index: Promise<RoadIndex | null> = source.around(start, reachOf(distanceM)).catch(() => null);
  const fill = async (result: Promise<EngineResult>): Promise<EngineResult> => {
    const [{ route, reported }, roads] = await Promise.all([result, index]);
    return { route: roads ? roads.refine(route) : route, reported };
  };
  return {
    id: provider.id,
    attribution: provider.attribution,
    through: (request) => fill(provider.through(request)),
    roundTrip: (request) => fill(provider.roundTrip(request)),
    ...(provider.hasRoadNear && { hasRoadNear: provider.hasRoadNear.bind(provider) }),
    index,
  };
}
