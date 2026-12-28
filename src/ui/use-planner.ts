'use client';

import { useCallback, useReducer, useRef } from 'react';
import { rideFacts } from '../assistant/facts';
import { plainExplanation } from '../assistant/template';
import { EXAMPLES } from '../examples/list';
import type { ExampleId, SavedExample } from '../examples/list';
import type { LonLat } from '../geo/geometry';
import type { PlaceMatch } from '../geocoding/types';
import type { RidePlan } from '../plan/plan';
import type { Explanation, PlanEvent, PlannedRide, Problem, StepId } from '../plan/result';
import type { PlanRequest } from '../plan/run';
import { CONNECTION, readEvents } from './stream';

export interface Shown {
  ride: PlannedRide;
  /** Null while it is still being written. */
  explanation: Explanation | null;
  example: ExampleId | null;
}

export interface Planning {
  request: string;
  now: StepId;
  /** The latest real progress for each step reached. */
  steps: Partial<Record<StepId, string>>;
  read: Extract<PlanEvent, { type: 'read' }> | null;
}

export type Choice = Extract<PlanEvent, { type: 'choose-place' }>;

export interface PlannerState {
  shown: Shown | null;
  planning: Planning | null;
  problem: Problem | null;
  choice: { question: Choice; request: string } | null;
}

type Action =
  | { type: 'start'; request: string }
  | { type: 'example'; id: ExampleId; saved: SavedExample }
  | { type: 'event'; event: PlanEvent }
  | { type: 'failed'; problem: Problem }
  | { type: 'ended' }
  | { type: 'dismiss' };

export function plannerReducer(state: PlannerState, action: Action): PlannerState {
  const idle = { planning: null, problem: null, choice: null };
  switch (action.type) {
    case 'start':
      return {
        ...state,
        ...idle,
        planning: { request: action.request, now: 'read', steps: {}, read: null },
      };
    case 'example':
      return { ...idle, shown: { ...action.saved, example: action.id } };
    case 'failed':
      if (!state.planning) return withComparison(state);
      return { ...state, ...idle, problem: action.problem };
    case 'ended':
      return withComparison(state);
    case 'dismiss':
      return { ...state, ...idle };
    case 'event':
      return onEvent(state, action.event);
  }
}

/** If the connection was lost after the loops arrived, only the comparison is missing. */
function withComparison(state: PlannerState): PlannerState {
  const { shown } = state;
  if (!shown || shown.explanation) return state;
  const explanation = plainExplanation(rideFacts(shown.ride), 'the connection dropped');
  return { ...state, shown: { ...shown, explanation } };
}

function onEvent(state: PlannerState, event: PlanEvent): PlannerState {
  const { planning } = state;
  switch (event.type) {
    case 'step':
      if (!planning) return state;
      return {
        ...state,
        planning: { ...planning, now: event.step, steps: { ...planning.steps, [event.step]: event.detail } },
      };
    case 'read':
      return planning ? { ...state, planning: { ...planning, read: event } } : state;
    case 'choose-place':
      return {
        ...state,
        planning: null,
        choice: { question: event, request: planning?.request ?? '' },
      };
    case 'ride':
      return {
        planning: null,
        problem: null,
        choice: null,
        shown: { ride: event.ride, explanation: null, example: null },
      };
    case 'explained':
      return state.shown ? { ...state, shown: { ...state.shown, explanation: event.explanation } } : state;
    case 'problem':
      return { ...state, planning: null, choice: null, problem: event.problem };
  }
}

export interface Planner extends PlannerState {
  plan: (request: string, mapCentre: LonLat | null, speedKmh?: number | null) => void;
  carryOn: (from: { request: string; plan: RidePlan; readBy: PlannedRide['readBy']; place: PlaceMatch; speedKmh: number | null }) => void; // prettier-ignore
  openExample: (id: ExampleId) => void;
  dismiss: () => void;
}

export function usePlanner(first: { id: ExampleId; saved: SavedExample }): Planner {
  const [state, dispatch] = useReducer(plannerReducer, {
    planning: null,
    problem: null,
    choice: null,
    shown: { ...first.saved, example: first.id },
  });
  const running = useRef<AbortController>(null);

  /** Only the latest request may change the screen. */
  const begin = useCallback(() => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    return controller.signal;
  }, []);

  const send = useCallback(
    async (body: PlanRequest) => {
      const signal = begin();
      dispatch({ type: 'start', request: body.message });
      try {
        const response = await fetch('/api/plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal,
        });
        await readEvents(response, (event) => {
          if (!signal.aborted) dispatch({ type: 'event', event });
        });
        if (!signal.aborted) dispatch({ type: 'ended' });
      } catch {
        if (!signal.aborted) dispatch({ type: 'failed', problem: CONNECTION });
      }
    },
    [begin],
  );

  const plan = useCallback<Planner['plan']>(
    (message, mapCentre, speedKmh = null) => void send({ message, mapCentre, speedKmh, carryOn: null }),
    [send],
  );

  const carryOn = useCallback<Planner['carryOn']>(
    ({ request, speedKmh, plan: read, readBy, place }) =>
      void send({ message: request, mapCentre: null, speedKmh, carryOn: { plan: read, readBy, place } }),
    [send],
  );

  const openExample = useCallback(
    (id: ExampleId) => {
      const signal = begin();
      void (async () => {
        try {
          const response = await fetch(`/examples/${id}.json`, { signal });
          if (!response.ok) throw new Error('not found');
          const saved = (await response.json()) as SavedExample;
          if (!signal.aborted) dispatch({ type: 'example', id, saved });
        } catch {
          if (signal.aborted) return;
          dispatch({ type: 'start', request: EXAMPLES.find((e) => e.id === id)!.request });
          dispatch({
            type: 'failed',
            problem: { ...CONNECTION, detail: 'Check your internet and try again.' },
          });
        }
      })();
    },
    [begin],
  );

  const dismiss = useCallback(() => {
    begin();
    dispatch({ type: 'dismiss' });
  }, [begin]);

  return { ...state, plan, carryOn, openExample, dismiss };
}
