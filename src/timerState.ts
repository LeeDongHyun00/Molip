import type { Timer, TimerSnapshot } from "./api";
import { snapshotElapsedSeconds } from "./domain.js";

export type TimerMutationAction = "start" | "pause" | "resume" | "stop";

export interface TimerIntentInput {
  action: TimerMutationAction;
  taskId?: string;
  elapsedSeconds: number;
  /** Monotonic clock baseline paired with elapsedSeconds for live rendering. */
  observedAt: number;
  /**
   * The wall-clock instant at which the user acted. Keeping this on the
   * command lets the server account for network latency instead of treating
   * request arrival as the pause/stop boundary. It remains null when the
   * client has not received a trustworthy server clock observation yet.
   */
  effectiveAt: string | null;
  /** Stable across retries of this exact command. */
  idempotencyKey: string;
}

export interface TimerDesiredIntent extends TimerIntentInput {
  /** Monotonic only within this client-side queue. */
  sequence: number;
}

export interface TimerCommand extends TimerDesiredIntent {
  effectiveAt: string;
  /**
   * Concurrency preconditions are captured when the command reaches the head
   * of the queue, not when the user clicks. This is what makes a rapid
   * pause -> resume -> stop sequence valid against successive revisions.
   */
  baseRevision: number;
  expectedTimerId: string | null;
}

export interface TimerCommandState {
  /** Last server-authored state; never overwritten by an optimistic intent. */
  canonical: TimerSnapshot | null;
  /** Retained even while older commands are being acknowledged. */
  latestDesiredIntent: TimerDesiredIntent | null;
  latestDesiredSequence: number;
  acknowledgedSequence: number;
  inFlight: TimerCommand | null;
  queued: readonly TimerDesiredIntent[];
}

export function optimisticTimer(
  current: Timer | null,
  action: TimerMutationAction,
  elapsedSeconds: number,
  taskId?: string,
): Timer | null {
  if (action === "stop") return null;
  if (action === "start" && taskId) {
    return {
      id: "pending",
      task_id: taskId,
      status: "running",
      started_at: "",
      segment_started_at: null,
      accumulated_seconds: 0,
    };
  }
  if (!current) return current;
  return {
    ...current,
    status: action === "pause" ? "paused" : "running",
    segment_started_at: null,
    accumulated_seconds: Math.max(0, Math.floor(elapsedSeconds)),
  };
}

export function timerMutationApplied(
  snapshot: TimerSnapshot,
  action: TimerMutationAction,
  taskId?: string,
  baseRevision?: number,
): boolean {
  if (
    baseRevision !== undefined
    && snapshot.revision <= baseRevision
  ) {
    return false;
  }
  if (action === "stop") return snapshot.timer === null;
  if (!snapshot.timer) return false;
  if (taskId && snapshot.timer.task_id !== taskId) return false;
  if (action === "start") return snapshot.timer.status === "running";
  return snapshot.timer.status === (action === "pause" ? "paused" : "running");
}

export function createTimerCommandState(
  canonical: TimerSnapshot | null,
): TimerCommandState {
  return {
    canonical,
    latestDesiredIntent: null,
    latestDesiredSequence: 0,
    acknowledgedSequence: 0,
    inFlight: null,
    queued: [],
  };
}

function pendingTimerIntents(
  state: TimerCommandState,
): readonly TimerDesiredIntent[] {
  return state.inFlight
    ? [state.inFlight, ...state.queued]
    : state.queued;
}

export function visibleTimerForCommandState(
  state: TimerCommandState,
): Timer | null {
  return visibleTimerProjectionForCommandState(state).timer;
}

export function visibleTimerProjectionForCommandState(
  state: TimerCommandState,
): {
  timer: Timer | null;
  elapsedSeconds: number;
  observedAt: number | null;
} {
  const pending = pendingTimerIntents(state);
  const latestPending = pending[pending.length - 1];
  const timer = pending.reduce<Timer | null>(
    (visibleTimer, intent) =>
      optimisticTimer(
        visibleTimer,
        intent.action,
        intent.elapsedSeconds,
        intent.taskId,
    ),
    state.canonical?.timer ?? null,
  );
  return {
    timer,
    elapsedSeconds:
      latestPending?.elapsedSeconds
      ?? (state.canonical ? snapshotElapsedSeconds(state.canonical) : 0),
    observedAt: latestPending?.observedAt ?? null,
  };
}

export function queueTimerIntent(
  state: TimerCommandState,
  input: TimerIntentInput,
): TimerCommandState {
  const sequence = state.latestDesiredSequence + 1;
  const visibleTimer = visibleTimerForCommandState(state);
  const intent: TimerDesiredIntent = {
    ...input,
    taskId: input.taskId ?? visibleTimer?.task_id,
    elapsedSeconds: Math.max(0, Math.floor(input.elapsedSeconds)),
    sequence,
  };
  return {
    ...state,
    latestDesiredIntent: intent,
    latestDesiredSequence: sequence,
    queued: [...state.queued, intent],
  };
}

