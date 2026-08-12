import type { Task, TaskInput } from "./api";
import { translate as t } from "./i18n";

export const TASK_INPUT_FIELDS = [
  "project_id",
  "title",
  "notes",
  "estimate_minutes",
  "priority",
  "due_at",
  "scheduled_date",
  "start_time",
  "end_time",
  "end_day_offset",
  "schedule_input_mode",
  "duration_minutes",
  "reminder_enabled",
  "reminder_offset_minutes",
  "repeat_frequency",
  "repeat_interval",
  "repeat_end_type",
  "repeat_end_date",
  "repeat_end_count",
] as const satisfies readonly (keyof TaskInput)[];

export type TaskInputField = (typeof TASK_INPUT_FIELDS)[number];
type AssertNever<Value extends never> = Value;
/** Fails type-checking when TaskInput gains a field not covered by draft sync. */
export type TaskInputFieldCoverage = AssertNever<
  Exclude<keyof TaskInput, TaskInputField>
>;
export type TaskPatch = Partial<TaskInput>;
export type TaskVersion = string | number | null;
export type TaskDraftStatus =
  | "clean"
  | "dirty"
  | "saving"
  | "saved"
  | "error"
  | "conflict";

export type TaskDraftValues = {
  [Field in TaskInputField]: Task[Field];
};

export interface TaskDraft {
  taskId: string;
  /** Last canonical entity received from the server. */
  persisted: Task;
  /** Server revision that the local changes were based on, when available. */
  baseVersion: TaskVersion;
  /** Persisted values overlaid with the user's uncommitted changes. */
  values: TaskDraftValues;
  dirtyFields: ReadonlySet<TaskInputField>;
  status: TaskDraftStatus;
  error: unknown | null;
  /**
   * Timestamp of the latest actual user value change. Persistence, recovery,
   * server rebases, and status-only transitions must preserve this value so
   * they cannot extend browser-storage retention.
   */
  lastEditedAt: number | null;
  /** True when the current unsaved intent came from the crash-safety store. */
  recoveredFromSafetyStore: boolean;
}

export interface TaskEntityState {
  entitiesById: Record<string, Task>;
  queryIdsByKey: Record<string, string[]>;
}

export class TaskDraftConflictError extends Error {
  readonly taskId: string;
  readonly fields: readonly TaskInputField[];

  constructor(taskId: string, fields: readonly TaskInputField[]) {
    super(t("다른 곳에서 같은 일정 필드가 변경되었습니다."));
    this.name = "TaskDraftConflictError";
    this.taskId = taskId;
    this.fields = fields;
  }
}

export interface DraftSafetyRecord {
  schema: 1;
  taskId: string;
  baseVersion: TaskVersion;
  changes: TaskPatch;
  savedAt: number;
}

export const TASK_DRAFT_SAFETY_TTL_MS = 30 * 24 * 60 * 60_000;
/** Tolerates ordinary device clock drift without retaining arbitrary futures. */
export const TASK_DRAFT_SAFETY_FUTURE_SKEW_MS = 5 * 60_000;

interface VersionedTask {
  version?: string | number | null;
  updated_at?: string | null;
}

function taskValues(task: Task): TaskDraftValues {
  return {
    project_id: task.project_id,
    title: task.title,
    notes: task.notes,
    estimate_minutes: task.estimate_minutes,
    priority: task.priority,
    due_at: task.due_at,
    scheduled_date: task.scheduled_date,
    start_time: task.start_time,
    end_time: task.end_time,
    end_day_offset: task.end_day_offset,
    schedule_input_mode: task.schedule_input_mode,
    duration_minutes: task.duration_minutes,
    reminder_enabled: task.reminder_enabled,
    reminder_offset_minutes: task.reminder_offset_minutes,
    repeat_frequency: task.repeat_frequency,
    repeat_interval: task.repeat_interval,
    repeat_end_type: task.repeat_end_type,
    repeat_end_date: task.repeat_end_date,
    repeat_end_count: task.repeat_end_count,
  };
}

function sameTask(left: Task | undefined, right: Task): boolean {
  if (!left) return false;
  return Object.keys(right).every(
    (key) =>
      left[key as keyof Task] === right[key as keyof Task],
  );
}

