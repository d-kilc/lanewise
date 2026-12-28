import { LimitError } from '../limits/limits';
import type { LimitConfig } from '../limits/config';
import type { Problem } from './result';

/** Every way planning can end without loops, in words that say what to do next. */

/** Ends planning with a message for the visitor. */
export class Stop extends Error {
  constructor(readonly problem: Problem) {
    super(problem.kind);
  }
}

const EXAMPLES_WORK = 'The examples still work.';

export const PROBLEMS = {
  badRequest: {
    kind: 'bad-request',
    title: 'That request couldn’t be read',
    detail: 'Reload the page and try again.',
  },
  empty: {
    kind: 'bad-request',
    title: 'Describe a ride first',
    detail: 'Say how far or how long, and where from. For example: 2 hours from Bath, mostly flat.',
  },
  notARide: {
    kind: 'not-a-ride',
    title: 'That doesn’t sound like a bike ride',
    detail: 'Lanewise only plans cycling loops. Try something like: 30 km from Utrecht on quiet roads.',
  },
  notAChange: {
    kind: 'not-a-change',
    title: 'That didn’t say what to change',
    detail: 'Try something like: make it shorter, avoid the A36, or add a castle.',
  },
  noNamedRoads: {
    kind: 'not-a-change',
    title: 'This loop uses no named roads',
    detail: 'Click the part of the loop you want to avoid instead.',
  },
  needPlace: {
    kind: 'need-place',
    title: 'Where do you want to start?',
    detail: 'Add a town to your request, or zoom the map in to where you want to ride.',
  },
  assistantDown: {
    kind: 'assistant-down',
    title: 'Your request couldn’t be read just now',
    detail: `The service that reads requests isn’t answering. Try again in a minute. ${EXAMPLES_WORK}`,
  },
  routingDown: {
    kind: 'routing-down',
    title: 'Routes aren’t available just now',
    detail: `The routing service isn’t answering. Try again in a few minutes. ${EXAMPLES_WORK}`,
  },
  placesDown: {
    kind: 'places-down',
    title: 'Stops can’t be looked up just now',
    detail: 'The map service that lists places is busy. Your ride is as it was. Try again in a minute.',
  },
} as const satisfies Record<string, Problem>;

/** Adding a stop was all they asked, so without one there is no reason to touch their ride. */
export const stopNotFound = (why: string[]): Problem => ({
  kind: 'stop-not-found',
  title: 'That stop couldn’t be added',
  detail: `${why.join(' ')} Your ride is as it was.`,
});

export const tooLong = (max: number): Problem => ({
  kind: 'too-long',
  title: 'That request is too long',
  detail: `Keep it under ${max} characters.`,
});

export const cantChange = (unmet: string[]): Problem => ({
  kind: 'not-a-change',
  title: 'Lanewise can’t change that',
  detail: `It has no way to plan for ${unmet.map((u) => `“${u}”`).join(' or ')}. It can change the length, hills, roads, bike, direction and stops.`,
});

export const placeNotFound = (name: string): Problem => ({
  kind: 'place-not-found',
  title: `No place called “${name}” was found`,
  detail:
    'Check the spelling, or add a region or country. You can also zoom the map to where you want to ride.',
});

/** What the visitor sees when a limit stops a request. */
export function limitProblem(error: LimitError, config: Pick<LimitConfig, 'LIMIT_VISITOR_PER_DAY'>): Problem {
  const wait = error.retryAfterS === null ? null : waiting(error.retryAfterS);
  const base = { kind: 'limit', limit: error.kind } as const;
  switch (error.kind) {
    case 'visitor-minute':
      return {
        ...base,
        title: 'That was a lot of requests at once',
        detail: `You can plan another ride in ${wait ?? 'a minute'}.`,
      };
    case 'visitor-day':
      return {
        ...base,
        title: `You’ve used today’s ${config.LIMIT_VISITOR_PER_DAY} requests`,
        detail: `Lanewise is free, so everyone gets a share. You can plan again in ${wait ?? 'a day'}. ${EXAMPLES_WORK}`,
      };
    case 'service-minute':
      return {
        ...base,
        title: 'Lanewise is busy right now',
        detail: `Many rides are being planned at once. Try again in ${wait ?? 'a minute'}.`,
      };
    case 'claude-budget':
    case 'service-day':
      return {
        ...base,
        title: 'Lanewise has reached its limit for today',
        detail: `It can plan new rides again in ${wait ?? 'a day'}. ${EXAMPLES_WORK}`,
      };
    case 'claude-calls':
    case 'routes-per-request':
      return {
        ...base,
        title: 'That request took too many tries',
        detail: `Try wording it more simply. ${EXAMPLES_WORK}`,
      };
    case 'store-unavailable':
      return {
        ...base,
        title: 'New rides are switched off right now',
        detail: `Lanewise can’t check its usage limits, so it has stopped making paid calls. ${EXAMPLES_WORK}`,
      };
  }
}

function waiting(seconds: number): string {
  if (seconds < 90) return `${Math.max(1, Math.ceil(seconds))} seconds`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 90) return `${minutes} minutes`;
  return `about ${Math.round(minutes / 60)} hours`;
}