function intentAlreadySatisfied(
  timer: Timer | null,
  intent: TimerDesiredIntent,
): boolean {
  if (intent.action === "stop") return timer === null;
  if (intent.action === "start") {
    return Boolean(
      timer
      && timer.status === "running"
      && (!intent.taskId || timer.task_id === intent.taskId),
    );
  }
  if (!timer) return false;
  if (intent.taskId && timer.task_id !== intent.taskId) return false;
  return timer.status === (intent.action === "pause" ? "paused" : "running");
}

function commandCanDispatch(
  timer: Timer | null,
  intent: TimerDesiredIntent,
): boolean {
  if (intent.action === "start") return timer === null && Boolean(intent.taskId);
  if (!timer) return false;
  if (intent.taskId && timer.task_id !== intent.taskId) return false;
  if (intent.action === "pause") return timer.status === "running";
  if (intent.action === "resume") return timer.status === "paused";
  return true;
}

export function resolveTimerIntentEffectiveTimes(
  state: TimerCommandState,
  serverNow: string,
  serverObservedAt: number,
): TimerCommandState {
  const serverNowMs = Date.parse(serverNow);
  if (
    !Number.isFinite(serverNowMs)
    || !Number.isFinite(serverObservedAt)
  ) {
    return state;
  }

  const resolvedBySequence = new Map<number, TimerDesiredIntent>();
  let changed = false;
  const resolveIntent = <Intent extends TimerDesiredIntent>(
    intent: Intent,
  ): Intent => {
    if (intent.effectiveAt !== null) return intent;
    const effectiveAtMs =
      serverNowMs + (intent.observedAt - serverObservedAt);
    const effectiveDate = new Date(effectiveAtMs);
    if (Number.isNaN(effectiveDate.getTime())) return intent;
    const resolved = {
      ...intent,
      effectiveAt: effectiveDate.toISOString(),
    } as Intent;
    changed = true;
    resolvedBySequence.set(intent.sequence, resolved);
    return resolved;
  };

  const inFlight = state.inFlight
    ? resolveIntent(state.inFlight)
    : null;
  const queued = state.queued.map(resolveIntent);
  if (!changed) return state;

  return {
    ...state,
    latestDesiredIntent:
      state.latestDesiredIntent
        ? resolvedBySequence.get(state.latestDesiredIntent.sequence)
          ?? state.latestDesiredIntent
        : null,
    inFlight,
    queued,
  };
}

export function dequeueTimerCommand(
  state: TimerCommandState,
): {
  state: TimerCommandState;
  command: TimerCommand | null;
} {
  const canonical = state.canonical;
  if (state.inFlight || !canonical) {
    return { state, command: null };
  }

  let nextState = state;
  let nextIntent = nextState.queued[0];
  while (
    nextIntent
    && intentAlreadySatisfied(canonical.timer, nextIntent)
  ) {
    nextState = {
      ...nextState,
      acknowledgedSequence: Math.max(
        nextState.acknowledgedSequence,
        nextIntent.sequence,
      ),
      queued: nextState.queued.slice(1),
    };
    nextIntent = nextState.queued[0];
  }

  if (
    !nextIntent
    || nextIntent.effectiveAt === null
    || !commandCanDispatch(canonical.timer, nextIntent)
  ) {
    return { state: nextState, command: null };
  }

  const command: TimerCommand = {
    ...nextIntent,
    effectiveAt: nextIntent.effectiveAt,
    baseRevision: canonical.revision,
    expectedTimerId:
      nextIntent.action === "start"
        ? null
        : canonical.timer?.id ?? null,
  };
  return {
    state: {
      ...nextState,
      inFlight: command,
      queued: nextState.queued.slice(1),
    },
    command,
  };
}

export function confirmTimerCommand(
  state: TimerCommandState,
  sequence: number,
  snapshot: TimerSnapshot,
): TimerCommandState {
  const command = state.inFlight;
  if (
    !command
    || command.sequence !== sequence
    || !timerMutationApplied(
      snapshot,
      command.action,
      command.taskId,
      command.baseRevision,
    )
  ) {
    return state;
  }
  return {
    ...state,
    canonical:
      state.canonical && state.canonical.revision > snapshot.revision
        ? state.canonical
        : snapshot,
    acknowledgedSequence: Math.max(state.acknowledgedSequence, sequence),
    inFlight: null,
  };
}

export function discardTimerCommand(
  state: TimerCommandState,
  sequence: number,
  canonical?: TimerSnapshot,
): TimerCommandState {
  if (!state.inFlight || state.inFlight.sequence !== sequence) return state;
  return {
    ...state,
    canonical:
      canonical
      && (
        !state.canonical
        || canonical.revision >= state.canonical.revision
      )
        ? canonical
        : state.canonical,
    inFlight: null,
  };
}

/**
 * Observe canonical server state without attributing it to the local command.
 * Realtime and conflict snapshots can describe the same visible outcome after
 * another client acted, so only a direct idempotent command response may call
 * confirmTimerCommand.
 */
export function observeTimerCanonicalSnapshot(
  state: TimerCommandState,
  snapshot: TimerSnapshot,
): TimerCommandState {
  if (
    state.canonical
    && snapshot.revision < state.canonical.revision
  ) {
    return state;
  }
  return { ...state, canonical: snapshot };
}

export function hasPendingTimerCommands(state: TimerCommandState): boolean {
  return Boolean(state.inFlight || state.queued.length > 0);
}
