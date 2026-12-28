import {
  LngLatBounds,
  Map as MapLibre,
  Marker,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
} from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import { distanceM } from '../src/geo/geometry';
import type { LonLat } from '../src/geo/geometry';
import type { Calm } from '../src/loops/metrics';
import { trafficLimits } from '../src/loops/score';
import type { ReviewData, ReviewLoop, ReviewRide } from './types';

const text = (id: string) => document.getElementById(id)!.textContent ?? '';
const data = JSON.parse(text('data')) as ReviewData;
setWorkerUrl(URL.createObjectURL(new Blob([text('map-worker')], { type: 'text/javascript' })));

/** Each loop differs by colour, line pattern and letter. */
const LOOK: Record<string, { colour: string; dash: number[]; cap: 'round' | 'butt' }> = {
  A: { colour: '#1b64be', dash: [1, 0], cap: 'round' },
  B: { colour: '#d9480f', dash: [3, 1.4], cap: 'butt' },
  C: { colour: '#008a5c', dash: [0.1, 1.8], cap: 'round' },
};
const LEFT_OUT = { colour: '#59615c', dash: [1.5, 1.5] };
const CALM: Record<Calm, { label: string; colour: string }> = {
  quiet: { label: 'Quiet', colour: '#c9d6cb' },
  moderate: { label: 'Some traffic', colour: '#8b978e' },
  busy: { label: 'Busy', colour: '#1c0b0a' },
  unknown: { label: "Engine can't tell", colour: '#e9e2c8' },
};
const VERDICTS = ['Would ride', 'Not sure', "Wouldn't"] as const;

// ---------- state ----------
let engine = data.engines[0]!;
let ride = engine.rides[0]!;
let loop: ReviewLoop | null = ride.loops[0] ?? null;
const show = { busy: true, repeats: true };

type Notes = Record<string, { verdict?: string; note?: string }>;
const STORE = 'loop-review-v1';
let notes: Notes = {};
try {
  notes = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Notes;
} catch {
  // Private browsing: verdicts last until the page is closed.
}
const noteKey = (r: ReviewRide, l: ReviewLoop) => `${engine.id}/${r.id}/${l.letter ?? l.recipe}`;
const saveNote = (patch: Notes[string]) => {
  if (!loop) return;
  notes[noteKey(ride, loop)] = { ...notes[noteKey(ride, loop)], ...patch };
  try {
    localStorage.setItem(STORE, JSON.stringify(notes));
  } catch {
    // See above.
  }
};

// ---------- small helpers ----------
type Child = Node | string | null | undefined | false;
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value as EventListener);
    else if (key === 'style') node.style.cssText = String(value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  node.append(...children.filter((c): c is Node | string => Boolean(c)));
  return node;
}
function svg(tag: string, attrs: Record<string, string | number>, ...children: Node[]): SVGElement {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.append(...children);
  return node;
}
const km = (m: number, digits = 1) => `${(m / 1000).toFixed(digits)} km`;
const pct = (part: number, whole: number) => `${Math.round((100 * part) / whole)}%`;
const offered = () => ride.loops.filter((l) => l.letter);
const look = (l: ReviewLoop) => (l.letter ? LOOK[l.letter]! : LEFT_OUT);

function alongOf(line: LonLat[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1]! + distanceM(line[i - 1]!, line[i]!));
  return out;
}
function sliceByDistance(line: LonLat[], fromM: number, toM: number): LonLat[] {
  const along = alongOf(line);
  return line.filter((_, i) => along[i]! >= fromM - 20 && along[i]! <= toM + 20);
}

// ---------- map ----------
const map = new MapLibre({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  center: [...ride.start],
  zoom: 11,
  attributionControl: { compact: false, customAttribution: engine.attribution },
});
map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
map.addControl(new ScaleControl({ unit: 'metric' }), 'top-left');
Object.assign(window, { reviewMap: map });

const lines = (coords: LonLat[][], props: Record<string, unknown> = {}): GeoJSON.Feature => ({
  type: 'Feature',
  properties: props,
  geometry: { type: 'MultiLineString', coordinates: coords.map((c) => c.map((p) => [...p])) },
});
const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features,
});

