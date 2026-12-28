/**
 * Stands in for openrouteservice, its place search, Overpass, Wikidata and Wikipedia. It answers in
 * their real formats, so the app's own adapters are tested too. The "roads" are straight lines between
 * the points asked for, and part of every loop is on the A1 unless the request blocks it.
 */
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { distanceM } from '../src/geo/geometry';
import type { LonLat } from '../src/geo/geometry';

const PLACES: Record<string, { name: string; label: string; at: LonLat }[]> = {
  testford: [{ name: 'Testford', label: 'Testford, Testshire, UK', at: [-1.5, 52.2] }],
  twinton: [
    { name: 'Twinton', label: 'Twinton, Northshire, UK', at: [-2.1, 53.4] },
    { name: 'Twinton', label: 'Twinton, OH, USA', at: [-83.1, 40.2] },
  ],
};

/** North-east of Testford, where a loop of 30 km can reach it. */
const CASTLE: LonLat = [-1.45, 52.25];

const overpass = (query: string) =>
  query.includes('"historic"="castle"')
    ? [{ type: 'way', id: 77, center: { lat: CASTLE[1], lon: CASTLE[0] }, tags: { historic: 'castle', name: 'Testford Castle', wikidata: 'Q77' } }] // prettier-ignore
    : [];

function route(coordinates: LonLat[], blocked: boolean) {
  const line: [number, number, number][] = [];
  let ridden = 0;
  coordinates.forEach((to, i) => {
    const from = coordinates[i - 1] ?? to;
    const steps = Math.max(1, Math.round(distanceM(from, to) / 100));
    for (let k = i === 0 ? steps : 1; k <= steps; k++) {
      const at: LonLat = [
        from[0] + ((to[0] - from[0]) * k) / steps,
        from[1] + ((to[1] - from[1]) * k) / steps,
      ];
      if (line.length) ridden += distanceM([line.at(-1)![0], line.at(-1)![1]], at);
      line.push([...at, 60 + 40 * Math.sin(ridden / 2_500)]);
    }
  });
  const end = line.length - 1;
  const [from, to] = [Math.round(end * 0.5), Math.round(end * 0.55)];
  const steps = blocked
    ? [{ name: 'Fake Lane', way_points: [0, end] as const }]
    : [
        { name: 'Fake Lane', way_points: [0, from] as const },
        { name: 'A1', way_points: [from, to] as const },
        { name: 'Other Lane', way_points: [to, end] as const },
      ];
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: line },
        properties: {
          ascent: 200,
          summary: { distance: ridden, duration: ridden / 4 },
          segments: [{ steps }],
          // Way type 1 is a main road, and 3 is a street.
          extras: { surface: { values: [[0, end, 3]] }, waytypes: { values: steps.map(({ name, way_points: [a, b] }) => [a, b, name === 'A1' ? 1 : 3]) }, waycategory: { values: [[0, end, 0]] } }, // prettier-ignore
        },
      },
    ],
  };
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  let text = '';
  for await (const chunk of request) text += String(chunk);
  return text;
}

let asked = 0;

createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const body = await bodyOf(request);
    let answer: unknown = {};
    if (url.pathname.startsWith('/pelias')) {
      const [place = ''] = (url.searchParams.get('text') ?? '').toLowerCase().split(',');
      answer = {
        features: (PLACES[place] ?? []).map(({ name, label, at }) => ({
          geometry: { coordinates: at },
          properties: { name, label },
        })),
      };
    } else if (url.pathname.includes('/snap/')) {
      const { locations } = JSON.parse(body) as { locations: LonLat[] };
      answer = { locations: locations.map((location) => ({ location })) };
    } else if (url.pathname.includes('/directions/')) {
      const { coordinates, options } = JSON.parse(body) as { coordinates: LonLat[]; options?: { avoid_polygons?: unknown } }; // prettier-ignore
      answer = route(coordinates, !!options?.avoid_polygons);
      // Slow enough, and spread out enough, to see the progress.
      await new Promise((resolve) => setTimeout(resolve, 400 + 400 * (asked++ % 3)));
    } else if (url.pathname.startsWith('/overpass')) {
      answer = { elements: overpass(new URLSearchParams(body).get('data') ?? '') };
    } else if (url.pathname.startsWith('/wikimedia/wikidata')) {
      answer = { entities: { Q77: { descriptions: { en: { value: 'castle in Testshire' } }, sitelinks: { enwiki: { title: 'Testford Castle' } } } } }; // prettier-ignore
    } else if (url.pathname.startsWith('/wikimedia/wikipedia')) {
      answer = { type: 'standard', extract: 'Testford Castle is a castle that exists only in tests.', content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Testford_Castle' } } }; // prettier-ignore
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer));
  })();
}).listen(3399);
