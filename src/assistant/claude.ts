import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { LimitError } from '../limits/limits';
import { RideChange } from '../plan/change';
import { RidePlan } from '../plan/plan';
import { mentions, sameRoad } from '../roads/names';
import type { ChangeFacts } from './facts';
import { costMicros, maxCostMicros } from './pricing';
import type { ClaudeModel } from './pricing';
import { CHANGE, EXPLAIN, INTERPRET } from './prompts';
import { AssistantError } from './types';
import type { Assistant, AssistantErrorKind, CallContext, CallRecord } from './types';

const Interpretation = z.strictObject({
  kind: z.enum(['ride', 'not-a-ride']),
  plan: RidePlan.nullable(),
});

const ChangeReading = z.strictObject({
  kind: z.enum(['change', 'new-ride', 'not-a-change']),
  change: RideChange.nullable(),
  newRide: RidePlan.nullable(),
});

const Draft = z.strictObject({
  summary: z.string(),
  loops: z.array(z.strictObject({ letter: z.enum(['A', 'B', 'C']), note: z.string() })),
});

/** Worth one more try. The rest would fail the same way again. */
const RETRY = new Set<AssistantErrorKind>(['bad-output', 'unavailable']);

export function createClaude(options: {
  apiKey: string;
  model: ClaudeModel;
  fetch?: typeof fetch;
  timeoutMs?: number;
  baseURL?: string;
}): Assistant {
  const { model } = options;
  const client = new Anthropic({
    apiKey: options.apiKey,
    // Set on purpose, so a personal sign-in on a developer's computer is never picked up and billed.
    authToken: null,
    // The library would retry by itself, and those tries wouldn't be counted against the limits.
    maxRetries: 0,
    timeout: options.timeoutMs ?? 25_000,
    ...(options.fetch && { fetch: options.fetch }),
    ...(options.baseURL && { baseURL: options.baseURL }),
  });

  interface Job<T> {
    purpose: CallRecord['purpose'];
    system: string;
    data: string;
    schema: z.ZodType<T>;
    /** Includes thinking. */
    maxTokens: number;
  }

  /** One paid call: reserve its highest cost, make it, then settle what it really cost. */
  async function call<T>(job: Job<T>, context: CallContext, retry: boolean): Promise<T> {
    const format = zodOutputFormat(job.schema);
    const text = job.system + job.data + JSON.stringify(format.schema);
    const reservation = await context.allowance.reserveClaude(maxCostMicros(model, text, job.maxTokens), {
      retry,
    });
    const started = Date.now();
    const record = (outcome: CallRecord['outcome'], use = { input_tokens: 0, output_tokens: 0 }) =>
      context.onCall?.({
        purpose: job.purpose,
        model,
        inputTokens: use.input_tokens,
        outputTokens: use.output_tokens,
        costMicros: costMicros(model, use),
        ms: Date.now() - started,
        outcome,
      });

    let response: Anthropic.Message;
    try {
      // `create`, not `parse`: that one throws on unfinished JSON, and the tokens used are lost with it.
      response = await client.messages.create(
        {
          model,
          max_tokens: job.maxTokens,
          system: job.system,
          messages: [{ role: 'user', content: job.data }],
          output_config: { effort: 'low', format },
        },
        { signal: context.signal },
      );
    } catch (error) {
      const kind = kindOf(error);
      // An error answer isn't billed. After a timeout or a lost connection the call may have been,
      // so the whole reservation stays counted.
      if (error instanceof Anthropic.APIError && error.status !== undefined) await reservation.settle(0);
      record(kind);
      throw new AssistantError(kind, { cause: error });
    }

    await reservation.settle(costMicros(model, response.usage));
    const stopped = STOPPED[response.stop_reason ?? ''];
    const parsed = stopped ? null : read(response, job.schema);
    const outcome = stopped ?? (parsed?.success ? 'ok' : 'bad-output');
    record(outcome, response.usage);
    if (outcome !== 'ok' || !parsed?.success)
      throw new AssistantError(outcome === 'ok' ? 'bad-output' : outcome);
    return parsed.data;
  }

  async function ask<T>(job: Job<T>, context: CallContext): Promise<T> {
    try {
      return await call(job, context, false);
    } catch (error) {
      if (!(error instanceof AssistantError) || !RETRY.has(error.kind)) throw error;
      try {
        return await call(job, context, true);
      } catch (second) {
        // No retry left for this request: the first failure is the one worth reporting.
        throw second instanceof LimitError && second.kind === 'claude-calls' ? error : second;
      }
    }
  }

  return {
    id: 'claude',

    async interpret(message, context) {
      const answer = await ask(
        {
          purpose: 'interpret',
          system: INTERPRET,
          data: JSON.stringify(message),
          schema: Interpretation,
          maxTokens: 3_000,
        },
        context,
      );
      return answer.kind === 'ride' && answer.plan
        ? { kind: 'ride', plan: answer.plan }
        : { kind: 'not-a-ride' };
    },

    async change(message, ride, context) {
      const answer = await ask(
        {
          purpose: 'change',
          system: CHANGE,
          data: JSON.stringify({ ride, message }),
          schema: ChangeReading,
          maxTokens: 3_000,
        },
        context,
      );
      if (answer.kind === 'change' && answer.change)
        return { kind: 'change', change: askIfGuessed(answer.change, ride, message) };
      if (answer.kind === 'new-ride' && answer.newRide) return { kind: 'new-ride', plan: answer.newRide };
      return { kind: 'not-a-change' };
    },

    explain: (facts, context) =>
      ask(
        {
          purpose: 'explain',
          system: EXPLAIN,
          data: JSON.stringify(facts, withoutEmpty),
          schema: Draft,
          maxTokens: 3_000,
        },
        context,
      ),
  };
}

