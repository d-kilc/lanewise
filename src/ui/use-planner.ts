'use client';

import { useCallback, useReducer, useRef } from 'react';
import { rideFacts } from '../assistant/facts';
import { plainExplanation } from '../assistant/template';
import { EXAMPLES } from '../examples/list';
import type { ExampleId, SavedExample } from '../examples/list';
import type { LonLat } from '../geo/geometry';
import type { PlaceMatch } from '../geocoding/types';
import type { FromLoop, RideChange } from '../plan/change';
import { rideFrom } from '../plan/from';
import type { RidePlan } from '../plan/plan';
import type { Explanation, Letter, PlanEvent, PlannedLoop, PlannedRide, Problem, StepId } from '../plan/result'; // prettier-ignore
import type { PlanRequest } from '../plan/run';
import type { CurrentRide } from '../saved/current';
import type { SavedRide } from '../saved/types';
import { CONNECTION, readEvents } from './stream';

export interface Shown {
  /** Tells one result from another, even while its texts are still arriving. */
  key: number;
  ride: PlannedRide;
  /** Null while it is still being written. */
  explanation: Explanation | null;
  example: ExampleId | null;
  /** Everything that was asked, in order: the request, then each change. */
  trail: string[];
  /** The loop this was changed from. */
  before: PlannedLoop | null;
  /** The loop that was selected when this was last on screen. */
  selected: Letter | null;
  /** Set when this was opened from the saved rides. */
  saved: { id: string; name: string } | null;
}

export interface Planning {
  request: string;
  now: StepId;
  /** The latest real progress for each step reached. */
  steps: Partial<Record<StepId, string>>;
  read: Extract<PlanEvent, { type: 'read' }> | null;
  /** The loop being changed, or null for a new ride. */
  changing: PlannedLoop | null;
}

export type Question = Extract<PlanEvent, { type: 'choose-place' | 'choose-road' }>;

export interface PlannerState {
  shown: Shown | null;
  /** Earlier results, so that changes can be undone. The latest is last. */
  past: Shown[];
  planning: Planning | null;
  problem: Problem | null;
  choice: { question: Question; request: string; changing: PlannedLoop | null } | null;
}

type Action =
  | { type: 'start'; request: string; changing?: PlannedLoop; ready?: boolean }
  | { type: 'example'; id: ExampleId; saved: SavedExample }
  | { type: 'open'; saved: SavedRide }
  | { type: 'restore'; current: CurrentRide }
  | { type: 'undo' }
  | { type: 'event'; event: PlanEvent }
  | { type: 'failed'; problem: Problem }
  | { type: 'ended' }
  | { type: 'dismiss' };

/** Far more than anyone will step back through, and little enough to keep in memory. */
const MOST_UNDO = 20;

export function plannerReducer(state: PlannerState, action: Action): PlannerState {
  const idle = { planning: null, problem: null, choice: null };
  const key = (state.shown?.key ?? 0) + 1;
  switch (action.type) {
    case 'start':
      return {
        ...state,
        ...idle,
        planning: { request: action.request, now: action.ready ? 'route' : 'read', steps: {}, read: null, changing: action.changing ?? null }, // prettier-ignore
      };
    case 'example':
      return { ...idle, past: [], shown: exampleShown(action.id, action.saved, key) };
    case 'open': {
      const { id, name, ride, trail, note } = action.saved;
      const { letter } = ride.loops[0]!;
      return {
        ...idle,
        past: [],
        shown: {
          key,
          ride,
          trail,
          explanation: { summary: '', notes: note ? { [letter]: note } : {}, writtenBy: 'template', fallback: null }, // prettier-ignore
          example: null,
          before: null,
          selected: letter,
          saved: { id, name },
        },
      };
    }
    case 'restore':
      return withComparison({
        ...idle,
        past: [],
        shown: { ...action.current, key, example: null, before: null },
      });
    case 'undo': {
      const shown = state.past.at(-1);
      // A new key, because the screen it comes back to isn't the one it left.
      return shown ? { ...idle, past: state.past.slice(0, -1), shown: { ...shown, key } } : state;
    }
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

export const exampleShown = (id: ExampleId, saved: SavedExample, key: number): Shown => ({
  ...saved,
  key,
  example: id,
  trail: [saved.ride.request],
  before: null,
  selected: null,
  saved: null,
});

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
    case 'choose-road':
      return {
        ...state,
        planning: null,
        choice: { question: event, request: planning?.request ?? '', changing: planning?.changing ?? null },
      };
    case 'ride': {
      const { shown, past } = state;
      // The words may name another loop than the selected one, or turn out to ask for a new ride.
      const from = event.ride.change?.from;
      const before = shown?.ride.loops.find((l) => l.letter === from) ?? null;
      return {
        planning: null,
        problem: null,
        choice: null,
        past: before && shown ? [...past, { ...shown, selected: before.letter }].slice(-MOST_UNDO) : [],
        shown: {
          key: (shown?.key ?? 0) + 1,
          ride: event.ride,
          explanation: null,
          example: null,
          trail: [...(before && shown ? shown.trail : []), event.ride.request],
          before,
          selected: null,
          saved: null,
        },
      };
    }
    case 'about':
      return state.shown
        ? { ...state, shown: { ...state.shown, ride: { ...state.shown.ride, about: event.about } } }
        : state;
    case 'explained':
      return state.shown ? { ...state, shown: { ...state.shown, explanation: event.explanation } } : state;
    case 'problem':
      return { ...state, planning: null, choice: null, problem: event.problem };
  }
}

