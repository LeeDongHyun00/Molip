import {
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";

import type { Task } from "./api";
import {
  acknowledgeTaskDraftSave,
  bindDraftFlushEvents,
  createDraftFlushScheduler,
  createTaskDraft,
  createTaskMutationQueue,
  discardTaskDraft,
  editTaskDraft,
  mergeServerTaskIntoDraft,
  parseTaskDraftSafetyRecord,
  recoverTaskDraft,
  setTaskDraftStatus,
  taskDraftPatch,
  taskDraftSafetyRecord,
  taskPatchIsEmpty,
  taskVersion,
  type DraftFlushScheduler,
  type DraftFlushEventOptions,
  type TaskDraft,
  type TaskMutationContext,
  type TaskMutationQueue,
  type TaskDraftChanges,
} from "./taskState";

export type TaskDraftSafetyStorage =
  Pick<Storage, "getItem" | "setItem" | "removeItem">
  & Partial<Pick<Storage, "key" | "length">>;

export interface TaskDraftSafetyStore {
  storage: TaskDraftSafetyStorage;
  /**
   * Must be scoped to the signed-in user, for example
   * `molip:${userId}:task-draft:${taskId}`.
   */
  keyForTask: (taskId: string) => string;
  /**
   * Prefix shared by this account's draft keys. When omitted it is derived by
   * calling `keyForTask("")`. A non-empty prefix is required before sweeping.
   */
  keyPrefix?: string;
}

export interface TaskDraftSafetySweepResult {
  inspected: number;
  removed: number;
}

export const TASK_DRAFT_RETENTION_SWEEP_INTERVAL_MS = 6 * 60 * 60_000;
export const TASK_DRAFT_RETENTION_VISIBILITY_MIN_INTERVAL_MS = 60_000;
const MOLIP_TASK_DRAFT_KEY_PATTERN =
  /^molip:([^:]+):task-draft:(.*)$/;

function snapshotStorageKeys(
  storage: TaskDraftSafetyStorage,
  includes: (key: string) => boolean,
): string[] | null {
  const keys: string[] = [];
  try {
    if (
      typeof storage.key !== "function"
      || typeof storage.length !== "number"
    ) {
      return null;
    }
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null && includes(key)) keys.push(key);
    }
    return keys;
  } catch {
    return null;
  }
}