/** A dark arrowhead with a white edge, drawn at double size so it stays sharp. */
function arrowImage(): ImageData {
  const size = 36;
  const canvas = el('canvas', { width: size, height: size });
  const c = canvas.getContext('2d')!;
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(9, 7);
  c.lineTo(29, 18);
  c.lineTo(9, 29);
  c.lineTo(14, 18);
  c.closePath();
  c.lineWidth = 7;
  c.strokeStyle = '#fff';
  c.stroke();
  c.fillStyle = '#1c211e';
  c.fill();
  return c.getImageData(0, 0, size, size);
}

map.on('load', () => {
  map.addImage('loop-arrow', arrowImage(), { pixelRatio: 2 });
  for (const id of ['others', 'selected', 'busy', 'repeats']) {
    map.addSource(id, { type: 'geojson', data: collection([]) });
  }
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  map.addLayer({
    id: 'others-case',
    type: 'line',
    source: 'others',
    layout: round,
    paint: { 'line-color': '#fff', 'line-width': 7, 'line-opacity': 0.8 },
  });
  for (const [letter, { colour, dash, cap }] of Object.entries(LOOK)) {
    map.addLayer({
      id: `others-${letter}`,
      type: 'line',
      source: 'others',
      filter: ['==', ['get', 'letter'], letter],
      layout: { 'line-cap': cap, 'line-join': 'round' },
      paint: { 'line-color': colour, 'line-width': 4, 'line-dasharray': dash },
    });
  }
  map.addLayer({
    id: 'repeats',
    type: 'line',
    source: 'repeats',
    layout: round,
    paint: { 'line-color': '#f2b705', 'line-width': 17, 'line-opacity': 0.75 },
  });
  map.addLayer({
    id: 'selected-case',
    type: 'line',
    source: 'selected',
    layout: round,
    paint: { 'line-color': '#fff', 'line-width': 9 },
  });
  map.addLayer({
    id: 'selected',
    type: 'line',
    source: 'selected',
    layout: round,
    paint: { 'line-color': ['get', 'colour'], 'line-width': 5.5 },
  });
  map.addLayer({
    id: 'busy',
    type: 'line',
    source: 'busy',
    layout: { 'line-join': 'round' },
    paint: { 'line-color': '#1c0b0a', 'line-width': 2.5 },
  });
  map.addLayer({
    id: 'arrows',
    type: 'symbol',
    source: 'selected',
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': 130,
      'icon-image': 'loop-arrow',
      'icon-allow-overlap': true,
    },
  });
  for (const letter of Object.keys(LOOK)) {
    map.on('click', `others-${letter}`, () => select(ride.loops.find((l) => l.letter === letter) ?? null));
    map.on('mouseenter', `others-${letter}`, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', `others-${letter}`, () => (map.getCanvas().style.cursor = ''));
  }
  ready = true;
  drawMap(true);
});
let ready = false;
let markers: Marker[] = [];
const cursor = new Marker({ element: el('div', { class: 'dot' }) });

function drawMap(fit: boolean) {
  if (!ready) return;
  const set = (id: string, features: GeoJSON.Feature[]) =>
    (map.getSource(id) as GeoJSONSource).setData(collection(features));
  set(
    'others',
    offered()
      .filter((l) => l !== loop)
      .map((l) => lines([l.line], { letter: l.letter })),
  );
  set('selected', loop ? [lines([loop.line], { colour: look(loop).colour })] : []);

  const busy: LonLat[][] = [];
  if (loop && show.busy) {
    let from = 0;
    for (const [until, calm] of loop.calm) {
      if (calm === 'busy') busy.push(loop.line.slice(from, until + 1));
      from = until;
    }
  }
  set('busy', busy.length ? [lines(busy)] : []);
  const repeats =
    loop && show.repeats ? loop.metrics.repeats.map((r) => sliceByDistance(loop!.line, r.fromM, r.toM)) : [];
  set('repeats', repeats.length ? [lines(repeats)] : []);

  cursor.remove();
  markers.forEach((m) => m.remove());
  markers = offered().map((l) => {
    const at = clearestSpot(
      l,
      offered().filter((other) => other !== l),
    );
    return new Marker({ element: el('div', { class: 'pin', style: `--loop:${look(l).colour}` }, l.letter!) })
      .setLngLat([...at])
      .addTo(map);
  });
  markers.push(
    new Marker({ element: el('div', { class: 'pin start' }, 'Start') }).setLngLat([...ride.start]).addTo(map),
  );

  if (fit) {
    const bounds = new LngLatBounds();
    for (const l of [...offered(), ...(loop ? [loop] : [])]) for (const p of l.line) bounds.extend([...p]);
    if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 48, duration: 0 });
  }
}

