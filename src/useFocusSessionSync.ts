import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";

import { api, type TimerSnapshot } from "./api";
import { translate as t } from "./i18n";
import { getSupabaseClient } from "./supabase";

export type FocusSyncReason =
  | "initial"
  | "realtime"
  | "subscribed"
  | "reconnected"
  | "focus"
  | "visible"
  | "online"
  | "poll"
  | "conflict"
  | "mutation"
  | "completion"
  | "task-refresh";

export interface FocusTimerTransition {
  previous: TimerSnapshot | null;
  current: TimerSnapshot;
  taskIds: readonly string[];
  requiresTaskRefresh: boolean;
}

export function focusTransitionAffectsReports(
  transition: FocusTimerTransition,
): boolean {
  if (transition.requiresTaskRefresh) return true;
  const previousTimer = transition.previous?.timer ?? null;
  const currentTimer = transition.current.timer;
  if (!previousTimer) return false;
  if (!currentTimer) return true;
  return (
    previousTimer.id === currentTimer.id
    && previousTimer.status === "running"
    && currentTimer.status === "paused"
  );
}

export function timerTransitionTaskIds(
  previous: TimerSnapshot | null,
  current: TimerSnapshot,
): string[] {
  const previousTimer = previous?.timer ?? null;
  const currentTimer = current.timer;
  if (
    previousTimer?.id === currentTimer?.id
    && previousTimer?.status === currentTimer?.status
  ) {
    return [];
  }

  return [...new Set(
    [previousTimer?.task_id, currentTimer?.task_id].filter(
      (taskId): taskId is string => Boolean(taskId),
    ),
  )];
}

export function timerSnapshotIsNewer(
  current: TimerSnapshot | null,
  candidate: TimerSnapshot,
): boolean {
  if (!current) return true;
  if (candidate.revision !== current.revision) {
    return candidate.revision > current.revision;
  }
  const currentObservedAt = Date.parse(current.server_now);
  const candidateObservedAt = Date.parse(candidate.server_now);
  return (
    Number.isFinite(candidateObservedAt)
    && (
      !Number.isFinite(currentObservedAt)
      || candidateObservedAt > currentObservedAt
    )
  );
}

export interface FocusSessionCoordinatorOptions {
  readCurrent: () => Promise<TimerSnapshot>;
  applySnapshot: (
    snapshot: TimerSnapshot,
    previous: TimerSnapshot | null,
  ) => void;
  onTransition?: (transition: FocusTimerTransition) => void;
  onError?: (error: unknown, reason: FocusSyncReason) => void;
}

export interface FinishFocusMutationOptions {
  /** Force a canonical read even when no invalidation arrived mid-mutation. */
  reconcile?: boolean;
  reason?: Extract<FocusSyncReason, "mutation" | "conflict" | "completion">;
}

export interface FocusMutationLease {
  /**
   * Finish the exact coordinator mutation that created this lease. Calling
   * finish more than once is harmless and returns the first result.
   */
  finish(options?: FinishFocusMutationOptions): Promise<boolean>;
}

export interface FocusSessionCoordinator {
  applyCanonical(snapshot: TimerSnapshot): boolean;
  reconcile(reason?: FocusSyncReason): Promise<boolean>;
  invalidate(reason?: FocusSyncReason): Promise<boolean>;
  beginMutation(): FocusMutationLease;
  getRevision(): number;
  getSnapshot(): TimerSnapshot | null;
  dispose(): void;
}

export interface RealtimeAuthGeneration {
  apply(setAuth: () => void | PromiseLike<void>): Promise<boolean>;
  invalidate(): void;
  isCurrent(): boolean;
}

export interface RealtimeAuthCoordinator {
  claim(): RealtimeAuthGeneration;
}

/**
 * Supabase Realtime authentication is client-global. Serialize token writes and
 * make each write generation-aware so a slow, stale owner can never complete
 * after the newest owner and leave the singleton authenticated as the old user.
 */
