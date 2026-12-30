'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent, RefObject } from 'react';
import { EXAMPLES } from '../examples/list';
import type { ExampleId, SavedExample } from '../examples/list';
import { formatDistance } from '../format';
import type { Units } from '../format';
import { gpxName } from '../gpx';
import { NO_CHANGE } from '../plan/from';
import { DEFAULT_SPEED_KMH } from '../plan/length';
import type { Letter } from '../plan/result';
import type { RideChange } from '../plan/change';
import { keepCurrent, readCurrent } from '../saved/current';
import { toSavedRide } from '../saved/types';
import { ChangeBar } from './change';
import { downloadGpx } from './download';
import { HowPlanned } from './how';
import { RouteMap } from './map';
import type { MapHandle } from './map';
import { PHONE, SHORT, useMedia } from './media';
import { ChoosePlace, ChooseRoad, ProblemNotice, Progress } from './notices';
import { Picked } from './picked';
import type { Pick, Section } from './picked';
import styles from './planner.module.css';
import { Profile } from './profile';
import { RequestForm } from './request';
import { Results } from './results';
import resultStyles from './results.module.css';
import { SavedList, useSaved } from './saved';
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
  /** The loops on the map belong to an earlier request. While one is being changed, they still matter. */
  const waiting = (planning !== null && !planning.changing) || (choice !== null && !choice.changing);
  const [text, setText] = useState('');
  const [units, setUnits] = useState<Units>('km');
  const [hoverM, setHoverM] = useState<number | null>(null);
  const phone = useMedia(PHONE);
  /** Where the map has no height to spare, the climb profile goes with the results. */
  const inPanel = useMedia(SHORT) || phone;
  const map = useRef<MapHandle>(null);
  const results = useRef<HTMLDivElement>(null);

  const saved = useSaved();
  const [listOpen, setListOpen] = useState(false);

  // A new ride starts with its first loop selected and its own speed. Both belong to that ride only.
  const ride = shown?.ride ?? null;
  const key = shown?.key ?? -1;
  const [choices, setChoices] = useState<{ key: number; selected?: Letter; speedKmh?: number; pick?: Pick; savedAs?: Partial<Record<Letter, string>> }>({ key }); // prettier-ignore
  const mine = choices.key === key ? choices : { key };
  const selected = mine.selected ?? shown?.selected ?? ride?.loops[0]?.letter ?? null;
  const speedKmh = mine.speedKmh ?? ride?.speedKmh ?? 16;
  const loop = ride?.loops.find((l) => l.letter === selected);
  const choose = useCallback(
    (more: Partial<typeof choices>) => setChoices((c) => ({ ...(c.key === key ? c : {}), ...more, key })),
    [key],
  );

  const { restore } = planner;
  useEffect(() => {
    const kept = readCurrent();
    if (kept) restore(kept);
  }, [restore]);
  useEffect(() => {
    // The first thing on screen is always an example, which says nothing about what was here before.
    if (!shown || shown.key === 0) return;
    const { trail, explanation, saved: opened } = shown;
    keepCurrent(shown.example ? null : { ride: shown.ride, explanation, trail, selected, saved: opened });
  }, [shown, selected]);

  const select = useCallback(
    (letter: Letter) => {
      setHoverM(null);
      setChoices((c) => {
        const { pick: _closed, ...rest } = c.key === key ? c : { key };
        return { ...rest, key, selected: letter };
      });
    },
    [key],
  );

  const { snap, setSnap, coveredPx, panel, handle } = useSheet();
  const { scroller, follow, release } = useFollow(results);
  const resultsInView = useReached(results, panel, listOpen);
  const toResults = () => {
    setSnap('half');
    if (phone) follow();
  };

  const plan = () => {
    setHoverM(null);
    planner.plan(text.trim(), map.current?.centre() ?? null);
    toResults();
  };

  const change = (message: string, ready: RideChange | null, section?: Section) => {
    if (!ride || !loop) return;
    setHoverM(null);
    choose({ pick: undefined });
    // Their own speed is kept. Otherwise the usual one is used, which depends on the bike.
    const own = speedKmh === DEFAULT_SPEED_KMH[ride.plan.bike] ? null : speedKmh;
    planner.change({ message, loop, change: ready, speedKmh: own, ...(section && { section }) });
    toResults();
  };
  const avoid = (name: string, section?: Section) =>
    change(`Avoid ${name}`, { ...NO_CHANGE, avoid: [name.slice(0, 120)] }, section);

  const savedAs = loop && (shown?.saved?.id ?? mine.savedAs?.[loop.letter]);
  const isSaved = saved.rides.some((r) => r.id === savedAs);
  const save = async () => {
    if (!shown || !loop) return;
    const id = crypto.randomUUID();
    const note = shown.explanation?.notes[loop.letter] ?? null;
    const details = { id, now: new Date(), name: gpxName(shown.ride, loop), trail: shown.trail, note };
    if (await saved.save(toSavedRide(shown.ride, loop.letter, details)))
      choose({ savedAs: { ...mine.savedAs, [loop.letter]: id } });
  };

  const loops = useMemo(() => ride?.loops ?? [], [ride]);
  const pickedM = mine.pick?.kind === 'road' ? mine.pick.atM : null;
  const markM = hoverM ?? pickedM;
  const profile = loop && (
    <Profile key={loop.letter} {...{ loop, units }} hoverM={markM} onHover={setHoverM} />
  );
  const ready = !planning && !choice && !listOpen;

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
            <button
              type="button"
              className={styles.savedButton}
              aria-expanded={listOpen}
              onClick={() => {
                setListOpen(!listOpen);
                setSnap('half');
              }}
            >
              Saved{saved.rides.length > 0 && ` (${saved.rides.length})`}
            </button>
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
          {listOpen ? (
            <SavedList
              {...{ saved, units }}
              onClose={() => setListOpen(false)}
              onOpen={(from) => {
                setListOpen(false);
                setHoverM(null);
                setText(from.trail[0] ?? '');
                planner.open(from);
                toResults();
              }}
            />
          ) : (
            <>
              <RequestForm
                text={text}
                onText={setText}
                maxChars={maxChars}
                busy={planning !== null && !planning.changing}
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
                {choice?.question.type === 'choose-place' && (
                  <ChoosePlace
                    question={choice.question}
                    onDismiss={planner.dismiss}
                    onChoose={(place) => {
                      if (choice.question.type !== 'choose-place') return;
                      const { plan: read, readBy } = choice.question;
                      planner.carryOn({ request: choice.request, plan: read, readBy, place, speedKmh: null });
                    }}
                  />
                )}
                {choice?.question.type === 'choose-road' && (
                  <ChooseRoad
                    question={choice.question}
                    units={units}
                    onDismiss={planner.dismiss}
                    onChoose={(name) => {
                      if (choice.question.type !== 'choose-road') return;
                      const { change: read } = choice.question;
                      change(choice.request, {
                        ...read,
                        avoid: [...read.avoid.slice(0, 2), name.slice(0, 120)],
                      });
                    }}
                  />
                )}
                {planning && <Progress planning={planning} units={units} onStop={planner.dismiss} />}
                {shown && !planning && !choice && (
                  <>
                    <Results
                      {...{ shown, units, speedKmh, selected }}
                      onSelect={select}
                      onSpeed={(kmh) => choose({ speedKmh: kmh })}
                      onReplan={() => {
                        const { request, plan: read, readBy, place, change: made } = shown.ride;
                        // A changed ride keeps its shape and the roads it avoids.
                        if (made) change('Same time at my speed', { ...NO_CHANGE, length: read.length });
                        else planner.carryOn({ request, plan: read, readBy, place, speedKmh });
                        toResults();
                      }}
                      onUndo={() => {
                        setHoverM(null);
                        planner.undo();
                      }}
                      onAvoid={avoid}
                      actions={
                        loop && (
                          <div className={resultStyles.actions}>
                            <button
                              type="button"
                              className={resultStyles.download}
                              onClick={() => downloadGpx(shown.ride, loop)}
                            >
                              Download GPX
                            </button>
                            <button type="button" disabled={isSaved} onClick={() => void save()}>
                              {isSaved ? 'Saved' : 'Save'}
                            </button>
                            {saved.problem && <p role="alert">{saved.problem}</p>}
                          </div>
                        )
                      }
                    >
                      {inPanel && profile}
                    </Results>
                    <HowPlanned shown={shown} units={units} />
                  </>
                )}
              </div>
            </>
          )}
          <footer className={styles.footer}>
            Routes by <a href="https://openrouteservice.org/">openrouteservice</a> (HeiGIT), licensed{' '}
            <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. Map data ©{' '}
            <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>. Place texts from{' '}
            <a href="https://www.wikidata.org/">Wikidata</a> and{' '}
            <a href="https://en.wikipedia.org/">Wikipedia</a> (CC BY-SA 4.0).
          </footer>
        </div>
        {ready && ride && loop && (
          <div className={styles.changeBar} data-early={!resultsInView || undefined}>
            <ChangeBar
              key={key}
              {...{ ride, loop, maxChars }}
              onChange={change}
              onFocus={() => setSnap((now) => (now === 'low' ? 'half' : now))}
            />
          </div>
        )}
        <p className="visually-hidden" role="status">
          {ready && shown?.before && loop
            ? `The ride has changed. Loop ${loop.letter} is ${formatDistance(loop.distanceM, units)}.`
            : ''}
        </p>
      </section>

      <div className={styles.stage} data-dim={waiting || undefined}>
        <div className={styles.map}>
          <RouteMap
            ref={map}
            loops={loops}
            start={ride?.place.at ?? first.saved.ride.place.at}
            before={shown?.before?.line ?? null}
            {...{ selected, units }}
            hoverM={markM}
            onSelect={select}
            onPick={(pick) => choose({ pick: pick ?? undefined })}
            onHover={setHoverM}
            coveredPx={coveredPx}
          />
          {mine.pick && loop && ride && !waiting && (
            <Picked
              pick={mine.pick}
              {...{ loop, units }}
              about={ride.about}
              busy={planning !== null || choice !== null}
              onAvoid={(road) => avoid(road.name, road)}
              onClose={() => choose({ pick: undefined })}
            />
          )}
        </div>
        {!inPanel && profile && <div className={styles.dock}>{profile}</div>}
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

/**
 * True once `target` has come up past the middle of `frame`. What this shows or hides must not resize
 * `frame`, or that would undo the answer, and the two would flicker back and forth without end.
 */
function useReached(
  target: RefObject<HTMLElement | null>,
  frame: RefObject<HTMLElement | null>,
  /** Watches again when this changes, because the target may be another element by then. */
  again: unknown,
): boolean {
  const [reached, setReached] = useState(false);
  useEffect(() => {
    if (!target.current) return;
    // A slow phone reports several changes at once, oldest first. Only the last one still holds.
    const observer = new IntersectionObserver((entries) => setReached(entries.at(-1)!.isIntersecting), {
      root: frame.current,
      rootMargin: '0px 0px -45% 0px',
    });
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [target, frame, again]);
  return reached;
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