/** Where on this loop its letter is easiest to tell apart: far from the start and every other loop. */
function clearestSpot(l: ReviewLoop, others: ReviewLoop[]): LonLat {
  const every = (line: LonLat[], n: number) => line.filter((_, i) => i % Math.ceil(line.length / n) === 0);
  const avoid = [ride.start, ...others.flatMap((o) => every(o.line, 120))];
  let best: { at: LonLat; gap: number } = { at: l.line[Math.floor(l.line.length / 2)]!, gap: -1 };
  for (const at of every(l.line, 60)) {
    const gap = Math.min(...avoid.map((p) => distanceM(at, p)));
    if (gap > best.gap) best = { at, gap };
  }
  return best.at;
}

// ---------- elevation profile ----------
function profile(l: ReviewLoop): HTMLElement {
  const W = 380, H = 128, left = 40, right = 6, top = 10, bottom = 34; // prettier-ignore
  const along = alongOf(l.line);
  const total = along.at(-1)!;
  const known = l.ele.map((e) => e ?? 0);
  const min = Math.min(...known);
  const max = Math.max(...known);
  // A flat ride should look flat, so never stretch less than 60 m to fill the chart.
  const span = Math.max(60, max - min);
  const step = [20, 50, 100, 200, 500, 1000].find((s) => span / s <= 3.2) ?? 1000;
  // Coastal data often dips a metre or two below zero; that isn't worth an extra gridline.
  const lo = min < 0 && min > -5 ? 0 : Math.floor(min / step) * step;
  const hi = Math.max(lo + step, Math.ceil((min + span) / step) * step);
  const x = (m: number) => left + ((W - left - right) * m) / total;
  const y = (e: number) => top + ((H - top - bottom) * (hi - e)) / (hi - lo);
  const path = l.line.map((_, i) => `${x(along[i]!).toFixed(1)},${y(known[i]!).toFixed(1)}`).join('L');
  const colour = look(l).colour;

  const root = svg('svg', {
    viewBox: `0 0 ${W} ${H}`,
    tabindex: 0,
    role: 'img',
    'aria-label': `Elevation from ${Math.round(min)} to ${Math.round(max)} metres. Use the arrow keys to move along the ride.`,
  });
  for (let e = lo; e <= hi; e += step) {
    root.append(svg('line', { x1: left, x2: W - right, y1: y(e), y2: y(e), stroke: '#e4e8e3' }));
    root.append(
      Object.assign(svg('text', { x: left - 6, y: y(e) + 4, 'text-anchor': 'end' }), {
        textContent: e === hi ? `${e} m` : `${e}`,
      }),
    );
  }
  root.append(
    svg('path', { d: `M${x(0)},${y(lo)}L${path}L${x(total)},${y(lo)}Z`, fill: colour, 'fill-opacity': 0.12 }),
  );
  root.append(
    svg('path', {
      d: `M${path}`,
      fill: 'none',
      stroke: colour,
      'stroke-width': 2,
      'stroke-linejoin': 'round',
    }),
  );
  let from = 0;
  for (const [until, calm] of l.calm) {
    const height = calm === 'busy' ? 9 : 5;
    root.append(
      svg('rect', {
        x: x(along[from]!),
        y: H - bottom + 5 + (9 - height),
        width: Math.max(0.6, x(along[until]!) - x(along[from]!)),
        height,
        fill: CALM[calm].colour,
      }),
    );
    from = until;
  }
  const kmStep = [2, 5, 10, 20].find((s) => total / 1000 / s <= 6) ?? 20;
  for (let k = 0; k * 1000 < total; k += kmStep) {
    root.append(
      Object.assign(svg('text', { x: x(k * 1000), y: H - 6, 'text-anchor': k === 0 ? 'start' : 'middle' }), {
        textContent: k === 0 ? '0 km' : String(k),
      }),
    );
  }
  const hair = svg('line', {
    y1: top,
    y2: H - bottom,
    stroke: '#1c211e',
    'stroke-width': 1,
    visibility: 'hidden',
  });
  root.append(hair);

  const readout = el(
    'p',
    { class: 'readout muted', 'aria-live': 'polite' },
    'Point at the profile to see that spot on the map.',
  );
  let index = 0;
  const move = (i: number) => {
    index = Math.max(0, Math.min(l.line.length - 1, i));
    const calm = l.calm.find(([until]) => index < until)?.[1] ?? 'unknown';
    hair.setAttribute('x1', String(x(along[index]!)));
    hair.setAttribute('x2', String(x(along[index]!)));
    hair.setAttribute('visibility', 'visible');
    readout.textContent = `${km(along[index]!)}  ·  ${Math.round(known[index]!)} m high  ·  ${CALM[calm].label.toLowerCase()}`;
    cursor.setLngLat([...l.line[index]!]).addTo(map);
  };
  root.addEventListener('pointermove', (event) => {
    const box = root.getBoundingClientRect();
    const metres = ((((event as PointerEvent).clientX - box.left) / box.width) * W - left) / (W - left - right) * total; // prettier-ignore
    const found = along.findIndex((m) => m >= metres);
    move(found < 0 ? l.line.length - 1 : found);
  });
  root.addEventListener('keydown', (event) => {
    const key = (event as KeyboardEvent).key;
    if (key !== 'ArrowRight' && key !== 'ArrowLeft') return;
    event.preventDefault();
    move(index + (key === 'ArrowRight' ? 1 : -1) * Math.ceil(l.line.length / 80));
  });
  const legend = el(
    'ul',
    { class: 'legend' },
    ...(Object.keys(CALM) as Calm[])
      .filter((c) => l.metrics.calmM[c] > 0)
      .map((c) => el('li', {}, el('i', { style: `background:${CALM[c].colour}` }), CALM[c].label)),
  );
  return el('div', { class: 'profile' }, root, readout, legend);
}

