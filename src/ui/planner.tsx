'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent, RefObject } from 'react';
import { EXAMPLES } from '../examples/list';
import type { ExampleId, SavedExample } from '../examples/list';
import type { Units } from '../format';
import type { Letter } from '../plan/result';
import { HowPlanned } from './how';
import { RouteMap } from './map';
import type { MapHandle } from './map';
import { PHONE, useMedia } from './media';
import { ChoosePlace, ProblemNotice, Progress } from './notices';
import styles from './planner.module.css';
import { Profile } from './profile';
import { RequestForm } from './request';
import { Results } from './results';
import { usePlanner } from './use-planner';

type Snap = 'low' | 'half' | 'full';
const SNAPS: Record<Snap, number> = { low: 0.2, half: 0.56, full: 0.94 };

export function Planner({
  first,
  maxChars,
}: {
  first: { id: ExampleId; saved: SavedExample };
  maxChars: number;
}) {
  const planner = usePlanner(first);
  const { shown, planning, problem, choice } = planner;
  /** The loops on the map belong to an earlier request. */
  const waiting = planning !== null || choice !== null;
  const [text, setText] = useState('');
  const [units, setUnits] = useState<Units>('km');
  const [hoverM, setHoverM] = useState<number | null>(null);
  const phone = useMedia(PHONE);
  const map = useRef<MapHandle>(null);
  const results = useRef<HTMLDivElement>(null);

  // A new ride starts with its first loop selected and its own speed. Both belong to that ride only.
  const ride = shown?.ride ?? null;
  const [choices, setChoices] = useState<{ ride: typeof ride; selected?: Letter; speedKmh?: number }>({
    ride,
  });
  const mine = choices.ride === ride ? choices : { ride };
  const selected = ride ? (mine.selected ?? ride.loops[0]?.letter ?? null) : null;
  const speedKmh = mine.speedKmh ?? ride?.speedKmh ?? 16;
  const loop = ride?.loops.find((l) => l.letter === selected);

  const select = useCallback(
    (letter: Letter) => {
      setHoverM(null);
      setChoices((c) => ({ ...(c.ride === ride ? c : {}), ride, selected: letter }));
    },
    [ride],
  );

  const { snap, setSnap, coveredPx, panel, handle } = useSheet();
  const { scroller, follow, release } = useFollow(results);
  const toResults = () => {
    setSnap('half');
    if (phone) follow();
  };

  const plan = () => {
    setHoverM(null);
    planner.plan(text.trim(), map.current?.centre() ?? null);
    toResults();
  };

  const loops = useMemo(() => ride?.loops ?? [], [ride]);
  const profile = loop && <Profile key={loop.letter} {...{ loop, units, hoverM }} onHover={setHoverM} />;

  return (
    <main className={styles.app}>
      <section ref={panel} className={styles.panel} data-snap={snap} aria-label="Plan a ride">
        <button type="button" className={styles.handle} {...handle}>
          <span className="visually-hidden">
            {snap === 'full' ? 'Show more of the map' : 'Show more of the details'}
          </span>
        </button>
        <div
          ref={scroller}
          className={styles.scroll}
          onPointerDown={release}
          onWheel={release}
          onKeyDown={release}
        >
          <header className={styles.header}>
            <h1>Lanewise</h1>
            <fieldset className={styles.units}>
              <legend className="visually-hidden">Units</legend>
              {(['km', 'mi'] as const).map((u) => (
                <label key={u}>
                  <input type="radio" name="units" checked={units === u} onChange={() => setUnits(u)} />
                  <span>{u}</span>
                </label>
              ))}
            </fieldset>
          </header>
          <RequestForm
            text={text}
            onText={setText}
            maxChars={maxChars}
            busy={planning !== null}
            example={waiting ? null : (shown?.example ?? null)}
            onPlan={plan}
            onStop={planner.dismiss}
            onExample={(id) => {
              setHoverM(null);
              setText(EXAMPLES.find((e) => e.id === id)!.request);
              planner.openExample(id);
              toResults();
            }}
            onFocus={() => setSnap('full')}
          />

          <div ref={results} className={styles.results}>
            {problem && <ProblemNotice problem={problem} onDismiss={planner.dismiss} />}
            {choice && (
              <ChoosePlace
                question={choice.question}
                onDismiss={planner.dismiss}
                onChoose={(place) => {
                  const { plan: read, readBy } = choice.question;
                  planner.carryOn({ request: choice.request, plan: read, readBy, place, speedKmh: null });
                }}
              />
            )}
            {planning && <Progress planning={planning} units={units} />}
            {shown && !planning && !choice && (
              <>
                <Results
                  {...{ shown, units, speedKmh, selected }}
                  onSelect={select}
                  onSpeed={(kmh) =>
                    setChoices((c) => ({ ...(c.ride === ride ? c : {}), ride, speedKmh: kmh }))
                  }
                  onReplan={() => {
                    const { request, plan: read, readBy, place } = shown.ride;
                    planner.carryOn({ request, plan: read, readBy, place, speedKmh });
                    toResults();
                  }}
                >
                  {phone && profile}
                </Results>
                <HowPlanned shown={shown} units={units} />
              </>
            )}
          </div>
          <footer className={styles.footer}>
            Routes by <a href="https://openrouteservice.org/">openrouteservice</a> (HeiGIT), licensed{' '}
            <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. Map data ©{' '}
            <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>.
          </footer>
        </div>
      </section>

      <div className={styles.stage} data-dim={waiting || undefined}>
        <div className={styles.map}>
          <RouteMap
            ref={map}
            loops={loops}
            start={ride?.place.at ?? first.saved.ride.place.at}
            {...{ selected, hoverM, units }}
            onSelect={select}
            onHover={setHoverM}
            coveredPx={coveredPx}
          />
        </div>
        {!phone && profile && <div className={styles.dock}>{profile}</div>}
      </div>
    </main>
  );
}

