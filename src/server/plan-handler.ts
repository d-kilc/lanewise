import 'server-only';
import type { CallRecord } from '../assistant/types';
import { LimitError } from '../limits/limits';
import type { Limits } from '../limits/limits';
import { PROBLEMS, limitProblem } from '../plan/problems';
import type { PlanEvent, Problem } from '../plan/result';
import { PlanRequest, runPlan } from '../plan/run';
import type { PlannerParts } from '../plan/run';
import { logFailure, logRequest } from './log';
import { visitorId } from './visitor';

/** Changing a ride sends back the loops it starts from. */
const MAX_BODY_BYTES = 60_000;

export interface HandlerParts extends PlannerParts {
  limits: Limits;
  /** Null when none is set in production, and then nothing paid may run. */
  visitorSecret: string | null;
}

/** Answers with one JSON event per line, each sent the moment it happens. */
export async function handlePlan(request: Request, parts: HandlerParts): Promise<Response> {
  if (!fromOurPage(request)) return refuse(403, PROBLEMS.badRequest);
  const body = await readBody(request);
  const parsed = PlanRequest.safeParse(body);
  if (!parsed.success) return refuse(400, PROBLEMS.badRequest);
  if (!parsed.data.message) return refuse(400, PROBLEMS.empty);

  try {
    if (!parts.visitorSecret) throw new LimitError('store-unavailable', null);
    await parts.limits.admit(visitorId(addressOf(request), parts.visitorSecret));
  } catch (error) {
    if (!(error instanceof LimitError)) throw error;
    const headers = error.retryAfterS ? { 'Retry-After': String(Math.ceil(error.retryAfterS)) } : undefined;
    return refuse(error.kind === 'store-unavailable' ? 503 : 429, limitProblem(error, parts.config), headers);
  }

  const started = Date.now();
  const claude: CallRecord[] = [];
  const left = new AbortController();
  const signal = AbortSignal.any([request.signal, left.signal]);
  let problem: Problem | null = null;
  let choosing: string | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      const emit = (event: PlanEvent) => {
        if (event.type === 'problem') problem = event.problem;
        if (event.type === 'choose-place' || event.type === 'choose-road') choosing = event.type;
        if (!signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      const ride = await runPlan(parsed.data, parts, {
        allowance: parts.limits.allowance(),
        emit,
        signal,
        onCall: (record) => claude.push(record),
      }).catch((error: unknown) => {
        logFailure(error);
        return null;
      });
      logRequest({
        outcome: signal.aborted
          ? 'left'
          : ride
            ? ride.loops.length === 0
              ? 'none'
              : ride.metRequest
                ? 'offered'
                : 'near-miss'
            : (choosing ?? problem?.limit ?? problem?.kind ?? 'failed'),
        ms: Date.now() - started,
        loops: ride?.loops.length ?? 0,
        routingCalls: ride?.routingCalls ?? 0,
        claude,
      });
      if (!signal.aborted) controller.close();
    },
    cancel() {
      left.abort();
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      // Stops proxies from collecting the whole answer before passing it on.
      'X-Accel-Buffering': 'no',
    },
  });
}

function refuse(status: number, problem: Problem, headers?: Record<string, string>): Response {
  return Response.json({ type: 'problem', problem } satisfies PlanEvent, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  });
}

/** Other websites can't spend this app's budget through their visitors' browsers. */
function fromOurPage(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = request.headers.get('origin');
  return !origin || URL.parse(origin)?.host === request.headers.get('host');
}

async function readBody(request: Request): Promise<unknown> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return null;
  try {
    const text = await request.text();
    return text.length > MAX_BODY_BYTES ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/** Vercel sets these headers itself and drops any the visitor sent. */
function addressOf(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return request.headers.get('x-real-ip') ?? (forwarded || 'local');
}
