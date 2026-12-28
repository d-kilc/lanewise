import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FetchLike } from '../src/routing/types';

const DIR = join(import.meta.dirname, '..', '.cache', 'routing');

/**
 * Saves each routing answer on disk, so scoring can be tuned again and again without repeating
 * calls to a shared server. Headers, and so any API key, are never written.
 *
 * Live calls go out at most `inFlight` at a time, because the servers used here are shared.
 */
export function cachedFetch(options: {
  inFlight: number;
  gapMs?: number;
  /** Use saved answers only. */
  offline?: boolean;
  /** When a server is too busy, wait and ask again, up to this many times. Otherwise, stop asking. */
  patience?: number;
}): FetchLike & { live: () => number } {
  let live = 0;
  let refused = false;
  let active = 0;
  const waiting: (() => void)[] = [];
  const acquire = async () => {
    if (active >= options.inFlight) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
  };
  const release = async () => {
    if (options.gapMs) await new Promise((resolve) => setTimeout(resolve, options.gapMs));
    const next = waiting.shift();
    if (next) next();
    else active--;
  };

  const run: FetchLike = async (url, init) => {
    const id = createHash('sha256')
      .update(`${url}\n${String(init?.body ?? '')}`)
      .digest('hex')
      .slice(0, 24);
    const file = join(DIR, `${id}.json`);
    try {
      const saved = JSON.parse(await readFile(file, 'utf8')) as { status: number; body: string };
      return new Response(saved.body, { status: saved.status });
    } catch {
      // Not cached yet.
    }
    if (options.offline) throw new Error('not saved, and running offline');
    await acquire();
    try {
      for (let attempt = 1; ; attempt++) {
        if (refused) throw new Error('the server asked us to stop');
        live++;
        // The caller's timeout started before we queued, so use a fresh one here.
        const response = await fetch(url, { ...init, signal: AbortSignal.timeout(45_000) });
        const body = await response.text();
        if (/watchdog/i.test(body.slice(0, 200)) && attempt < 4) {
          // When BRouter is full it kills whichever request has run longest. Wait for a quieter moment.
          await new Promise((resolve) => setTimeout(resolve, 6_000 * attempt));
          continue;
        }
        if ([429, 502, 503, 504].includes(response.status) && attempt <= (options.patience ?? 0)) {
          await new Promise((resolve) => setTimeout(resolve, 10_000 * attempt));
          continue;
        }
        // A refusal means stop, not try harder.
        if (response.status === 403 || response.status === 429) refused = true;
        // Keep real answers, including "no route here". Never keep an outage or a quota error.
        if (
          response.ok ||
          /not mapped|no track found|island|route could not be found|find routable point/i.test(
            body.slice(0, 400),
          )
        ) {
          await mkdir(DIR, { recursive: true });
          await writeFile(file, JSON.stringify({ status: response.status, body }));
        }
        return new Response(body, { status: response.status, headers: response.headers });
      }
    } finally {
      void release();
    }
  };
  return Object.assign(run, { live: () => live });
}