export interface Planner extends PlannerState {
  plan: (request: string, mapCentre: LonLat | null, speedKmh?: number | null) => void;
  carryOn: (from: { request: string; plan: RidePlan; readBy: PlannedRide['readBy']; place: PlaceMatch; speedKmh: number | null }) => void; // prettier-ignore
  /** Changes the ride on screen. With `change` given, by a button, Claude isn't needed. */
  change: (from: ChangeFrom) => void;
  undo: () => void;
  open: (saved: SavedRide) => void;
  /** Puts back the ride that was on screen before the page was reloaded. */
  restore: (current: CurrentRide) => void;
  openExample: (id: ExampleId) => void;
  dismiss: () => void;
}

export interface ChangeFrom {
  message: string;
  loop: PlannedLoop;
  change: RideChange | null;
  /** A clicked part of the loop, for `change` to refer to. */
  section?: FromLoop['roads'][number];
  speedKmh: number | null;
}

export function usePlanner(first: { id: ExampleId; saved: SavedExample }): Planner {
  const [state, dispatch] = useReducer(plannerReducer, {
    planning: null,
    problem: null,
    choice: null,
    past: [],
    shown: exampleShown(first.id, first.saved, 0),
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
    async (body: PlanRequest, changing?: PlannedLoop) => {
      const signal = begin();
      dispatch({
        type: 'start',
        request: body.message,
        ready: !!body.refine?.change,
        ...(changing && { changing }),
      });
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
    (message, mapCentre, speedKmh = null) =>
      void send({ message, mapCentre, speedKmh, carryOn: null, refine: null }),
    [send],
  );

  const carryOn = useCallback<Planner['carryOn']>(
    ({ request, speedKmh, plan: read, readBy, place }) =>
      void send({
        message: request,
        mapCentre: null,
        speedKmh,
        carryOn: { plan: read, readBy, place },
        refine: null,
      }),
    [send],
  );

  const ride = state.shown?.ride ?? null;
  const change = useCallback<Planner['change']>(
    ({ message, loop, change: ready, section, speedKmh }) => {
      if (!ride) return;
      const refine = { from: rideFrom(ride, loop.letter, section), change: ready };
      void send({ message, mapCentre: null, speedKmh, carryOn: null, refine }, loop);
    },
    [ride, send],
  );

  const undo = useCallback(() => {
    begin();
    dispatch({ type: 'undo' });
  }, [begin]);

  const open = useCallback(
    (saved: SavedRide) => {
      begin();
      dispatch({ type: 'open', saved });
    },
    [begin],
  );

  const restore = useCallback((current: CurrentRide) => dispatch({ type: 'restore', current }), []);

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

  return { ...state, plan, carryOn, change, undo, open, restore, openExample, dismiss };
}
