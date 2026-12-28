import type { LonLat } from '../geo/geometry';

export interface PlaceMatch {
  /** Short name, such as "Bath". */
  name: string;
  /** Full name to show, such as "Bath, England, United Kingdom". */
  label: string;
  at: LonLat;
}

export interface Geocoder {
  readonly attribution: string;
  /** Real places for a name, best first. Empty if there are none. */
  search(name: string): Promise<PlaceMatch[]>;
}
