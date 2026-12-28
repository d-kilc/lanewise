import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, brotliDecompress, constants } from 'node:zlib';
import { z } from 'zod';
import type { LimitStore } from '../limits/store';
import { rememberInMemory } from './memory';
import type { Remember } from './memory';

/** Somewhere every copy of the app can keep text for a while. */
export interface SharedText {
  get(key: string): Promise<string | null>;
  set(key: string, text: string, ttlS: number): Promise<void>;
}

const squeeze = promisify(brotliCompress);
const unsqueeze = promisify(brotliDecompress);

/** Longest wait for a saved answer. After that, asking the real service is the better bet. */
const PATIENCE_MS = 2_000;

/**
 * Remembers in this copy of the app first, then in the shared store. Hosted copies come and go, so
 * without the second one most visitors would wait for a map server that was already asked.
 *
 * The store is a help and never a need: if it fails, is slow or holds something odd, `load` runs.
 */
export function rememberShared<T>(options: {
  /** Keeps different kinds of answers apart. Change it when the shape of the answer changes. */
  name: string;
  schema: z.ZodType<T>;
  shared: SharedText | null;
  max: number;
  ttlMs: number;
  patienceMs?: number;
}): Remember<T> {
  const { name, shared, ttlMs, max } = options;
  const here = rememberInMemory<T>({ max, ttlMs });
  if (!shared) return here;
  // In a box, so that a saved "there is none" differs from "nothing saved".
  const Box = z.object({ answer: options.schema });

  async function find(id: string): Promise<{ answer: T } | null> {
    const text = await shared!.get(id);
    if (!text) return null;
    const json = await unsqueeze(Buffer.from(text, 'base64'), { maxOutputLength: 50_000_000 });
    return Box.parse(JSON.parse(json.toString())) as { answer: T };
  }

  async function keep(id: string, answer: T): Promise<void> {
    const json = JSON.stringify({ answer });
    const small = await squeeze(json, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
    await shared!.set(id, small.toString('base64'), Math.round(ttlMs / 1_000));
  }

  return (key, load) =>
    here(key, async () => {
      // Hashed, because a key can hold a place name that a visitor typed.
      const id = `saved:${name}:${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;
      const found = await within(options.patienceMs ?? PATIENCE_MS, find(id)).catch(() => null);
      if (found) return found.answer;
      const answer = await load();
      // Not waited for. The rest of the request takes far longer than this.
      void keep(id, answer).catch(() => undefined);
      return answer;
    });
}

/**
 * Never lets saved answers take more than `perDay` characters of the store a day. The usage counters
 * live there too, and if it filled up they would stop, and with them every request.
 */
export function withRoom(shared: SharedText, counters: LimitStore, perDay: number): SharedText {
  return {
    get: (key) => shared.get(key),
    async set(key, text, ttlS) {
      const claim = { key: 'saved:day', amount: text.length, max: perDay, windowS: 86_400 };
      const room = await counters.take([{ ...claim, window: 'fixed' }]);
      if (room.ok) await shared.set(key, text, ttlS);
    },
  };
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error('The store took too long')), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
