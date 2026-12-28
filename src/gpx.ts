import type { PlannedLoop, PlannedRide } from './plan/result';
import { KIND_WORDS } from './plan/words';

/** Leaves out characters XML doesn't allow at all, then escapes the ones it reserves. */
const xml = (text: string): string =>
  text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const LICENCE = 'https://creativecommons.org/licenses/by-sa/4.0/';
const CREDIT = 'openrouteservice by HeiGIT, from OpenStreetMap data';

/**
 * One loop as a GPX 1.1 file, which bike computers and route apps open. The format fixes the order of
 * everything here: details first, then stops, then the track. The routes are shared under CC BY-SA, so
 * their credit and licence travel with the file.
 */
export function toGpx(
  ride: Pick<PlannedRide, 'place' | 'about'>,
  loop: PlannedLoop,
  now = new Date(),
): string {
  const name = gpxName(ride, loop);
  const stops = loop.stops.map((stop) => {
    const about = ride.about[stop.id];
    return [
      `  <wpt lat="${stop.at[1]}" lon="${stop.at[0]}">`,
      `    <name>${xml(stop.name ?? KIND_WORDS[stop.kind])}</name>`,
      about ? `    <desc>${xml(`${about.text} (${about.source})`)}</desc>` : '',
      about ? `    <link href="${xml(about.url)}"><text>${about.source}</text></link>` : '',
      `    <type>${xml(KIND_WORDS[stop.kind])}</type>`,
      '  </wpt>',
    ];
  });
  const points = loop.line.map(([lon, lat], i) => {
    const height = loop.heights[i];
    const ele = typeof height === 'number' ? `<ele>${height}</ele>` : '';
    return `      <trkpt lat="${lat}" lon="${lon}">${ele}</trkpt>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Lanewise" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">',
    '  <metadata>',
    `    <name>${xml(name)}</name>`,
    `    <desc>Planned from map data and not checked on the ground. Route by ${CREDIT}.</desc>`,
    `    <copyright author="${CREDIT}"><year>${now.getUTCFullYear()}</year><license>${LICENCE}</license></copyright>`,
    `    <time>${now.toISOString()}</time>`,
    '  </metadata>',
    ...stops.flat().filter(Boolean),
    '  <trk>',
    `    <name>${xml(name)}</name>`,
    '    <type>cycling</type>',
    '    <trkseg>',
    ...points,
    '    </trkseg>',
    '  </trk>',
    '</gpx>',
    '',
  ].join('\n');
}

export const gpxName = (ride: Pick<PlannedRide, 'place'>, loop: PlannedLoop): string =>
  `${ride.place.name} loop, ${Math.round(loop.distanceM / 1_000)} km`;

/** Such as "lanewise-bath-43km.gpx". Plain letters only, because some bike computers show nothing else. */
export function gpxFileName(ride: Pick<PlannedRide, 'place'>, loop: PlannedLoop): string {
  const place = ride.place.name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `lanewise-${place || 'loop'}-${Math.round(loop.distanceM / 1_000)}km.gpx`;
}
