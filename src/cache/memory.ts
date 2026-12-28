/** Remembers answers for a while, so the same question isn't sent to a shared service twice. */
export interface Remember<T> {
  /** The saved answer, or `load`'s. Two callers asking at once share one load. Failures aren't kept. */
  (key: string, load: () => Promise<T>): Promise<T>;
}

/** Kept in this copy of the app only. The least recently used answer goes first when it is full. */
export function rememberInMemory<T>(options: {
  max: number;
  ttlMs: number;
  now?: () => number;
}): Remember<T> {
  const now = options.now ?? Date.now;
  const saved = new Map<string, { answer: Promise<T>; until: number }>();
  return (key, load) => {
    const hit = saved.get(key);
    saved.delete(key);
    if (hit && hit.until > now()) {
      saved.set(key, hit);
      return hit.answer;
    }
    const answer = load();
    const entry = { answer, until: now() + options.ttlMs };
    saved.set(key, entry);
    if (saved.size > options.max) saved.delete(saved.keys().next().value!);
    answer.catch(() => {
      if (saved.get(key) === entry) saved.delete(key);
    });
    return answer;
  };
}
