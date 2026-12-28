import type { PlanEvent, Problem } from '../plan/result';

export const CONNECTION: Problem = {
  kind: 'connection',
  title: 'The connection dropped',
  detail: 'Check your internet and try again. The examples still work.',
};

/** An answer without one of these stopped too early. */
const SETTLED = new Set<PlanEvent['type']>(['ride', 'problem', 'choose-place', 'choose-road']);

/** Reads the server's answer: one JSON event on each line, handled as soon as it arrives. */
export async function readEvents(response: Response, handle: (event: PlanEvent) => void): Promise<void> {
  if (!response.body) throw new Error('no answer');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  let settled = false;
  const take = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as PlanEvent;
    if (SETTLED.has(event.type)) settled = true;
    handle(event);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const lines = (rest + value).split('\n');
    rest = lines.pop()!;
    lines.forEach(take);
  }
  take(rest);
  if (!settled) throw new Error('the answer stopped early');
}
