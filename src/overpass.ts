import { destination } from './geo/geometry';
import type { LonLat } from './geo/geometry';
import type { FetchLike } from './routing/types';
import { userAgent } from './user-agent';

/** What every lookup in OpenStreetMap's Overpass service has in common. */
export interface OverpassOptions {
  baseUrl?: string | undefined;
  fetch?: FetchLike | undefined;
  /** Pause before the one retry when the service is busy. It asks for ten seconds. */
  retryAfterMs?: number | undefined;
  /** Longest wait for an answer, queueing included. Visitors get a short one, and scripts can be patient. */
  waitMs?: number | undefined;
}

/**
 * Run by Private.coffee, a non-profit whose terms allow any project: https://overpass.private.coffee
 * The better-known overpass-api.de is for the OpenStreetMap community only, not for apps like this.
 */
const SERVER = 'https://overpass.private.coffee/api/interpreter';

/** The server is shared and asks for few requests at once, so the rest wait their turn here. */
const AT_ONCE = 2;
const BUSY = [429, 502, 503, 504];
let asking = 0;
const queue: (() => void)[] = [];

async function inTurn<T>(call: () => Promise<T>): Promise<T> {
  if (asking >= AT_ONCE) await new Promise<void>((go) => queue.push(go));
  else asking++;
  try {
    return await call();
  } finally {
    // Hands its place straight to the next in line.
    const next = queue.shift();
    if (next) next();
    else asking--;
  }
}

export async function askOverpass(
  query: string,
  waitMs: number,
  options: OverpassOptions,
): Promise<{ elements: unknown[] }> {
  const doFetch: FetchLike = options.fetch ?? fetch;
  const longest = options.waitMs ?? waitMs;
  const pause = options.retryAfterMs ?? 10_000;
  const signal = AbortSignal.timeout(longest);
  const started = Date.now();
  const ask = () =>
    inTurn(() => {
      signal.throwIfAborted();
      return doFetch(options.baseUrl ?? SERVER, {
        method: 'POST',
        headers: { 'User-Agent': userAgent() },
        body: new URLSearchParams({ data: query }),
        signal,
      });
    });
  let response = await ask();
  // Without time for a second try, waiting for one would only keep the visitor.
  if (BUSY.includes(response.status) && Date.now() - started + pause < longest) {
    await response.body?.cancel();
    await new Promise((done) => setTimeout(done, pause));
    response = await ask();
  }
  if (!response.ok) throw new Error(`Overpass answered ${response.status}`);
  const answer = (await response.json()) as { elements?: unknown; remark?: unknown };
  // It answers 200 even when it gives up halfway, and says so in a remark. Half an answer would make
  // missing main roads look like quiet lanes.
  if (answer.remark) throw new Error(`Overpass gave up: ${String(answer.remark).slice(0, 120)}`);
  if (!Array.isArray(answer.elements)) throw new Error('Overpass answered in an unexpected shape');
  return { elements: answer.elements as unknown[] };
}

/** South, west, north, east. Rounded outwards to about 1 km, so nearby requests can share an answer. */
export function boxAround(centre: LonLat, reachM: number): string {
  const edge = (bearing: number, axis: 0 | 1, round: (n: number) => number) =>
    (round(destination(centre, bearing, reachM)[axis] * 100) / 100).toFixed(2);
  return [edge(180, 1, Math.floor), edge(270, 0, Math.floor), edge(0, 1, Math.ceil), edge(90, 0, Math.ceil)].join(','); // prettier-ignore
}

/** Names come from visitors, so they must not be able to end the text and add to the query. */
export const quoted = (text: string): string =>
  `"${text
    .replace(/\p{Cc}/gu, ' ')
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')}"`;