export function createRealtimeAuthCoordinator(): RealtimeAuthCoordinator {
  let currentGeneration = 0;
  let authQueue = Promise.resolve();

  return {
    claim() {
      const generation = ++currentGeneration;
      return {
        apply(setAuth) {
          const operation = authQueue.then(async () => {
            if (generation !== currentGeneration) return false;
            await setAuth();
            return generation === currentGeneration;
          });
          authQueue = operation.then(
            () => undefined,
            () => undefined,
          );
          return operation;
        },
        invalidate() {
          if (generation === currentGeneration) currentGeneration += 1;
        },
        isCurrent: () => generation === currentGeneration,
      };
    },
  };
}

export interface FocusLifecycleBurstCoalescer {
  signal(reason: Extract<FocusSyncReason, "focus" | "visible">): void;
  dispose(): void;
}

export interface FocusRealtimeSetupRetry {
  start(): void;
  retryNow(): void;
  rearm(): void;
  dispose(): void;
}

export interface FocusRealtimeSetupRetryOptions {
  setup(signal: AbortSignal): Promise<void>;
  onError?: (error: unknown) => void;
  schedule(callback: () => void, delayMs: number): number;
  cancel(handle: number): void;
  retryDelaysMs?: readonly number[];
}

const FOCUS_REALTIME_RETRY_DELAYS_MS = [
  1_000,
  5_000,
  15_000,
  30_000,
] as const;

export const FOCUS_REALTIME_SESSION_READ_TIMEOUT_MS = 5_000;
const FOCUS_REALTIME_SUBSCRIBE_TIMEOUT_MS = 15_000;
const FOCUS_REALTIME_REMOVE_TIMEOUT_MS = 5_000;

export class FocusRealtimeSessionReadTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Realtime session lookup timed out after ${timeoutMs}ms`);
    this.name = "FocusRealtimeSessionReadTimeoutError";
  }
}

class FocusRealtimeSetupOperationTimeoutError extends Error {
  constructor(operation: string, timeoutMs: number) {
    super(`${operation} timed out after ${timeoutMs}ms`);
    this.name = "FocusRealtimeSetupOperationTimeoutError";
  }
}

function focusRealtimeSessionReadAbortError(): Error {
  const error = new Error("Realtime session lookup was aborted");
  error.name = "AbortError";
  return error;
}

async function waitForFocusRealtimeOperation<Result>(
  operation: () => Promise<Result>,
  signal: AbortSignal,
  timeoutMs: number,
  timeoutError: () => Error,
): Promise<Result> {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new RangeError("timeoutMs must be a finite non-negative number");
  }
  if (signal.aborted) throw focusRealtimeSessionReadAbortError();

  let timer: ReturnType<typeof setTimeout> | null = null;
  let abort: (() => void) | null = null;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(timeoutError()),
          Math.min(timeoutMs, 2_147_483_647),
        );
      }),
      new Promise<never>((_, reject) => {
        abort = () => reject(focusRealtimeSessionReadAbortError());
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (abort) signal.removeEventListener("abort", abort);
  }
}

/**
 * Supabase Auth does not accept an AbortSignal for getSession. Race that
 * read-only lookup against both the setup lifetime and a deadline so one
 * wedged Auth client cannot permanently occupy Realtime's single-flight retry.
 */
export async function readFocusRealtimeSessionWithin<Result>(
  read: () => Promise<Result>,
  signal: AbortSignal,
  timeoutMs = FOCUS_REALTIME_SESSION_READ_TIMEOUT_MS,
): Promise<Result> {
  return waitForFocusRealtimeOperation(
    read,
    signal,
    timeoutMs,
    () => new FocusRealtimeSessionReadTimeoutError(timeoutMs),
  );
}

/**
 * Keeps Realtime setup single-flight for one mounted account lifetime. Failed
 * Auth/channel attempts retry indefinitely with a capped delay; lifecycle
 * recovery can bring the next attempt forward without leaving the old attempt
 * or its scheduled retry alive.
 */
export function createFocusRealtimeSetupRetry(
  options: FocusRealtimeSetupRetryOptions,
): FocusRealtimeSetupRetry {
  const configuredDelays = options.retryDelaysMs?.length
    ? options.retryDelaysMs
    : FOCUS_REALTIME_RETRY_DELAYS_MS;
  const retryDelays = configuredDelays.map((delay) =>
    Math.max(0, Math.min(delay, 2_147_483_647))
  );
  let active = true;
  let complete = false;
  let failureCount = 0;
  let retryHandle: number | null = null;
  let attempt: Promise<void> | null = null;
  let attemptAbort: AbortController | null = null;
  let immediateRestartQueued = false;

  const clearRetry = () => {
    if (retryHandle === null) return;
    options.cancel(retryHandle);
    retryHandle = null;
  };

  const scheduleRetry = () => {
    const delay = retryDelays[
      Math.min(failureCount, retryDelays.length - 1)
    ];
    failureCount += 1;
    retryHandle = options.schedule(() => {
      retryHandle = null;
      runAttempt();
    }, delay);
  };

  const runAttempt = () => {
    if (!active || complete || attempt) return;
    clearRetry();
    const abortController = new AbortController();
    attemptAbort = abortController;

    const operation = Promise.resolve()
      .then(() => options.setup(abortController.signal))
      .then(() => {
        if (!active || abortController.signal.aborted) return;
        complete = true;
        failureCount = 0;
      })
      .catch((error: unknown) => {
        if (!active || abortController.signal.aborted) return;
        options.onError?.(error);
        scheduleRetry();
      })
      .finally(() => {
        if (attempt === operation) attempt = null;
        if (attemptAbort === abortController) attemptAbort = null;
      });
    attempt = operation;
  };

  const restartAttempt = () => {
    clearRetry();
    if (immediateRestartQueued) return;
    if (attempt) {
      const supersededAbort = attemptAbort;
      attempt = null;
      attemptAbort = null;
      supersededAbort?.abort();
    }
    immediateRestartQueued = true;
    void Promise.resolve().then(() => {
      immediateRestartQueued = false;
      runAttempt();
    });
  };

  return {
    start: runAttempt,
    retryNow() {
      if (!active || complete) return;
      restartAttempt();
    },
    rearm() {
      if (!active) return;
      complete = false;
      clearRetry();
      if (attempt) {
        const supersededAbort = attemptAbort;
        attempt = null;
        attemptAbort = null;
        supersededAbort?.abort();
      }
      scheduleRetry();
    },
    dispose() {
      if (!active) return;
      active = false;
      immediateRestartQueued = false;
      clearRetry();
      attemptAbort?.abort();
      attemptAbort = null;
    },
  };
}

/**
 * Browsers commonly emit visibilitychange and focus for one tab restoration.
 * Coalesce only that lifecycle pair; Realtime and reconnect invalidations still
 * reach the coordinator immediately and preserve its trailing-read guarantee.
 */
export function createFocusLifecycleBurstCoalescer(
  dispatch: (reason: Extract<FocusSyncReason, "focus" | "visible">) => void,
  schedule: (callback: () => void) => number,
  cancel: (handle: number) => void,
): FocusLifecycleBurstCoalescer {
  let pendingHandle: number | null = null;
  let pendingReason: Extract<FocusSyncReason, "focus" | "visible"> | null = null;

  return {
    signal(reason) {
      pendingReason ??= reason;
      if (pendingHandle !== null) return;
      pendingHandle = schedule(() => {
        const reasonToDispatch = pendingReason;
        pendingHandle = null;
        pendingReason = null;
        if (reasonToDispatch) dispatch(reasonToDispatch);
      });
    },
    dispose() {
      if (pendingHandle !== null) cancel(pendingHandle);
      pendingHandle = null;
      pendingReason = null;
    },
  };
}

const realtimeAuthCoordinators = new WeakMap<object, RealtimeAuthCoordinator>();
let focusRealtimeChannelSequence = 0;

function realtimeAuthCoordinatorFor(client: object): RealtimeAuthCoordinator {
  const existing = realtimeAuthCoordinators.get(client);
  if (existing) return existing;
  const coordinator = createRealtimeAuthCoordinator();
  realtimeAuthCoordinators.set(client, coordinator);
  return coordinator;
}

/**
 * Serializes canonical reads and revision-gates every response. The coordinator
 * is intentionally independent from React and the DOM so two-client races and
 * reconnect behavior can be exercised with deterministic transports.
 */
export function createFocusSessionCoordinator(
  options: FocusSessionCoordinatorOptions,
): FocusSessionCoordinator {
  let latestSnapshot: TimerSnapshot | null = null;
  let mutationDepth = 0;
  let deferredInvalidation = false;
  let queuedRead = false;
  let readLoop: Promise<boolean> | null = null;
  let disposed = false;

  const applyCanonical = (snapshot: TimerSnapshot): boolean => {
    if (disposed || !timerSnapshotIsNewer(latestSnapshot, snapshot)) {
      return false;
    }
    const previous = latestSnapshot;
    latestSnapshot = snapshot;
    options.applySnapshot(snapshot, previous);
    const taskIds = timerTransitionTaskIds(previous, snapshot);
    const requiresTaskRefresh = previous === null
      ? snapshot.revision > 0
      : snapshot.revision > previous.revision
        && (
          snapshot.revision > previous.revision + 1
          || taskIds.length === 0
        );
    if (taskIds.length > 0 || requiresTaskRefresh) {
      options.onTransition?.({
        previous,
        current: snapshot,
        taskIds,
        requiresTaskRefresh,
      });
    }
    return true;
  };

  const reconcile = (
    reason: FocusSyncReason = "realtime",
  ): Promise<boolean> => {
    if (disposed) return Promise.resolve(false);
    if (mutationDepth > 0) {
      deferredInvalidation = true;
      return Promise.resolve(false);
    }

    queuedRead = true;
    if (readLoop) return readLoop;

    const pendingLoop = (async () => {
      let applied = false;
      let firstError: unknown;
      while (queuedRead && !disposed) {
        if (mutationDepth > 0) {
          deferredInvalidation = true;
          break;
        }
        queuedRead = false;
        try {
          const snapshot = await options.readCurrent();
          if (disposed) break;
          if (mutationDepth > 0) {
            deferredInvalidation = true;
            continue;
          }
          applied = applyCanonical(snapshot) || applied;
        } catch (error) {
          firstError ??= error;
          options.onError?.(error, reason);
        }
      }
      if (firstError && !applied) throw firstError;
      return applied;
    })();
    readLoop = pendingLoop.finally(() => {
      readLoop = null;
      if (queuedRead && !disposed && mutationDepth === 0) {
        void reconcile(reason).catch(() => {
          // onError already observed this failed recovery attempt.
        });
      }
    });
    return readLoop;
  };

  const finishMutation = async (
    finishOptions: FinishFocusMutationOptions = {},
  ): Promise<boolean> => {
    if (disposed) return false;
    mutationDepth = Math.max(0, mutationDepth - 1);
    if (mutationDepth > 0) return false;
    const shouldReconcile =
      deferredInvalidation || finishOptions.reconcile === true;
    deferredInvalidation = false;
    if (!shouldReconcile) return false;
    return reconcile(finishOptions.reason ?? "mutation");
  };

  return {
    applyCanonical,
    reconcile,
    invalidate(reason = "realtime") {
      if (disposed) return Promise.resolve(false);
      if (mutationDepth > 0) {
        deferredInvalidation = true;
        return Promise.resolve(false);
      }
      return reconcile(reason);
    },
    beginMutation() {
      if (disposed) {
        return { finish: async () => false };
      }
      mutationDepth += 1;
      let finishResult: Promise<boolean> | null = null;
      return {
        finish(finishOptions) {
          finishResult ??= finishMutation(finishOptions);
          return finishResult;
        },
      };
    },
    getRevision: () => latestSnapshot?.revision ?? -1,
    getSnapshot: () => latestSnapshot,
    dispose() {
      disposed = true;
      queuedRead = false;
      deferredInvalidation = false;
    },
  };
}

export interface UseFocusSessionSyncOptions {
  userId: string | null;
  applySnapshot: (snapshot: TimerSnapshot) => void;
  onTransition?: (transition: FocusTimerTransition) => void;
  onError?: (error: unknown, reason: FocusSyncReason) => void;
  pollIntervalMs?: number;
}

export interface UseFocusSessionSyncResult {
  applyCanonical(snapshot: TimerSnapshot): boolean;
  reconcile(reason?: FocusSyncReason): Promise<boolean>;
  beginMutation(): FocusMutationLease;
  getRevision(): number;
  getSnapshot(): TimerSnapshot | null;
}

export function useFocusSessionSync(
  options: UseFocusSessionSyncOptions,
): UseFocusSessionSyncResult {
  const callbacksRef = useRef(options);
  callbacksRef.current = options;
  const mountedRef = useRef(false);
  const deferredDisposalsRef = useRef(
    new Map<FocusSessionCoordinator, number>(),
  );
  const realtimeSetupRef = useRef<FocusRealtimeSetupRetry | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const coordinator = useMemo(
    () => {
      const ownerId = options.userId;
      return ownerId
        ? createFocusSessionCoordinator({
            readCurrent: () =>
              api.timer({ expectedOwnerId: options.userId ?? undefined }),
            applySnapshot: (snapshot) => {
              if (
                mountedRef.current
                && callbacksRef.current.userId === ownerId
              ) {
                callbacksRef.current.applySnapshot(snapshot);
              }
            },
            onTransition: (transition) => {
              if (
                mountedRef.current
                && callbacksRef.current.userId === ownerId
              ) {
                callbacksRef.current.onTransition?.(transition);
              }
            },
            onError: (error, reason) => {
              if (
                mountedRef.current
                && callbacksRef.current.userId === ownerId
              ) {
                callbacksRef.current.onError?.(error, reason);
              }
            },
          })
        : null;
    },
    [options.userId],
  );
  const coordinatorRef = useRef(coordinator);
  coordinatorRef.current = coordinator;

  const signal = useCallback((
    reason: FocusSyncReason,
  ) => {
    void coordinator?.invalidate(reason).catch(() => {
      // The coordinator already reports through onError. Polling and the next
      // lifecycle signal remain available as recovery paths.
    });
  }, [coordinator]);

  useEffect(() => {
    if (!coordinator || !options.userId) return;
    const pendingDisposal = deferredDisposalsRef.current.get(coordinator);
    if (pendingDisposal !== undefined) {
      window.clearTimeout(pendingDisposal);
      deferredDisposalsRef.current.delete(coordinator);
    }
    const client = getSupabaseClient();
    const authGeneration = realtimeAuthCoordinatorFor(client.realtime).claim();
    let active = true;
    let subscribedOnce = false;
    let postSubscribeReconciles: number[] = [];
    let channel: ReturnType<typeof client.channel> | null = null;
    let setupRetry: FocusRealtimeSetupRetry | null = null;
    const removedChannels = new WeakSet<object>();
    const removeRealtimeChannel = (
      target: ReturnType<typeof client.channel>,
    ): Promise<void> => {
      if (channel === target) channel = null;
      if (removedChannels.has(target)) return Promise.resolve();
      removedChannels.add(target);
      return Promise.resolve().then(() => client.removeChannel(target)).then(
        () => undefined,
        () => undefined,
      );
    };

    const setupRealtime = async (abortSignal: AbortSignal) => {
      let nextChannel: ReturnType<typeof client.channel> | null = null;
      try {
        const { data, error } = await readFocusRealtimeSessionWithin(
          () => client.auth.getSession(),
          abortSignal,
        );
        if (
          abortSignal.aborted
          || !active
          || !authGeneration.isCurrent()
        ) {
          return;
        }
        if (error) throw error;
        if (!data.session) throw new Error(t("Realtime 인증 세션이 없습니다."));
        if (data.session.user.id !== options.userId) {
          throw new Error(
            t("Realtime 인증 사용자와 현재 사용자가 일치하지 않습니다."),
          );
        }
        const authenticated = await authGeneration.apply(() =>
          waitForFocusRealtimeOperation(
            // Resolve through Supabase's accessToken callback at execution
            // time. A token captured above can already be stale if Auth
            // refreshes while this generation waits for an older auth write.
            () => client.realtime.setAuth(),
            abortSignal,
            FOCUS_REALTIME_SESSION_READ_TIMEOUT_MS,
            () =>
              new FocusRealtimeSetupOperationTimeoutError(
                "Realtime authentication",
                FOCUS_REALTIME_SESSION_READ_TIMEOUT_MS,
              ),
          )
        );
        if (
          abortSignal.aborted
          || !active
          || !authenticated
          || !authGeneration.isCurrent()
        ) {
          return;
        }

        // Postgres Changes is authorized by the focus_states SELECT policy and
        // narrowed again by user_id. Setting Realtime's `private` channel flag
        // would additionally require realtime.messages Broadcast/Presence
        // policies, which are unrelated to this database-change subscription.
        // A leaving Realtime channel can remain registered until its server
        // acknowledgement or timeout. Give every attempt a unique topic so
        // recovery never receives that terminal channel back from the client.
        focusRealtimeChannelSequence += 1;
        nextChannel = client.channel(
          `focus:${options.userId}:${focusRealtimeChannelSequence}`,
        );
        nextChannel
          .on(
            "postgres_changes",
            {
              event: "INSERT",
              schema: "public",
              table: "focus_states",
              filter: `user_id=eq.${options.userId}`,
            },
            () => signal("realtime"),
          )
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "focus_states",
              filter: `user_id=eq.${options.userId}`,
            },
            () => signal("realtime"),
          );
        const subscribingChannel = nextChannel;
        if (
          abortSignal.aborted
          || !active
          || !authGeneration.isCurrent()
        ) {
          await removeRealtimeChannel(subscribingChannel);
          return;
        }
        channel = subscribingChannel;

        await waitForFocusRealtimeOperation(
          () =>
            new Promise<void>((resolve, reject) => {
              let initialSettled = false;
              let terminalHandled = false;
              const rejectInitial = (error: unknown) => {
                if (initialSettled) return;
                initialSettled = true;
                reject(error);
              };

              try {
                subscribingChannel.subscribe((status) => {
                  if (
                    abortSignal.aborted
                    || !active
                    || !authGeneration.isCurrent()
                    || channel !== subscribingChannel
                  ) {
                    return;
                  }
                  if (status === "SUBSCRIBED") {
                    if (!initialSettled) {
                      initialSettled = true;
                      resolve();
                    }
                    const reason = subscribedOnce
                      ? "reconnected"
                      : "subscribed";
                    signal(reason);
                    for (const handle of postSubscribeReconciles) {
                      window.clearTimeout(handle);
                    }
                    postSubscribeReconciles = [];
                    // Postgres Changes can acknowledge the channel while a cold
                    // replication tenant is still finishing startup. Two bounded
                    // canonical reads close that subscribe/read gap without relying
                    // on an event that may have occurred during startup.
                    postSubscribeReconciles = [2_500, 10_000].map((delay) =>
                      window.setTimeout(() => {
                        if (active) signal(reason);
                      }, delay)
                    );
                    subscribedOnce = true;
                    return;
                  }
                  if (
                    status === "CHANNEL_ERROR"
                    || status === "TIMED_OUT"
                    || status === "CLOSED"
                  ) {
                    if (!initialSettled) {
                      rejectInitial(
                        new Error(
                          t(
                            "Realtime 구독 설정에 실패했습니다. ({status})",
                            { status },
                          ),
                        ),
                      );
                      return;
                    }
                    if (terminalHandled) return;
                    terminalHandled = true;
                    for (const handle of postSubscribeReconciles) {
                      window.clearTimeout(handle);
                    }
                    postSubscribeReconciles = [];
                    const removal = removeRealtimeChannel(subscribingChannel);
                    void waitForFocusRealtimeOperation(
                      () => removal,
                      abortSignal,
                      FOCUS_REALTIME_REMOVE_TIMEOUT_MS,
                      () =>
                        new FocusRealtimeSetupOperationTimeoutError(
                          "Realtime channel removal",
                          FOCUS_REALTIME_REMOVE_TIMEOUT_MS,
                        ),
                    ).catch(() => undefined).then(() => {
                      if (
                        active
                        && authGeneration.isCurrent()
                        && callbacksRef.current.userId === options.userId
                      ) {
                        setupRetry?.rearm();
                      }
                    });
                  }
                });
              } catch (error) {
                rejectInitial(error);
              }
            }),
          abortSignal,
          FOCUS_REALTIME_SUBSCRIBE_TIMEOUT_MS,
          () =>
            new FocusRealtimeSetupOperationTimeoutError(
              "Realtime subscription",
              FOCUS_REALTIME_SUBSCRIBE_TIMEOUT_MS,
            ),
        );
      } catch (error) {
        if (nextChannel) {
          const removal = removeRealtimeChannel(nextChannel);
          await waitForFocusRealtimeOperation(
            () => removal,
            abortSignal,
            FOCUS_REALTIME_REMOVE_TIMEOUT_MS,
            () =>
              new FocusRealtimeSetupOperationTimeoutError(
                "Realtime channel removal",
                FOCUS_REALTIME_REMOVE_TIMEOUT_MS,
              ),
          ).catch(() => undefined);
        }
        throw error;
      }
    };

    const retry = createFocusRealtimeSetupRetry({
      setup: setupRealtime,
      onError(error) {
        if (
          active
          && authGeneration.isCurrent()
          && callbacksRef.current.userId === options.userId
        ) {
          callbacksRef.current.onError?.(error, "subscribed");
        }
      },
      schedule: (callback, delayMs) =>
        window.setTimeout(callback, delayMs),
      cancel: (handle) => window.clearTimeout(handle),
    });
    setupRetry = retry;
    realtimeSetupRef.current = retry;
    retry.start();

    return () => {
      active = false;
      if (realtimeSetupRef.current === retry) {
        realtimeSetupRef.current = null;
      }
      retry.dispose();
      authGeneration.invalidate();
      for (const handle of postSubscribeReconciles) {
        window.clearTimeout(handle);
      }
      postSubscribeReconciles = [];
      if (channel) void removeRealtimeChannel(channel);
      const disposal = window.setTimeout(() => {
        deferredDisposalsRef.current.delete(coordinator);
        if (
          !mountedRef.current
          || coordinatorRef.current !== coordinator
        ) {
          coordinator.dispose();
        }
      }, 0);
      deferredDisposalsRef.current.set(coordinator, disposal);
    };
  }, [coordinator, options.userId, signal]);

  useEffect(() => {
    if (!coordinator || !options.userId) return;
    const lifecycleSignals = createFocusLifecycleBurstCoalescer(
      signal,
      (callback) => window.setTimeout(callback, 50),
      (handle) => window.clearTimeout(handle),
    );
    const reconcileWhenFocused = () => {
      realtimeSetupRef.current?.retryNow();
      lifecycleSignals.signal("focus");
    };
    const reconcileWhenOnline = () => {
      realtimeSetupRef.current?.retryNow();
      signal("online");
    };
    const reconcileWhenVisible = () => {
      if (document.visibilityState === "visible") {
        lifecycleSignals.signal("visible");
      }
    };
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") signal("poll");
    }, Math.max(5_000, options.pollIntervalMs ?? 30_000));

    window.addEventListener("focus", reconcileWhenFocused);
    window.addEventListener("online", reconcileWhenOnline);
    document.addEventListener("visibilitychange", reconcileWhenVisible);
    return () => {
      window.removeEventListener("focus", reconcileWhenFocused);
      window.removeEventListener("online", reconcileWhenOnline);
      document.removeEventListener("visibilitychange", reconcileWhenVisible);
      window.clearInterval(poll);
      lifecycleSignals.dispose();
    };
  }, [coordinator, options.pollIntervalMs, options.userId, signal]);

  return useMemo(() => ({
    applyCanonical: (snapshot: TimerSnapshot) =>
      coordinatorRef.current?.applyCanonical(snapshot) ?? false,
    reconcile: (reason: FocusSyncReason = "realtime") =>
      coordinatorRef.current?.reconcile(reason) ?? Promise.resolve(false),
    beginMutation: () =>
      coordinatorRef.current?.beginMutation()
      ?? { finish: async () => false },
    getRevision: () => coordinatorRef.current?.getRevision() ?? -1,
    getSnapshot: () => coordinatorRef.current?.getSnapshot() ?? null,
  }), []);
}