// ---------- panel ----------
function loopRow(l: ReviewLoop): HTMLElement {
  const m = l.metrics;
  const { colour, dash } = look(l);
  const key = svg(
    'svg',
    { width: 32, height: 8, 'aria-hidden': 'true' },
    svg('line', {
      x1: 1,
      x2: 31,
      y1: 4,
      y2: 4,
      stroke: colour,
      'stroke-width': 4,
      'stroke-dasharray': dash.map((d) => d * 4).join(' '),
    }),
  );
  return el(
    'li',
    {},
    el(
      'button',
      {
        class: 'loop',
        type: 'button',
        'aria-pressed': l === loop ? 'true' : 'false',
        style: `--loop:${colour}`,
        onclick: () => select(l),
      },
      l.letter ? el('span', { class: 'badge' }, l.letter) : key,
      el('span', { class: 'main' }, `${km(m.distanceM)}, ${Math.round(m.ascentM)} m climbing`),
      el('span', { class: 'score', title: 'Score out of 100' }, String(Math.round(l.score))),
      el(
        'span',
        { class: 'sub' },
        l.leftOut.length
          ? l.leftOut.join('; ')
          : `${pct(m.calmM.quiet, m.distanceM)} quiet, ${pct(m.calmM.busy, m.distanceM)} busy, ${pct(m.repeatedM, m.distanceM)} ridden twice`,
      ),
      l.misses.length > 0 && el('span', { class: 'sub miss' }, `Falls short: ${l.misses.join('; ')}`),
    ),
  );
}

