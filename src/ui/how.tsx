import { convertUnits, formatDistance, formatShare } from '../format';
import type { Units } from '../format';
import type { ReadBy } from '../plan/result';
import styles from './how.module.css';
import type { Shown } from './use-planner';

const READ_BY: Record<ReadBy, string> = {
  claude: 'Claude turned the request into this plan. Code checked it before using it.',
  'stand-in': 'A simple keyword reader made this plan, because Claude isn’t switched on here.',
  example: 'This is a saved example, so its plan was written by hand. For your own requests, Claude does it.',
};

const STARTED_FROM: Record<Shown['ride']['startedFrom'], string> = {
  'town-centre': 'a place search, then the town centre marked in OpenStreetMap',
  'place-search': 'a place search',
  map: 'the map on your screen',
};

/** The real data behind the result, step by step. */
export function HowPlanned({ shown, units }: { shown: Shown; units: Units }) {
  const { ride, explanation } = shown;
  const km = (m: number) => formatDistance(m, units);
  return (
    <details className={styles.how}>
      <summary>How this was planned</summary>
      <ol>
        <li>
          <h3>Read</h3>
          <p>{READ_BY[ride.readBy]}</p>
          {ride.change && (
            <p>
              This ride came from loop {ride.change.from}, {km(ride.change.before.distanceM)}. What changed:{' '}
              {convertUnits(ride.change.asked.join(', '), units)}. Code worked out the new figures.
            </p>
          )}
          <pre tabIndex={0} aria-label="The ride plan as data">
            {JSON.stringify(ride.plan, null, 2)}
          </pre>
        </li>
        <li>
          <h3>Locate</h3>
          <p>
            {ride.place.label}, at {ride.place.at[1].toFixed(4)}, {ride.place.at[0].toFixed(4)}. This came
            from {STARTED_FROM[ride.startedFrom]}, not from Claude.
          </p>
        </li>
        <li>
          <h3>Stops</h3>
          <p>
            {ride.placesFound === null
              ? 'Places couldn’t be looked up in time, so sights on the way may be missing.'
              : `OpenStreetMap has ${ride.placesFound} castles, viewpoints and other places worth a stop within reach. ${ride.plan.stops.length ? 'Loops were built through the ones that fit.' : 'The ones each loop passes are listed with it.'}`}{' '}
            Descriptions are copied from Wikidata and Wikipedia, not written by Claude.
          </p>
        </li>
        <li>
          <h3>Generate</h3>
          <p>
            openrouteservice was asked for {ride.routingCalls} routes of about {km(ride.targetM)}.{' '}
            {ride.change && 'Your own loop was reshaped first, then new ones were tried. '}
            {ride.avoiding.length > 0 &&
              `Small areas along ${ride.avoiding.map((a) => a.name).join(' and ')} were closed to it. `}
            Dead ends were cut off, and weak loops were tried again with a different shape.
          </p>
        </li>
        <li>
          <h3>Score</h3>
          <p>
            Each loop starts at 100 and loses points for things you’d notice.{' '}
            {ride.loops.length === 0 ? 'None did well enough to offer.' : 'The best that differ were kept.'}
          </p>
          <table>
            <thead>
              <tr>
                <th scope="col">Loop</th>
                <th scope="col">Score</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {ride.loops.map((l) => (
                <tr key={l.letter}>
                  <th scope="row">
                    {l.letter}, {km(l.distanceM)}
                  </th>
                  <td>{l.score}</td>
                  <td>
                    {[
                      ...l.misses,
                      ...l.penalties.slice(0, 3).map((p) => `−${p.points} ${p.label.toLowerCase()}`),
                    ].join('; ') || 'Nothing to fault'}
                  </td>
                </tr>
              ))}
              {ride.leftOut.map((l, i) => (
                <tr key={`${l.recipe}-${i}`} className={styles.out}>
                  <th scope="row">Left out, {km(l.distanceM)}</th>
                  <td>{l.score}</td>
                  <td>{l.reasons.join('; ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </li>
        <li>
          <h3>Explain</h3>
          <p>
            {explanation?.writtenBy === 'claude'
              ? 'Claude wrote the comparison from these figures. Code then checked every number, name and claim in it against the data.'
              : `The comparison was filled in by a plain template${explanation?.fallback ? `, because ${explanation.fallback}` : ''}.`}
          </p>
        </li>
      </ol>
      <p>
        “Quiet” is an estimate from road types:{' '}
        {ride.loops[0] ? formatShare(ride.loops[0].calmShare.unknown) : 'some'} of{' '}
        {ride.loops[0] ? 'loop A' : 'the roads'} couldn’t be judged. Nobody has checked these loops on the
        ground, so look them over before you ride.
      </p>
    </details>
  );
}