/**
 * "Avoid that main road" can fit two or three roads, and a small model picks one instead of asking.
 * So if it chose a listed road that nobody named, and others fit as well, the rider is asked.
 */
export function askIfGuessed(change: RideChange, ride: ChangeFacts, message: string): RideChange {
  const letter = change.loop === 'selected' ? ride.selected : change.loop;
  const roads = ride.loops.find((l) => l.letter === letter)?.roads ?? [];
  const guessed = change.avoid.filter(
    (name) => roads.some((r) => sameRoad(r.name, name)) && !mentions(message, name),
  );
  // Several at once is an answer to "avoid the main roads", and not a guess at one of them.
  if (guessed.length !== 1 || roads.filter((r) => r.bigger).length < 2) return change;
  return { ...change, unclearRoad: true, avoid: change.avoid.filter((name) => name !== guessed[0]) };
}

/** A field that says "none" invites a remark about it, such as "nothing was changed here". */
const withoutEmpty = (_: string, value: unknown): unknown =>
  value === null || (Array.isArray(value) && value.length === 0) ? undefined : value;

const STOPPED: Record<string, AssistantErrorKind | undefined> = {
  refusal: 'refused',
  max_tokens: 'cut-off',
  schema_enforcement_failed: 'bad-output',
};

function read<T>(response: Anthropic.Message, schema: z.ZodType<T>) {
  const text = response.content.findLast((block) => block.type === 'text')?.text ?? '';
  try {
    return schema.safeParse(JSON.parse(text));
  } catch {
    return null;
  }
}

function kindOf(error: unknown): AssistantErrorKind {
  if (error instanceof Anthropic.APIUserAbortError) return 'cancelled';
  if (error instanceof Anthropic.APIConnectionTimeoutError) return 'timeout';
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError)
    return 'unauthorised';
  if (error instanceof Anthropic.BadRequestError || error instanceof Anthropic.NotFoundError)
    return 'rejected';
  return 'unavailable';
}
