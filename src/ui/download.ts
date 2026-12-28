import { gpxFileName, toGpx } from '../gpx';
import type { PlannedLoop, PlannedRide } from '../plan/result';

/** Made in the browser from the loop on screen, so it works offline and uses no quota. */
export function downloadGpx(ride: PlannedRide, loop: PlannedLoop): void {
  const url = URL.createObjectURL(new Blob([toGpx(ride, loop)], { type: 'application/gpx+xml' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = gpxFileName(ride, loop);
  link.click();
  // Some browsers start reading only after the click has been handled.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