function own<T extends object>(value: T, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function taskVersion(task: Task): TaskVersion {
  const versioned = task as Task & VersionedTask;
  return versioned.version ?? versioned.updated_at ?? null;
}

export function createTaskEntityState(
  tasks: readonly Task[] = [],
): TaskEntityState {
  return upsertTaskEntities(
    { entitiesById: {}, queryIdsByKey: {} },
    tasks,
  );
}

export function upsertTaskEntities(
  state: TaskEntityState,
  tasks: readonly Task[],
): TaskEntityState {
  if (tasks.length === 0) return state;

  let changed = false;
  const entitiesById = { ...state.entitiesById };
  for (const task of tasks) {
    const existing = entitiesById[task.id];
    if (existing && existing.version > task.version) continue;
    if (
      existing
      && existing.version === task.version
      && existing.updated_at === task.updated_at
      && existing.tracked_seconds > task.tracked_seconds
    ) {
      continue;
    }
    if (sameTask(existing, task)) continue;
    entitiesById[task.id] = task;
    changed = true;
  }

  return changed ? { ...state, entitiesById } : state;
}

/**
 * Replaces one query's ordered membership while upserting the canonical entities.
 * Query results contain IDs only, so the same Task is never copied into each view.
 */
export function replaceTaskQuery(
  state: TaskEntityState,
  queryKey: string,
  tasks: readonly Task[],
): TaskEntityState {
  const withEntities = upsertTaskEntities(state, tasks);
  const ids = [...new Set(tasks.map((task) => task.id))];
  const current = state.queryIdsByKey[queryKey];
  const sameIds =
    current?.length === ids.length
    && current.every((id, index) => id === ids[index]);

  if (sameIds) return withEntities;
  return {
    ...withEntities,
    queryIdsByKey: {
      ...withEntities.queryIdsByKey,
      [queryKey]: ids,
    },
  };
}

export function removeTaskEntity(
  state: TaskEntityState,
  taskId: string,
): TaskEntityState {
  if (!state.entitiesById[taskId]) return state;

  const entitiesById = { ...state.entitiesById };
  delete entitiesById[taskId];

  let queriesChanged = false;
  const queryIdsByKey = Object.fromEntries(
    Object.entries(state.queryIdsByKey).map(([key, ids]) => {
      const next = ids.filter((id) => id !== taskId);
      if (next.length !== ids.length) queriesChanged = true;
      return [key, next];
    }),
  );

  return {
    entitiesById,
    queryIdsByKey: queriesChanged ? queryIdsByKey : state.queryIdsByKey,
  };
}

export function selectTaskQuery(
  state: TaskEntityState,
  queryKey: string,
): Task[] {
  return (state.queryIdsByKey[queryKey] ?? [])
    .map((id) => state.entitiesById[id])
    .filter((task): task is Task => task !== undefined);
}

export function createTaskDraft(
  task: Task,
  baseVersion: TaskVersion = taskVersion(task),
): TaskDraft {
  return {
    taskId: task.id,
    persisted: task,
    baseVersion,
    values: taskValues(task),
    dirtyFields: new Set(),
    status: "clean",
    error: null,
    lastEditedAt: null,
    recoveredFromSafetyStore: false,
  };
}

/**
 * Applies only fields explicitly present in `changes`. Undefined is treated as
 * "not supplied"; callers should use null when clearing a nullable field.
 */
export function editTaskDraft(
  draft: TaskDraft,
  changes: TaskPatch,
  editedAt = Date.now(),
): TaskDraft {
  const values = { ...draft.values };
  const dirtyFields = new Set(draft.dirtyFields);
  let touched = false;

  for (const field of TASK_INPUT_FIELDS) {
    if (!own(changes, field) || changes[field] === undefined) continue;
    const nextValue = changes[field] as TaskDraftValues[typeof field];
    if (values[field] !== nextValue) {
      (values as Record<TaskInputField, unknown>)[field] = nextValue;
      touched = true;
    }
    if (draft.persisted[field] === nextValue) dirtyFields.delete(field);
    else dirtyFields.add(field);
  }

  if (!touched && dirtyFields.size === draft.dirtyFields.size) return draft;
  const hasChanges = dirtyFields.size > 0;
  return {
    ...draft,
    values,
    dirtyFields,
    status: hasChanges
      ? draft.status === "saving"
        ? "saving"
        : "dirty"
      : "clean",
    error: null,
    lastEditedAt: hasChanges
      ? touched && Number.isFinite(editedAt)
        ? editedAt
        : draft.lastEditedAt
      : null,
  };
}

/** Returns the minimal PATCH body, not a snapshot of the entire form. */
export function taskDraftPatch(draft: TaskDraft): TaskPatch {
  const patch: TaskPatch = {};
  for (const field of draft.dirtyFields) {
    (patch as Record<TaskInputField, unknown>)[field] = draft.values[field];
  }
  return patch;
}

export function taskPatchIsEmpty(patch: TaskPatch): boolean {
  return !TASK_INPUT_FIELDS.some(
    (field) => own(patch, field) && patch[field] !== undefined,
  );
}

/**
 * Rebases a draft on fresh server data. Dirty local fields always win; untouched
 * fields follow the server. A field is clean when the server already contains
 * the user's desired value.
 */
export function mergeServerTaskIntoDraft(
  draft: TaskDraft,
  serverTask: Task,
  version: TaskVersion = taskVersion(serverTask),
): TaskDraft {
  const serverValues = taskValues(serverTask);
  const values = { ...serverValues };
  const dirtyFields = new Set<TaskInputField>();
  const conflictingFields: TaskInputField[] = [];

  for (const field of draft.dirtyFields) {
    if (serverValues[field] === draft.values[field]) continue;
    if (serverValues[field] !== draft.persisted[field]) {
      conflictingFields.push(field);
    }
    (values as Record<TaskInputField, unknown>)[field] = draft.values[field];
    dirtyFields.add(field);
  }

  const hasConflict = conflictingFields.length > 0;
  return {
    ...draft,
    persisted: serverTask,
    baseVersion: version,
    values,
    dirtyFields,
    status: dirtyFields.size === 0
      ? "saved"
      : hasConflict
        ? "conflict"
        : "dirty",
    error: hasConflict
      ? new TaskDraftConflictError(draft.taskId, conflictingFields)
      : null,
    recoveredFromSafetyStore:
      dirtyFields.size > 0 && draft.recoveredFromSafetyStore,
  };
}

/**
 * Rebases local edits after this client successfully saved an earlier patch.
 *
 * A successful conditional write cannot contain an unobserved concurrent edit:
 * the server would have rejected a stale baseVersion instead. Any server-side
 * differences in this response therefore acknowledge this client's mutation
 * (or canonicalization), while input typed during the request remains dirty.
 */
export function acknowledgeTaskDraftSave(
  draft: TaskDraft,
  serverTask: Task,
  sentChanges: TaskPatch = {},
  version: TaskVersion = taskVersion(serverTask),
): TaskDraft {
  const serverValues = taskValues(serverTask);
  const values = { ...serverValues };
  const dirtyFields = new Set<TaskInputField>();

  for (const field of TASK_INPUT_FIELDS) {
    const wasSent = own(sentChanges, field)
      && sentChanges[field] !== undefined;
    const changedAfterSend = wasSent
      && draft.values[field] !== sentChanges[field];
    const unsentLocalChange = !wasSent && draft.dirtyFields.has(field);
    if (!changedAfterSend && !unsentLocalChange) continue;
    if (draft.values[field] === serverValues[field]) continue;
    (values as Record<TaskInputField, unknown>)[field] = draft.values[field];
    dirtyFields.add(field);
  }

  return {
    ...draft,
    persisted: serverTask,
    baseVersion: version,
    values,
    dirtyFields,
    status: dirtyFields.size === 0 ? "saved" : "dirty",
    error: null,
    recoveredFromSafetyStore:
      dirtyFields.size > 0 && draft.recoveredFromSafetyStore,
  };
}

export function setTaskDraftStatus(
  draft: TaskDraft,
  status: TaskDraftStatus,
  error: unknown | null = null,
): TaskDraft {
  if (draft.status === status && draft.error === error) return draft;
  return { ...draft, status, error };
}

export function discardTaskDraft(draft: TaskDraft): TaskDraft {
  return createTaskDraft(draft.persisted, draft.baseVersion);
}

export function taskDraftSafetyRecord(
  draft: TaskDraft,
  savedAt = draft.lastEditedAt,
): DraftSafetyRecord | null {
  const changes = taskDraftPatch(draft);
  if (
    taskPatchIsEmpty(changes)
    || savedAt === null
    || !Number.isFinite(savedAt)
    || savedAt < 0
  ) {
    return null;
  }
  return {
    schema: 1,
    taskId: draft.taskId,
    baseVersion: draft.baseVersion,
    changes,
    savedAt,
  };
}

function integerOrNull(value: unknown): boolean {
  return value === null || Number.isSafeInteger(value);
}

function stringOrNull(value: unknown): boolean {
  return value === null || typeof value === "string";
}

/**
 * Browser storage is user-controlled input. Keep this decoder intentionally
 * independent from schedule validity: an incomplete but correctly typed draft
 * must remain recoverable, while an object/number in a string field must never
 * be able to crash the editor on every reload.
 */
function validSafetyDraftValue(
  field: TaskInputField,
  value: unknown,
): boolean {
  switch (field) {
    case "project_id":
    case "due_at":
    case "scheduled_date":
    case "start_time":
    case "end_time":
    case "repeat_end_date":
      return stringOrNull(value);
    case "title":
    case "notes":
      return typeof value === "string";
    case "estimate_minutes":
    case "priority":
    case "repeat_interval":
      return Number.isSafeInteger(value);
    case "duration_minutes":
    case "reminder_offset_minutes":
    case "repeat_end_count":
      return integerOrNull(value);
    case "end_day_offset":
      return value === 0 || value === 1;
    case "reminder_enabled":
      return typeof value === "boolean";
    case "schedule_input_mode":
      return value === "end_time" || value === "duration";
    case "repeat_frequency":
      return (
        value === "none"
        || value === "daily"
        || value === "weekly"
        || value === "monthly"
        || value === "yearly"
      );
    case "repeat_end_type":
      return value === "never" || value === "date" || value === "count";
  }
}

export function parseTaskDraftSafetyRecord(
  raw: string | null,
  nowMs = Date.now(),
): DraftSafetyRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DraftSafetyRecord>;
    if (
      parsed.schema !== 1
      || typeof parsed.taskId !== "string"
      || parsed.taskId.length === 0
      || parsed.taskId.length > 200
      || !parsed.changes
      || typeof parsed.changes !== "object"
      || Array.isArray(parsed.changes)
      || typeof parsed.savedAt !== "number"
      || !Number.isFinite(parsed.savedAt)
      || parsed.savedAt < 0
      || !Number.isFinite(nowMs)
      || parsed.savedAt - nowMs > TASK_DRAFT_SAFETY_FUTURE_SKEW_MS
      || nowMs - parsed.savedAt >= TASK_DRAFT_SAFETY_TTL_MS
    ) {
      return null;
    }

    const changes: TaskPatch = {};
    for (const field of TASK_INPUT_FIELDS) {
      if (!own(parsed.changes, field)) continue;
      const fieldValue = parsed.changes[field];
      if (!validSafetyDraftValue(field, fieldValue)) return null;
      (changes as Record<TaskInputField, unknown>)[field] =
        fieldValue;
    }
    if (taskPatchIsEmpty(changes)) return null;

    const parsedBaseVersion = parsed.baseVersion;
    if (
      parsedBaseVersion !== null
      && parsedBaseVersion !== undefined
      && !(
        typeof parsedBaseVersion === "string"
        && parsedBaseVersion.length > 0
        && parsedBaseVersion.length <= 200
      )
      && !(
        typeof parsedBaseVersion === "number"
        && Number.isSafeInteger(parsedBaseVersion)
        && parsedBaseVersion >= 1
      )
    ) {
      return null;
    }

    return {
      schema: 1,
      taskId: parsed.taskId,
      baseVersion:
        typeof parsedBaseVersion === "string"
        || typeof parsedBaseVersion === "number"
        || parsedBaseVersion === null
          ? parsedBaseVersion
          : null,
      changes,
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

/**
 * A safety record contains uncommitted intent only. The current server entity is
 * always the base/source of truth when recovering it.
 */
export function recoverTaskDraft(
  serverTask: Task,
  record: DraftSafetyRecord,
): TaskDraft {
  if (serverTask.id !== record.taskId) return createTaskDraft(serverTask);
  const currentVersion = taskVersion(serverTask);
  const recovered = editTaskDraft(
    createTaskDraft(serverTask, currentVersion),
    record.changes,
    record.savedAt,
  );
  const versionMismatch =
    record.baseVersion !== null
    && currentVersion !== null
    && record.baseVersion !== currentVersion;

  const visibleRecovery = {
    ...recovered,
    recoveredFromSafetyStore: recovered.dirtyFields.size > 0,
  };
  return versionMismatch && visibleRecovery.dirtyFields.size > 0
    ? setTaskDraftStatus(
      visibleRecovery,
      "conflict",
      new Error(t("저장되지 않은 변경이 이전 서버 버전을 기준으로 합니다.")),
    )
    : visibleRecovery;
}

export interface TaskMutationContext {
  baseVersion: TaskVersion;
  signal: AbortSignal;
}

export interface TaskMutationQueueOptions<Result> {
  execute: (
    taskId: string,
    changes: TaskPatch,
    context: TaskMutationContext,
  ) => Promise<Result>;
  versionOf?: (result: Result) => TaskVersion;
}

export interface TaskMutationQueue<Result> {
  enqueue: (
    taskId: string,
    changes: TaskPatch,
    baseVersion?: TaskVersion,
  ) => Promise<Result>;
  flush: (taskId?: string) => Promise<void>;
  hasPending: (taskId?: string) => boolean;
  dispose: (reason?: unknown) => void;
}

interface MutationWaiter<Result> {
  resolve: (result: Result) => void;
  reject: (error: unknown) => void;
}

interface MutationBatch<Result> {
  changes: TaskPatch;
  baseVersion: TaskVersion;
  waiters: MutationWaiter<Result>[];
  settled: boolean;
}

interface MutationIdleWaiter {
  resolve: () => void;
  reject: (error: unknown) => void;
}

interface MutationEntry<Result> {
  pending: MutationBatch<Result> | null;
  activeBatch: MutationBatch<Result> | null;
  running: boolean;
  scheduled: boolean;
  latestVersion: TaskVersion;
  controller: AbortController | null;
  idleWaiters: MutationIdleWaiter[];
}

function disposedError(reason?: unknown): Error {
  if (reason instanceof Error) return reason;
  return new Error(typeof reason === "string" ? reason : "Mutation queue disposed");
}

/**
 * Serializes mutations per Task while allowing unrelated Tasks to save in
 * parallel. Writes received before the next request starts are coalesced with
 * last-local-write-wins semantics.
 */
export function createTaskMutationQueue<Result>(
  options: TaskMutationQueueOptions<Result>,
): TaskMutationQueue<Result> {
  const entries = new Map<string, MutationEntry<Result>>();
  let disposed = false;
  let disposeReason: unknown;

  const settleIdle = (taskId: string, entry: MutationEntry<Result>) => {
    if (entry.running || entry.pending || entry.scheduled) return;
    entries.delete(taskId);
    for (const waiter of entry.idleWaiters.splice(0)) waiter.resolve();
  };

  const rejectBatch = (
    batch: MutationBatch<Result> | null,
    error: unknown,
  ) => {
    if (!batch || batch.settled) return;
    batch.settled = true;
    for (const waiter of batch.waiters.splice(0)) waiter.reject(error);
  };

  const resolveBatch = (
    batch: MutationBatch<Result>,
    result: Result,
  ) => {
    if (batch.settled) return;
    batch.settled = true;
    for (const waiter of batch.waiters.splice(0)) waiter.resolve(result);
  };

  const run = async (taskId: string, entry: MutationEntry<Result>) => {
    if (entry.running || disposed) return;
    entry.scheduled = false;
    entry.running = true;

    while (entry.pending && !disposed) {
      const batch = entry.pending;
      entry.pending = null;
      entry.activeBatch = batch;
      const controller = new AbortController();
      entry.controller = controller;

      try {
        const result = await options.execute(taskId, batch.changes, {
          baseVersion: entry.latestVersion ?? batch.baseVersion,
          signal: controller.signal,
        });
        if (!disposed && entry.activeBatch === batch && !batch.settled) {
          const nextVersion = options.versionOf?.(result) ?? null;
          if (nextVersion !== null) entry.latestVersion = nextVersion;
          resolveBatch(batch, result);
        }
      } catch (error) {
        rejectBatch(batch, error);
        if (!disposed) {
          rejectBatch(entry.pending, error);
          entry.pending = null;
        }
      } finally {
        if (entry.controller === controller) entry.controller = null;
        if (entry.activeBatch === batch) entry.activeBatch = null;
      }
    }

    entry.running = false;
    settleIdle(taskId, entry);
  };

  const scheduleRun = (taskId: string, entry: MutationEntry<Result>) => {
    if (entry.running || entry.scheduled) return;
    entry.scheduled = true;
    queueMicrotask(() => {
      if (disposed) {
        entry.scheduled = false;
        settleIdle(taskId, entry);
        return;
      }
      void run(taskId, entry);
    });
  };

  return {
    enqueue(taskId, changes, baseVersion = null) {
      if (disposed) return Promise.reject(disposedError(disposeReason));
      if (taskPatchIsEmpty(changes)) {
        return Promise.reject(new Error("Cannot enqueue an empty Task patch"));
      }

      let entry = entries.get(taskId);
      if (!entry) {
        entry = {
          pending: null,
          activeBatch: null,
          running: false,
          scheduled: false,
          latestVersion: baseVersion,
          controller: null,
          idleWaiters: [],
        };
        entries.set(taskId, entry);
      }

      if (entry.latestVersion === null && baseVersion !== null) {
        entry.latestVersion = baseVersion;
      }

      return new Promise<Result>((resolve, reject) => {
        if (entry?.pending) {
          entry.pending.changes = { ...entry.pending.changes, ...changes };
          entry.pending.waiters.push({ resolve, reject });
        } else if (entry) {
          entry.pending = {
            changes: { ...changes },
            baseVersion,
            waiters: [{ resolve, reject }],
            settled: false,
          };
        }
        if (entry) scheduleRun(taskId, entry);
      });
    },

    async flush(taskId) {
      if (disposed) throw disposedError(disposeReason);
      const targets = taskId
        ? [[taskId, entries.get(taskId)] as const]
        : [...entries.entries()];
      await Promise.all(
        targets.map(([id, entry]) => {
          if (!entry || (!entry.running && !entry.pending && !entry.scheduled)) {
            return Promise.resolve();
          }
          return new Promise<void>((resolve, reject) => {
            entry.idleWaiters.push({ resolve, reject });
            scheduleRun(id, entry);
          });
        }),
      );
    },

    hasPending(taskId) {
      if (taskId) {
        const entry = entries.get(taskId);
        return Boolean(
          entry && (entry.running || entry.pending || entry.scheduled),
        );
      }
      return [...entries.values()].some(
        (entry) => entry.running || entry.pending || entry.scheduled,
      );
    },

    dispose(reason) {
      if (disposed) return;
      disposed = true;
      disposeReason = reason;
      const error = disposedError(reason);
      for (const [taskId, entry] of entries) {
        entry.controller?.abort(error);
        entry.controller = null;
        rejectBatch(entry.activeBatch, error);
        rejectBatch(entry.pending, error);
        entry.activeBatch = null;
        entry.pending = null;
        entry.scheduled = false;
        entry.running = false;
        for (const waiter of entry.idleWaiters.splice(0)) {
          waiter.reject(error);
        }
        entries.delete(taskId);
      }
    },
  };
}

export interface DraftFlushSchedulerClock {
  setTimeout: (callback: () => void, milliseconds: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface DraftFlushSchedulerOptions {
  flush: (taskId: string) => void | Promise<void>;
  debounceMs?: number;
  maxWaitMs?: number;
  clock?: DraftFlushSchedulerClock;
  onError?: (error: unknown, taskId: string) => void;
}

export interface DraftFlushScheduler {
  schedule: (taskId: string) => void;
  flush: (taskId?: string) => Promise<void>;
  cancel: (taskId?: string) => void;
  hasPending: (taskId?: string) => boolean;
  dispose: () => void;
}

interface ScheduledFlush {
  trailing: unknown;
  maximum: unknown;
}

/**
 * A trailing debounce with a maximum wait. It never scans or submits all Tasks;
 * only IDs explicitly marked dirty enter the scheduler.
 */
export function createDraftFlushScheduler(
  options: DraftFlushSchedulerOptions,
): DraftFlushScheduler {
  const debounceMs = Math.max(0, options.debounceMs ?? 800);
  const maxWaitMs = Math.max(debounceMs, options.maxWaitMs ?? 5_000);
  const clock: DraftFlushSchedulerClock = options.clock ?? {
    setTimeout: (callback, milliseconds) =>
      globalThis.setTimeout(callback, milliseconds),
    clearTimeout: (handle) =>
      globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const scheduled = new Map<string, ScheduledFlush>();
  let disposed = false;

  const clear = (taskId: string) => {
    const timers = scheduled.get(taskId);
    if (!timers) return false;
    clock.clearTimeout(timers.trailing);
    clock.clearTimeout(timers.maximum);
    scheduled.delete(taskId);
    return true;
  };

  const run = async (taskId: string) => {
    if (!clear(taskId) || disposed) return;
    try {
      await options.flush(taskId);
    } catch (error) {
      options.onError?.(error, taskId);
      throw error;
    }
  };

  const runSafely = (taskId: string) => {
    void run(taskId).catch(() => {
      // onError is the async timer's observable error channel.
    });
  };

  return {
    schedule(taskId) {
      if (disposed) return;
      const current = scheduled.get(taskId);
      if (current) clock.clearTimeout(current.trailing);

      const trailing = clock.setTimeout(
        () => runSafely(taskId),
        debounceMs,
      );
      const maximum = current?.maximum
        ?? clock.setTimeout(() => runSafely(taskId), maxWaitMs);
      scheduled.set(taskId, { trailing, maximum });
    },

    async flush(taskId) {
      if (taskId) {
        if (!scheduled.has(taskId)) return;
        await run(taskId);
        return;
      }
      await Promise.all([...scheduled.keys()].map((id) => run(id)));
    },

    cancel(taskId) {
      if (taskId) {
        clear(taskId);
        return;
      }
      for (const id of [...scheduled.keys()]) clear(id);
    },

    hasPending(taskId) {
      return taskId ? scheduled.has(taskId) : scheduled.size > 0;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const id of [...scheduled.keys()]) clear(id);
    },
  };
}

export interface DraftFlushEventOptions {
  windowTarget?: Pick<Window, "addEventListener" | "removeEventListener">;
  documentTarget?: Pick<
    Document,
    "addEventListener" | "removeEventListener" | "visibilityState"
  >;
}

/**
 * Flushes dirty work when a tab becomes hidden and after connectivity returns.
 * `pagehide` covers normal navigation; this is not treated as a delivery
 * guarantee, so browser storage remains the crash-safety fallback.
 */
export function bindDraftFlushEvents(
  scheduler: Pick<DraftFlushScheduler, "flush">,
  options: DraftFlushEventOptions = {},
): () => void {
  const windowTarget =
    options.windowTarget
    ?? (typeof window === "undefined" ? undefined : window);
  const documentTarget =
    options.documentTarget
    ?? (typeof document === "undefined" ? undefined : document);

  const flush = () => {
    void scheduler.flush().catch(() => {
      // The draft remains dirty and persisted in the safety store.
    });
  };
  const onVisibilityChange = () => {
    if (documentTarget?.visibilityState === "hidden") flush();
  };

  windowTarget?.addEventListener("online", flush);
  windowTarget?.addEventListener("pagehide", flush);
  documentTarget?.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    windowTarget?.removeEventListener("online", flush);
    windowTarget?.removeEventListener("pagehide", flush);
    documentTarget?.removeEventListener(
      "visibilitychange",
      onVisibilityChange,
    );
  };
}
