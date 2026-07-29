import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ApiAccountChangedError,
  ApiConnectionError,
  ApiError,
  ApiTimeoutError,
  api,
  newIdempotencyKey,
  timerSnapshotFromConflict,
  type Project,
  type Report,
  type ReportPeriod,
  type Task,
  type TaskActivityReport,
  type TaskFilters,
  type TaskInput,
  type TaskPatch,
  type Timer,
  type TimerSnapshot,
  type User,
} from "./api";
import {
  accountAuthChangeAction,
  authenticationAttemptIsCurrent,
  readAuthSessionWithin,
  type AuthenticationAttemptState,
} from "./authSessionSync";
import { createFocusTaskRefreshQueue } from "./focusTaskRefreshQueue";
import {
  addIsoDate,
  elapsedFromServerObservation,
  importantTasksTop4,
  snapshotElapsedSeconds,
  shiftReportAnchor,
  todayInTimeZone,
} from "./domain.js";
import {
  durationElapsedSeconds,
  taskCountdownState,
} from "./focus.js";
import {
  affectedReportCacheKeys,
  canonicalReportAnchor,
  reportCacheKey,
  reportPrefetchPlan,
} from "./reportCache.js";
import { reportClientError } from "./observability";
import {
  getSupabaseClient,
  hasLegacyAuthRetirementNotice,
} from "./supabase";
import {
  optimisticTimer,
  timerMutationApplied,
} from "./timerState";
import type {
  TaskMutationContext,
} from "./taskState";
import {
  createTaskEntityState,
  removeTaskEntity,
  replaceTaskQuery,
  selectTaskQuery,
  upsertTaskEntities,
  type TaskEntityState,
} from "./taskState";
import { validateTaskScheduleInput } from "./taskScheduleValidation";
import {
  focusTransitionAffectsReports,
  useFocusSessionSync,
  type FocusTimerTransition,
  type UseFocusSessionSyncResult,
} from "./useFocusSessionSync";
import { useTaskDraftSync } from "./useTaskDraftSync";
import {
  AppLoading,
  AuthScreen,
} from "./components/AuthSurfaces";
import {
  AppSidebar,
  GlobalErrorNotice,
  PageHeader,
  ProjectComposerDialog,
  TaskComposerDialog,
  type AppView,
} from "./components/AppChrome";
import {
  FocusView,
  TimerDock,
  TimerRuntime,
} from "./components/TimerSurfaces";
import {
  AccountSettings,
  ProjectSection,
} from "./components/SettingsSurfaces";
import {
  TaskActivityCalendar,
} from "./components/ReportSurfaces";
import {
  DayPlanner,
  QuickEditPanel,
  TaskFiltersForm,
  TaskList,
  TaskSelectionBar,
  initialFilters,
  relativeDayName,
  type DayOffset,
  type Filters,
} from "./components/TaskSurfaces";

const ACTIVE_TASK_QUERY = "active";
const DAY_TASK_QUERY_PREFIX = "day:";
const BULK_TASK_MUTATION_CONCURRENCY = 4;
const EMPTY_TASKS: Task[] = [];

class AccountStateChangedError extends Error {
  constructor() {
    super("Account changed while the request was in flight");
    this.name = "AccountStateChangedError";
  }
}

async function mapWithConcurrency<Input, Output>(
  items: readonly Input[],
  concurrency: number,
  worker: (item: Input, index: number) => Promise<Output>,
): Promise<Output[]> {
  const results = new Array<Output>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(
    items.length,
    Math.max(1, Math.floor(concurrency)),
  );

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await worker(items[index], index);
      }
    }),
  );
  return results;
}

function dayPlansFromTaskState(
  state: TaskEntityState,
): Record<string, Task[]> {
  const plans: Record<string, Task[]> = {};
  for (const key of Object.keys(state.queryIdsByKey)) {
    if (!key.startsWith(DAY_TASK_QUERY_PREFIX)) continue;
    plans[key.slice(DAY_TASK_QUERY_PREFIX.length)] =
      selectTaskQuery(state, key);
  }
  return plans;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "알 수 없는 오류가 발생했습니다.";
}

function useCompactLayout(): boolean {
  const [compact, setCompact] = useState(() =>
    typeof window === "undefined"
      || typeof window.matchMedia !== "function"
      ? false
      : window.matchMedia("(max-width: 960px)").matches
  );

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 960px)");
    const update = () => setCompact(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  return compact;
}