function facts(l: ReviewLoop): HTMLElement {
  const m = l.metrics;
  const d = m.distanceM;
  const off = d / ride.target.distanceM - 1;
  const row = (name: string, value: string, note?: string, warn = false) =>
    el(
      'tr',
      {},
      el('th', { scope: 'row' }, name),
      el(
        'td',
        { class: warn ? 'warn' : undefined },
        value,
        note ? el('span', { class: 'note' }, note) : null,
      ),
    );
  const longestLoose = [...m.unpavedStretches].sort((a, b) => b.toM - b.fromM - (a.toM - a.fromM))[0];
  const lost = l.penalties
    .filter((p) => p.points >= 0.5)
    .sort((a, b) => b.points - a.points)
    .map((p) => `${p.label.toLowerCase()} −${Math.round(p.points)}`);
  return el(
    'table',
    {},
    el(
      'tbody',
      {},
      row(
        'Distance',
        km(d),
        `${Math.abs(off) < 0.005 ? 'exactly' : `${pct(Math.abs(off), 1)} ${off > 0 ? 'over' : 'under'}`} the ${km(ride.target.distanceM, 0)} asked for`,
        Math.abs(off) > 0.2,
      ),
      row(
        'Climbing',
        `${Math.round(m.ascentM)} m`,
        m.steepest && m.steepest.percent >= 1
          ? `steepest ${m.steepest.percent.toFixed(0)}% at ${km(m.steepest.atM)}`
          : 'no real climbs',
      ),
      row(
        'Roads (estimated)',
        `${pct(m.calmM.quiet, d)} quiet`,
        `${pct(m.calmM.moderate, d)} some traffic, ${pct(m.calmM.busy, d)} busy${m.calmM.unknown > 0 ? `, ${pct(m.calmM.unknown, d)} can't tell` : ''}`,
      ),
      row(
        'Main roads',
        pct(m.mainRoadM, d),
        m.longestBusyM > 0 ? `longest busy stretch ${km(m.longestBusyM)}` : 'no busy stretches',
        m.mainRoadM / d > trafficLimits(ride.target.quiet).mainShare,
      ),
      row(
        'Same ground twice',
        km(m.repeatedM),
        m.repeats.length
          ? m.repeats
              .map(
                (r) =>
                  `${km(r.toM - r.fromM)} ${r.kind === 'start' ? 'near the start' : r.kind === 'spur' ? `spur at ${km(r.firstToM)}` : `at ${km(r.fromM)}`}`,
              )
              .join(', ')
          : 'none',
        m.repeatedM / d > 0.15,
      ),
      row(
        'Narrow detours',
        m.fingers.length ? km(m.fingers.reduce((sum, f) => sum + f.wasteM, 0)) : 'none',
        m.fingers.length
          ? `goes out and comes back close by at ${m.fingers.map((f) => km(f.fromM)).join(', ')}`
          : undefined,
      ),
      row(
        'Dead ends removed',
        String(l.removedCount),
        l.removedCount ? `${km(l.removedM)} of there-and-back cut out` : undefined,
      ),
      row(
        'Surface',
        `${pct(m.surfaceM.paved, d)} paved`,
        `${pct(m.surfaceM.unpaved, d)} unpaved, ${pct(m.surfaceM.unknown, d)} not recorded${longestLoose ? `; longest unpaved stretch ${km(longestLoose.toM - longestLoose.fromM)} at ${km(longestLoose.fromM)}` : ''}`,
        ride.target.bike === 'road' && m.likelyUnpavedM / d > 0.05,
      ),
      row('Turns', `${m.turnsPerKm.toFixed(1)} per km`, undefined),
      row(
        'Walking',
        m.walkM > 20 ? `${Math.round(m.walkM)} m` : 'none on the ride',
        m.walkNearStartM > 20 ? `plus ${Math.round(m.walkNearStartM)} m near the start` : undefined,
        m.walkM > 600,
      ),
      row('Score', `${Math.round(l.score)} of 100`, lost.length ? lost.join(', ') : 'nothing lost'),
      row('How it was made', l.recipe),
    ),
  );
}

function heading(kept: ReviewLoop[]): string {
  if (kept.length === 0) return 'No loop was good enough to offer';
  if (kept.some((l) => l.misses.length))
    return `Nothing fully met this request. Closest ${kept.length === 1 ? 'match' : 'matches'}:`;
  return kept.length === 1 ? 'One loop offered' : `${kept.length} loops offered`;
}

function select(l: ReviewLoop | null) {
  loop = l;
  render();
  drawMap(false);
}

function report(): string {
  const out: string[] = [];
  for (const e of data.engines)
    for (const r of e.rides)
      for (const l of r.loops) {
        const n = notes[`${e.id}/${r.id}/${l.letter ?? l.recipe}`];
        if (n?.verdict || n?.note)
          out.push(
            `${r.place}, ${l.letter ?? l.recipe} (${e.name}): ${n.verdict ?? 'no verdict'}${n.note ? `. ${n.note}` : ''}`,
          );
      }
  return out.length ? out.join('\n') : 'No verdicts yet.';
}

