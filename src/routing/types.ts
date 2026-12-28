import type { LonLat } from '../geo/geometry';

export const BIKE_TYPES = ['road', 'hybrid', 'gravel', 'mountain'] as const;
export type BikeType = (typeof BIKE_TYPES)[number];

export type HillPreference = 'flat' | 'any' | 'hilly';

/**
 * Road types, from OpenStreetMap's `highway` tag.
 *
 * `road` exists because openrouteservice reports secondary, tertiary and unclassified
 * roads as one category, so with that engine a busy B-road and a country lane look the same.
 */
export type RoadClass =
  | 'motorway'
  | 'main' // trunk and primary
  | 'secondary'
  | 'tertiary'
  | 'lane' // unclassified: usually a minor country road
  | 'road' // secondary, tertiary or unclassified; the engine doesn't say which
  | 'street' // residential, living street, service
  | 'cycleway'
  | 'track'
  | 'path'
  | 'footway'
  | 'steps'
  | 'ferry'
  | 'unknown';

export type Surface = 'paved' | 'unpaved' | 'unknown';

export interface RoutePoint {
  lon: number;
  lat: number;
  ele: number | null;
}

/** What is known about the stretch between two consecutive points. */
export interface RouteEdge {
  road: RoadClass;
  surface: Surface;
  /** The road has its own separated cycle track. */
  separatedTrack: boolean;
  /** Painted bike lane or rideable shoulder: better than nothing, but still beside traffic. */
  paintedLane: boolean;
  /** False where bikes must be walked or aren't allowed. */
  rideable: boolean;
  /** Engine's traffic estimate, 1 (least) to 6 (most). Null when it has none. */
  traffic: number | null;
  /** Null when the engine doesn't return names. */
  name: string | null;
}

/** `edges[i]` joins `points[i]` to `points[i + 1]`, so there is always one fewer edge. */
export interface Route {
  points: RoutePoint[];
  edges: RouteEdge[];
}

export interface EngineResult {
  route: Route;
  /** The engine's own totals, kept to check our calculations against. */
  reported: { distanceM: number; ascentM: number | null };
}

/** What the engine is told. It is always steered towards quiet roads where it supports that. */
export interface RidePreferences {
  bike: BikeType;
  hills: HillPreference;
}

/** A small circle the route must stay out of. */
export interface AvoidArea {
  at: LonLat;
  radiusM: number;
}

export interface WaypointRequest extends RidePreferences {
  waypoints: LonLat[];
  avoid?: AvoidArea[];
}

export interface RoundTripRequest extends RidePreferences {
  start: LonLat;
  lengthM: number;
  /** Different seeds give different loops. */
  seed: number;
}

export interface RoutingProvider {
  readonly id: string;
  readonly attribution: string;
  /** Route through the given points in order. */
  through(request: WaypointRequest): Promise<EngineResult>;
  /** The engine's own loop generator. */
  roundTrip(request: RoundTripRequest): Promise<EngineResult>;
  /** For each point, whether there is a road within `radiusM`. One cheap call, not a route. */
  hasRoadNear?(points: LonLat[], radiusM: number, bike: BikeType): Promise<boolean[]>;
}

export type RoutingErrorKind =
  | 'no-route' // nothing rideable there: try somewhere else
  | 'rate-limited'
  | 'unauthorised'
  | 'unavailable'
  | 'bad-response';

export class RoutingError extends Error {
  constructor(
    readonly kind: RoutingErrorKind,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'RoutingError';
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
