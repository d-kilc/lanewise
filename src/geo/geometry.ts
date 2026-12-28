/** Longitude first, as in GeoJSON and every routing API used here. */
export type LonLat = readonly [lon: number, lat: number];

const EARTH_RADIUS_M = 6_371_008.8;
const RAD = Math.PI / 180;

export function distanceM(a: LonLat, b: LonLat): number {
  const dLat = (b[1] - a[1]) * RAD;
  const dLon = (b[0] - a[0]) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The point `distance` metres from `origin` along `bearing` (0 = north, 90 = east). */
export function destination(origin: LonLat, bearing: number, distance: number): LonLat {
  const d = distance / EARTH_RADIUS_M;
  const b = bearing * RAD;
  const lat1 = origin[1] * RAD;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lon2 =
    origin[0] * RAD +
    Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return [((lon2 / RAD + 540) % 360) - 180, lat2 / RAD];
}

export interface XY {
  x: number;
  y: number;
}

/**
 * Flat metres around `origin`. The error is far below a metre over the few metres
 * we compare, and it is much cheaper than spherical maths for overlap checks.
 */
export function makeProjection(origin: LonLat): (p: LonLat) => XY {
  const mPerDegLat = EARTH_RADIUS_M * RAD;
  const mPerDegLon = mPerDegLat * Math.cos(origin[1] * RAD);
  return (p) => ({ x: (p[0] - origin[0]) * mPerDegLon, y: (p[1] - origin[1]) * mPerDegLat });
}

/** Heading in degrees, 0 = north, clockwise. */
export function headingXY(a: XY, b: XY): number {
  return (Math.atan2(b.x - a.x, b.y - a.y) / RAD + 360) % 360;
}

/** Smallest angle between two headings, 0 to 180. */
export function headingDifference(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export function pointToSegmentM(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const; // prettier-ignore
export type Compass = (typeof COMPASS)[number];

export const compass = (heading: number): Compass =>
  COMPASS[Math.round((((heading % 360) + 360) % 360) / 45) % 8]!;
