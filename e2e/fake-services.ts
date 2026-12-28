/**
 * Stands in for openrouteservice, its place search and Overpass. It answers in their real formats, so
 * the app's own adapters are tested too. The "roads" are straight lines between the points asked for.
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

function route(coordinates: LonLat[]) {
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
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: line },
        properties: {
          ascent: 200,
          summary: { distance: ridden, duration: ridden / 4 },
          segments: [{ steps: [{ name: 'Fake Lane', way_points: [0, end] }] }],
          extras: { surface: { values: [[0, end, 3]] }, waytypes: { values: [[0, end, 3]] }, waycategory: { values: [[0, end, 0]] } }, // prettier-ignore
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
      answer = route((JSON.parse(body) as { coordinates: LonLat[] }).coordinates);
      // Slow enough, and spread out enough, to see the progress.
      await new Promise((resolve) => setTimeout(resolve, 400 + 400 * (asked++ % 3)));
    } else if (url.pathname.startsWith('/overpass')) {
      answer = { elements: [] };
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer));
  })();
}).listen(3399);