/**
 * Keeps the results at the top of the sheet while it changes height, because a taller sheet can't
 * scroll as far. Stops as soon as the visitor touches the sheet's contents.
 */
function useFollow(results: RefObject<HTMLElement | null>) {
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(false);

  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (following.current) results.current?.scrollIntoView({ block: 'start' });
    });
    observer.observe(scroller.current!);
    return () => observer.disconnect();
  }, [results]);

  const follow = useCallback(() => {
    following.current = true;
    requestAnimationFrame(() => results.current?.scrollIntoView({ block: 'start' }));
  }, [results]);
  const release = useCallback(() => {
    following.current = false;
  }, []);
  return { scroller, follow, release };
}

/** On a phone the panel is a sheet with three heights. Drag its handle, or press it. */
function useSheet() {
  const panel = useRef<HTMLElement>(null);
  const [snap, setSnap] = useState<Snap>('half');
  const drag = useRef<{ fromY: number; height: number; moved: boolean } | null>(null);

  useEffect(() => {
    document.documentElement.style.setProperty('--sheet', `${SNAPS[snap] * 100}dvh`);
  }, [snap]);

  const coveredPx = useCallback(() => {
    if (!window.matchMedia(PHONE).matches) return 0;
    return Math.min(panel.current?.offsetHeight ?? 0, window.innerHeight * SNAPS.half);
  }, []);

  const end = (e: PointerEvent) => {
    const from = drag.current;
    drag.current = null;
    if (!from?.moved || !panel.current) return;
    const share = (from.height + from.fromY - e.clientY) / window.innerHeight;
    panel.current.style.removeProperty('height');
    panel.current.removeAttribute('data-dragging');
    const nearest = (Object.keys(SNAPS) as Snap[]).sort(
      (a, b) => Math.abs(SNAPS[a] - share) - Math.abs(SNAPS[b] - share),
    )[0]!;
    setSnap(nearest);
  };

  return {
    snap,
    setSnap,
    coveredPx,
    panel,
    handle: {
      onPointerDown: (e: PointerEvent) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { fromY: e.clientY, height: panel.current!.offsetHeight, moved: false };
      },
      onPointerMove: (e: PointerEvent) => {
        const from = drag.current;
        if (!from || (!from.moved && Math.abs(e.clientY - from.fromY) < 6)) return;
        from.moved = true;
        panel.current!.setAttribute('data-dragging', '');
        panel.current!.style.height = `${from.height + from.fromY - e.clientY}px`;
      },
      onPointerUp: (e: PointerEvent) => {
        // A drag also ends in a click, which would move the sheet again.
        if (drag.current?.moved)
          e.currentTarget.addEventListener('click', (c) => c.stopPropagation(), {
            capture: true,
            once: true,
          });
        end(e);
      },
      onPointerCancel: end,
      onClick: () => setSnap((s) => (s === 'full' ? 'low' : s === 'half' ? 'full' : 'half')),
    },
  };
}
