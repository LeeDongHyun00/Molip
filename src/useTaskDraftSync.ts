import {
  useCallback,
  useEffect,
  useRef,
  useState,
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
  type TaskDraft,
  type TaskMutationContext,
  type TaskMutationQueue,
  type TaskPatch,
} from "./taskState";

export interface TaskDraftSafetyStore {
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /**
   * Must be scoped to the signed-in user, for example
   * `molip:${userId}:task-draft:${taskId}`.
   */
  keyForTask: (taskId: string) => string;
}

export interface UseTaskDraftSyncOptions {
  saveTask: (
    taskId: string,
    changes: TaskPatch,
    context: TaskMutationContext,
  ) => Promise<Task>;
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
  isConflict?: (error: unknown) => boolean;
  onSaveError?: (error: unknown, taskId: string) => void;
}

export interface RegisterTaskOptions {
  recoverSafetyDraft?: boolean;
}

export interface UseTaskDraftSyncResult {
  draftsById: Readonly<Record<string, TaskDraft>>;
  registerTask: (
    task: Task,
    options?: RegisterTaskOptions,
  ) => TaskDraft;
  mergeServerTask: (task: Task) => TaskDraft;
  updateDraft: (taskId: string, changes: TaskPatch) => TaskDraft;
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

/**
 * Local editing state and server state intentionally live in separate layers:
 * server refreshes update `persisted`; dirty fields remain in `values` until the
 * server acknowledges those exact values.
 */
export function useTaskDraftSync(
  options: UseTaskDraftSyncOptions,
): UseTaskDraftSyncResult {
  const [draftsById, setDraftsById] = useState<Record<string, TaskDraft>>({});
  const draftsRef = useRef(draftsById);
  const mountedRef = useRef(false);
  const saveTaskRef = useRef(options.saveTask);
  const canFlushRef = useRef(options.canFlush);
  const loadLatestTaskOnConflictRef = useRef(
    options.loadLatestTaskOnConflict,
  );
  const conflictRef = useRef(options.isConflict ?? defaultIsConflict);
  const onSaveErrorRef = useRef(options.onSaveError);
  const safetyStoreRef = useRef(options.safetyStore);
  const queueRef = useRef<TaskMutationQueue<Task> | null>(null);
  const schedulerRef = useRef<DraftFlushScheduler | null>(null);
  const flushTaskRef = useRef<(taskId: string) => Promise<Task | null>>(
    async () => null,
  );

  saveTaskRef.current = options.saveTask;
  canFlushRef.current = options.canFlush;
  loadLatestTaskOnConflictRef.current = options.loadLatestTaskOnConflict;
  conflictRef.current = options.isConflict ?? defaultIsConflict;
  onSaveErrorRef.current = options.onSaveError;
  safetyStoreRef.current = options.safetyStore;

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
      if (mountedRef.current) setDraftsById(next);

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
    [persistSafetyDraft],
  );

  if (!queueRef.current) {
    queueRef.current = createTaskMutationQueue<Task>({
      execute: (taskId, changes, context) =>
        saveTaskRef.current(taskId, changes, context),
      versionOf: taskVersion,
    });
  }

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

      try {
        const saved = await queueRef.current!.enqueue(
          taskId,
          changes,
          draft.baseVersion,
        );
        const merged = commitDraft(taskId, (current) =>
          current
            ? acknowledgeTaskDraftSave(current, saved, changes)
            : createTaskDraft(saved),
        );
        if (merged && merged.dirtyFields.size > 0) {
          schedulerRef.current?.schedule(taskId);
        }
        return saved;
      } catch (error) {
        const conflict = conflictRef.current(error);
        if (conflict && loadLatestTaskOnConflictRef.current) {
          try {
            const latest = await loadLatestTaskOnConflictRef.current(taskId);
            const rebased = commitDraft(taskId, (current) =>
              current
                ? mergeServerTaskIntoDraft(current, latest)
                : createTaskDraft(latest),
            );
            if (rebased?.status !== "conflict") {
              if (rebased && rebased.dirtyFields.size > 0) {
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
    [commitDraft],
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
      flush: (taskId) => flushTaskRef.current(taskId).then(() => undefined),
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
    (taskId: string, changes: TaskPatch): TaskDraft => {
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
      if (next.dirtyFields.size > 0 && next.status !== "conflict") {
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
      commitDraft(taskId, () => undefined);
    },
    [commitDraft],
  );

  const detachAllDrafts = useCallback(() => {
    schedulerRef.current?.cancel();
    draftsRef.current = {};
    if (mountedRef.current) setDraftsById({});
  }, []);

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
      if (next?.dirtyFields.size) schedulerRef.current?.schedule(taskId);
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
    mountedRef.current = true;
    setDraftsById(draftsRef.current);
    const unbind = bindDraftFlushEvents({ flush: flushAll });
    return () => {
      mountedRef.current = false;
      unbind();
      // Enter the save pipeline before cancelling trailing timers. This keeps
      // a route change from silently demoting a valid 900 ms draft to
      // localStorage-only recovery. Invalid/conflicting drafts remain in the
      // scoped safety store and are never force-submitted.
      void flushAll().catch(() => {
        // The safety record remains available on the next editor mount.
      });
      schedulerRef.current?.cancel();
    };
  }, [flushAll]);

  return {
    draftsById,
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