function removeObservedStorageValue(
  storage: TaskDraftSafetyStorage,
  key: string,
  observedValue: string,
): boolean {
  try {
    // Do not erase a fresh record written by another tab after this sweep read
    // the old value. Web Storage has no compare-and-delete primitive, so this
    // second read is the narrowest safe best-effort boundary available here.
    if (storage.getItem(key) !== observedValue) return false;
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Removes only invalid or retention-expired records belonging to this store's
 * account prefix. Keys are snapshotted before deletion because Web Storage
 * indices shift when an item is removed.
 */
export function sweepTaskDraftSafetyStore(
  safetyStore: TaskDraftSafetyStore,
  nowMs = Date.now(),
): TaskDraftSafetySweepResult {
  const { storage } = safetyStore;
  let prefix: string;
  try {
    prefix = safetyStore.keyPrefix ?? safetyStore.keyForTask("");
  } catch {
    return { inspected: 0, removed: 0 };
  }
  if (!prefix) return { inspected: 0, removed: 0 };
  const accountKeys = snapshotStorageKeys(
    storage,
    (key) => key.startsWith(prefix),
  );
  if (!accountKeys) {
    return { inspected: 0, removed: 0 };
  }

  let removed = 0;
  for (const key of accountKeys) {
    try {
      const rawRecord = storage.getItem(key);
      if (rawRecord === null) continue;
      const record = parseTaskDraftSafetyRecord(
        rawRecord,
        nowMs,
      );
      if (record && safetyStore.keyForTask(record.taskId) === key) continue;
      if (removeObservedStorageValue(storage, key, rawRecord)) removed += 1;
    } catch {
      // A blocked or concurrently changed storage entry is best-effort only.
    }
  }
  return { inspected: accountKeys.length, removed };
}

/**
 * Applies retention to every Molip account draft present in this browser.
 * Valid drafts for signed-out accounts remain untouched; only malformed,
 * key-mismatched, future-dated, or expired values are removed.
 */
export function sweepAllTaskDraftSafetyStores(
  storage: TaskDraftSafetyStorage,
  nowMs = Date.now(),
): TaskDraftSafetySweepResult {
  const draftKeys = snapshotStorageKeys(
    storage,
    (key) => MOLIP_TASK_DRAFT_KEY_PATTERN.test(key),
  );
  if (!draftKeys) return { inspected: 0, removed: 0 };

  let removed = 0;
  for (const key of draftKeys) {
    try {
      const rawRecord = storage.getItem(key);
      if (rawRecord === null) continue;
      const taskId = MOLIP_TASK_DRAFT_KEY_PATTERN.exec(key)?.[2] ?? null;
      const record = parseTaskDraftSafetyRecord(rawRecord, nowMs);
      if (record && taskId !== null && record.taskId === taskId) continue;
      if (removeObservedStorageValue(storage, key, rawRecord)) removed += 1;
    } catch {
      // Browser cleanup is best-effort and must not block another account.
    }
  }
  return { inspected: draftKeys.length, removed };
}

interface TaskDraftRetentionClock {
  now: () => number;
  setInterval: (
    callback: () => void,
    delayMs: number,
  ) => ReturnType<typeof setInterval>;
  clearInterval: (handle: ReturnType<typeof setInterval>) => void;
}

export interface TaskDraftRetentionLifecycleOptions
  extends DraftFlushEventOptions {
  clock?: TaskDraftRetentionClock;
  periodicMs?: number;
  visibilityMinIntervalMs?: number;
}

/**
 * Sweeps once on startup, periodically while the app remains open, and when a
 * long-backgrounded tab becomes visible. This bounds retention without
 * repeatedly scanning storage during normal editing.
 */
export function bindTaskDraftSafetyRetentionLifecycle(
  sweep: () => void,
  options: TaskDraftRetentionLifecycleOptions = {},
): () => void {
  const documentTarget =
    options.documentTarget
    ?? (typeof document === "undefined" ? undefined : document);
  const clock = options.clock ?? {
    now: Date.now,
    setInterval: (callback: () => void, delayMs: number) =>
      setInterval(callback, delayMs),
    clearInterval: (handle: ReturnType<typeof setInterval>) =>
      clearInterval(handle),
  };
  const periodicMs = Math.max(
    1,
    options.periodicMs ?? TASK_DRAFT_RETENTION_SWEEP_INTERVAL_MS,
  );
  const visibilityMinIntervalMs = Math.max(
    0,
    options.visibilityMinIntervalMs
      ?? TASK_DRAFT_RETENTION_VISIBILITY_MIN_INTERVAL_MS,
  );
  let lastSweepAt = Number.NEGATIVE_INFINITY;

  const runSweep = (force = false) => {
    const nowMs = clock.now();
    if (
      !force
      && Number.isFinite(nowMs)
      && nowMs >= lastSweepAt
      && nowMs - lastSweepAt < visibilityMinIntervalMs
    ) {
      return;
    }
    try {
      sweep();
    } catch {
      // Browser storage cleanup must never prevent the editor from mounting.
    } finally {
      lastSweepAt = nowMs;
    }
  };
  const onVisibilityChange = () => {
    if (documentTarget?.visibilityState === "visible") runSweep();
  };

  runSweep(true);
  const interval = clock.setInterval(() => runSweep(true), periodicMs);
  documentTarget?.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    documentTarget?.removeEventListener(
      "visibilitychange",
      onVisibilityChange,
    );
    clock.clearInterval(interval);
  };
}

export interface UseTaskDraftSyncOptions {
  saveTask: (
    taskId: string,
    changes: TaskDraftChanges,
    context: TaskMutationContext,
  ) => Promise<Task>;
  /**
   * Defaults to true. When false, edits remain local until an explicit
   * `flushTask`, `flushTaskFully`, or `flushAll` call. Lifecycle events and
   * unmount never submit a manual draft.
   */
  autoSave?: boolean;
  debounceMs?: number;
  maxWaitMs?: number;
  safetyStore?: TaskDraftSafetyStore;
  /**
   * Prevents autosave while a draft is an incomplete intermediate value.
   * Returning false keeps the draft dirty and stored locally.
   */
  canFlush?: (draft: TaskDraft) => boolean;
  /**
   * A conditional write conflict must be rebased on the canonical server task
   * before the UI offers keep-local/accept-server choices.
   */
  loadLatestTaskOnConflict?: (taskId: string) => Promise<Task>;
  onLatestTaskLoaded?: (task: Task) => void;
  isConflict?: (error: unknown) => boolean;
  onSaveError?: (error: unknown, taskId: string) => void;
}

export interface RegisterTaskOptions {
  recoverSafetyDraft?: boolean;
}

export interface UseTaskDraftSyncResult {
  /**
   * Drafts live in an external store so a keystroke re-renders only the
   * components that subscribe through `useTaskDraft`/`useTaskDraftSelector`,
   * not the owner of this hook.
   */
  subscribe: (listener: () => void) => () => void;
  getDraft: (taskId: string) => TaskDraft | undefined;
  getDrafts: () => Readonly<Record<string, TaskDraft>>;
  registerTask: (
    task: Task,
    options?: RegisterTaskOptions,
  ) => TaskDraft;
  mergeServerTask: (task: Task) => TaskDraft;
  updateDraft: (taskId: string, changes: TaskDraftChanges) => TaskDraft;
  flushTask: (taskId: string) => Promise<Task | null>;
  flushTaskFully: (taskId: string) => Promise<Task | null>;
  flushAll: () => Promise<void>;
  discardDraft: (taskId: string) => void;
  removeDraft: (taskId: string) => void;
  /** Clears in-memory drafts without deleting user-scoped safety records. */
  detachAllDrafts: () => void;
  resolveConflict: (
    taskId: string,
    resolution: "keep-local" | "accept-server",
  ) => void;
  hasPendingSave: (taskId?: string) => boolean;
}

function defaultIsConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const status = "status" in error ? error.status : undefined;
  const code = "code" in error ? error.code : undefined;
  return status === 409 || code === "conflict" || code === "version_conflict";
}

