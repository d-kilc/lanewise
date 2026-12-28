import { formatDistance } from '../format';
import type { Units } from '../format';
import type { About } from '../places/types';
import type { PlannedLoop, PlannedRide, StopOnLoop } from '../plan/result';
import { KIND_WORDS } from '../plan/words';
import { StopIcon } from './icons';
import styles from './stops.module.css';

const capital = (text: string): string => text[0]!.toUpperCase() + text.slice(1);

/** Everything the pins on the map say, in words. Each text links to where it came from. */
export function StopList({
  loop,
  about,
  units,
}: {
  loop: PlannedLoop;
  about: PlannedRide['about'];
  units: Units;
}) {
  if (loop.stops.length === 0) return null;
  return (
    <section className={styles.stops}>
      <h4>{loop.stops.some((s) => s.asked) ? 'Stops and sights' : 'On the way'}</h4>
      <ol>
        {loop.stops.map((stop) => (
          <li key={stop.id} data-asked={stop.asked || undefined}>
            <span className={styles.icon}>
              <StopIcon kind={stop.kind} />
            </span>
            <StopText {...{ stop, units }} text={about[stop.id]} />
          </li>
        ))}
      </ol>
    </section>
  );
}

export function StopText({ stop, text, units }: { stop: StopOnLoop; text: About | undefined; units: Units }) {
  const kind = KIND_WORDS[stop.kind];
  return (
    <div className={styles.text}>
      <p className={styles.name}>
        <strong>{stop.name ?? capital(kind)}</strong>{' '}
        <span>
          {stop.name && `${kind}, `}
          {formatDistance(stop.atM, units)}
          {stop.offM > 60 && `, ${formatDistance(stop.offM, units)} off the route`}
        </span>
      </p>
      {text && (
        <p>
          {capital(text.text)}{' '}
          <a href={text.url} target="_blank" rel="noreferrer">
            {text.source}
            <span className="visually-hidden"> on {stop.name} (opens in a new tab)</span>
          </a>
        </p>
      )}
      {stop.asked && stop.openingHours && (
        <p>
          Hours in{' '}
          <a href={`https://www.openstreetmap.org/${stop.id}`} target="_blank" rel="noreferrer">
            OpenStreetMap<span className="visually-hidden"> (opens in a new tab)</span>
          </a>
          : {stop.openingHours}. They may be out of date.
        </p>
      )}
    </div>
  );
}
