'use client';

import type { AddLayerObject, GeoJSONSource, Map as MapLibre, Marker, ScaleControl } from 'maplibre-gl';
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from 'react';
import type { Ref } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Units } from '../format';
import type { LonLat } from '../geo/geometry';
import { LETTERS } from '../plan/result';
import type { Letter, PlannedLoop } from '../plan/result';
import { KIND_WORDS } from '../plan/words';
import { farthestPoint, measure, positionAt, stretchesOf } from './along';
import { ICONS } from './icons';
import { COLOURS } from './jersey';
import styles from './map.module.css';
import type { Pick } from './picked';

const STYLE = 'https://tiles.openfreemap.org/styles/positron';
const CREDITS_OPEN_MS = 7_000;
const INK = '#10182f';
const GREY = '#5a6480';
/** Further out than this, the middle of the map could be anywhere, so it isn't used as a start. */
const MIN_ZOOM_FOR_START = 9;

export interface MapHandle {
  /** Middle of the visible map, or null when it is zoomed out too far to mean a place. */
  centre: () => LonLat | null;
}

export function RouteMap(props: {
  ref: Ref<MapHandle>;
  loops: PlannedLoop[];
  start: LonLat;
  /** The loop as it was before the last change. */
  before: LonLat[] | null;
  selected: Letter | null;
  onSelect: (letter: Letter) => void;
  /** A stop, or a spot on the selected loop, was clicked. Null for anywhere else. */
  onPick: (pick: Pick | null) => void;
  /** Distance along the selected loop being pointed at, shared with the profile. */
  hoverM: number | null;
  onHover: (m: number | null) => void;
  units: Units;
  /** Pixels at the bottom covered by the sheet on a phone. */
  coveredPx: () => number;
}) {
  const { ref, loops, start, before, selected, hoverM, units } = props;
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibre | null>(null);
  const [failed, setFailed] = useState(false);
  const scale = useRef<ScaleControl>(null);
  const markers = useRef<{ letters: Partial<Record<Letter, Marker>>; start?: Marker; hover?: Marker }>({
    letters: {},
  });

  const select = useEffectEvent(props.onSelect);
  const pick = useEffectEvent(props.onPick);
  const hover = useEffectEvent(props.onHover);
  const covered = useEffectEvent(props.coveredPx);
  const now = useEffectEvent(() => selected);
  const pointed = useEffectEvent((at: LonLat) => {
    const loop = loops.find((l) => l.letter === selected);
    return loop ? nearestAlong(loop.line, at) : null;
  });
  /** Clicking another loop selects it. Clicking the selected one asks about that spot. */
  const click = useEffectEvent((letters: Letter[], at: LonLat) => {
    const atM = pointed(at);
    if (selected && letters.includes(selected) && atM !== null) props.onPick({ kind: 'road', atM });
    else if (letters[0]) props.onSelect(letters[0]);
    else props.onPick(null);
  });

  useImperativeHandle(
    ref,
    () => ({
      centre: () => {
        if (!map || map.getZoom() < MIN_ZOOM_FOR_START) return null;
        const { clientWidth: w, clientHeight: h } = map.getContainer();
        const { lng, lat } = map.unproject([w / 2, (h - props.coveredPx()) / 2]);
        return [Number(lng.toFixed(5)), Number(lat.toFixed(5))];
      },
    }),
    [map, props],
  );

  useEffect(() => {
    let made: MapLibre | undefined;
    let gone = false;
    void (async () => {
      try {
        const gl = await import('maplibre-gl');
        if (gone || !box.current) return;
        gl.setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href);
        made = new gl.Map({
          container: box.current,
          style: STYLE,
          center: [start[0], start[1]],
          zoom: 10,
          attributionControl: false,
          // One finger must still scroll the page and drag the sheet.
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
        });
        made.touchZoomRotate.disableRotation();
        made.addControl(
          new gl.AttributionControl({ customAttribution: '© openrouteservice by HeiGIT' }),
          'bottom-right',
        );
        // On a small map the credits start open and then fold into their "i" button, which
        // OpenStreetMap allows after five seconds. They also stay readable below the results.
        const mapBox = box.current;
        setTimeout(() => {
          mapBox.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show');
        }, CREDITS_OPEN_MS);
        made.addControl(new gl.NavigationControl({ showCompass: false }), 'top-right');
        scale.current = new gl.ScaleControl({ maxWidth: 90 });
        made.addControl(scale.current, 'bottom-left');
        const ready = made;
        // Not `load`, which waits for every tile. On a slow phone the loops would come seconds later.
        ready.once('style.load', () => {
          if (gone) return;
          addLayers(ready);
          ready.on('click', (e) => {
            const under = ready.queryRenderedFeatures(e.point, { layers: LETTERS.map((l) => `${l}-hit`) });
            const letters = LETTERS.filter((l) => under.some((f) => f.layer.id === `${l}-hit`));
            click(letters, [e.lngLat.lng, e.lngLat.lat]);
          });
          for (const letter of LETTERS) {
            ready.on('mousemove', `${letter}-hit`, (e) => {
              ready.getCanvas().style.cursor = 'pointer';
              hover(pointed([e.lngLat.lng, e.lngLat.lat]));
            });
            ready.on('mouseleave', `${letter}-hit`, () => {
              ready.getCanvas().style.cursor = '';
              hover(null);
            });
          }
          setMap(ready);
        });
        // Single missing tiles are normal. Without the style there is no map at all.
        ready.on('error', () => {
          if (!ready.isStyleLoaded() && !ready.getStyle()?.layers?.length) setFailed(true);
        });
      } catch {
        if (!gone) setFailed(true);
      }
    })();
    return () => {
      gone = true;
      made?.remove();
    };
    // The map is made once. Later changes go through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New loops: draw them, label them and bring them all into view.
  useEffect(() => {
    if (!map) return;
    for (const letter of LETTERS) {
      const loop = loops.find((l) => l.letter === letter);
      map.getSource<GeoJSONSource>(`${letter}-line`)?.setData(lines(loop ? [loop.line] : []));
      map.getSource<GeoJSONSource>(`${letter}-busy`)?.setData(lines(loop ? busyParts(loop) : []));
    }
    const current = markers.current;
    let gone = false;
    void import('maplibre-gl').then(({ Marker, LngLatBounds }) => {
      if (gone) return;
      current.start = new Marker({ element: pin(styles.start!, 'Start'), anchor: 'top', offset: [0, 11] })
        .setLngLat([...start])
        .addTo(map);
      for (const loop of loops) {
        const element = pin(styles.label!, loop.letter);
        element.style.setProperty('--jersey', COLOURS[loop.letter]);
        element.toggleAttribute('data-on', loop.letter === now());
        element.addEventListener('click', (e) => {
          e.stopPropagation();
          select(loop.letter);
        });
        const at = farthestPoint(loop.line);
        current.letters[loop.letter] = new Marker({ element }).setLngLat([...at]).addTo(map);
      }
      const bounds = new LngLatBounds([...start], [...start]);
      for (const loop of loops) for (const p of loop.line) bounds.extend([...p]);
      if (loops.length === 0) map.easeTo({ center: [...start], zoom: 11 });
      else {
        const edge = Math.min(56, map.getContainer().clientWidth / 10);
        // On a phone the credits need a line of their own above the sheet.
        const hidden = covered();
        map.fitBounds(bounds, {
          padding: { top: edge, left: edge, right: edge, bottom: edge + hidden + (hidden ? 32 : 0) },
          duration: 700,
        });
      }
    });
    return () => {
      gone = true;
      current.start?.remove();
      for (const marker of Object.values(current.letters)) marker.remove();
      current.letters = {};
    };
  }, [map, loops, start]);

  useEffect(() => {
    map?.getSource<GeoJSONSource>('before')?.setData(lines(before ? [before] : []));
  }, [map, before]);

  // Stops are shown for the selected loop only, or three loops' worth would hide the map.
  useEffect(() => {
    const loop = loops.find((l) => l.letter === selected);
    if (!map || !loop?.stops.length) return;
    let gone = false;
    const made: Marker[] = [];
    void import('maplibre-gl').then(({ Marker }) => {
      if (gone) return;
      for (const stop of loop.stops) {
        const element = pin(styles.stop!, '');
        element.toggleAttribute('data-asked', stop.asked);
        element.title = stop.name ?? KIND_WORDS[stop.kind];
        element.innerHTML = `<svg width="20" height="20" viewBox="0 0 20 20"><path d="${ICONS[stop.kind]}"/></svg>`;
        element.addEventListener('click', (e) => {
          e.stopPropagation();
          pick({ kind: 'stop', id: stop.id });
        });
        made.push(new Marker({ element }).setLngLat([...stop.at]).addTo(map));
      }
    });
    return () => {
      gone = true;
      for (const marker of made) marker.remove();
    };
  }, [map, loops, selected]);

  useEffect(() => {
    if (map) scale.current?.setUnit(units === 'mi' ? 'imperial' : 'metric');
  }, [map, units]);

  // The selected loop is drawn last, thicker and at full strength.
  useEffect(() => {
    if (!map) return;
    for (const letter of LETTERS) {
      const on = letter === selected;
      map.setPaintProperty(`${letter}-casing`, 'line-width', on ? 9 : 6);
      map.setPaintProperty(`${letter}-line`, 'line-width', on ? 6 : 4);
      map.setPaintProperty(`${letter}-line`, 'line-opacity', on || !selected ? 1 : 0.6);
      map.setLayoutProperty(`${letter}-busy`, 'visibility', on ? 'visible' : 'none');
      if (letter !== 'A') map.setPaintProperty(`${letter}-pattern`, 'line-width', patternWidth(letter, on));
      markers.current.letters[letter]?.getElement().toggleAttribute('data-on', on);
    }
    if (selected)
      for (const part of ['casing', 'busy', 'line', 'pattern', 'hit'])
        if (map.getLayer(`${selected}-${part}`)) map.moveLayer(`${selected}-${part}`, firstName(map));
  }, [map, selected, loops]);

  useEffect(() => {
    if (!map) return;
    const loop = loops.find((l) => l.letter === selected);
    if (hoverM === null || !loop) {
      markers.current.hover?.remove();
      delete markers.current.hover;
      return;
    }
    const at = positionAt(loop.line, measure(loop.line), hoverM);
    if (markers.current.hover) {
      markers.current.hover.setLngLat([...at]);
      return;
    }
    let gone = false;
    void import('maplibre-gl').then(({ Marker }) => {
      if (gone || markers.current.hover) return;
      const element = pin(styles.here!, '');
      markers.current.hover = new Marker({ element }).setLngLat([...at]).addTo(map);
    });
    return () => {
      gone = true;
    };
  }, [map, hoverM, loops, selected]);

  return (
    <div className={styles.wrap}>
      <div
        ref={box}
        className={styles.map}
        role="region"
        aria-label="Map of the loops. The same information is in the comparison and the climb profile."
      />
      {failed && (
        <p className={styles.failed} role="status">
          The map couldn’t load. The comparison and the climb profile still work.
        </p>
      )}
    </div>
  );
}

/** Everything is drawn below the map's own labels, so place names stay readable. */
const firstName = (map: MapLibre): string | undefined =>
  map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;

const patternWidth = (letter: Letter, on: boolean): number =>
  letter === 'B' ? (on ? 6 : 4) : on ? 2.6 : 1.8;

/** Each loop is a stack of lines: a pale edge, dark edges where it is busy, the colour, its pattern. */
function addLayers(map: MapLibre): void {
  const names = firstName(map);
  const add = (layer: AddLayerObject) => map.addLayer(layer, names);
  const empty = lines([]);
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  map.addSource('before', { type: 'geojson', data: empty });
  add({ id: 'before', type: 'line', source: 'before', layout: { 'line-join': 'round' }, paint: { 'line-color': GREY, 'line-width': 3, 'line-dasharray': [1.7, 1.3] } }); // prettier-ignore
  for (const letter of LETTERS) {
    const [line, busy] = [`${letter}-line`, `${letter}-busy`];
    map.addSource(line, { type: 'geojson', data: empty });
    map.addSource(busy, { type: 'geojson', data: empty });
    add({ id: `${letter}-casing`, type: 'line', source: line, layout: round, paint: { 'line-color': '#fff', 'line-width': 6 } }); // prettier-ignore
    add({ id: busy, type: 'line', source: busy, layout: { 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': INK, 'line-width': 12 } }); // prettier-ignore
    add({ id: line, type: 'line', source: line, layout: round, paint: { 'line-color': COLOURS[letter], 'line-width': 4 } }); // prettier-ignore
    if (letter !== 'A') {
      add({
        id: `${letter}-pattern`,
        type: 'line',
        source: line,
        layout: letter === 'C' ? round : { 'line-join': 'round' },
        paint: {
          'line-color': '#fff',
          'line-width': patternWidth(letter, false),
          // Lengths are multiples of the line's width.
          'line-dasharray': letter === 'B' ? [0.4, 1.8] : [0, 3.4],
        },
      });
    }
    // Wide and invisible, so a thin line is easy to click.
    add({ id: `${letter}-hit`, type: 'line', source: line, paint: { 'line-width': 22, 'line-opacity': 0 } }); // prettier-ignore
  }
}

function lines(parts: LonLat[][]): GeoJSON.Feature<GeoJSON.MultiLineString> {
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'MultiLineString', coordinates: parts.map((part) => part.map((p) => [...p])) },
  };
}

const busyParts = (loop: PlannedLoop): LonLat[][] =>
  stretchesOf(loop.calm, measure(loop.line), 'busy').map(({ from, to }) => loop.line.slice(from, to + 1));

/** The profile and the comparison say the same in words, so screen readers can skip these. */
function pin(className: string, text: string): HTMLElement {
  const element = document.createElement('div');
  element.className = className;
  element.textContent = text;
  element.setAttribute('aria-hidden', 'true');
  return element;
}

/** How far along the line its closest point is. Where a loop meets itself, the earlier pass wins. */
function nearestAlong(line: LonLat[], [lon, lat]: LonLat): number {
  const squash = Math.cos((lat * Math.PI) / 180);
  let best = 0;
  let least = Infinity;
  line.forEach((p, i) => {
    const d = ((p[0] - lon) * squash) ** 2 + (p[1] - lat) ** 2;
    if (d < least) [best, least] = [i, d];
  });
  return measure(line)[best]!;
}