function render() {
  const panel = document.getElementById('panel')!;
  const top = panel.scrollTop;
  const kept = offered();
  const rest = ride.loops.filter((l) => !l.letter);
  const judged = (r: ReviewRide) => r.loops.filter((l) => l.letter && notes[noteKey(r, l)]?.verdict).length;
  const mine = loop ? notes[noteKey(ride, loop)] : undefined;
  const output = el('textarea', { rows: 5, readonly: true, hidden: true, 'aria-label': 'Your verdicts' });

  const parts: Child[] = [
    el('h1', {}, 'Would you ride these?'),
    el(
      'p',
      { class: 'muted' },
      `Real loops from ${engine.name}, made ${data.made}. Pick a place, look at each loop, and give a verdict.`,
    ),
    data.engines.length > 1 &&
      el(
        'div',
        { class: 'tabs', role: 'group', 'aria-label': 'Routing engine' },
        ...data.engines.map((e) =>
          el(
            'button',
            {
              type: 'button',
              'aria-pressed': e === engine ? 'true' : 'false',
              onclick: () => {
                engine = e;
                open(e.rides.find((r) => r.id === ride.id) ?? e.rides[0]!);
              },
            },
            e.name,
          ),
        ),
      ),
    el(
      'div',
      { class: 'tabs', role: 'group', 'aria-label': 'Place' },
      ...engine.rides.map((r) =>
        el(
          'button',
          { type: 'button', 'aria-pressed': r === ride ? 'true' : 'false', onclick: () => open(r) },
          r.place.split(',')[0]!,
          el('span', { class: 'done' }, `${judged(r)}/${r.loops.filter((l) => l.letter).length}`),
        ),
      ),
    ),
    el('p', {}, el('strong', {}, ride.request)),
    el('p', { class: 'muted small' }, `${ride.place}. Tests: ${ride.tests}.`),
    el('h2', {}, heading(kept)),
    el('ul', { class: 'loops' }, ...kept.map(loopRow)),
    loop && el('h2', {}, loop.letter ? `Loop ${loop.letter}` : 'Left-out loop'),
    loop && profile(loop),
    loop &&
      el(
        'div',
        { class: 'checks small' },
        ...(
          [
            ['busy', 'Busy roads on map', '#1c0b0a'],
            ['repeats', 'Ground covered twice', '#f2b705'],
          ] as const
        ).map(([id, label, colour]) =>
          el(
            'label',
            {},
            el('input', {
              type: 'checkbox',
              checked: show[id],
              onchange: (e: Event) => {
                show[id] = (e.target as HTMLInputElement).checked;
                drawMap(false);
              },
            }),
            el('i', { style: `background:${colour}` }),
            label,
          ),
        ),
      ),
    loop && facts(loop),
    loop?.letter && el('h2', {}, `Your verdict on ${loop.letter}`),
    loop?.letter &&
      el(
        'div',
        { class: 'verdict', role: 'group', 'aria-label': 'Verdict' },
        ...VERDICTS.map((v) =>
          el(
            'button',
            {
              type: 'button',
              'aria-pressed': mine?.verdict === v ? 'true' : 'false',
              onclick: () => {
                saveNote({ verdict: v });
                render();
              },
            },
            v,
          ),
        ),
      ),
    loop?.letter &&
      Object.assign(
        el('textarea', {
          rows: 2,
          placeholder: 'What’s good or bad about it? (optional)',
          'aria-label': 'Notes',
          oninput: (e: Event) => saveNote({ note: (e.target as HTMLTextAreaElement).value }),
        }),
        { value: mine?.note ?? '' },
      ),
    rest.length > 0 && el('h2', {}, `${rest.length} left out, and why`),
    rest.length > 0 && el('ul', { class: 'loops' }, ...rest.map(loopRow)),
    el(
      'p',
      { class: 'muted small', style: 'margin-top:12px' },
      `${ride.calls} routing calls${ride.failed ? `, ${ride.failed} came back empty` : ''}. The app will allow 6 per request.`,
    ),
    el('h2', {}, 'When you’re done'),
    el(
      'p',
      { class: 'small muted' },
      'Copy your verdicts and paste them into the chat. They’re saved in this browser.',
    ),
    el(
      'button',
      {
        class: 'copy',
        type: 'button',
        onclick: async () => {
          output.hidden = false;
          output.value = report();
          output.select();
          await navigator.clipboard?.writeText(output.value).catch(() => undefined);
        },
      },
      'Copy my verdicts',
    ),
    output,
  ];
  panel.replaceChildren(...parts.filter((part): part is Node | string => Boolean(part)));
  panel.scrollTop = top;
}

function open(r: ReviewRide) {
  ride = r;
  loop = r.loops[0] ?? null;
  render();
  document.getElementById('panel')!.scrollTop = 0;
  drawMap(true);
}
render();
