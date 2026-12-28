'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FEET_PER_METRE, formatClimb, formatDistance } from '../format';
import type { Units } from '../format';
import { METRES_PER_MILE } from '../plan/length';
import type { PlannedLoop } from '../plan/result';
import {
  distanceTicks,
  heightAt,
  heightScale,
  indexAt,
  measure,
  slopeAt,
  stretchesOf,
  valueAt,
} from './along';
import { COLOURS, Jersey } from './jersey';
import styles from './profile.module.css';

const PLOT = { top: 8, height: 84, strip: 8, axis: 20, left: 46, right: 14 };
const BASE = PLOT.top + PLOT.height;
const TOTAL = BASE + 4 + PLOT.strip + PLOT.axis;

/** The climb profile of one loop. Pointing at it, or using the arrow keys, marks the spot on the map. */
export function Profile({
  loop,
  units,
  hoverM,
  onHover,
}: {
  loop: PlannedLoop;
  units: Units;
  hoverM: number | null;
  onHover: (m: number | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const hatch = useId();
  const someUnknown = loop.calmShare.unknown >= 0.01;
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry!.contentRect.width)));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const along = useMemo(() => measure(loop.line), [loop]);
  const scale = useMemo(
    () => heightScale(loop.heights, units === 'mi' ? 1 / FEET_PER_METRE : 1),
    [loop, units],
  );
  const total = along.at(-1)!;
  const right = width - PLOT.right;
  const x = (m: number) => PLOT.left + (m / total) * (right - PLOT.left);
  const y = (h: number) => (scale ? BASE - ((h - scale.low) / (scale.high - scale.low)) * PLOT.height : BASE);

  if (!scale) return <p className={styles.none}>There is no height data for this loop.</p>;

  const line = loop.heights
    .map((h, i) => (h === null ? '' : `${x(along[i]!).toFixed(1)},${y(h).toFixed(1)}`))
    .filter(Boolean);
  const unitM = units === 'mi' ? METRES_PER_MILE : 1_000;
  const pointAt = (clientX: number) => {
    const { left } = box.current!.getBoundingClientRect();
    onHover(Math.min(1, Math.max(0, (clientX - left - PLOT.left) / (right - PLOT.left))) * total);
  };
  const here = hoverM === null ? null : describe(loop, along, hoverM, units);

  return (
    <figure className={styles.profile} style={{ '--jersey': COLOURS[loop.letter] } as React.CSSProperties}>
      <figcaption className={styles.caption}>
        <Jersey letter={loop.letter} size={22} />
        {here ? (
          <span>
            <strong>{here.distance}</strong> {here.rest}
          </span>
        ) : (
          <span>
            <strong>Climb profile</strong> {formatClimb(loop.ascentM, units)} of climbing
            {loop.steepest && loop.steepest.percent >= 3 && (
              <>
                , steepest {Math.round(loop.steepest.percent)}% at {formatDistance(loop.steepest.atM, units)}
              </>
            )}
          </span>
        )}
      </figcaption>
      <div
        ref={box}
        className={styles.plot}
        onPointerMove={(e) => pointAt(e.clientX)}
        onPointerDown={(e) => pointAt(e.clientX)}
        onPointerLeave={() => onHover(null)}
      >
        <input
          type="range"
          className={styles.slider}
          min={0}
          max={Math.round(total)}
          step={200}
          value={Math.round(hoverM ?? 0)}
          onChange={(e) => onHover(Number(e.target.value))}
          onBlur={() => onHover(null)}
          aria-label={`Move along loop ${loop.letter}`}
          aria-valuetext={here ? `${here.distance} ${here.rest}` : 'Start'}
        />
        <svg width={width} height={TOTAL} aria-hidden="true">
          {scale.ticks.map((h) => (
            <g key={h}>
              <line x1={PLOT.left} x2={right} y1={y(h)} y2={y(h)} className={styles.grid} />
              <text x={PLOT.left - 8} y={y(h) + 4} textAnchor="end">
                {formatClimb(h, units)}
              </text>
            </g>
          ))}
          <polygon points={`${x(0)},${BASE} ${line.join(' ')} ${x(total)},${BASE}`} className={styles.area} />
          <polyline points={line.join(' ')} className={styles.line} />
          <rect
            x={PLOT.left}
            y={BASE + 4}
            width={right - PLOT.left}
            height={PLOT.strip}
            className={styles.road}
          />
          <pattern
            id={hatch}
            width="5"
            height="5"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="5" height="5" fill="#fff" />
            <rect width="1.5" height="5" fill="#69748f" />
          </pattern>
          {someUnknown &&
            stretchesOf(loop.calm, along, 'unknown').map((s) => (
              <rect
                key={`unknown-${s.from}`}
                x={x(s.fromM)}
                y={BASE + 4}
                width={Math.max(1, x(s.toM) - x(s.fromM))}
                height={PLOT.strip}
                fill={`url(#${hatch})`}
              />
            ))}
          {(['moderate', 'busy'] as const).flatMap((calm) =>
            stretchesOf(loop.calm, along, calm).map((s) => (
              <rect
                key={`${calm}-${s.from}`}
                x={x(s.fromM)}
                y={calm === 'busy' ? BASE + 4 : BASE + 4 + PLOT.strip / 2}
                width={Math.max(1, x(s.toM) - x(s.fromM))}
                height={calm === 'busy' ? PLOT.strip : PLOT.strip / 2}
                className={styles[calm]}
              />
            )),
          )}
          {distanceTicks(total, unitM, width < 480 ? 5 : 9).map((m) => (
            <text key={m} x={x(m)} y={TOTAL - 3} textAnchor={m === 0 ? 'start' : 'middle'}>
              {m === 0 ? 'Start' : formatDistance(m, units, 0)}
            </text>
          ))}
          {hoverM !== null && (
            <g className={styles.here}>
              <line x1={x(hoverM)} x2={x(hoverM)} y1={PLOT.top} y2={BASE + 4 + PLOT.strip} />
              <circle cx={x(hoverM)} cy={y(heightAt(loop.heights, along, hoverM) ?? scale.low)} r="5" />
            </g>
          )}
        </svg>
      </div>
      <p className={styles.key}>
        <span className={styles.busyKey} /> Busy road
        <span className={styles.moderateKey} /> Moderate
        <span className={styles.quietKey} /> Quiet
        {someUnknown && (
          <>
            <span className={styles.unknownKey} /> Not known
          </>
        )}
      </p>
    </figure>
  );
}

function describe(loop: PlannedLoop, along: number[], m: number, units: Units) {
  const height = heightAt(loop.heights, along, m);
  const slope = slopeAt(loop.heights, along, m);
  const calm = valueAt(loop.calm, Math.min(indexAt(along, m), loop.line.length - 2));
  const parts = [
    height === null ? null : `${formatClimb(height, units)} high`,
    slope === null ? null : Math.abs(slope) < 1 ? 'level' : `${Math.abs(slope).toFixed(0)}% ${slope > 0 ? 'up' : 'down'}`, // prettier-ignore
    calm === 'busy'
      ? 'busy road'
      : calm === 'moderate'
        ? 'moderate road'
        : calm === 'quiet'
          ? 'quiet road'
          : null,
  ];
  return { distance: formatDistance(m, units), rest: parts.filter(Boolean).join(', ') };
}