function reducedMotionRequested(): boolean {
  return (
    typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function apiFilters(filters: Filters): TaskFilters {
  return {
    today: filters.today || undefined,
    q: filters.q || undefined,
    completed:
      filters.completion === "all" ? undefined : filters.completion === "done",
    project_id: filters.projectId || undefined,
    priority: filters.priority === "" ? undefined : Number(filters.priority),
    due_after: filters.dueFrom || undefined,
    due_before: filters.dueTo || undefined,
  };
}

function dateTimeDateInTimeZone(
  value: string | null,
  timezone: string,
): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  return year && month && day ? `${year}-${month}-${day}` : null;
}

function taskBelongsToDay(
  task: Task,
  date: string,
  timezone: string,
): boolean {
  return task.scheduled_date === date
    || (
      !task.scheduled_date
      && dateTimeDateInTimeZone(task.due_at, timezone) === date
  );
}

function taskMatchesFilters(
  task: Task,
  filters: Filters,
  timezone: string,
  today: string,
): boolean {
  const query = filters.q.trim().toLocaleLowerCase();
  if (
    query
    && !`${task.title} ${task.notes}`.toLocaleLowerCase().includes(query)
  ) {
    return false;
  }
  if (
    filters.completion === "open" && task.completed_at
    || filters.completion === "done" && !task.completed_at
  ) {
    return false;
  }
  if (filters.projectId && task.project_id !== filters.projectId) return false;
  if (filters.priority !== "" && task.priority !== Number(filters.priority)) {
    return false;
  }
  const dueDate = dateTimeDateInTimeZone(task.due_at, timezone);
  if (
    filters.today
    && task.scheduled_date !== today
    && dueDate !== today
  ) {
    return false;
  }
  if (filters.dueFrom && (!dueDate || dueDate < filters.dueFrom)) return false;
  if (filters.dueTo && (!dueDate || dueDate > filters.dueTo)) return false;
  return true;
}

function isUnknownTimerMutationError(error: unknown): boolean {
  return error instanceof ApiConnectionError
    || error instanceof ApiTimeoutError
    || (error instanceof ApiError && (error.status === 408 || error.status >= 500));
}

function isTerminalAuthBootstrapError(error: unknown): boolean {
  return error instanceof ApiAccountChangedError
    || (error instanceof ApiError && error.status === 401);
}

interface CachedActivityBundle {
  activity: TaskActivityReport;
  focus: Report | null;
  fetchedAt: number;
}

const REPORT_CACHE_TTL_MS = 60_000;
const ALL_FOCUS_TASKS_REFRESH_KEY = "__all_focus_tasks__";
const MOBILE_CHROME_EXIT_MS = 200;

export default function App() {
  const compactLayout = useCompactLayout();
  const [session, setSession] = useState<"checking" | "anonymous" | "authenticated">(
    "checking",
  );
  const [user, setUser] = useState<User | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [taskEntityState, setTaskEntityState] = useState<TaskEntityState>(
    () => createTaskEntityState(),
  );
  const tasks = useMemo(
    () => selectTaskQuery(taskEntityState, ACTIVE_TASK_QUERY),
    [taskEntityState],
  );
  const knownTasks = taskEntityState.entitiesById;
  const [timer, setTimer] = useState<Timer | null>(null);
  const [timerObservation, setTimerObservation] = useState({ seconds: 0, at: 0 });
  const [timerPending, setTimerPending] = useState(false);
  const [timerEnded, setTimerEnded] = useState(false);
  const [dayOffset, setDayOffset] = useState<DayOffset>(0);
  const dayPlans = useMemo(
    () => dayPlansFromTaskState(taskEntityState),
    [taskEntityState],
  );
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>("month");
  const [reportAnchor, setReportAnchor] = useState("");
  const [reportRevision, setReportRevision] = useState(0);
  const [reportLoadingKey, setReportLoadingKey] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [activeView, setActiveView] = useState<AppView>("today");
  const [taskSelection, setTaskSelection] = useState<{
    ids: ReadonlySet<string>;
    primaryId: string | null;
  }>(() => ({ ids: new Set(), primaryId: null }));
  const selectedTaskId = taskSelection.primaryId;
  const selectedTaskIds = taskSelection.ids;
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerOpenedAtMs, setComposerOpenedAtMs] = useState(() => Date.now());
  const [projectComposerOpen, setProjectComposerOpen] = useState(false);
  const [mobileChromeDismissed, setMobileChromeDismissed] = useState(false);
  const [mobileChromeClosing, setMobileChromeClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingTaskIds, setPendingTaskIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [error, setError] = useState("");
  const [statusAnnouncement, setStatusAnnouncement] = useState({
    revision: 0,
    message: "",
  });
  const [retryAvailable, setRetryAvailable] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const [sessionRetrying, setSessionRetrying] = useState(false);
  const [localToday, setLocalToday] = useState("");
  const taskEntityStateRef = useRef(taskEntityState);
  const dashboardRequest = useRef(0);
  const taskRequest = useRef(0);
  const taskDataGeneration = useRef(0);
  const taskLoadAbortController = useRef<AbortController | null>(null);
  const timerMutation = useRef(0);
  const timerActionPending = useRef(false);
  const timerTaskBaselineRef = useRef<{
    timerId: string;
    taskId: string;
    priorTrackedSeconds: number;
  } | null>(null);
  const pendingTaskIdsRef = useRef(new Set<string>());
  const dayPlanRequest = useRef(0);
  const dayPlanAbortController = useRef<AbortController | null>(null);
  const activityRequest = useRef(0);
  const activityCache = useRef(new Map<string, CachedActivityBundle>());
  const activityInFlight = useRef(new Map<string, Promise<CachedActivityBundle>>());
  const activityAbortControllers = useRef(new Map<string, AbortController>());
  const activityKeyRevision = useRef(new Map<string, number>());
  const trackedTaskRequest = useRef(new Map<string, number>());
  const reportPrefetchRequest = useRef(0);
  const activeViewRef = useRef<AppView>("today");
  const loadReportsRef = useRef<((force?: boolean) => Promise<void>) | null>(null);
  const didAutoSelectTask = useRef(false);
  const hadActiveTimer = useRef(false);
  const lastFocusedView = useRef<AppView>(activeView);
  const lastWorkspaceView = useRef<Exclude<AppView, "focus">>("today");
  const mobileChromeCloseTimer = useRef<number | null>(null);
  const retryActionRef = useRef<(() => Promise<void>) | null>(null);
  const sessionBootstrapRetryRef = useRef<(() => void) | null>(null);
  const draftOwnerRef = useRef<string | null>(null);
  const focusSessionSyncRef = useRef<UseFocusSessionSyncResult | null>(null);
  const authEventGeneration = useRef(0);
  const accountStateGeneration = useRef(0);
  const invalidateReportsRef = useRef<() => void>(() => {});
  const detachAllDraftsRef = useRef<() => void>(() => {});
  const insertTaskEverywhereRef = useRef<(task: Task) => void>(() => {});
  const refreshFocusReportsRef = useRef<
    (transition: FocusTimerTransition, ownerId: string) => void
  >(
    () => {},
  );
  const focusOwnerRef = useRef<string | null>(user?.id ?? null);

  const selectOnlyTask = useCallback((taskId: string | null) => {
    setTaskSelection(
      taskId
        ? { ids: new Set([taskId]), primaryId: taskId }
        : { ids: new Set(), primaryId: null },
    );
  }, []);

  const clearTaskSelection = useCallback(() => {
    setTaskSelection({ ids: new Set(), primaryId: null });
  }, []);

  const toggleTaskSelection = useCallback((task: Task) => {
    setMobileChromeDismissed(false);
    setMobileChromeClosing(false);
    setTaskSelection((current) => {
      const nextIds = new Set(current.ids);
      if (nextIds.has(task.id)) {
        nextIds.delete(task.id);
        const remaining = [...nextIds];
        return {
          ids: nextIds,
          primaryId: current.primaryId === task.id
            ? remaining[remaining.length - 1] ?? null
            : current.primaryId,
        };
      }
      nextIds.add(task.id);
      return { ids: nextIds, primaryId: task.id };
    });
  }, []);

  useEffect(() => () => {
    if (mobileChromeCloseTimer.current !== null) {
      window.clearTimeout(mobileChromeCloseTimer.current);
    }
  }, []);

  const clearRetry = useCallback(() => {
    retryActionRef.current = null;
    setRetryAvailable(false);
  }, []);

  const announceStatus = useCallback((message: string) => {
    setStatusAnnouncement((current) => ({
      revision: current.revision + 1,
      message,
    }));
  }, []);

  const showRetryableError = useCallback((
    message: string,
    retry: () => Promise<void>,
  ) => {
    retryActionRef.current = retry;
    setRetryAvailable(true);
    setError(message);
  }, []);

  const retryLastRead = useCallback(async () => {
    const retry = retryActionRef.current;
    if (!retry || retrying) return;
    setRetrying(true);
    try {
      await retry();
      setError("");
      clearRetry();
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setRetrying(false);
    }
  }, [clearRetry, retrying]);

  const retrySessionBootstrap = useCallback(() => {
    sessionBootstrapRetryRef.current?.();
  }, []);

  const applyTimerSnapshot = useCallback((snapshot: TimerSnapshot) => {
    const observedAt = performance.now();
    const elapsedSeconds = snapshotElapsedSeconds(snapshot);
    const nextTimer = snapshot.timer;
    if (!nextTimer) {
      timerTaskBaselineRef.current = null;
    } else {
      const currentBaseline = timerTaskBaselineRef.current;
      const preserveBaseline = (
        currentBaseline?.taskId === nextTimer.task_id
        && (
          currentBaseline.timerId === nextTimer.id
          || currentBaseline.timerId === "pending"
        )
      );
      const trackedSeconds =
        taskEntityStateRef.current.entitiesById[nextTimer.task_id]
          ?.tracked_seconds
        ?? 0;
      timerTaskBaselineRef.current = {
        timerId: nextTimer.id,
        taskId: nextTimer.task_id,
        priorTrackedSeconds: preserveBaseline
          ? currentBaseline.priorTrackedSeconds
          : Math.max(0, trackedSeconds - elapsedSeconds),
      };
    }
    setTimer(snapshot.timer);
    setTimerObservation({
      seconds: elapsedSeconds,
      at: observedAt,
    });
  }, []);

  const commitTaskEntityState = useCallback((
    update: (current: TaskEntityState) => TaskEntityState,
  ) => {
    const current = taskEntityStateRef.current;
    const next = update(current);
    if (next === current) return;
    taskEntityStateRef.current = next;
    setTaskEntityState(next);
  }, []);

  const setTasks = useCallback((
    update: Task[] | ((current: Task[]) => Task[]),
  ) => {
    commitTaskEntityState((current) => {
      const currentTasks = selectTaskQuery(current, ACTIVE_TASK_QUERY);
      const nextTasks = typeof update === "function"
        ? update(currentTasks)
        : update;
      return replaceTaskQuery(current, ACTIVE_TASK_QUERY, nextTasks);
    });
  }, [commitTaskEntityState]);

  const setDayPlans = useCallback((
    update:
      | Record<string, Task[]>
      | ((current: Record<string, Task[]>) => Record<string, Task[]>),
  ) => {
    commitTaskEntityState((current) => {
      const currentPlans = dayPlansFromTaskState(current);
      const nextPlans = typeof update === "function"
        ? update(currentPlans)
        : update;
      let next = upsertTaskEntities(
        current,
        Object.values(nextPlans).flat(),
      );
      next = {
        ...next,
        queryIdsByKey: Object.fromEntries(
          Object.entries(next.queryIdsByKey).filter(
            ([key]) => !key.startsWith(DAY_TASK_QUERY_PREFIX),
          ),
        ),
      };
      for (const [date, items] of Object.entries(nextPlans)) {
        next = replaceTaskQuery(
          next,
          `${DAY_TASK_QUERY_PREFIX}${date}`,
          items,
        );
      }
      return next;
    });
  }, [commitTaskEntityState]);

  const rememberTasks = useCallback((items: Task[]) => {
    const currentEntities = taskEntityStateRef.current.entitiesById;
    const freshItems = items.filter((task) => {
      const existing = currentEntities[task.id];
      return !existing || existing.version <= task.version;
    });
    if (freshItems.length === 0) return;
    commitTaskEntityState((current) =>
      upsertTaskEntities(current, freshItems)
    );
  }, [commitTaskEntityState]);

  const replaceTaskEverywhere = useCallback((updated: Task) => {
    const currentKnown = taskEntityStateRef.current.entitiesById[updated.id];
    if (currentKnown && currentKnown.version > updated.version) return;
    // Per-Task authoritative or optimistic writes must supersede collection
    // reads that began before this state was applied.
    taskDataGeneration.current += 1;
    rememberTasks([updated]);
    setTasks((current) => {
      if (activeViewRef.current === "inbox") {
        const withoutUpdated = current.filter((task) => task.id !== updated.id);
        if (
          !taskMatchesFilters(
            updated,
            filters,
            user?.timezone ?? "UTC",
            localToday || todayInTimeZone(user?.timezone ?? "UTC"),
          )
        ) {
          return withoutUpdated;
        }
        const existingIndex = current.findIndex((task) => task.id === updated.id);
        const insertAt = existingIndex < 0
          ? withoutUpdated.length
          : Math.min(existingIndex, withoutUpdated.length);
        withoutUpdated.splice(insertAt, 0, updated);
        return withoutUpdated;
      }
      return current.map((task) =>
        task.id === updated.id && task.version <= updated.version
          ? updated
          : task
      );
    });
    setDayPlans((current) => {
      let changed = false;
      const next: Record<string, Task[]> = {};
      for (const [date, items] of Object.entries(current)) {
        const existingIndex = items.findIndex((task) => task.id === updated.id);
        const existingTask = existingIndex >= 0 ? items[existingIndex] : null;
        if (existingTask && existingTask.version > updated.version) {
          next[date] = items;
          continue;
        }
        const withoutUpdated = items.filter((task) => task.id !== updated.id);
        if (taskBelongsToDay(updated, date, user?.timezone ?? "UTC")) {
          const insertAt = existingIndex < 0
            ? withoutUpdated.length
            : Math.min(existingIndex, withoutUpdated.length);
          withoutUpdated.splice(insertAt, 0, updated);
        }
        next[date] = withoutUpdated;
        if (
          existingIndex >= 0
          || next[date].some((task) => task.id === updated.id)
        ) {
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [filters, localToday, rememberTasks, user?.timezone]);

  const refreshTrackedTask = useCallback(async (
    taskId: string,
    ownerId = focusOwnerRef.current,
  ) => {
    if (!ownerId) return null;
    const accountGeneration = accountStateGeneration.current;
    const observedTaskDataGeneration = taskDataGeneration.current;
    const requestNumber = (trackedTaskRequest.current.get(taskId) ?? 0) + 1;
    trackedTaskRequest.current.set(taskId, requestNumber);
    const updated = await api.task(taskId, { expectedOwnerId: ownerId });
    if (
      trackedTaskRequest.current.get(taskId) !== requestNumber
      || focusOwnerRef.current !== ownerId
      || accountStateGeneration.current !== accountGeneration
      || taskDataGeneration.current !== observedTaskDataGeneration
    ) {
      return null;
    }
    replaceTaskEverywhere(updated);
    return updated;
  }, [replaceTaskEverywhere]);

  const refreshFocusTask = useCallback(async (
    taskId: string,
    observedSnapshot: TimerSnapshot,
    ownerId: string,
  ) => {
    const accountGeneration = accountStateGeneration.current;
    const refreshIsCurrent = () =>
      focusOwnerRef.current === ownerId
      && accountStateGeneration.current === accountGeneration;
    if (taskId === ALL_FOCUS_TASKS_REFRESH_KEY) {
      const observedTaskDataGeneration = taskDataGeneration.current;
      const response = await api.allTasks(
        {},
        { expectedOwnerId: ownerId },
      );
      if (
        !refreshIsCurrent()
        || taskDataGeneration.current !== observedTaskDataGeneration
      ) {
        return false;
      }
      taskDataGeneration.current += 1;
      const timezone = user?.timezone ?? "UTC";
      const today = localToday || todayInTimeZone(timezone);
      commitTaskEntityState((current) => {
        let next = replaceTaskQuery(
          current,
          ACTIVE_TASK_QUERY,
          response.tasks.filter((task) =>
            taskMatchesFilters(task, filters, timezone, today)
          ),
        );
        for (const queryKey of Object.keys(current.queryIdsByKey)) {
          if (!queryKey.startsWith(DAY_TASK_QUERY_PREFIX)) continue;
          const date = queryKey.slice(DAY_TASK_QUERY_PREFIX.length);
          next = replaceTaskQuery(
            next,
            queryKey,
            response.tasks.filter((task) =>
              taskBelongsToDay(task, date, timezone)
            ),
          );
        }
        return next;
      });
      return true;
    }
    const updated = await refreshTrackedTask(taskId, ownerId);
    if (
      !updated
      || !refreshIsCurrent()
    ) {
      return false;
    }
    if (updated.next_occurrence_id) {
      const nextOccurrenceGeneration = taskDataGeneration.current;
      const nextOccurrence = await api.task(updated.next_occurrence_id, {
        expectedOwnerId: ownerId,
      });
      if (
        !refreshIsCurrent()
        || taskDataGeneration.current !== nextOccurrenceGeneration
      ) {
        return false;
      }
      insertTaskEverywhereRef.current(nextOccurrence);
    }
    if (observedSnapshot.timer?.task_id !== taskId) {
      return true;
    }

    const sync = focusSessionSyncRef.current;
    if (!sync) return false;
    await sync.reconcile("task-refresh");
    if (!refreshIsCurrent()) return false;
    if (timerActionPending.current) return false;
    const latestSnapshot = sync.getSnapshot();
    if (!latestSnapshot) return false;
    const latestTimer = latestSnapshot.timer;
    const baseline = timerTaskBaselineRef.current;
    if (
      latestTimer?.id === observedSnapshot.timer.id
      && baseline?.taskId === taskId
      && (
        baseline.timerId === latestTimer.id
        || baseline.timerId === "pending"
      )
    ) {
      timerTaskBaselineRef.current = {
        timerId: latestTimer.id,
        taskId,
        priorTrackedSeconds: Math.max(
          0,
          updated.tracked_seconds - latestSnapshot.elapsed_seconds,
        ),
      };
    }
    return true;
  }, [
    commitTaskEntityState,
    filters,
    localToday,
    refreshTrackedTask,
    user?.timezone,
  ]);

  const refreshFocusTaskRef = useRef(refreshFocusTask);
  refreshFocusTaskRef.current = refreshFocusTask;
  const focusTaskRefreshQueue = useMemo(
    () =>
      createFocusTaskRefreshQueue({
        currentOwnerId: () => focusOwnerRef.current,
        refresh: ({ taskId, observedSnapshot, ownerId }) =>
          refreshFocusTaskRef.current(taskId, observedSnapshot, ownerId),
        schedule: (callback, delayMs) =>
          window.setTimeout(callback, delayMs),
        cancel: (handle) => window.clearTimeout(handle),
        shouldRetry: (nextError) =>
          isUnknownTimerMutationError(nextError)
          || (nextError instanceof ApiError && nextError.status === 429),
        onError: (nextError, request, attempt) => {
          reportClientError(nextError, {
            source: "focus-sync-task-refresh",
            extra: { taskId: request.taskId, attempt },
          });
        },
      }),
    [],
  );

  const refreshFocusTransitionTasks = useCallback((
    transition: FocusTimerTransition,
  ) => {
    const ownerId = user?.id ?? null;
    if (!ownerId || focusOwnerRef.current !== ownerId) return;
    refreshFocusReportsRef.current(transition, ownerId);
    if (transition.requiresTaskRefresh) {
      focusTaskRefreshQueue.enqueue({
        taskId: ALL_FOCUS_TASKS_REFRESH_KEY,
        ownerId,
        observedSnapshot: transition.current,
      });
    }
    for (const taskId of transition.taskIds) {
      focusTaskRefreshQueue.enqueue({
        taskId,
        ownerId,
        observedSnapshot: transition.current,
      });
    }
  }, [focusTaskRefreshQueue, user?.id]);

  const focusSessionSync = useFocusSessionSync({
    userId: user?.id ?? null,
    applySnapshot: applyTimerSnapshot,
    onTransition: refreshFocusTransitionTasks,
    onError: (nextError, reason) => {
      reportClientError(nextError, {
        source: "focus-session-sync",
        extra: { reason },
      });
    },
  });
  focusSessionSyncRef.current = focusSessionSync;

  const retryPendingFocusTaskRefreshes = useCallback(
    () => focusTaskRefreshQueue.retryPending(),
    [focusTaskRefreshQueue],
  );

  useEffect(() => {
    focusTaskRefreshQueue.retainOwner(user?.id ?? null);
  }, [focusTaskRefreshQueue, user?.id]);

  useEffect(() => {
    if (!user) return;
    const retryWhenVisible = () => {
      if (document.visibilityState === "visible") {
        retryPendingFocusTaskRefreshes();
      }
    };
    const interval = window.setInterval(
      retryPendingFocusTaskRefreshes,
      30_000,
    );
    window.addEventListener("focus", retryPendingFocusTaskRefreshes);
    window.addEventListener("online", retryPendingFocusTaskRefreshes);
    document.addEventListener("visibilitychange", retryWhenVisible);
    return () => {
      window.removeEventListener("focus", retryPendingFocusTaskRefreshes);
      window.removeEventListener("online", retryPendingFocusTaskRefreshes);
      document.removeEventListener("visibilitychange", retryWhenVisible);
      window.clearInterval(interval);
    };
  }, [retryPendingFocusTaskRefreshes, user]);

  useEffect(
    () => () => focusTaskRefreshQueue.clear(),
    [focusTaskRefreshQueue],
  );

  const insertTaskEverywhere = useCallback((created: Task) => {
    taskDataGeneration.current += 1;
    rememberTasks([created]);
    setTasks((current) => {
      const existing = current.some((task) => task.id === created.id);
      if (
        activeViewRef.current === "inbox"
        && !taskMatchesFilters(
          created,
          filters,
          user?.timezone ?? "UTC",
          localToday || todayInTimeZone(user?.timezone ?? "UTC"),
        )
      ) {
        return existing
          ? current.filter((task) => task.id !== created.id)
          : current;
      }
      return existing
        ? current.map((task) => task.id === created.id ? created : task)
        : [...current, created];
    });
    setDayPlans((current) => {
      let changed = false;
      const next: Record<string, Task[]> = {};
      for (const [date, items] of Object.entries(current)) {
        if (
          taskBelongsToDay(created, date, user?.timezone ?? "UTC")
          && !items.some((task) => task.id === created.id)
        ) {
          next[date] = [...items, created];
          changed = true;
        } else {
          next[date] = items;
        }
      }
      return changed ? next : current;
    });
  }, [filters, localToday, rememberTasks, user?.timezone]);
  insertTaskEverywhereRef.current = insertTaskEverywhere;

  const removeTaskEverywhere = useCallback((taskId: string) => {
    taskDataGeneration.current += 1;
    commitTaskEntityState((current) => removeTaskEntity(current, taskId));
  }, [commitTaskEntityState]);

  const loadTasks = useCallback(async (nextFilters: Filters) => {
    const ownerId = focusOwnerRef.current;
    if (!ownerId) return;
    const requestNumber = ++taskRequest.current;
    dayPlanRequest.current += 1;
    taskLoadAbortController.current?.abort();
    dayPlanAbortController.current?.abort();
    const controller = new AbortController();
    taskLoadAbortController.current = controller;
    try {
      for (;;) {
        const observedTaskDataGeneration = taskDataGeneration.current;
        const response = await api.allTasks(
          apiFilters(nextFilters),
          {
            signal: controller.signal,
            expectedOwnerId: ownerId,
          },
        );
        if (requestNumber !== taskRequest.current) return;
        if (
          observedTaskDataGeneration !== taskDataGeneration.current
        ) {
          continue;
        }
        taskDataGeneration.current += 1;
        setTasks(response.tasks);
        rememberTasks(response.tasks);
        return;
      }
    } catch (nextError) {
      if (!controller.signal.aborted) throw nextError;
    } finally {
      if (taskLoadAbortController.current === controller) {
        taskLoadAbortController.current = null;
      }
    }
  }, [rememberTasks, setTasks]);

  const loadDayPlans = useCallback(async (
    baseDate: string,
    activeOffset: DayOffset,
  ) => {
    const ownerId = focusOwnerRef.current;
    if (!ownerId) return;
    const requestNumber = ++dayPlanRequest.current;
    taskRequest.current += 1;
    dayPlanAbortController.current?.abort();
    taskLoadAbortController.current?.abort();
    const controller = new AbortController();
    dayPlanAbortController.current = controller;
    const dates = {
      [-1]: addIsoDate(baseDate, -1),
      0: baseDate,
      1: addIsoDate(baseDate, 1),
    } as Record<DayOffset, string>;
    try {
      for (;;) {
        const observedTaskDataGeneration = taskDataGeneration.current;
        const responses = await Promise.all(
          ([-1, 0, 1] as DayOffset[]).map((offset) =>
            api.tasksForDate(
              dates[offset],
              user?.timezone ?? "UTC",
              {
                signal: controller.signal,
                expectedOwnerId: ownerId,
              },
            )
          ),
        );
        if (requestNumber !== dayPlanRequest.current) return;
        if (
          observedTaskDataGeneration !== taskDataGeneration.current
        ) {
          continue;
        }
        taskDataGeneration.current += 1;
        const nextPlans: Record<string, Task[]> = {};
        responses.forEach((response) => {
          nextPlans[response.date] = response.tasks;
          rememberTasks(response.tasks);
        });
        setDayPlans((current) => ({ ...current, ...nextPlans }));
        const activeTasks = nextPlans[dates[activeOffset]] ?? [];
        setTasks(activeTasks);
        setTaskSelection((current) => {
          const activeIds = new Set(activeTasks.map((task) => task.id));
          const nextIds = new Set(
            [...current.ids].filter((taskId) => activeIds.has(taskId)),
          );
          if (nextIds.size > 0) {
            const remaining = [...nextIds];
            return {
              ids: nextIds,
              primaryId: current.primaryId && nextIds.has(current.primaryId)
                ? current.primaryId
                : remaining[remaining.length - 1] ?? null,
            };
          }
          if (compactLayout) return { ids: new Set(), primaryId: null };
          const firstTask = activeTasks.find((task) => !task.completed_at)
            ?? activeTasks[0]
            ?? null;
          return firstTask
            ? { ids: new Set([firstTask.id]), primaryId: firstTask.id }
            : { ids: new Set(), primaryId: null };
        });
        return;
      }
    } catch (nextError) {
      if (!controller.signal.aborted) throw nextError;
    } finally {
      if (dayPlanAbortController.current === controller) {
        dayPlanAbortController.current = null;
      }
    }
  }, [compactLayout, rememberTasks, setDayPlans, setTasks, user?.timezone]);

  const scopedReportKey = useCallback((
    period: ReportPeriod,
    anchor: string,
  ) => [
    user?.id ?? "anonymous",
    user?.timezone ?? "UTC",
    reportCacheKey(period, anchor),
  ].join(":"), [user?.id, user?.timezone]);

  const fetchReportBundle = useCallback((
    period: ReportPeriod,
    anchor: string,
    force = false,
  ): Promise<CachedActivityBundle> => {
    const canonicalAnchor = canonicalReportAnchor(period, anchor);
    const key = scopedReportKey(period, canonicalAnchor);
    const cached = activityCache.current.get(key);
    if (cached && !force) return Promise.resolve(cached);

    const existing = activityInFlight.current.get(key);
    if (existing) return existing;

    const generation = activityRequest.current;
    const keyRevision = activityKeyRevision.current.get(key) ?? 0;
    const controller = new AbortController();
    activityAbortControllers.current.set(key, controller);
    const request: Promise<CachedActivityBundle> = Promise.all([
      api.taskActivity(
        period,
        canonicalAnchor,
        {
          signal: controller.signal,
          expectedOwnerId: user?.id,
        },
      ),
      period === "day"
        ? api.daily(canonicalAnchor, {
          signal: controller.signal,
          expectedOwnerId: user?.id,
        })
        : period === "week"
          ? api.weekly(canonicalAnchor, {
            signal: controller.signal,
            expectedOwnerId: user?.id,
          })
          : Promise.resolve(null),
    ]).then(([activity, focus]) => {
      const bundle = { activity, focus, fetchedAt: Date.now() };
      if (
        generation === activityRequest.current
        && keyRevision === (activityKeyRevision.current.get(key) ?? 0)
      ) {
        activityCache.current.set(key, bundle);
        if (activityCache.current.size > 48) {
          const oldest = [...activityCache.current.entries()]
            .sort((left, right) => left[1].fetchedAt - right[1].fetchedAt)
            .slice(0, activityCache.current.size - 48);
          oldest.forEach(([oldestKey]) => activityCache.current.delete(oldestKey));
        }
        setReportRevision((current) => current + 1);
      }
      return bundle;
    }).finally(() => {
      if (activityInFlight.current.get(key) === request) {
        activityInFlight.current.delete(key);
      }
      if (activityAbortControllers.current.get(key) === controller) {
        activityAbortControllers.current.delete(key);
      }
    });
    activityInFlight.current.set(key, request);
    return request;
  }, [scopedReportKey, user?.id]);

  const prefetchReports = useCallback((
    period: ReportPeriod,
    anchor: string,
  ) => {
    const generation = activityRequest.current;
    const prefetchNumber = ++reportPrefetchRequest.current;
    const queue = reportPrefetchPlan(period, anchor, 1).slice(1);
    const runWorker = async () => {
      while (
        queue.length
        && generation === activityRequest.current
        && prefetchNumber === reportPrefetchRequest.current
      ) {
        const item = queue.shift();
        if (!item) return;
        await fetchReportBundle(period, item.anchor).catch(() => undefined);
      }
    };
    const runWhenIdle = () => {
      if (
        generation !== activityRequest.current
        || prefetchNumber !== reportPrefetchRequest.current
      ) return;
      void runWorker();
    };
    const idleWindow = window as Window & {
      requestIdleCallback?: (
        callback: IdleRequestCallback,
        options?: IdleRequestOptions,
      ) => number;
    };
    if (typeof idleWindow.requestIdleCallback === "function") {
      idleWindow.requestIdleCallback(runWhenIdle, { timeout: 1_500 });
    } else {
      window.setTimeout(runWhenIdle, 500);
    }
  }, [fetchReportBundle]);

  const invalidateReports = useCallback((
    ...dates: Array<string | null | undefined>
  ) => {
    const keys = affectedReportCacheKeys(...dates).map(
      (key) => `${user?.id ?? "anonymous"}:${user?.timezone ?? "UTC"}:${key}`,
    );
    if (dates.length > 0 && keys.length === 0) return;
    reportPrefetchRequest.current += 1;

    if (dates.length === 0) {
      activityRequest.current += 1;
      activityAbortControllers.current.forEach((controller) =>
        controller.abort()
      );
      activityAbortControllers.current.clear();
      activityCache.current.clear();
      activityInFlight.current.clear();
      activityKeyRevision.current.clear();
    } else {
      keys.forEach((key) => {
        activityCache.current.delete(key);
        activityAbortControllers.current.get(key)?.abort();
        activityAbortControllers.current.delete(key);
        activityInFlight.current.delete(key);
        activityKeyRevision.current.set(
          key,
          (activityKeyRevision.current.get(key) ?? 0) + 1,
        );
      });
    }
    setReportLoadingKey(null);
    setReportRevision((current) => current + 1);
  }, [user?.id, user?.timezone]);
  invalidateReportsRef.current = () => invalidateReports();

  const loadReports = useCallback(async (force = false) => {
    const generation = activityRequest.current;
    const anchor = canonicalReportAnchor(
      reportPeriod,
      reportAnchor
        || localToday
        || todayInTimeZone(user?.timezone ?? "UTC"),
    );
    const key = scopedReportKey(reportPeriod, anchor);
    const cached = activityCache.current.get(key);
    const stale = cached
      ? Date.now() - cached.fetchedAt >= REPORT_CACHE_TTL_MS
      : true;

    if (!cached || force || stale) setReportLoadingKey(key);
    try {
      if (!cached || force || stale) {
        await fetchReportBundle(reportPeriod, anchor, Boolean(cached));
      }
      if (generation === activityRequest.current) {
        prefetchReports(reportPeriod, anchor);
      }
    } finally {
      setReportLoadingKey((current) => current === key ? null : current);
    }
  }, [
    fetchReportBundle,
    localToday,
    prefetchReports,
    reportAnchor,
    reportPeriod,
    scopedReportKey,
    user?.timezone,
  ]);

  const refreshFocusReportsForTransition = useCallback((
    transition: FocusTimerTransition,
    ownerId: string,
  ) => {
    if (
      focusOwnerRef.current !== ownerId
      || !focusTransitionAffectsReports(transition)
    ) {
      return;
    }

    if (transition.requiresTaskRefresh) {
      // A revision gap can contain multiple completed sessions whose dates are
      // no longer present in the canonical timer snapshot.
      invalidateReports();
    } else {
      const timezone = user?.timezone ?? "UTC";
      invalidateReports(
        dateTimeDateInTimeZone(
          transition.previous?.timer?.started_at ?? null,
          timezone,
        ),
        dateTimeDateInTimeZone(
          transition.current.timer?.started_at ?? null,
          timezone,
        ),
        localToday || todayInTimeZone(timezone),
      );
    }

    if (activeViewRef.current !== "calendar") return;
    const loader = loadReportsRef.current;
    if (!loader) return;
    void loader(true).catch((nextError) => {
      if (focusOwnerRef.current !== ownerId) return;
      showRetryableError(
        `다른 기기의 타이머 기록을 새로 불러오지 못했습니다. ${errorMessage(nextError)}`,
        () => loader(true),
      );
    });
  }, [
    invalidateReports,
    localToday,
    showRetryableError,
    user?.timezone,
  ]);
  refreshFocusReportsRef.current = refreshFocusReportsForTransition;

  useEffect(() => {
    activeViewRef.current = activeView;
    loadReportsRef.current = loadReports;
  }, [activeView, loadReports]);

  const loadDashboard = useCallback(async (
    nextFilters: Filters,
    ownerId: string,
  ) => {
    const requestNumber = ++dashboardRequest.current;
    let observedTaskDataGeneration = taskDataGeneration.current;
    const [projectResult, taskResult, timerResult] =
      await Promise.allSettled([
        api.projects({ expectedOwnerId: ownerId }),
        api.allTasks(
          apiFilters(nextFilters),
          { expectedOwnerId: ownerId },
        ),
        api.timer({ expectedOwnerId: ownerId }),
      ]);

    if (
      requestNumber !== dashboardRequest.current
      || focusOwnerRef.current !== ownerId
    ) {
      return;
    }
    if (projectResult.status === "fulfilled") {
      setProjects(projectResult.value.projects);
    }
    let taskPage = taskResult.status === "fulfilled"
      ? taskResult.value
      : null;
    let taskFailure = taskResult.status === "rejected"
      ? taskResult.reason
      : null;
    let taskFailed = taskResult.status === "rejected";
    while (
      observedTaskDataGeneration !== taskDataGeneration.current
    ) {
      observedTaskDataGeneration = taskDataGeneration.current;
      try {
        taskPage = await api.allTasks(
          apiFilters(nextFilters),
          { expectedOwnerId: ownerId },
        );
        taskFailure = null;
        taskFailed = false;
      } catch (nextError) {
        taskPage = null;
        taskFailure = nextError;
        taskFailed = true;
      }
      if (
        requestNumber !== dashboardRequest.current
        || focusOwnerRef.current !== ownerId
      ) {
        return;
      }
    }
    if (taskPage) {
      taskDataGeneration.current += 1;
      setTasks(taskPage.tasks);
      rememberTasks(taskPage.tasks);
    }
    if (timerResult.status === "fulfilled") {
      focusSessionSync.applyCanonical(timerResult.value);
    }

    if (projectResult.status === "rejected") throw projectResult.reason;
    if (taskFailed) throw taskFailure;
    if (timerResult.status === "rejected") throw timerResult.reason;
  }, [focusSessionSync, rememberTasks, setTasks]);

  useEffect(() => {
    if (timer) {
      hadActiveTimer.current = true;
      setTimerEnded(false);
      return;
    }
    if (hadActiveTimer.current) {
      hadActiveTimer.current = false;
      setTimerEnded(true);
    }
  }, [timer]);
  useEffect(() => {
    if (!timerEnded || activeView === "focus") return;
    const timeout = window.setTimeout(() => setTimerEnded(false), 5_000);
    return () => window.clearTimeout(timeout);
  }, [activeView, timerEnded]);

  useEffect(() => {
    if (session !== "authenticated" || !user) {
      setLocalToday("");
      return;
    }
    let observedDate = todayInTimeZone(user.timezone);
    setLocalToday(observedDate);
    const refreshDateBoundary = () => {
      if (document.visibilityState === "hidden") return;
      const nextDate = todayInTimeZone(user.timezone);
      if (nextDate === observedDate) return;
      observedDate = nextDate;
      setLocalToday(nextDate);
    };
    window.addEventListener("focus", refreshDateBoundary);
    document.addEventListener("visibilitychange", refreshDateBoundary);
    const interval = window.setInterval(refreshDateBoundary, 30_000);
    return () => {
      window.removeEventListener("focus", refreshDateBoundary);
      document.removeEventListener("visibilitychange", refreshDateBoundary);
      window.clearInterval(interval);
    };
  }, [session, user]);

  useEffect(() => {
    if (
      session !== "authenticated"
      || activeView !== "today"
      || !localToday
    ) return;
    void loadDayPlans(localToday, 0).catch((nextError) => {
      showRetryableError(
        errorMessage(nextError),
        () => loadDayPlans(localToday, 0),
      );
    });
  }, [
    activeView,
    loadDayPlans,
    localToday,
    session,
    showRetryableError,
  ]);

  useEffect(() => {
    if (localToday && !reportAnchor) setReportAnchor(localToday);
  }, [localToday, reportAnchor]);

  useEffect(() => {
    if (session !== "authenticated" || activeView !== "calendar") return;
    void loadReports().catch((nextError) => {
      showRetryableError(errorMessage(nextError), () => loadReports());
    });
  }, [activeView, loadReports, session, showRetryableError]);

  useEffect(() => {
    if (!timer || knownTasks[timer.task_id]) return;
    const ownerId = user?.id ?? null;
    if (!ownerId) return;
    let active = true;
    const snapshot = focusSessionSync.getSnapshot();
    if (!snapshot) return;
    void refreshFocusTask(timer.task_id, snapshot, ownerId).then(() => {
      if (!active) return;
    }).catch(() => undefined);
    return () => { active = false; };
  }, [focusSessionSync, knownTasks, refreshFocusTask, timer, user?.id]);

  useEffect(() => {
    if (
      compactLayout
      || didAutoSelectTask.current
      || selectedTaskId
      || tasks.length === 0
    ) return;
    const firstOpenTask = tasks.find((task) => !task.completed_at) ?? tasks[0];
    didAutoSelectTask.current = true;
    selectOnlyTask(firstOpenTask.id);
  }, [compactLayout, selectOnlyTask, selectedTaskId, tasks]);

  useEffect(() => {
    if (!compactLayout || !didAutoSelectTask.current) return;
    didAutoSelectTask.current = false;
    clearTaskSelection();
  }, [clearTaskSelection, compactLayout]);

  useEffect(() => {
    if (compactLayout) return;
    if (mobileChromeCloseTimer.current !== null) {
      window.clearTimeout(mobileChromeCloseTimer.current);
      mobileChromeCloseTimer.current = null;
    }
    setMobileChromeClosing(false);
    setMobileChromeDismissed(false);
  }, [compactLayout]);

  const activeTask = timer ? knownTasks[timer.task_id] : undefined;
  const durationTimerBaseline = timerTaskBaselineRef.current;
  const durationSessionBaselineSeconds =
    timer
    && durationTimerBaseline?.taskId === timer.task_id
    && (
      durationTimerBaseline.timerId === timer.id
      || durationTimerBaseline.timerId === "pending"
    )
      ? durationTimerBaseline.priorTrackedSeconds
      : null;
  const selectedTasks = useMemo(
    () => [...selectedTaskIds]
      .map((taskId) => knownTasks[taskId] ?? null)
      .filter((task): task is Task => Boolean(task)),
    [knownTasks, selectedTaskIds],
  );
  const editableTask = selectedTasks.length === 1
    ? selectedTasks[0]
    : null;
  const hasActiveInboxSearch = Boolean(
    filters.q.trim()
    || filters.projectId
    || filters.priority
    || filters.dueFrom
    || filters.dueTo
    || filters.today
    || filters.completion !== "all",
  );

  useLayoutEffect(() => {
    if (
      session !== "authenticated"
      || lastFocusedView.current === activeView
    ) {
      return;
    }
    lastFocusedView.current = activeView;
    const scrollingElement = document.scrollingElement;
    if (scrollingElement) {
      scrollingElement.scrollTop = 0;
      scrollingElement.scrollLeft = 0;
    }
    document.body.scrollTop = 0;
    document.body.scrollLeft = 0;
    const main = document.getElementById("main-content");
    if (main) {
      main.scrollTop = 0;
      main.scrollLeft = 0;
      main.focus({ preventScroll: true });
    }
  }, [activeView, session]);
  const importantInboxTasks = useMemo(
    () => importantTasksTop4(tasks, user?.timezone ?? "UTC"),
    [tasks, user?.timezone],
  );
  const inboxTasks = hasActiveInboxSearch ? tasks : importantInboxTasks;

  const dayDates = useMemo(() => {
    const baseDate = localToday || todayInTimeZone(user?.timezone ?? "UTC");
    return {
      [-1]: addIsoDate(baseDate, -1),
      0: baseDate,
      1: addIsoDate(baseDate, 1),
    } as Record<DayOffset, string>;
  }, [localToday, user?.timezone]);
  const selectedDayDate = dayDates[dayOffset];
  const selectedDayName = relativeDayName(dayOffset);
  const selectedDayLabel = useMemo(() => {
    const value = selectedDayDate;
    const [year, month, day] = value.split("-").map(Number);
    if (!year || !month || !day) return value;
    return new Intl.DateTimeFormat("ko-KR", {
      month: "long",
      day: "numeric",
      weekday: "long",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(year, month - 1, day)));
  }, [selectedDayDate]);
  const plannerPlans = useMemo(() => {
    if (dayOffset !== 0 || dayPlans[selectedDayDate]) return dayPlans;
    return { ...dayPlans, [selectedDayDate]: tasks };
  }, [dayOffset, dayPlans, selectedDayDate, tasks]);
  const selectableVisibleTasks = activeView === "today"
    ? plannerPlans[selectedDayDate] ?? EMPTY_TASKS
    : activeView === "inbox"
      ? inboxTasks
      : null;
  useEffect(() => {
    if (!selectableVisibleTasks) return;
    const visibleIds = new Set(selectableVisibleTasks.map((task) => task.id));
    setTaskSelection((current) => {
      const nextIds = new Set(
        [...current.ids].filter((taskId) => visibleIds.has(taskId)),
      );
      if (
        nextIds.size === current.ids.size
        && [...nextIds].every((taskId) => current.ids.has(taskId))
      ) {
        return current;
      }
      const remaining = [...nextIds];
      return {
        ids: nextIds,
        primaryId:
          current.primaryId && nextIds.has(current.primaryId)
            ? current.primaryId
            : remaining[remaining.length - 1] ?? null,
      };
    });
  }, [selectableVisibleTasks]);
  const expectedReportAnchor = canonicalReportAnchor(
    reportPeriod,
    reportAnchor || localToday || selectedDayDate,
  );
  const visibleReportKey = scopedReportKey(reportPeriod, expectedReportAnchor);
  const visibleReportBundle = useMemo(
    () => activityCache.current.get(visibleReportKey) ?? null,
    [reportRevision, visibleReportKey],
  );
  const visibleActivityReport = visibleReportBundle?.activity ?? null;
  const visibleFocusReport = visibleReportBundle?.focus ?? null;
  const reportLoading = reportLoadingKey === visibleReportKey;

  useEffect(() => () => {
    taskLoadAbortController.current?.abort();
    dayPlanAbortController.current?.abort();
    activityAbortControllers.current.forEach((controller) =>
      controller.abort()
    );
    activityAbortControllers.current.clear();
  }, []);

  const carryTrackedTaskSeconds = useCallback((
    taskId: string,
    trackedSeconds: number,
  ) => {
    const current = taskEntityStateRef.current.entitiesById[taskId];
    if (!current) return;
    const nextTrackedSeconds = Math.max(
      current.tracked_seconds,
      Math.max(0, Math.floor(trackedSeconds)),
    );
    if (nextTrackedSeconds === current.tracked_seconds) return;
    replaceTaskEverywhere({
      ...current,
      tracked_seconds: nextTrackedSeconds,
    });
  }, [replaceTaskEverywhere]);

  function revalidateVisibleReport(message: string) {
    if (activeViewRef.current !== "calendar") return;
    const loader = loadReportsRef.current;
    if (!loader) return;
    void loader(true).catch((nextError) => {
      showRetryableError(
        `${message} ${errorMessage(nextError)}`,
        () => loader(true),
      );
    });
  }

  const perform = useCallback(async (action: () => Promise<void>) => {
    const generation = accountStateGeneration.current;
    setBusy(true);
    setError("");
    clearRetry();
    try {
      await action();
    } catch (nextError) {
      if (nextError instanceof AccountStateChangedError) return;
      setError(errorMessage(nextError));
    } finally {
      if (generation === accountStateGeneration.current) setBusy(false);
    }
  }, [clearRetry]);

  const performRead = useCallback(async (action: () => Promise<void>) => {
    const generation = accountStateGeneration.current;
    setBusy(true);
    setError("");
    clearRetry();
    try {
      await action();
    } catch (nextError) {
      if (nextError instanceof AccountStateChangedError) return;
      showRetryableError(errorMessage(nextError), action);
    } finally {
      if (generation === accountStateGeneration.current) setBusy(false);
    }
  }, [clearRetry, showRetryableError]);

  const performCreate = useCallback(async (action: () => Promise<void>) => {
    const generation = accountStateGeneration.current;
    setBusy(true);
    setError("");
    clearRetry();
    try {
      await action();
      return true;
    } catch (nextError) {
      if (nextError instanceof AccountStateChangedError) return false;
      setError(errorMessage(nextError));
      return false;
    } finally {
      if (generation === accountStateGeneration.current) setBusy(false);
    }
  }, [clearRetry]);

  const runForCurrentAccount = useCallback(async <Result,>(
    action: (ownerId: string) => Promise<Result>,
  ): Promise<Result> => {
    const ownerId = focusOwnerRef.current;
    const generation = accountStateGeneration.current;
    if (!ownerId) throw new AccountStateChangedError();
    let result: Result;
    try {
      result = await action(ownerId);
    } catch (nextError) {
      if (nextError instanceof ApiAccountChangedError) {
        throw new AccountStateChangedError();
      }
      throw nextError;
    }
    if (
      generation !== accountStateGeneration.current
      || focusOwnerRef.current !== ownerId
    ) {
      throw new AccountStateChangedError();
    }
    return result;
  }, []);

  const executeTaskMutation = useCallback(async <Result,>(
    taskId: string,
    action: (ownerId: string) => Promise<Result>,
  ): Promise<Result> => {
    if (pendingTaskIdsRef.current.has(taskId)) {
      throw new Error("이 할 일의 변경을 저장하는 중입니다.");
    }

    pendingTaskIdsRef.current.add(taskId);
    setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    const generation = accountStateGeneration.current;
    try {
      return await runForCurrentAccount(action);
    } finally {
      if (generation === accountStateGeneration.current) {
        pendingTaskIdsRef.current.delete(taskId);
        setPendingTaskIds(new Set(pendingTaskIdsRef.current));
      }
    }
  }, [runForCurrentAccount]);

  const runTaskMutation = useCallback(async <Result,>(
    taskId: string,
    action: (ownerId: string) => Promise<Result>,
  ): Promise<Result | null> => {
    setError("");
    clearRetry();
    try {
      return await executeTaskMutation(taskId, action);
    } catch (nextError) {
      if (nextError instanceof AccountStateChangedError) return null;
      setError(errorMessage(nextError));
      return null;
    }
  }, [clearRetry, executeTaskMutation]);

  async function authenticate(
    mode: "login" | "register",
    email: string,
    password: string,
    timezone: string,
  ) {
    const attempt: AuthenticationAttemptState = {
      authGeneration: authEventGeneration.current,
      accountGeneration: accountStateGeneration.current,
      ownerId: focusOwnerRef.current,
    };
    const response = mode === "login"
      ? await api.login(email, password)
      : await api.register(email, password, timezone);
    await finishAuthentication(response.user, attempt);
  }

  async function currentAuthenticatedUser(
    expectedOwnerId: string,
  ): Promise<User | null> {
    for (let validationAttempt = 0; validationAttempt < 3; validationAttempt += 1) {
      const client = getSupabaseClient();
      const before = await client.auth.getSession();
      if (
        before.error
        || !before.data.session
        || before.data.session.user.id !== expectedOwnerId
      ) {
        return null;
      }
      const accessToken = before.data.session.access_token;
      const response = await api.me({ expectedOwnerId });
      const after = await client.auth.getSession();
      if (
        after.error
        || !after.data.session
        || after.data.session.user.id !== expectedOwnerId
      ) {
        return null;
      }
      if (after.data.session.access_token !== accessToken) continue;
      return response.user.id === expectedOwnerId ? response.user : null;
    }
    return null;
  }

  async function finishAuthentication(
    nextUser: User,
    attempt: AuthenticationAttemptState,
  ) {
    let authenticatedUser = nextUser;
    if (!authenticationAttemptIsCurrent(attempt, {
      authGeneration: authEventGeneration.current,
      accountGeneration: accountStateGeneration.current,
      ownerId: focusOwnerRef.current,
    })) {
      const currentUser = await currentAuthenticatedUser(nextUser.id);
      if (!currentUser) return;
      authenticatedUser = currentUser;
    }
    authEventGeneration.current += 1;
    accountStateGeneration.current += 1;
    const authGeneration = authEventGeneration.current;
    const accountGeneration = accountStateGeneration.current;
    const authenticationIsCurrent = () =>
      authEventGeneration.current === authGeneration
      && accountStateGeneration.current === accountGeneration
      && focusOwnerRef.current === authenticatedUser.id;
    dashboardRequest.current += 1;
    focusTaskRefreshQueue.clear();
    focusOwnerRef.current = authenticatedUser.id;
    setUser(authenticatedUser);
    setFilters(initialFilters);
    setSessionError("");
    setSession("checking");
    try {
      await loadDashboard(initialFilters, authenticatedUser.id);
    } catch (nextError) {
      if (!authenticationIsCurrent()) return;
      showRetryableError(
        `로그인했지만 일부 데이터를 불러오지 못했습니다. ${errorMessage(nextError)}`,
        () => loadDashboard(initialFilters, authenticatedUser.id),
      );
    } finally {
      if (authenticationIsCurrent()) {
        setSession("authenticated");
      }
    }
  }

  async function authenticateGoogle(token: string, nonce: string) {
    const attempt: AuthenticationAttemptState = {
      authGeneration: authEventGeneration.current,
      accountGeneration: accountStateGeneration.current,
      ownerId: focusOwnerRef.current,
    };
    const response = await api.loginWithGoogleIdToken(token, nonce);
    await finishAuthentication(response.user, attempt);
  }

  async function logout() {
    await perform(async () => {
      const result = await runForCurrentAccount((ownerId) =>
        api.logout({ expectedOwnerId: ownerId })
      );
      if (focusOwnerRef.current) resetAccountState("anonymous");
      if (result.remoteRevocationFailed) {
        reportClientError(
          new Error("The local session was cleared but remote revocation failed"),
          { source: "logout-remote-revocation" },
        );
      }
    });
  }

  const createTask = (input: TaskInput, idempotencyKey: string) =>
    performCreate(async () => {
      const created = await runForCurrentAccount(
        (ownerId) =>
          api.createTask(
            input,
            idempotencyKey,
            { expectedOwnerId: ownerId },
          ),
      );
      insertTaskEverywhere(created);
      selectOnlyTask(created.id);
      setMobileChromeDismissed(false);
      setMobileChromeClosing(false);
      const affectedDate = created.scheduled_date
        ?? dateTimeDateInTimeZone(created.due_at, user?.timezone ?? "UTC");
      invalidateReports(affectedDate);
      if (affectedDate) {
        revalidateVisibleReport(
          "할 일은 추가됐지만 기록을 새로 불러오지 못했습니다.",
        );
      }
    });

  const completeTask = async (task: Task, completed: boolean) => {
    const operationGeneration = accountStateGeneration.current;
    const completesActiveTimer = completed && timer?.task_id === task.id;
    const idempotencyKey = newIdempotencyKey();
    const optimisticTask: Task = {
      ...task,
      completed_at: completed ? new Date().toISOString() : null,
    };

    // Completion is immediately visible, while the canonical version and
    // timestamp still come from the server. A failed/unknown write rolls back
    // unless a fresher entity has already won the version check.
    replaceTaskEverywhere(optimisticTask);
    const updated = await runTaskMutation(
      task.id,
      async (ownerId) => {
        const completionOptions = {
          baseVersion: task.version,
          idempotencyKey,
          expectedOwnerId: ownerId,
        };
        try {
          return await api.complete(task.id, completed, completionOptions);
        } catch (initialError) {
          if (!isUnknownTimerMutationError(initialError)) throw initialError;
          try {
            return await api.complete(task.id, completed, completionOptions);
          } catch (retryError) {
            try {
              const canonical = await api.task(task.id, {
                expectedOwnerId: ownerId,
              });
              const stateMatches = completed
                ? Boolean(canonical.completed_at)
                : canonical.completed_at === null;
              if (stateMatches && canonical.version >= task.version) {
                return canonical;
              }
            } catch {
              // Preserve the mutation error: a lookup failure does not prove
              // whether the completion write committed.
            }
            throw retryError;
          }
        }
      },
    );
    if (!updated) {
      if (operationGeneration === accountStateGeneration.current) {
        replaceTaskEverywhere(task);
      }
      return;
    }
    replaceTaskEverywhere(updated);
    if (completesActiveTimer && updated.completed_at) {
      // Completion and timer stop are one server transaction. Invalidate any
      // older timer reads before reflecting that canonical outcome locally.
      timerMutation.current += 1;
      timerActionPending.current = false;
      timerTaskBaselineRef.current = null;
      setTimerPending(false);
      setTimer(null);
      setTimerObservation({ seconds: 0, at: performance.now() });
      try {
        await runForCurrentAccount(
          () => focusSessionSync.reconcile("completion"),
        );
      } catch (nextError) {
        if (nextError instanceof AccountStateChangedError) return;
        setError(
          `완료 상태는 저장됐지만 타이머 상태를 새로 불러오지 못했습니다. ${errorMessage(nextError)}`,
        );
      }
    }

    let nextOccurrence: Task | null = null;
    if (updated.next_occurrence_id) {
      try {
        nextOccurrence = await runForCurrentAccount(
          (ownerId) =>
            api.task(updated.next_occurrence_id as string, {
              expectedOwnerId: ownerId,
            }),
        );
        insertTaskEverywhere(nextOccurrence);
      } catch (nextError) {
        if (nextError instanceof AccountStateChangedError) return;
        setError(
          `완료 상태는 저장됐지만 다음 반복 일정을 불러오지 못했습니다. ${errorMessage(nextError)}`,
        );
      }
    }

    const affectedDate = updated.scheduled_date
      ?? dateTimeDateInTimeZone(updated.due_at, user?.timezone ?? "UTC");
    const nextOccurrenceDate = nextOccurrence?.scheduled_date
      ?? dateTimeDateInTimeZone(
        nextOccurrence?.due_at ?? null,
        user?.timezone ?? "UTC",
      );
    const focusDate = completesActiveTimer
      ? localToday || todayInTimeZone(user?.timezone ?? "UTC")
      : null;
    invalidateReports(affectedDate, nextOccurrenceDate, focusDate);
    if (affectedDate || nextOccurrenceDate || focusDate) {
      revalidateVisibleReport(
        "완료 상태는 변경됐지만 기록을 새로 불러오지 못했습니다.",
      );
    }
  };

  const saveTaskPatch = async (
    id: string,
    changes: TaskPatch,
    context: TaskMutationContext,
  ): Promise<Task> => {
    const mutationOwner = user?.id ?? null;
    const previous = knownTasks[id]
      ?? tasks.find((task) => task.id === id)
      ?? null;
    const baseVersion = Number(context.baseVersion);
    setError("");
    let updated: Task;
    try {
      updated = await executeTaskMutation(
        id,
        (ownerId) => api.updateTask(id, changes, {
          baseVersion: Number.isFinite(baseVersion) ? baseVersion : undefined,
          signal: context.signal,
          expectedOwnerId: ownerId,
        }),
      );
    } catch (nextError) {
      if (draftOwnerRef.current === mutationOwner) {
        setError(errorMessage(nextError));
      }
      throw nextError;
    }
    if (draftOwnerRef.current !== mutationOwner) return updated;
    replaceTaskEverywhere(updated);
    const previousDate = previous?.scheduled_date
      ?? dateTimeDateInTimeZone(previous?.due_at ?? null, user?.timezone ?? "UTC");
    const updatedDate = updated.scheduled_date
      ?? dateTimeDateInTimeZone(updated.due_at, user?.timezone ?? "UTC");
    invalidateReports(previousDate, updatedDate);
    if (previousDate || updatedDate) {
      revalidateVisibleReport(
        "변경은 저장됐지만 기록을 새로 불러오지 못했습니다.",
      );
    }
    return updated;
  };

  const taskDraftSafetyStore = useMemo(
    () =>
      typeof window === "undefined" || !user
        ? undefined
        : {
            storage: window.localStorage,
            keyForTask: (taskId: string) =>
              `molip:${user.id}:task-draft:${taskId}`,
          },
    [user],
  );
  const loadLatestTaskForDraftConflict = useCallback(async (taskId: string) => {
    const owner = user?.id ?? null;
    if (!owner) throw new Error("Task draft owner changed");
    const latest = await api.task(taskId, { expectedOwnerId: owner });
    if (draftOwnerRef.current !== owner) {
      throw new Error("Task draft owner changed");
    }
    return latest;
  }, [user?.id]);
  const taskDraftSync = useTaskDraftSync({
    saveTask: saveTaskPatch,
    autoSave: false,
    debounceMs: 900,
    maxWaitMs: 5_000,
    safetyStore: taskDraftSafetyStore,
    loadLatestTaskOnConflict: loadLatestTaskForDraftConflict,
    onLatestTaskLoaded: replaceTaskEverywhere,
    canFlush: (candidate) =>
      Boolean(candidate.values.title.trim())
      && validateTaskScheduleInput(candidate.values).valid,
    onSaveError: (nextError) => setError(errorMessage(nextError)),
  });
  detachAllDraftsRef.current = taskDraftSync.detachAllDrafts;

  const resetAccountState = useCallback((
    nextSession: "anonymous" | "checking",
  ) => {
    authEventGeneration.current += 1;
    accountStateGeneration.current += 1;
    dashboardRequest.current += 1;
    taskRequest.current += 1;
    taskDataGeneration.current += 1;
    timerMutation.current += 1;
    dayPlanRequest.current += 1;
    focusOwnerRef.current = null;
    focusTaskRefreshQueue.clear();
    draftOwnerRef.current = null;
    detachAllDraftsRef.current();
    trackedTaskRequest.current.clear();
    taskLoadAbortController.current?.abort();
    dayPlanAbortController.current?.abort();
    invalidateReportsRef.current();

    setUser(null);
    setProjects([]);
    const emptyTaskState = createTaskEntityState();
    taskEntityStateRef.current = emptyTaskState;
    setTaskEntityState(emptyTaskState);
    hadActiveTimer.current = false;
    timerTaskBaselineRef.current = null;
    setTimer(null);
    setTimerEnded(false);
    setTimerObservation({ seconds: 0, at: performance.now() });
    setTimerPending(false);
    timerActionPending.current = false;
    pendingTaskIdsRef.current.clear();
    setPendingTaskIds(new Set());
    setFilters(initialFilters);
    setDayOffset(0);
    setReportPeriod("month");
    setReportAnchor("");
    setLocalToday("");
    didAutoSelectTask.current = false;
    setComposerOpen(false);
    setProjectComposerOpen(false);
    setActiveView("today");
    clearTaskSelection();
    setSessionError("");
    sessionBootstrapRetryRef.current = null;
    setSessionRetrying(false);
    setError("");
    setBusy(false);
    setRetrying(false);
    clearRetry();
    setSession(nextSession);
  }, [
    clearRetry,
    clearTaskSelection,
    focusTaskRefreshQueue,
  ]);

  useEffect(() => {
    let active = true;
    let automaticRetryTimer: number | null = null;
    const client = getSupabaseClient();
    const bootstrapIsCurrent = (ownerId: string, generation: number) =>
      active
      && generation === authEventGeneration.current
      && focusOwnerRef.current === ownerId;

    function clearAutomaticRetry() {
      if (automaticRetryTimer === null) return;
      window.clearTimeout(automaticRetryTimer);
      automaticRetryTimer = null;
    }

    function clearBootstrapRetry() {
      clearAutomaticRetry();
      sessionBootstrapRetryRef.current = null;
    }

    const readCurrentAuthSession = () =>
      readAuthSessionWithin(() => client.auth.getSession());

    function startOwnerBootstrap(ownerId: string) {
      clearBootstrapRetry();
      focusOwnerRef.current = ownerId;
      const generation = authEventGeneration.current;
      window.setTimeout(() => {
        void bootstrapOwner(ownerId, generation, 1);
      }, 0);
    }

    function beginOwnerBootstrap(ownerId: string) {
      resetAccountState("checking");
      startOwnerBootstrap(ownerId);
    }

    async function reconcileBootstrapFailure(
      nextError: unknown,
      ownerId: string,
      generation: number,
    ): Promise<boolean> {
      let storedOwnerId: string | null | undefined;
      try {
        const current = await readCurrentAuthSession();
        if (!current.error) {
          storedOwnerId = current.data.session?.user.id ?? null;
        }
      } catch {
        storedOwnerId = undefined;
      }
      if (!bootstrapIsCurrent(ownerId, generation)) return true;

      if (storedOwnerId !== undefined && storedOwnerId !== ownerId) {
        clearBootstrapRetry();
        if (storedOwnerId) beginOwnerBootstrap(storedOwnerId);
        else resetAccountState("anonymous");
        return true;
      }
      if (
        nextError instanceof ApiAccountChangedError
        && storedOwnerId === ownerId
      ) {
        // A different login session for the same account won the terminal
        // /auth/me clear CAS. Bootstrap that stored lineage instead of
        // incorrectly sending the user to the login screen.
        clearBootstrapRetry();
        beginOwnerBootstrap(ownerId);
        return true;
      }
      if (!isTerminalAuthBootstrapError(nextError)) return false;

      clearBootstrapRetry();
      resetAccountState("anonymous");
      setSessionError(
        nextError instanceof ApiError && nextError.status === 401
          ? "로그인 세션이 만료되었습니다. 다시 로그인해 주세요."
          : errorMessage(nextError),
      );
      return true;
    }

    function registerBootstrapRetry(
      nextError: unknown,
      ownerId: string,
      generation: number,
      automaticRetriesRemaining: number,
    ) {
      if (!bootstrapIsCurrent(ownerId, generation)) return;
      setSession("checking");
      setSessionError(
        `로그인 정보를 불러오지 못했습니다. ${errorMessage(nextError)}`,
      );
      const retry = () => {
        if (!bootstrapIsCurrent(ownerId, generation)) return;
        clearBootstrapRetry();
        void bootstrapOwner(ownerId, generation, 0);
      };
      sessionBootstrapRetryRef.current = retry;
      if (
        automaticRetriesRemaining > 0
        && navigator.onLine !== false
      ) {
        automaticRetryTimer = window.setTimeout(retry, 1_200);
      }
    }

    async function bootstrapOwner(
      ownerId: string,
      generation: number,
      automaticRetriesRemaining: number,
    ) {
      if (!bootstrapIsCurrent(ownerId, generation)) return;
      clearBootstrapRetry();
      setSessionRetrying(true);
      setSessionError("");

      try {
        let response: { user: User };
        try {
          response = await api.me({ expectedOwnerId: ownerId });
        } catch (nextError) {
          if (
            await reconcileBootstrapFailure(
              nextError,
              ownerId,
              generation,
            )
          ) {
            return;
          }
          registerBootstrapRetry(
            nextError,
            ownerId,
            generation,
            automaticRetriesRemaining,
          );
          return;
        }
        if (!bootstrapIsCurrent(ownerId, generation)) return;
        if (response.user.id !== ownerId) {
          const mismatchError = new Error(
            "Authenticated profile does not match the active session",
          );
          reportClientError(mismatchError, {
            source: "auth-bootstrap-owner-mismatch",
            extra: {
              expectedOwnerId: ownerId,
              receivedOwnerId: response.user.id,
            },
          });
          clearBootstrapRetry();
          resetAccountState("anonymous");
          setSessionError(
            "로그인 세션과 사용자 정보가 일치하지 않습니다. 다시 로그인해 주세요.",
          );
          return;
        }

        setUser(response.user);
        setFilters(initialFilters);
        setSessionError("");
        try {
          await loadDashboard(initialFilters, ownerId);
        } catch (nextError) {
          if (
            await reconcileBootstrapFailure(
              nextError,
              ownerId,
              generation,
            )
          ) {
            return;
          }
          if (!bootstrapIsCurrent(ownerId, generation)) return;
          showRetryableError(
            `로그인했지만 일부 데이터를 불러오지 못했습니다. ${
              errorMessage(nextError)
            }`,
            () => loadDashboard(initialFilters, ownerId),
          );
        }
        if (bootstrapIsCurrent(ownerId, generation)) {
          setSession("authenticated");
        }
      } finally {
        if (bootstrapIsCurrent(ownerId, generation)) {
          setSessionRetrying(false);
        }
      }
    }

    function registerSessionReadRetry(
      nextError: unknown,
      generation: number,
      automaticRetriesRemaining: number,
    ) {
      if (!active || generation !== authEventGeneration.current) return;
      setSession("checking");
      setSessionRetrying(false);
      setSessionError(
        `로그인 세션을 확인하지 못했습니다. ${errorMessage(nextError)}`,
      );
      const retry = () => {
        if (!active || generation !== authEventGeneration.current) return;
        clearBootstrapRetry();
        void reconcileStoredSession(generation, 0);
      };
      sessionBootstrapRetryRef.current = retry;
      if (
        automaticRetriesRemaining > 0
        && navigator.onLine !== false
      ) {
        automaticRetryTimer = window.setTimeout(retry, 1_200);
      }
    }

    async function reconcileStoredSession(
      generation: number,
      automaticRetriesRemaining: number,
    ) {
      if (!active || generation !== authEventGeneration.current) return;
      clearBootstrapRetry();
      setSessionRetrying(true);
      let current;
      try {
        current = await readCurrentAuthSession();
        if (current.error) throw current.error;
      } catch (nextError) {
        registerSessionReadRetry(
          nextError,
          generation,
          automaticRetriesRemaining,
        );
        return;
      }
      if (!active || generation !== authEventGeneration.current) return;
      setSessionRetrying(false);
      const storedOwnerId = current.data.session?.user.id ?? null;
      if (storedOwnerId) startOwnerBootstrap(storedOwnerId);
      else resetAccountState("anonymous");
    }

    const { data: { subscription } } = client.auth.onAuthStateChange(
      (event, nextAuthSession) => {
        if (!active) return;
        const nextOwnerId = nextAuthSession?.user.id ?? null;
        const action = accountAuthChangeAction(
          event,
          focusOwnerRef.current,
          nextOwnerId,
        );
        if (action === "ignore") return;
        // Clear account data synchronously, then reconcile against storage.
        // BroadcastChannel senders do not provide a global ordering guarantee,
        // so a late SIGNED_OUT must not erase a newer stored sign-in.
        clearBootstrapRetry();
        resetAccountState("checking");
        const reconciliationGeneration = authEventGeneration.current;
        window.setTimeout(() => {
          void reconcileStoredSession(reconciliationGeneration, 1);
        }, 0);
      },
    );
    const initialReconciliationGeneration = authEventGeneration.current;
    window.setTimeout(() => {
      void reconcileStoredSession(initialReconciliationGeneration, 1);
    }, 0);
    const retryWhenOnline = () => sessionBootstrapRetryRef.current?.();
    window.addEventListener("online", retryWhenOnline);

    return () => {
      active = false;
      clearBootstrapRetry();
      authEventGeneration.current += 1;
      window.removeEventListener("online", retryWhenOnline);
      subscription.unsubscribe();
    };
  }, [loadDashboard, resetAccountState, showRetryableError]);

  useEffect(() => {
    const nextOwner = user?.id ?? null;
    if (draftOwnerRef.current === nextOwner) return;
    draftOwnerRef.current = nextOwner;
    taskDraftSync.detachAllDrafts();
  }, [taskDraftSync.detachAllDrafts, user?.id]);

  const deleteTaskOnServer = async (task: Task): Promise<boolean> => {
    const idempotencyKey = newIdempotencyKey();
    const deleted = await runTaskMutation(task.id, async (ownerId) => {
      const deleteOptions = {
        baseVersion: task.version,
        idempotencyKey,
        expectedOwnerId: ownerId,
      };
      try {
        await api.deleteTask(task.id, deleteOptions);
      } catch (initialError) {
        if (!isUnknownTimerMutationError(initialError)) throw initialError;
        try {
          await api.deleteTask(task.id, deleteOptions);
        } catch (retryError) {
          try {
            await api.task(task.id, { expectedOwnerId: ownerId });
          } catch (lookupError) {
            if (lookupError instanceof ApiError && lookupError.status === 404) {
              return true;
            }
            throw retryError;
          }
          throw retryError;
        }
      }
      return true;
    });
    return Boolean(deleted);
  };

  const deleteSelectedTasks = async (): Promise<void> => {
    const operationGeneration = accountStateGeneration.current;
    if (selectedTasks.length === 0) return;
    if (
      timer
      && selectedTasks.some((task) => task.id === timer.task_id)
    ) {
      setError("집중 중인 할 일은 타이머를 종료한 뒤 삭제해 주세요.");
      return;
    }
    const label = selectedTasks.length === 1
      ? `“${selectedTasks[0].title}” 할 일을`
      : `선택한 할 일 ${selectedTasks.length}개를`;
    if (!window.confirm(`${label} 삭제할까요?`)) return;

    const results = await mapWithConcurrency(
      selectedTasks,
      BULK_TASK_MUTATION_CONCURRENCY,
      async (task) => {
        const deleted = await deleteTaskOnServer(task);
        if (deleted) {
          return {
            task,
            canonical: null,
            deleted: true,
            recoveryFailed: false,
          };
        }
        try {
          const canonical = await runForCurrentAccount(
            (ownerId) =>
              api.task(task.id, { expectedOwnerId: ownerId }),
          );
          return {
            task,
            canonical,
            deleted: false,
            recoveryFailed: false,
          };
        } catch (nextError) {
          if (nextError instanceof ApiError && nextError.status === 404) {
            return {
              task,
              canonical: null,
              deleted: true,
              recoveryFailed: false,
            };
          }
          return {
            task,
            canonical: task,
            deleted: false,
            recoveryFailed: true,
          };
        }
      },
    );
    if (operationGeneration !== accountStateGeneration.current) return;
    const deletedIds = new Set(
      results.filter((result) => result.deleted).map((result) => result.task.id),
    );
    results.forEach(({ task, canonical, deleted }) => {
      if (deleted) {
        taskDraftSync.removeDraft(task.id);
        removeTaskEverywhere(task.id);
        return;
      }
      taskDraftSync.mergeServerTask(canonical ?? task);
    });

    if (deletedIds.size > 0) {
      setTaskSelection((current) => {
        const nextIds = new Set(
          [...current.ids].filter((taskId) => !deletedIds.has(taskId)),
        );
        const remaining = [...nextIds];
        return {
          ids: nextIds,
          primaryId:
            current.primaryId && nextIds.has(current.primaryId)
              ? current.primaryId
              : remaining[remaining.length - 1] ?? null,
        };
      });
    }
    const affectedDates = results
      .filter((result) => result.deleted)
      .map(({ task }) =>
        task.scheduled_date
        ?? dateTimeDateInTimeZone(task.due_at, user?.timezone ?? "UTC")
      )
      .filter((date): date is string => Boolean(date));
    if (affectedDates.length > 0) {
      invalidateReports(...affectedDates);
      revalidateVisibleReport(
        "할 일은 삭제됐지만 기록을 새로 불러오지 못했습니다.",
      );
    }
    const failedCount = results.length - deletedIds.size;
    const recoveryFailedCount = results.filter(
      (result) => result.recoveryFailed,
    ).length;
    if (failedCount > 0) {
      const message = [
        deletedIds.size > 0 ? `${deletedIds.size}개를 삭제했습니다.` : "",
        `${failedCount}개는 삭제되지 않아 선택 상태로 남겼습니다.`,
        recoveryFailedCount > 0
          ? `${recoveryFailedCount}개의 최신 상태는 다시 불러오지 못했습니다.`
          : "",
      ].filter(Boolean).join(" ");
      setError(message);
      announceStatus(message);
    } else {
      setError("");
      announceStatus(`${deletedIds.size}개 할 일을 삭제했습니다.`);
      window.requestAnimationFrame(() => {
        const nextTask = document.querySelector<HTMLElement>(
          ".quiet-task-row .task-row-main",
        );
        (nextTask ?? document.getElementById("main-content"))?.focus();
      });
    }
  };

  async function runTimerMutation(
    action: "start" | "pause" | "resume" | "stop",
    task?: Task,
  ): Promise<boolean> {
    const mutationOwner = focusOwnerRef.current;
    if (!mutationOwner) return false;
    const accountGeneration = accountStateGeneration.current;
    const accountIsCurrent = () =>
      focusOwnerRef.current === mutationOwner
      && accountStateGeneration.current === accountGeneration;
    if (!accountIsCurrent()) return false;
    if (timerActionPending.current) return false;
    let baseRevision = focusSessionSync.getRevision();
    if (baseRevision < 0) {
      try {
        await focusSessionSync.reconcile("initial");
        if (!accountIsCurrent()) return false;
        baseRevision = focusSessionSync.getRevision();
      } catch (nextError) {
        if (!accountIsCurrent()) return false;
        setError(errorMessage(nextError));
        return false;
      }
    }
    if (baseRevision < 0) {
      setError("타이머의 최신 상태를 확인한 뒤 다시 시도해 주세요.");
      return false;
    }
    if (!accountIsCurrent()) return false;

    const mutationNumber = ++timerMutation.current;
    const previousTimer = timer;
    const previousObservation = timerObservation;
    const previousView = activeView;
    const previousTaskSelection = taskSelection;
    const previousTimerEnded = timerEnded;
    const previousTimerBaseline = timerTaskBaselineRef.current;
    const observedAt = performance.now();
    const elapsedAtIntent = elapsedFromServerObservation(
      timer,
      timerObservation.seconds,
      timerObservation.at,
      observedAt,
    );
    const previousTask = previousTimer
      ? taskEntityStateRef.current.entitiesById[previousTimer.task_id]
      : null;
    const previousTrackedSeconds = previousTask?.tracked_seconds ?? 0;
    const matchingBaseline = (
      previousTimer
      && previousTimerBaseline?.taskId === previousTimer.task_id
      && (
        previousTimerBaseline.timerId === previousTimer.id
        || previousTimerBaseline.timerId === "pending"
      )
    )
      ? previousTimerBaseline.priorTrackedSeconds
      : Math.max(
          0,
          previousTrackedSeconds - timerObservation.seconds,
        );
    const trackedSecondsAtIntent = previousTimer
      ? durationElapsedSeconds(
          previousTrackedSeconds,
          matchingBaseline,
          elapsedAtIntent,
        )
      : null;
    const idempotencyKey = newIdempotencyKey();
    let mutationApplied = false;
    let serverStateConfirmed = false;
    let unknownOutcome = false;
    let forceReconciliation = false;

    timerActionPending.current = true;
    const mutationLease = focusSessionSync.beginMutation();
    setTimerPending(true);
    setError("");
    clearRetry();

    const optimisticSnapshot = optimisticTimer(
      timer,
      action,
      elapsedAtIntent,
      task?.id,
    );
    setTimerEnded(action === "stop");
    setTimer(optimisticSnapshot);
    setTimerObservation({
      seconds: action === "start" ? 0 : elapsedAtIntent,
      at: observedAt,
    });

    if (action === "start" && task) {
      timerTaskBaselineRef.current = {
        timerId: "pending",
        taskId: task.id,
        priorTrackedSeconds: task.tracked_seconds,
      };
      rememberTasks([task]);
      selectOnlyTask(task.id);
      if (previousView !== "focus") {
        lastWorkspaceView.current = previousView;
      }
      setMobileChromeDismissed(false);
      setMobileChromeClosing(false);
      setActiveView("focus");
    }

    try {
      let response: TimerSnapshot;
      const commandOptions = {
        idempotencyKey,
        expectedTimerId: action === "start" ? null : previousTimer?.id ?? null,
        baseRevision,
        expectedOwnerId: mutationOwner,
      };
      if (action !== "start" && commandOptions.expectedTimerId === null) {
        throw new Error("변경할 활성 타이머가 없습니다.");
      }
      try {
        response = await api.timerAction(action, task?.id, commandOptions);
      } catch (initialError) {
        if (!isUnknownTimerMutationError(initialError)) throw initialError;
        unknownOutcome = true;
        response = await api.timerAction(action, task?.id, commandOptions);
      }
      if (unknownOutcome) {
        // An idempotency replay can contain the snapshot captured by the first
        // attempt. Re-read current state so a delayed response does not move
        // the displayed clock backwards.
        response = await api.timer({ expectedOwnerId: mutationOwner });
      }
      if (mutationNumber !== timerMutation.current) return false;
      focusSessionSync.applyCanonical(response);
      serverStateConfirmed = true;
      const confirmedSnapshot = focusSessionSync.getSnapshot() ?? response;
      mutationApplied = timerMutationApplied(
        confirmedSnapshot,
        action,
        task?.id ?? previousTimer?.task_id,
        baseRevision,
      );
      if (!mutationApplied) {
        throw new Error("서버가 요청한 타이머 상태를 확인하지 못했습니다.");
      }
    } catch (nextError) {
      if (mutationNumber !== timerMutation.current) return false;
      const shouldReadCanonical = (
        nextError instanceof ApiError && nextError.status === 409
      ) || unknownOutcome || isUnknownTimerMutationError(nextError);
      if (shouldReadCanonical) {
        const conflictSnapshot = timerSnapshotFromConflict(nextError);
        if (conflictSnapshot) {
          focusSessionSync.applyCanonical(conflictSnapshot);
          serverStateConfirmed = true;
          const confirmedSnapshot =
            focusSessionSync.getSnapshot() ?? conflictSnapshot;
          mutationApplied = timerMutationApplied(
            confirmedSnapshot,
            action,
            task?.id ?? previousTimer?.task_id,
            baseRevision,
          );
        }
        try {
          const response = await api.timer({
            expectedOwnerId: mutationOwner,
          });
          if (mutationNumber !== timerMutation.current) return false;
          focusSessionSync.applyCanonical(response);
          serverStateConfirmed = true;
          const confirmedSnapshot = focusSessionSync.getSnapshot() ?? response;
          mutationApplied = timerMutationApplied(
            confirmedSnapshot,
            action,
            task?.id ?? previousTimer?.task_id,
            baseRevision,
          );
        } catch (reconciliationError) {
          forceReconciliation = true;
          reportClientError(reconciliationError, {
            source: "focus-mutation-reconciliation",
            extra: { action },
          });
        }
      }

      if (!serverStateConfirmed) {
        timerTaskBaselineRef.current = previousTimerBaseline;
        setTimerEnded(previousTimerEnded);
        setTimer(previousTimer);
        setTimerObservation(previousObservation);
      }
      if (action === "start" && !mutationApplied) {
        setActiveView((current) =>
          current === "focus" ? previousView : current
        );
        setTaskSelection((current) =>
          current.primaryId === task?.id ? previousTaskSelection : current
        );
      }
      if (!mutationApplied) setError(errorMessage(nextError));
    } finally {
      let finalReconciliationSucceeded = false;
      try {
        await mutationLease.finish({
          reconcile: forceReconciliation,
          reason: forceReconciliation ? "conflict" : "mutation",
        });
        finalReconciliationSucceeded = true;
      } catch (nextError) {
        reportClientError(nextError, {
          source: "focus-mutation-final-reconciliation",
          extra: { action },
        });
      }
      if (
        mutationNumber === timerMutation.current
        && finalReconciliationSucceeded
        && !mutationApplied
      ) {
        const reconciledSnapshot = focusSessionSync.getSnapshot();
        if (
          reconciledSnapshot
          && timerMutationApplied(
            reconciledSnapshot,
            action,
            task?.id ?? previousTimer?.task_id,
            baseRevision,
          )
        ) {
          mutationApplied = true;
          setError("");
          if (action === "start" && task) {
            selectOnlyTask(task.id);
            if (previousView !== "focus") {
              lastWorkspaceView.current = previousView;
            }
            setMobileChromeDismissed(false);
            setMobileChromeClosing(false);
            setActiveView("focus");
          }
        }
      }
      if (mutationNumber === timerMutation.current) {
        timerActionPending.current = false;
        setTimerPending(false);
      }
    }

    if (!accountIsCurrent() || mutationNumber !== timerMutation.current) {
      return false;
    }
    if (
      mutationApplied
      && (action === "pause" || action === "stop")
      && previousTimer
    ) {
      if (trackedSecondsAtIntent !== null) {
        carryTrackedTaskSeconds(
          previousTimer.task_id,
          trackedSecondsAtIntent,
        );
      }
      void refreshTrackedTask(previousTimer.task_id, mutationOwner).catch((nextError) => {
        if (!accountIsCurrent()) return;
        setError(`타이머 상태는 변경됐지만 누적 시간을 새로 불러오지 못했습니다. ${errorMessage(nextError)}`);
      });
    }
    return mutationApplied;
  }

  const startTimer = async (task: Task) => {
    const countdown = taskCountdownState(task, {
      elapsedSeconds: task.tracked_seconds,
      timeZone: user?.timezone ?? "UTC",
    });
    if (!countdown.available || countdown.remainingSeconds <= 0) {
      setError(
        countdown.mode === "end_time"
          ? "종료 시각이 지났거나 시간 설정이 올바르지 않습니다."
          : "설정한 소요 시간을 모두 사용했습니다.",
      );
      return;
    }
    await runTimerMutation("start", task);
  };
  const selectedDraft = editableTask
    ? taskDraftSync.draftsById[editableTask.id]
    : undefined;
  const selectedTaskSavePending = Boolean(
    editableTask
    && (
      pendingTaskIds.has(editableTask.id)
      || taskDraftSync.hasPendingSave(editableTask.id)
    ),
  );
  const selectedDraftStartBlocked = selectedTaskSavePending
    || Boolean(
      selectedDraft
      && (
        selectedDraft.status === "saving"
        || selectedDraft.status === "conflict"
        || selectedDraft.dirtyFields.size > 0
        || !selectedDraft.values.title.trim()
        || !validateTaskScheduleInput(selectedDraft.values).valid
      ),
    );

  async function startTaskFromSavedState(task: Task) {
    if (
      pendingTaskIdsRef.current.has(task.id)
      || taskDraftSync.hasPendingSave(task.id)
    ) {
      setError("변경 저장이 끝난 뒤 집중을 시작해 주세요.");
      return;
    }
    const draft = taskDraftSync.draftsById[task.id];
    if (!draft) {
      await startTimer(task);
      return;
    }
    if (draft.status === "conflict") {
      setError("서버 변경과 충돌을 해결한 뒤 집중을 시작해 주세요.");
      return;
    }
    if (draft.dirtyFields.size > 0) {
      setError("빠른 편집의 변경 저장 버튼을 누른 뒤 집중을 시작해 주세요.");
      return;
    }
    if (
      !draft.values.title.trim()
      || !validateTaskScheduleInput(draft.values).valid
    ) {
      setError("할 일의 제목과 일정 입력을 확인한 뒤 집중을 시작해 주세요.");
      return;
    }
    await startTimer(draft.persisted);
  }

  const timerAction = async (action: "pause" | "resume" | "stop") => {
    await runTimerMutation(action);
  };
  const autoStopTimer = () => runTimerMutation("stop");

  function openTaskComposer() {
    setComposerOpenedAtMs(Date.now());
    setComposerOpen(true);
  }

  function openFocusView(task?: Task) {
    if (task) selectOnlyTask(task.id);
    if (activeView !== "focus") {
      lastWorkspaceView.current = activeView;
    }
    if (mobileChromeCloseTimer.current !== null) {
      window.clearTimeout(mobileChromeCloseTimer.current);
      mobileChromeCloseTimer.current = null;
    }
    setTimerEnded(false);
    setMobileChromeClosing(false);
    setMobileChromeDismissed(false);
    setActiveView("focus");
  }

  async function openOrStartFocusForTask(task: Task) {
    if (compactLayout) {
      openFocusView(task);
      return;
    }
    await startTaskFromSavedState(task);
  }

  function finishMobileChromeClose() {
    mobileChromeCloseTimer.current = null;
    setMobileChromeDismissed(true);
    setMobileChromeClosing(false);
    clearTaskSelection();
    if (activeView === "focus") {
      setTimerEnded(false);
      setActiveView(lastWorkspaceView.current);
    }
  }

  function closeMobileChrome() {
    if (mobileChromeClosing) return;
    if (!compactLayout || reducedMotionRequested()) {
      finishMobileChromeClose();
      return;
    }
    setMobileChromeClosing(true);
    mobileChromeCloseTimer.current = window.setTimeout(
      finishMobileChromeClose,
      MOBILE_CHROME_EXIT_MS,
    );
  }

  function navigateTo(nextView: AppView) {
    setComposerOpen(false);
    setProjectComposerOpen(false);
    setTimerEnded(false);
    if (nextView === "focus") {
      openFocusView();
      return;
    }
    lastWorkspaceView.current = nextView;
    if (nextView !== activeView) {
      clearTaskSelection();
    }
    setActiveView(nextView);
    if (nextView === "today") {
      setFilters(initialFilters);
    } else if (nextView === "inbox") {
      const nextFilters = { ...initialFilters, today: false, completion: "all" as const };
      setFilters(nextFilters);
      void performRead(() => loadTasks(nextFilters));
    }
  }

  function openProject(projectId: string) {
    const nextFilters = {
      ...initialFilters,
      today: false,
      completion: "all" as const,
      projectId,
    };
    clearTaskSelection();
    lastWorkspaceView.current = "inbox";
    setActiveView("inbox");
    setFilters(nextFilters);
    void performRead(() => loadTasks(nextFilters));
  }

  if (session === "checking") {
    return (
      <AppLoading
        error={sessionError}
        retrying={sessionRetrying}
        onRetry={retrySessionBootstrap}
      />
    );
  }

  if (session === "anonymous") {
    return (
      <AuthScreen
        initialError={sessionError}
        authStorageUpgradeNotice={hasLegacyAuthRetirementNotice()}
        onAuthenticate={authenticate}
        onGoogleCredential={authenticateGoogle}
        onGoogle={async () => {
          await api.loginWithGoogle();
        }}
      />
    );
  }

  if (!user) {
    return <AppLoading />;
  }

  if (activeView === "focus") {
    const focusDockTask = editableTask
      ?? tasks.find((task) => !task.completed_at)
      ?? null;
    return (
      <div
        className={[
          "focus-route-shell",
          "has-mobile-controls",
          mobileChromeClosing ? "is-mobile-chrome-closing" : "",
        ].filter(Boolean).join(" ")}
      >
        <TimerRuntime
          timer={timer}
          task={activeTask}
          observation={timerObservation}
          timerEnded={timerEnded}
          timerPending={timerPending}
          durationSessionBaselineSeconds={durationSessionBaselineSeconds}
          timeZone={user.timezone}
          onElapsed={autoStopTimer}
        />
        <a className="skip-link" href="#main-content">본문으로 건너뛰기</a>
        <AppSidebar
          activeView={activeView}
          dayName={selectedDayName}
          tasks={plannerPlans[selectedDayDate] ?? []}
          projects={projects}
          contextHidden={!mobileChromeClosing}
          onNavigate={navigateTo}
          onProject={openProject}
          onAddProject={() => setProjectComposerOpen(true)}
        />
        <FocusView
          tasks={tasks}
          projects={projects}
          timer={timer}
          activeTask={activeTask}
          selectedTask={editableTask}
          observation={timerObservation}
          timerEnded={timerEnded}
          timerPending={timerPending}
          durationSessionBaselineSeconds={durationSessionBaselineSeconds}
          timeZone={user.timezone}
          startBlocked={busy || selectedDraftStartBlocked}
          onSelect={(task) => {
            setTimerEnded(false);
            selectOnlyTask(task.id);
          }}
          onStart={startTaskFromSavedState}
          onAction={timerAction}
          onExit={() => {
            setTimerEnded(false);
            clearTaskSelection();
            setActiveView(lastWorkspaceView.current);
          }}
        />
        <TimerDock
          view="focus"
          timer={timer}
          task={activeTask}
          fallbackTask={focusDockTask}
          observation={timerObservation}
          timerEnded={timerEnded}
          timerPending={timerPending}
          durationSessionBaselineSeconds={durationSessionBaselineSeconds}
          timeZone={user.timezone}
          startBlocked={busy || selectedDraftStartBlocked}
          context="focus"
          mobileOnly
          onStart={startTaskFromSavedState}
          onAction={timerAction}
          onClose={closeMobileChrome}
        />
        <GlobalErrorNotice
          message={error}
          retryAvailable={retryAvailable}
          retrying={retrying}
          onRetry={() => void retryLastRead()}
        />
      </div>
    );
  }

  const mobileControlsActive =
    compactLayout
    && !mobileChromeDismissed
    && Boolean(timer || selectedTaskIds.size > 0);

  return (
    <div
      className={[
        "molip-app",
        mobileControlsActive ? "has-mobile-controls" : "",
        mobileChromeClosing ? "is-mobile-chrome-closing" : "",
      ].filter(Boolean).join(" ")}
    >
      <TimerRuntime
        timer={timer}
        task={activeTask}
        observation={timerObservation}
        timerEnded={timerEnded}
        timerPending={timerPending}
        durationSessionBaselineSeconds={durationSessionBaselineSeconds}
        timeZone={user.timezone}
        onElapsed={autoStopTimer}
      />
      <a className="skip-link" href="#main-content">본문으로 건너뛰기</a>
      <p className="visually-hidden" role="status" aria-live="polite">
        <span key={statusAnnouncement.revision}>
          {statusAnnouncement.message}
        </span>
      </p>
      <AppSidebar
        activeView={activeView}
        dayName={selectedDayName}
        tasks={plannerPlans[selectedDayDate] ?? []}
        projects={projects}
        contextHidden={mobileControlsActive && !mobileChromeClosing}
        onNavigate={navigateTo}
        onProject={openProject}
        onAddProject={() => setProjectComposerOpen(true)}
      />
      <div className="workspace">
        <PageHeader
          view={activeView}
          date={selectedDayLabel}
          dayName={selectedDayName}
          user={user}
          onAdd={openTaskComposer}
        />
        {busy || timerPending || pendingTaskIds.size > 0 ? (
          <div className="workspace-progress" role="status">
            <span aria-hidden="true" />
            <span className="visually-hidden">처리 중</span>
          </div>
        ) : null}
        <main
          className={`workspace-main view-${activeView}`}
          id="main-content"
          tabIndex={-1}
          aria-busy={busy || timerPending || pendingTaskIds.size > 0}
        >
          <GlobalErrorNotice
            message={error}
            retryAvailable={retryAvailable}
            retrying={retrying}
            onRetry={() => void retryLastRead()}
          />
          {activeView === "today" ? (
            <div className="task-workspace">
              <DayPlanner
                dayOffset={dayOffset}
                dates={dayDates}
                plans={plannerPlans}
                taskListProps={{
                  projects,
                  timezone: user.timezone,
                  currentTimer: timer,
                  selectedTaskIds,
                  busy: busy || timerPending,
                  pendingTaskIds,
                  onSelect: toggleTaskSelection,
                  onComplete: completeTask,
                  onStart: openOrStartFocusForTask,
                }}
                onDayChange={(offset) => {
                  setDayOffset(offset);
                  setTasks(plannerPlans[dayDates[offset]] ?? []);
                  clearTaskSelection();
                }}
              />
              {!compactLayout || selectedTaskIds.size > 0 ? (
                <QuickEditPanel
                  task={editableTask}
                  selectedCount={selectedTaskIds.size}
                  projects={projects}
                  currentTimer={timer}
                  busy={
                    busy
                    || timerPending
                    || selectedTasks.some((task) => pendingTaskIds.has(task.id))
                    || Boolean(
                      timer
                      && selectedTasks.some((task) => task.id === timer.task_id)
                    )
                  }
                  onClose={clearTaskSelection}
                  onDeleteSelected={deleteSelectedTasks}
                  draftSync={taskDraftSync}
                  defaultScheduleDate={selectedDayDate}
                  compact={compactLayout}
                />
              ) : null}
            </div>
          ) : null}

          {activeView === "inbox" ? (
            <div className="inbox-view">
              <section className="panel filter-card" aria-labelledby="task-view-title">
                <h2 className="visually-hidden" id="task-view-title">할 일 검색</h2>
                <TaskFiltersForm
                  projects={projects}
                  filters={filters}
                  busy={busy}
                  onApply={(nextFilters) => performRead(async () => {
                    clearTaskSelection();
                    setFilters(nextFilters);
                    await loadTasks(nextFilters);
                  })}
                />
              </section>
              <TaskSelectionBar
                count={selectedTaskIds.size}
                busy={
                  busy
                  || timerPending
                  || selectedTasks.some((task) => pendingTaskIds.has(task.id))
                  || Boolean(
                    timer
                    && selectedTasks.some((task) => task.id === timer.task_id)
                  )
                }
                onClear={clearTaskSelection}
                onDelete={deleteSelectedTasks}
              />
              <div className="find-results">
                <TaskList
                  title={hasActiveInboxSearch ? "검색 결과" : "중요 업무 Top 4"}
                  tasks={inboxTasks}
                  projects={projects}
                  timezone={user.timezone}
                  currentTimer={timer}
                  selectedTaskIds={selectedTaskIds}
                  busy={busy || timerPending}
                  pendingTaskIds={pendingTaskIds}
                  onSelect={toggleTaskSelection}
                  onComplete={completeTask}
                  onStart={openOrStartFocusForTask}
                />
              </div>
            </div>
          ) : null}

          {activeView === "calendar" ? (
            <div className="records-view">
              <TaskActivityCalendar
                report={visibleActivityReport}
                focusReport={visibleFocusReport}
                period={reportPeriod}
                anchor={expectedReportAnchor}
                today={localToday || todayInTimeZone(user.timezone)}
                loading={reportLoading}
                onPeriodChange={(period) => {
                  setReportAnchor((current) => canonicalReportAnchor(
                    period,
                    current || localToday || selectedDayDate,
                  ));
                  setReportPeriod(period);
                }}
                onMove={(direction) => {
                  setReportAnchor((current) => canonicalReportAnchor(
                    reportPeriod,
                    shiftReportAnchor(
                      canonicalReportAnchor(
                        reportPeriod,
                        current || localToday || selectedDayDate,
                      ),
                      reportPeriod,
                      direction,
                    ),
                  ));
                }}
                onToday={() => setReportAnchor(canonicalReportAnchor(
                  reportPeriod,
                  localToday || todayInTimeZone(user.timezone),
                ))}
                onSelectDay={(date) => {
                  setReportAnchor(date);
                  setReportPeriod("day");
                }}
              />
            </div>
          ) : null}

          {activeView === "settings" ? (
            <div className="settings-view">
              <section className="panel settings-card" aria-labelledby="account-title">
                <div className="section-heading">
                  <h2 id="account-title">내 계정</h2>
                </div>
                <AccountSettings
                  user={user}
                  busy={busy}
                  onUpdate={(timezone) => perform(async () => {
                    const response = await runForCurrentAccount(
                      (ownerId) =>
                        api.updateMe(timezone, {
                          expectedOwnerId: ownerId,
                        }),
                    );
                    invalidateReports();
                    setUser(response.user);
                    setReportAnchor(todayInTimeZone(response.user.timezone));
                    await loadTasks(filters);
                  })}
                />
                <button
                  className="text-button danger"
                  disabled={busy || timerPending}
                  onClick={() => void logout()}
                >
                  로그아웃
                </button>
              </section>
              <ProjectSection
                projects={projects}
                busy={busy}
                onUpdate={(project, name) => perform(async () => {
                  const updated = await runForCurrentAccount(
                    (ownerId) =>
                      api.updateProject(
                        project.id,
                        {
                          name,
                          color: project.color,
                        },
                        { expectedOwnerId: ownerId },
                      ),
                  );
                  setProjects((current) =>
                    current.map((item) => item.id === updated.id ? updated : item),
                  );
                })}
                onDelete={(project) => perform(async () => {
                  if (!window.confirm(`“${project.name}” 프로젝트를 삭제할까요?`)) return;
                  await runForCurrentAccount(
                    (ownerId) =>
                      api.deleteProject(project.id, {
                        expectedOwnerId: ownerId,
                      }),
                  );
                  if (filters.projectId === project.id) {
                    const nextFilters = { ...filters, projectId: "" };
                    setFilters(nextFilters);
                    await loadTasks(nextFilters);
                  } else {
                    await loadTasks(filters);
                  }
                  setProjects((current) => current.filter((item) => item.id !== project.id));
                })}
              />
            </div>
          ) : null}
        </main>
        <TimerDock
          view={activeView}
          timer={timer}
          task={activeTask}
          fallbackTask={editableTask}
          observation={timerObservation}
          timerEnded={timerEnded}
          timerPending={timerPending}
          durationSessionBaselineSeconds={durationSessionBaselineSeconds}
          timeZone={user.timezone}
          startBlocked={busy || selectedDraftStartBlocked}
          onStart={startTaskFromSavedState}
          onAction={timerAction}
          onOpenFocus={() => openFocusView()}
          onClose={closeMobileChrome}
        />
        <TaskComposerDialog
          open={composerOpen}
          openedAtMs={composerOpenedAtMs}
          projects={projects}
          today={activeView === "today"
            ? selectedDayDate
            : activeView === "calendar" && reportAnchor
              ? reportAnchor
              : localToday || todayInTimeZone(user.timezone)}
          timeZone={user.timezone}
          busy={busy}
          onClose={() => setComposerOpen(false)}
          onCreate={createTask}
        />
        <ProjectComposerDialog
          open={projectComposerOpen}
          busy={busy}
          onClose={() => setProjectComposerOpen(false)}
          onCreate={(name, idempotencyKey) => performCreate(async () => {
            const project = await runForCurrentAccount(
              (ownerId) =>
                api.createProject(
                  name,
                  null,
                  idempotencyKey,
                  { expectedOwnerId: ownerId },
                ),
            );
            setProjects((current) => [...current, project]);
          })}
        />
      </div>
    </div>
  );
}