interface TaskDraftSyncLifecycleOptions {
  isAutoSaveEnabled: () => boolean;
  flushAll: () => Promise<void>;
  cancelScheduled: () => void;
}

/**
 * Keeps lifecycle delivery policy in one testable place. The callback reads
 * the current mode so switching to manual save also disables already-bound
 * page lifecycle listeners.
 */
export function bindTaskDraftSyncLifecycle(
  options: TaskDraftSyncLifecycleOptions,
  eventOptions: DraftFlushEventOptions = {},
): () => void {
  const unbind = bindDraftFlushEvents(
    {
      flush: () =>
        options.isAutoSaveEnabled()
          ? options.flushAll()
          : Promise.resolve(),
    },
    eventOptions,
  );

  return () => {
    unbind();
    const pendingFlush = options.isAutoSaveEnabled()
      ? options.flushAll()
      : null;
    options.cancelScheduled();
    void pendingFlush?.catch(() => {
      // The safety record remains available on the next editor mount.
    });
  };
}

/**
 * Local editing state and server state intentionally live in separate layers:
 * server refreshes update `persisted`; dirty fields remain in `values` until the
 * server acknowledges those exact values.
 */
export function useTaskDraftSync(
  options: UseTaskDraftSyncOptions,
): UseTaskDraftSyncResult {
  const autoSaveEnabled = options.autoSave !== false;
  const draftsRef = useRef<Record<string, TaskDraft>>({});
  const listenersRef = useRef(new Set<() => void>());
  const mountedRef = useRef(false);
  const saveTaskRef = useRef(options.saveTask);
  const canFlushRef = useRef(options.canFlush);
  const autoSaveRef = useRef(autoSaveEnabled);
  const loadLatestTaskOnConflictRef = useRef(
    options.loadLatestTaskOnConflict,
  );
  const onLatestTaskLoadedRef = useRef(options.onLatestTaskLoaded);
  const conflictRef = useRef(options.isConflict ?? defaultIsConflict);
  const onSaveErrorRef = useRef(options.onSaveError);
  const safetyStoreRef = useRef(options.safetyStore);
  const queueRef = useRef<TaskMutationQueue<Task> | null>(null);
  const queueGenerationRef = useRef(0);
  const schedulerRef = useRef<DraftFlushScheduler | null>(null);
  const flushTaskRef = useRef<(taskId: string) => Promise<Task | null>>(
    async () => null,
  );

  saveTaskRef.current = options.saveTask;
  canFlushRef.current = options.canFlush;
  autoSaveRef.current = autoSaveEnabled;
  loadLatestTaskOnConflictRef.current = options.loadLatestTaskOnConflict;
  onLatestTaskLoadedRef.current = options.onLatestTaskLoaded;
  conflictRef.current = options.isConflict ?? defaultIsConflict;
  onSaveErrorRef.current = options.onSaveError;
  safetyStoreRef.current = options.safetyStore;

  const notifyDraftListeners = useCallback(() => {
    for (const listener of listenersRef.current) listener();
  }, []);
  const subscribe = useCallback((listener: () => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);
  const getDraft = useCallback(
    (taskId: string): TaskDraft | undefined => draftsRef.current[taskId],
    [],
  );
  const getDrafts = useCallback(() => draftsRef.current, []);

  const persistSafetyDraft = useCallback((draft: TaskDraft) => {
    const safetyStore = safetyStoreRef.current;
    if (!safetyStore) return;
    const key = safetyStore.keyForTask(draft.taskId);
    const record = taskDraftSafetyRecord(draft);
    try {
      if (record) {
        safetyStore.storage.setItem(key, JSON.stringify(record));
      } else {
        safetyStore.storage.removeItem(key);
      }
    } catch {
      // Storage is a best-effort crash safety net, never the source of truth.
    }
  }, []);

  const commitDraft = useCallback(
    (
      taskId: string,
      update: (current: TaskDraft | undefined) => TaskDraft | undefined,
    ): TaskDraft | undefined => {
      const current = draftsRef.current[taskId];
      const nextDraft = update(current);
      if (nextDraft === current) return current;

      const next = { ...draftsRef.current };
      if (nextDraft) next[taskId] = nextDraft;
      else delete next[taskId];
      draftsRef.current = next;
      notifyDraftListeners();

      if (nextDraft) {
        persistSafetyDraft(nextDraft);
      } else {
        const safetyStore = safetyStoreRef.current;
        if (safetyStore) {
          try {
            safetyStore.storage.removeItem(safetyStore.keyForTask(taskId));
          } catch {
            // Best effort only.
          }
        }
      }
      return nextDraft;
    },
    [notifyDraftListeners, persistSafetyDraft],
  );

  const createMutationQueue = useCallback(
    () => createTaskMutationQueue<Task>({
      execute: (taskId, changes, context) =>
        saveTaskRef.current(taskId, changes, context),
      versionOf: taskVersion,
    }),
    [],
  );
  const ensureMutationQueue = useCallback(() => {
    if (!queueRef.current) queueRef.current = createMutationQueue();
    return queueRef.current;
  }, [createMutationQueue]);
  ensureMutationQueue();

  const flushTask = useCallback(
    async (taskId: string): Promise<Task | null> => {
      const draft = draftsRef.current[taskId];
      if (!draft || draft.status === "conflict") return null;
      const changes = taskDraftPatch(draft);
      if (taskPatchIsEmpty(changes)) return draft.persisted;
      if (canFlushRef.current && !canFlushRef.current(draft)) {
        commitDraft(taskId, (current) =>
          current ? setTaskDraftStatus(current, "dirty") : current,
        );
        return null;
      }

      commitDraft(taskId, (current) =>
        current ? setTaskDraftStatus(current, "saving") : current,
      );

      const queue = ensureMutationQueue();
      const queueGeneration = queueGenerationRef.current;
      const queueIsCurrent = () =>
        queueGeneration === queueGenerationRef.current
        && queue === queueRef.current;

      try {
        const saved = await queue.enqueue(
          taskId,
          changes,
          draft.baseVersion,
        );
        if (!queueIsCurrent()) return null;
        const merged = commitDraft(taskId, (current) =>
          current
            ? acknowledgeTaskDraftSave(current, saved, changes)
            : createTaskDraft(saved),
        );
        if (
          autoSaveRef.current
          && merged
          && merged.dirtyFields.size > 0
        ) {
          schedulerRef.current?.schedule(taskId);
        }
        return saved;
      } catch (error) {
        if (!queueIsCurrent()) return null;
        const conflict = conflictRef.current(error);
        if (conflict && loadLatestTaskOnConflictRef.current) {
          try {
            const latest = await loadLatestTaskOnConflictRef.current(taskId);
            if (!queueIsCurrent()) return null;
            onLatestTaskLoadedRef.current?.(latest);
            const rebased = commitDraft(taskId, (current) =>
              current
                ? mergeServerTaskIntoDraft(current, latest)
                : createTaskDraft(latest),
            );
            if (rebased?.status !== "conflict") {
              if (
                autoSaveRef.current
                && rebased
                && rebased.dirtyFields.size > 0
              ) {
                schedulerRef.current?.schedule(taskId);
              }
              // A version conflict is only a user-visible field conflict when
              // both sides changed the same field. Disjoint edits are safely
              // rebased and retried through the normal queue.
              return latest;
            }
            onSaveErrorRef.current?.(error, taskId);
            throw error;
          } catch (refreshError) {
            if (!queueIsCurrent()) return null;
            if (refreshError === error) throw error;
            commitDraft(taskId, (current) =>
              current
                ? setTaskDraftStatus(current, "error", refreshError)
                : current,
            );
            onSaveErrorRef.current?.(refreshError, taskId);
            throw refreshError;
          }
        }
        commitDraft(taskId, (current) =>
          current
            ? setTaskDraftStatus(
              current,
              conflict ? "conflict" : "error",
              error,
            )
            : current,
        );
        onSaveErrorRef.current?.(error, taskId);
        throw error;
      }
    },
    [commitDraft, ensureMutationQueue],
  );
  flushTaskRef.current = flushTask;

  const flushTaskFully = useCallback(
    async (taskId: string): Promise<Task | null> => {
      let latest: Task | null = null;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        schedulerRef.current?.cancel(taskId);
        const draft = draftsRef.current[taskId];
        if (!draft) return latest;
        if (
          draft.status === "conflict"
          || (canFlushRef.current && !canFlushRef.current(draft))
        ) {
          return null;
        }
        if (
          draft.dirtyFields.size === 0
          && !queueRef.current?.hasPending(taskId)
        ) {
          return latest ?? draft.persisted;
        }
        const saved = await flushTask(taskId);
        if (!saved) return null;
        latest = saved;
        await queueRef.current?.flush(taskId);
      }
      return null;
    },
    [flushTask],
  );

  if (!schedulerRef.current) {
    schedulerRef.current = createDraftFlushScheduler({
      debounceMs: options.debounceMs,
      maxWaitMs: options.maxWaitMs,
      flush: (taskId) =>
        autoSaveRef.current
          ? flushTaskRef.current(taskId).then(() => undefined)
          : Promise.resolve(),
      onError: () => {
        // flushTask already records and reports the error.
      },
    });
  }

  const registerTask = useCallback(
    (
      task: Task,
      registerOptions: RegisterTaskOptions = {},
    ): TaskDraft => {
      const existing = draftsRef.current[task.id];
      if (existing) {
        return commitDraft(
          task.id,
          () => mergeServerTaskIntoDraft(existing, task),
        )!;
      }

      let draft = createTaskDraft(task);
      if (registerOptions.recoverSafetyDraft !== false) {
        const safetyStore = safetyStoreRef.current;
        if (safetyStore) {
          try {
            const key = safetyStore.keyForTask(task.id);
            const rawRecord = safetyStore.storage.getItem(key);
            const record = parseTaskDraftSafetyRecord(rawRecord);
            if (record) draft = recoverTaskDraft(task, record);
            // Malformed and retention-expired drafts must not survive another
            // mount after the parser rejects them.
            else if (rawRecord !== null) safetyStore.storage.removeItem(key);
          } catch {
            // Continue with the canonical server entity.
          }
        }
      }
      return commitDraft(task.id, () => draft)!;
    },
    [commitDraft],
  );

  const mergeServerTask = useCallback(
    (task: Task): TaskDraft => {
      const existing = draftsRef.current[task.id];
      return commitDraft(
        task.id,
        () =>
          existing
            ? mergeServerTaskIntoDraft(existing, task)
            : createTaskDraft(task),
      )!;
    },
    [commitDraft],
  );

  const updateDraft = useCallback(
    (taskId: string, changes: TaskDraftChanges): TaskDraft => {
      const current = draftsRef.current[taskId];
      if (!current) {
        throw new Error(
          `Task ${taskId} must be registered before editing its draft`,
        );
      }
      const next = commitDraft(
        taskId,
        (draft) => draft && editTaskDraft(draft, changes),
      )!;
      if (
        autoSaveRef.current
        && next.dirtyFields.size > 0
        && next.status !== "conflict"
      ) {
        schedulerRef.current?.schedule(taskId);
      } else {
        schedulerRef.current?.cancel(taskId);
      }
      return next;
    },
    [commitDraft],
  );

  const flushAll = useCallback(async () => {
    await schedulerRef.current?.flush();

    const unscheduled = Object.values(draftsRef.current).filter(
      (draft) =>
        draft.dirtyFields.size > 0
        && draft.status !== "conflict"
        && !queueRef.current?.hasPending(draft.taskId),
    );
    await Promise.all(unscheduled.map((draft) => flushTask(draft.taskId)));
    await queueRef.current?.flush();
  }, [flushTask]);

  const discardDraft = useCallback(
    (taskId: string) => {
      schedulerRef.current?.cancel(taskId);
      commitDraft(taskId, (draft) => draft && discardTaskDraft(draft));
    },
    [commitDraft],
  );

  const removeDraft = useCallback(
    (taskId: string) => {
      schedulerRef.current?.cancel(taskId);
      if (!draftsRef.current[taskId]) {
        const safetyStore = safetyStoreRef.current;
        if (safetyStore) {
          try {
            safetyStore.storage.removeItem(safetyStore.keyForTask(taskId));
          } catch {
            // Best effort only.
          }
        }
        return;
      }
      commitDraft(taskId, () => undefined);
    },
    [commitDraft],
  );

  const detachAllDrafts = useCallback(() => {
    schedulerRef.current?.cancel();
    const staleQueue = queueRef.current;
    queueGenerationRef.current += 1;
    queueRef.current = createMutationQueue();
    staleQueue?.dispose(new Error("Task draft owner changed"));
    draftsRef.current = {};
    notifyDraftListeners();
  }, [createMutationQueue, notifyDraftListeners]);

  const resolveConflict = useCallback(
    (
      taskId: string,
      resolution: "keep-local" | "accept-server",
    ) => {
      if (resolution === "accept-server") {
        discardDraft(taskId);
        return;
      }
      const next = commitDraft(taskId, (draft) =>
        draft ? setTaskDraftStatus(draft, "dirty") : draft,
      );
      if (autoSaveRef.current && next?.dirtyFields.size) {
        schedulerRef.current?.schedule(taskId);
      }
    },
    [commitDraft, discardDraft],
  );

  const hasPendingSave = useCallback(
    (taskId?: string) =>
      Boolean(
        schedulerRef.current?.hasPending(taskId)
        || queueRef.current?.hasPending(taskId),
      ),
    [],
  );

  useEffect(() => {
    if (!autoSaveEnabled) schedulerRef.current?.cancel();
  }, [autoSaveEnabled]);

  useEffect(() => {
    let storage: TaskDraftSafetyStorage | undefined;
    try {
      storage =
        typeof window === "undefined"
          ? options.safetyStore?.storage
          : window.localStorage;
    } catch {
      // Hardened browser policies can deny access to localStorage entirely.
      storage = options.safetyStore?.storage;
    }
    if (!storage) return;

    return bindTaskDraftSafetyRetentionLifecycle(() => {
      // Retention belongs to the browser store, not the currently authenticated
      // account. This also removes expired records left behind by signed-out or
      // deleted accounts without exposing or deleting their still-valid drafts.
      sweepAllTaskDraftSafetyStores(storage);

      // Preserve retention support for injected/custom stores that do not use
      // Molip's production key namespace.
      const scopedStore = safetyStoreRef.current;
      if (scopedStore) sweepTaskDraftSafetyStore(scopedStore);
    });
  }, [options.safetyStore?.storage]);

  useEffect(() => {
    mountedRef.current = true;
    ensureMutationQueue();
    notifyDraftListeners();
    const disposeLifecycle = bindTaskDraftSyncLifecycle({
      isAutoSaveEnabled: () => autoSaveRef.current,
      flushAll,
      cancelScheduled: () => schedulerRef.current?.cancel(),
    });
    return () => {
      mountedRef.current = false;
      // Autosave enters the save pipeline before trailing timers are cancelled.
      // Manual drafts remain only in their user-scoped safety store.
      disposeLifecycle();
      const staleQueue = queueRef.current;
      queueGenerationRef.current += 1;
      queueRef.current = null;
      staleQueue?.dispose(new Error("Task draft sync unmounted"));
    };
  }, [ensureMutationQueue, flushAll, notifyDraftListeners]);

  return {
    subscribe,
    getDraft,
    getDrafts,
    registerTask,
    mergeServerTask,
    updateDraft,
    flushTask,
    flushTaskFully,
    flushAll,
    discardDraft,
    removeDraft,
    detachAllDrafts,
    resolveConflict,
    hasPendingSave,
  };
}

type TaskDraftStore = Pick<UseTaskDraftSyncResult, "subscribe" | "getDraft">;

/** Re-renders the caller only when the selected value changes (Object.is). */
export function useTaskDraftSelector<Value>(
  store: TaskDraftStore,
  select: () => Value,
): Value {
  const selectRef = useRef(select);
  selectRef.current = select;
  const read = useCallback(() => selectRef.current(), []);
  return useSyncExternalStore(store.subscribe, read, read);
}

/** Subscribes to one task's draft; re-renders on every change to that draft. */
export function useTaskDraft(
  store: TaskDraftStore,
  taskId: string | null | undefined,
): TaskDraft | undefined {
  const read = useCallback(
    () => (taskId ? store.getDraft(taskId) : undefined),
    [store, taskId],
  );
  return useSyncExternalStore(store.subscribe, read, read);
}
