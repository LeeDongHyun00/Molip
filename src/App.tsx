import { rememberLoginReturn, takeLoginReturn } from "./loginReturn";
import {
  lazy,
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
  isMissingEndpointError,
  newIdempotencyKey,
  onConsentRequired,
  timerSnapshotFromConflict,
  type BootstrapResponse,
  type Project,
  type RoadmapStage,
  type Report,
  type ReportPeriod,
  type Task,
  type TaskActivityReport,
  type TaskDay,
  type TaskFilters,
  type TaskInput,
  type TaskPage,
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
import {
  appRouteForPath,
  pathForAppRoute,
  type AppRoute,
} from "./appRoute";
import { createFocusTaskRefreshQueue } from "./focusTaskRefreshQueue";
import {
  addIsoDate,
  elapsedFromServerObservation,
  importantTasksTop4,
  isValidTimeZone,
  snapshotElapsedSeconds,
  shiftReportAnchor,
  todayInTimeZone,
} from "./domain.js";
import {
  countdownBlockMessage,
  durationElapsedSeconds,
  isFocusTaskCandidate,
  taskCountdownState,
  viewDocumentTitle,
} from "./focus.js";
import {
  normalizeLocale,
  translate as t,
  useI18n,
} from "./i18n";
import {
  affectedReportCacheKeys,
  canonicalReportAnchor,
  reportCacheKey,
  reportPrefetchPlan,
} from "./reportCache.js";
import { reportClientError } from "./observability";
import {
  DARK_FEATURE_FLAGS,
  FeatureFlagsContext,
  featureFlagsFromCapabilities,
  type FeatureFlags,
} from "./featureFlags";
import {
  clearPushOnThisDevice,
  listenForReminderNavigation,
  pushOnSignOut,
  syncPushOnStart,
} from "./push";
import {
  createBusyOperationRegistry,
  type BusyOperationRegistry,
} from "./operationState";
import {
  getSupabaseClient,
  hasLegacyAuthRetirementNotice,
  supabaseAuthStorageKey,
} from "./supabase";
import {
  confirmTimerCommand,
  createTimerCommandState,
  dequeueTimerCommand,
  hasPendingTimerCommands,
  observeTimerCanonicalSnapshot,
  queueTimerIntent,
  resolveTimerIntentEffectiveTimes,
  timerMutationApplied,
  visibleTimerProjectionForCommandState,
  type TimerCommand,
  type TimerCommandState,
  type TimerMutationAction,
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
import {
  useTaskDraftSelector,
  useTaskDraftSync,
} from "./useTaskDraftSync";
import AppLoading from "./components/AppLoading";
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
import { LegalRevisionBanner } from "./components/LegalRevisionNotice";
import {
  AccountSettings,
  ProjectSection,
} from "./components/SettingsSurfaces";
import {
  TaskActivityCalendar,
  WeeklySummary,
} from "./components/ReportSurfaces";
import {
  RoadmapView,
  TodayRoadmapFocus,
  useTodayRoadmapData,
} from "./components/RoadmapSurfaces";
import {
  DayPlanner,
  FirstRunGuide,
  QuickEditPanel,
  TaskFiltersForm,
  TaskList,
  TaskSelectionBar,
  YesterdayMoveNotice,
  initialFilters,
  relativeDayName,
  type DayOffset,
  type Filters,
} from "./components/TaskSurfaces";
import {
  anonymousSurfaceForPath,
  anonymousSurfacePath,
  type AnonymousSurface,
} from "./publicEntryRoute";
import { dateTimeFormat } from "./intlCache.js";
import { dateTimeDateInTimeZone, taskBelongsToDay } from "./taskDay";
import {
  moveToTodayPatch,
  moveToTodayStatus,
  yesterdayMoveCandidates,
} from "./replan";
import { dayPlansLoaded, firstRunGuideVisible } from "./firstRun";

const loadIntroSurface = () => import("./components/IntroSurface");
const IntroScreen = lazy(() =>
  loadIntroSurface().then((module) => ({ default: module.IntroScreen }))
);
// Visitors without a stored session usually see the intro first. Fetch it
// while the session check runs so lazy-loading it adds no round trip, while
// signed-in users skip its script and ~40 KB of intro-only CSS.
try {
  if (!window.localStorage.getItem(supabaseAuthStorageKey)) {
    void loadIntroSurface();
  }
} catch {
  // Storage may be blocked; the intro then loads when it first renders.
}

const AuthScreen = lazy(() =>
  import("./components/AuthSurfaces").then((module) => ({
    default: module.AuthScreen,
  }))
);
const ConsentScreen = lazy(() =>
  import("./components/AuthSurfaces").then((module) => ({
    default: module.ConsentScreen,
  }))
);
/**
 * Profiles sent to the consent gate because a request was refused with 403
 * consent_required. They were read before the server started to require a
 * new legal version, so the version they name is stale: the gate reads it
 * again before it compares it with this page's. Any profile read from the
 * server afterwards is a new object and is not in here.
 */
const consentGatedByRequest = new WeakSet<User>();

const ACTIVE_TASK_QUERY = "active";
const FOCUS_TASK_QUERY = "focus";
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

// The last profile time zone seen on this device lets sign-in start the
// dashboard read before /auth/me answers. Cleared with the account's other
// browser data on logout.
function lastKnownTimezoneKey(userId: string): string {
  return `molip:${userId}:timezone`;
}

function readLastKnownTimezone(userId: string): string | null {
  try {
    return window.localStorage.getItem(lastKnownTimezoneKey(userId));
  } catch {
    return null;
  }
}

function rememberTimezone(userId: string, timezone: string): void {
  try {
    window.localStorage.setItem(lastKnownTimezoneKey(userId), timezone);
  } catch {
    // Storage is an optimization only.
  }
}

/** A bootstrap read started before the profile time zone was confirmed. */
interface PrefetchedBootstrap {
  today: string;
  response: Promise<BootstrapResponse>;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return t("알 수 없는 오류가 발생했습니다.");
}

function isLocalePreferenceUnavailable(error: unknown): boolean {
  return error instanceof ApiError
    && error.status === 422
    && error.code === "validation_error";
}

function clearAccountBrowserData(userId: string) {
  if (typeof window === "undefined") return;
  const prefix = `molip:${userId}:`;
  try {
    const matchingKeys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key?.startsWith(prefix)) matchingKeys.push(key);
    }
    matchingKeys.forEach((key) => window.localStorage.removeItem(key));
  } catch {
    // Server deletion remains authoritative when browser storage is blocked.
  }
}

function browserTimeZone(): string {
  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return isValidTimeZone(detected) ? detected : "UTC";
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
    && !taskBelongsToDay(task, today, timezone)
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
// A completion, a timer stop and an edit in a row are one change as far as
// today's weekly summary is concerned.
const WEEKLY_SUMMARY_REFRESH_MS = 1_000;
const ALL_FOCUS_TASKS_REFRESH_KEY = "__all_focus_tasks__";
const MOBILE_CHROME_EXIT_MS = 200;

export default function App() {
  const {
    locale,
    intlLocale: displayLocale,
    setLocale,
  } = useI18n();
  const compactLayout = useCompactLayout();
  // Read by loaders that should not refetch just because the viewport
  // crossed the compact breakpoint.
  const compactLayoutRef = useRef(compactLayout);
  compactLayoutRef.current = compactLayout;

  useEffect(() => {
    const title = t("몰입 Molip");
    const description = t(
      "생각을 실제로 만드는 웹 앱. 할 일과 로드맵을 계획하고, 집중 시간을 기록하며, 오늘의 실행을 끝까지 이어가세요.",
    );
    document.querySelector<HTMLMetaElement>('meta[name="description"]')
      ?.setAttribute("content", description);
    document.querySelector<HTMLMetaElement>('meta[property="og:title"]')
      ?.setAttribute("content", title);
    document.querySelector<HTMLMetaElement>('meta[property="og:description"]')
      ?.setAttribute("content", description);
    document.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')
      ?.setAttribute("content", title);
    document.querySelector<HTMLMetaElement>('meta[name="twitter:title"]')
      ?.setAttribute("content", title);
    document.querySelector<HTMLMetaElement>('meta[name="twitter:description"]')
      ?.setAttribute("content", description);
  }, [locale]);

  const [session, setSession] = useState<"checking" | "anonymous" | "authenticated">(
    "checking",
  );
  const [anonymousSurface, setAnonymousSurface] = useState<AnonymousSurface>(
    () => anonymousSurfaceForPath(
      typeof window === "undefined" ? "/" : window.location.pathname,
    ),
  );
  const [user, setUser] = useState<User | null>(null);
  // Null until /health has been read for a signed-in workspace. Consumers see
  // the dark defaults until then, and the start-up push sync waits for it.
  const [featureFlags, setFeatureFlags] = useState<FeatureFlags | null>(null);
  const pushStartSyncedOwnerRef = useRef<string | null>(null);
  // Inside the workspace TimerRuntime names the tab after the view. This
  // parent effect runs after the child's, so writing the default title there
  // too would replace the view title on every language change.
  const workspaceShown = session === "authenticated"
    && user !== null
    && !user.consent_required;
  useEffect(() => {
    if (!workspaceShown) document.title = t("몰입 Molip");
  }, [locale, workspaceShown]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [taskEntityState, setTaskEntityState] = useState<TaskEntityState>(
    () => createTaskEntityState(),
  );
  const tasks = useMemo(
    () => selectTaskQuery(taskEntityState, ACTIVE_TASK_QUERY),
    [taskEntityState],
  );
  const focusQueryTasks = useMemo(
    () => selectTaskQuery(taskEntityState, FOCUS_TASK_QUERY),
    [taskEntityState],
  );
  const hasFocusTaskQuery = Object.prototype.hasOwnProperty.call(
    taskEntityState.queryIdsByKey,
    FOCUS_TASK_QUERY,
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
  const [roadmapProjectId, setRoadmapProjectId] = useState<string | null>(null);
  const [roadmapDataRevision, setRoadmapDataRevision] = useState(0);
  const [taskSelection, setTaskSelection] = useState<{
    ids: ReadonlySet<string>;
    primaryId: string | null;
  }>(() => ({ ids: new Set(), primaryId: null }));
  const selectedTaskId = taskSelection.primaryId;
  const selectedTaskIds = taskSelection.ids;
  const [compactEditingTaskId, setCompactEditingTaskId] =
    useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerOpenedAtMs, setComposerOpenedAtMs] = useState(() => Date.now());
  const [roadmapComposerContext, setRoadmapComposerContext] = useState<{
    projectId: string;
    stage: RoadmapStage;
  } | null>(null);
  const [roadmapEditStage, setRoadmapEditStage] = useState<RoadmapStage | null>(
    null,
  );
  const [projectComposerOpen, setProjectComposerOpen] = useState(false);
  const [mobileChromeDismissed, setMobileChromeDismissed] = useState(false);
  const [mobileChromeClosing, setMobileChromeClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingTaskIds, setPendingTaskIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // One move-to-today batch at a time: the selection controls stay disabled
  // until the whole batch settles, including the reads that follow a refused
  // move, so a second press cannot send a stale base version and a deletion
  // cannot race a read that would put the task back.
  const [movingToToday, setMovingToToday] = useState(false);
  const movingToTodayRef = useRef(false);
  // "Close" on yesterday's notice lasts until reload. It is kept in memory
  // per account and day, so nothing is written to browser storage.
  const [dismissedYesterdayNotice, setDismissedYesterdayNotice] =
    useState<string | null>(null);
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
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const taskEntityStateRef = useRef(taskEntityState);
  const dashboardRequest = useRef(0);
  const taskRequest = useRef(0);
  const focusTaskRequest = useRef(0);
  const taskDataGeneration = useRef(0);
  const taskLoadAbortController = useRef<AbortController | null>(null);
  const timerMutation = useRef(0);
  const timerActionPending = useRef(false);
  const timerUiRef = useRef<Timer | null>(timer);
  const timerObservationRef = useRef(timerObservation);
  const timerCommandStateRef = useRef<TimerCommandState>(
    createTimerCommandState(null),
  );
  const timerCommandGenerationRef = useRef(0);
  const timerCommandDrainRef = useRef<Promise<void> | null>(null);
  const timerCommandResolversRef = useRef(
    new Map<number, (applied: boolean) => void>(),
  );
  const timerCanonicalObservationRef = useRef<{
    serverNow: string;
    observedAt: number;
  } | null>(null);
  const timerCanonicalRevisionRequiredRef = useRef<number | null>(null);
  const timerTaskBaselineRef = useRef<{
    timerId: string;
    taskId: string;
    priorTrackedSeconds: number;
  } | null>(null);
  const timerStartContextRef = useRef(new Map<number, {
    taskId: string;
    view: AppView;
    selection: typeof taskSelection;
    baseline: {
      timerId: string;
      taskId: string;
      priorTrackedSeconds: number;
    } | null;
  }>());
  const pendingTaskIdsRef = useRef(new Set<string>());
  const dayPlanRequest = useRef(0);
  const dayPlanAbortController = useRef<AbortController | null>(null);
  // Day plans fetched by the bootstrap read, consumed once by loadDayPlans so
  // the Today screen does not repeat the three per-day requests on first paint.
  const seededDayPlansRef = useRef<{
    ownerId: string;
    baseDate: string;
    generation: number;
    responses: TaskDay[];
  } | null>(null);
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
  const busyOperationsRef = useRef<BusyOperationRegistry | null>(null);
  if (busyOperationsRef.current === null) {
    busyOperationsRef.current = createBusyOperationRegistry();
  }
  const invalidateReportsRef = useRef<() => void>(() => {});
  const detachAllDraftsRef = useRef<() => void>(() => {});
  timerUiRef.current = timer;
  timerObservationRef.current = timerObservation;
  const insertTaskEverywhereRef = useRef<(task: Task) => void>(() => {});
  const refreshFocusReportsRef = useRef<
    (transition: FocusTimerTransition, ownerId: string) => void
  >(
    () => {},
  );
  const focusOwnerRef = useRef<string | null>(user?.id ?? null);
  // The workspace path currently written to the address bar. It is also the
  // guard that keeps a back/forward navigation from pushing a duplicate entry.
  const appRoutePathRef = useRef<string | null>(null);
  const applyAppRouteRef = useRef<(route: AppRoute) => void>(() => {});

  const navigateAnonymousSurface = useCallback((
    nextSurface: AnonymousSurface,
    historyMode: "push" | "replace" = "push",
  ) => {
    if (nextSurface === "login") rememberLoginReturn(window.location.pathname);
    const nextPath = `${anonymousSurfacePath(nextSurface)}${window.location.search}`;
    const nextState = {
      ...(window.history.state ?? {}),
      molipEntrySurface: nextSurface,
    };
    if (historyMode === "replace") {
      window.history.replaceState(nextState, "", nextPath);
    } else {
      window.history.pushState(nextState, "", nextPath);
    }
    setAnonymousSurface(nextSurface);
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  useEffect(() => {
    const handlePublicEntryNavigation = () => {
      const nextSurface = anonymousSurfaceForPath(window.location.pathname);
      if (nextSurface === "intro") setSessionError("");
      setAnonymousSurface(nextSurface);
    };
    window.addEventListener("popstate", handlePublicEntryNavigation);
    return () => {
      window.removeEventListener("popstate", handlePublicEntryNavigation);
    };
  }, []);

  useEffect(() => {
    if (session === "anonymous") rememberLoginReturn(window.location.pathname);
  }, [session]);

  useEffect(() => {
    if (session === "anonymous" && sessionError) {
      navigateAnonymousSurface("login", "replace");
    }
  }, [navigateAnonymousSurface, session, sessionError]);

  // Signed-in views own the address bar, so refresh, back, forward, and a
  // shared roadmap link all resolve to the same screen.
  const appRoutePath = pathForAppRoute({
    view: activeView,
    projectId: activeView === "roadmap" ? roadmapProjectId : null,
  });

  useEffect(() => {
    if (session !== "authenticated") {
      appRoutePathRef.current = null;
      return;
    }
    const writeHistory = (path: string, mode: "push" | "replace") => {
      appRoutePathRef.current = path;
      const nextState = {
        ...(window.history.state ?? {}),
        molipAppRoute: path,
      };
      const nextUrl = `${path}${window.location.search}`;
      if (mode === "replace") window.history.replaceState(nextState, "", nextUrl);
      else window.history.pushState(nextState, "", nextUrl);
    };

    if (appRoutePathRef.current === null) {
      // First authenticated render: adopt a deep link when the address bar
      // already names a view, otherwise name the current view in place.
      const pendingRoute = takeLoginReturn();
      const entryRoute = appRouteForPath(window.location.pathname) ?? pendingRoute;
      if (entryRoute) {
        writeHistory(pathForAppRoute(entryRoute), "replace");
        applyAppRouteRef.current(entryRoute);
        return;
      }
      writeHistory(appRoutePath, "replace");
      return;
    }
    if (appRoutePathRef.current === appRoutePath) return;
    writeHistory(appRoutePath, "push");
  }, [appRoutePath, session]);

  useEffect(() => {
    if (session !== "authenticated") return;
    const handleWorkspaceNavigation = () => {
      const route = appRouteForPath(window.location.pathname);
      if (!route) return;
      // Claim the path before applying it so the sync effect above treats this
      // as an already-written entry instead of pushing a duplicate.
      appRoutePathRef.current = pathForAppRoute(route);
      applyAppRouteRef.current(route);
    };
    window.addEventListener("popstate", handleWorkspaceNavigation);
    return () => {
      window.removeEventListener("popstate", handleWorkspaceNavigation);
    };
  }, [session]);

  const selectOnlyTask = useCallback((taskId: string | null) => {
    setTaskSelection(
      taskId
        ? { ids: new Set([taskId]), primaryId: taskId }
        : { ids: new Set(), primaryId: null },
    );
  }, []);

  const clearTaskSelection = useCallback(() => {
    setCompactEditingTaskId(null);
    setTaskSelection({ ids: new Set(), primaryId: null });
  }, []);

  const toggleTaskSelection = useCallback((task: Task) => {
    setCompactEditingTaskId(null);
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
    if (
      timerCanonicalRevisionRequiredRef.current !== null
      && snapshot.revision >= timerCanonicalRevisionRequiredRef.current
    ) {
      timerCanonicalRevisionRequiredRef.current = null;
    }
    timerCanonicalObservationRef.current = {
      serverNow: snapshot.server_now,
      observedAt,
    };
    const elapsedSeconds = snapshotElapsedSeconds(snapshot);
    const nextTimer = snapshot.timer;
    const hasPendingStart = Boolean(
      timerCommandStateRef.current.inFlight?.action === "start"
      || timerCommandStateRef.current.queued.some(
        (intent) => intent.action === "start",
      ),
    );
    if (!nextTimer && !hasPendingStart) {
      timerTaskBaselineRef.current = null;
    } else if (nextTimer) {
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
    const nextCommandState = observeTimerCanonicalSnapshot(
      timerCommandStateRef.current,
      snapshot,
    );
    timerCommandStateRef.current = nextCommandState;
    const pending = hasPendingTimerCommands(nextCommandState);
    const projection =
      visibleTimerProjectionForCommandState(nextCommandState);
    const visibleTimer = projection.timer;
    timerUiRef.current = visibleTimer;
    setTimer(visibleTimer);
    setTimerPending(pending);
    if (visibleTimer) setTimerEnded(false);

    if (pending && projection.observedAt !== null) {
      timerObservationRef.current = {
        seconds: projection.elapsedSeconds,
        at: projection.observedAt,
      };
      setTimerObservation(timerObservationRef.current);
      return;
    }

    timerObservationRef.current = {
      seconds: elapsedSeconds,
      at: observedAt,
    };
    setTimerObservation(timerObservationRef.current);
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

  const setFocusTasks = useCallback((
    update: Task[] | ((current: Task[]) => Task[]),
    options: { onlyIfLoaded?: boolean } = {},
  ) => {
    commitTaskEntityState((current) => {
      if (
        options.onlyIfLoaded
        && !Object.prototype.hasOwnProperty.call(
          current.queryIdsByKey,
          FOCUS_TASK_QUERY,
        )
      ) {
        return current;
      }
      const currentTasks = selectTaskQuery(current, FOCUS_TASK_QUERY);
      const nextTasks = typeof update === "function"
        ? update(currentTasks)
        : update;
      return replaceTaskQuery(current, FOCUS_TASK_QUERY, nextTasks);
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
    setFocusTasks((current) => {
      const existingIndex = current.findIndex(
        (task) => task.id === updated.id,
      );
      const withoutUpdated = current.filter(
        (task) => task.id !== updated.id,
      );
      if (!isFocusTaskCandidate(updated, user?.timezone ?? "UTC")) {
        return withoutUpdated;
      }
      const insertAt = existingIndex < 0
        ? withoutUpdated.length
        : Math.min(existingIndex, withoutUpdated.length);
      withoutUpdated.splice(insertAt, 0, updated);
      return withoutUpdated;
    }, { onlyIfLoaded: true });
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
  }, [
    filters,
    localToday,
    rememberTasks,
    setFocusTasks,
    user?.timezone,
  ]);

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
          FOCUS_TASK_QUERY,
          response.tasks.filter((task) =>
            isFocusTaskCandidate(task, timezone)
          ),
        );
        next = replaceTaskQuery(
          next,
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
    setFocusTasks((current) => {
      const withoutCreated = current.filter((task) => task.id !== created.id);
      return isFocusTaskCandidate(created, user?.timezone ?? "UTC")
        ? [...withoutCreated, created]
        : withoutCreated;
    }, { onlyIfLoaded: true });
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
  }, [filters, localToday, rememberTasks, setFocusTasks, user?.timezone]);
  insertTaskEverywhereRef.current = insertTaskEverywhere;

  const removeTaskEverywhere = useCallback((taskId: string) => {
    taskDataGeneration.current += 1;
    commitTaskEntityState((current) => removeTaskEntity(current, taskId));
  }, [commitTaskEntityState]);

  const loadFocusTasks = useCallback(async () => {
    const ownerId = focusOwnerRef.current;
    if (!ownerId) return;
    const requestNumber = ++focusTaskRequest.current;
    for (;;) {
      const observedTaskDataGeneration = taskDataGeneration.current;
      const response = await api.allTasks(
        { completed: false },
        { expectedOwnerId: ownerId },
      );
      if (
        requestNumber !== focusTaskRequest.current
        || focusOwnerRef.current !== ownerId
      ) {
        return;
      }
      if (observedTaskDataGeneration !== taskDataGeneration.current) {
        continue;
      }
      taskDataGeneration.current += 1;
      setFocusTasks(response.tasks.filter((task) =>
        isFocusTaskCandidate(task, user?.timezone ?? "UTC")
      ));
      return;
    }
  }, [setFocusTasks, user?.timezone]);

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
        const seeded = seededDayPlansRef.current;
        seededDayPlansRef.current = null;
        let responses: TaskDay[];
        if (
          seeded
          && seeded.ownerId === ownerId
          && seeded.baseDate === baseDate
          && seeded.generation === taskDataGeneration.current
        ) {
          responses = seeded.responses;
        } else {
          responses = await Promise.all(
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
        }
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
          if (compactLayoutRef.current) {
            return { ids: new Set(), primaryId: null };
          }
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
  }, [rememberTasks, setDayPlans, setTasks, user?.timezone]);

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
        t("다른 기기의 타이머 기록을 새로 불러오지 못했습니다. {message}", {
          message: errorMessage(nextError),
        }),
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
    timezone: string,
    prefetched?: PrefetchedBootstrap,
  ) => {
    const requestNumber = ++dashboardRequest.current;
    let observedTaskDataGeneration = taskDataGeneration.current;
    const today = todayInTimeZone(timezone);
    // One bootstrap read replaces the projects/tasks/timer trio and also seeds
    // the yesterday/today/tomorrow plans. Deployments without the route (or a
    // task page too large for one call) use the individual reads as before.
    let bootstrap: BootstrapResponse | null = null;
    let bootstrapFailure: unknown = null;
    try {
      let prefetchedBootstrap: BootstrapResponse | null = null;
      if (prefetched?.today === today) {
        try {
          prefetchedBootstrap = await prefetched.response;
        } catch {
          // The speculative read may predate a consent or preference change
          // made during sign-in. Read again rather than surface its error.
        }
      }
      bootstrap = prefetchedBootstrap ?? await api.bootstrap(
        today,
        apiFilters(nextFilters),
        { expectedOwnerId: ownerId },
      );
    } catch (nextError) {
      if (!isMissingEndpointError(nextError)) bootstrapFailure = nextError;
    }
    if (
      requestNumber !== dashboardRequest.current
      || focusOwnerRef.current !== ownerId
    ) {
      return;
    }
    if (bootstrapFailure !== null) throw bootstrapFailure;

    let projectResult: PromiseSettledResult<{ projects: Project[] }>;
    let taskResult: PromiseSettledResult<TaskPage>;
    let timerResult: PromiseSettledResult<TimerSnapshot>;
    if (bootstrap && !bootstrap.tasks.has_more) {
      projectResult = {
        status: "fulfilled",
        value: { projects: bootstrap.projects },
      };
      taskResult = { status: "fulfilled", value: bootstrap.tasks };
      timerResult = { status: "fulfilled", value: bootstrap.timer };
    } else {
      bootstrap = null;
      [projectResult, taskResult, timerResult] = await Promise.allSettled([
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
    if (bootstrap && taskPage) {
      seededDayPlansRef.current = {
        ownerId,
        baseDate: today,
        generation: taskDataGeneration.current,
        responses: bootstrap.days,
      };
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
  const compactEditingTask = compactEditingTaskId
    ? knownTasks[compactEditingTaskId] ?? null
    : null;
  const roadmapEditableTask = editableTask?.roadmap_stage_id
    ? editableTask
    : null;
  const roadmapCompactEditingTask = compactEditingTask?.roadmap_stage_id
    ? compactEditingTask
    : null;
  const roadmapPanelTask = compactLayout
    ? roadmapCompactEditingTask
    : roadmapEditableTask;
  const visibleQuickEditTask = compactLayout ? compactEditingTask : editableTask;
  const quickEditRoadmapStage = roadmapEditStage?.id
      === visibleQuickEditTask?.roadmap_stage_id
    ? roadmapEditStage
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
  const viewTitle = viewDocumentTitle(activeView, selectedDayName);
  const selectedDayLabel = useMemo(() => {
    const value = selectedDayDate;
    const [year, month, day] = value.split("-").map(Number);
    if (!year || !month || !day) return value;
    return dateTimeFormat(displayLocale, {
      month: "long",
      day: "numeric",
      weekday: "long",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(year, month - 1, day)));
  }, [displayLocale, selectedDayDate]);
  const plannerPlans = useMemo(() => {
    if (dayOffset !== 0 || dayPlans[selectedDayDate]) return dayPlans;
    return { ...dayPlans, [selectedDayDate]: tasks };
  }, [dayOffset, dayPlans, selectedDayDate, tasks]);
  const selectedDayTasks = plannerPlans[selectedDayDate] ?? EMPTY_TASKS;
  // The move buttons count only what a move would send, so a selection of
  // repeating or finished tasks offers no button at all.
  const selectedMoveCount = useMemo(
    () => selectedTasks.filter((task) =>
      moveToTodayStatus(task, dayDates[0], user?.timezone ?? "UTC")
        === "eligible"
    ).length,
    [dayDates, selectedTasks, user?.timezone],
  );
  const yesterdayCandidates = useMemo(
    () => yesterdayMoveCandidates(
      plannerPlans[dayDates[-1]] ?? EMPTY_TASKS,
      plannerPlans[dayDates[0]] ?? EMPTY_TASKS,
      dayDates[0],
      user?.timezone ?? "UTC",
    ),
    [dayDates, plannerPlans, user?.timezone],
  );
  const yesterdayNoticeKey = `${user?.id ?? ""}:${dayDates[-1]}`;
  const firstRunGuideShown = firstRunGuideVisible({
    view: activeView,
    dayOffset,
    dates: [dayDates[-1], dayDates[0], dayDates[1]],
    dayPlans,
    knownTasks,
    projectCount: projects.length,
    hasTimer: timer !== null,
  });
  const todayRoadmapPriorityProjectIds = useMemo(() => [
    ...new Set(selectedDayTasks.flatMap((task) =>
      task.roadmap_stage_id && task.project_id ? [task.project_id] : []
    )),
  ], [selectedDayTasks]);
  const todayRoadmapData = useTodayRoadmapData({
    enabled: session === "authenticated" && activeView === "today",
    userId: user?.id ?? "",
    projects,
    today: selectedDayDate,
    refreshRevision: roadmapDataRevision,
    priorityProjectIds: todayRoadmapPriorityProjectIds,
  });
  const selectableVisibleTasks = activeView === "today"
    ? selectedDayTasks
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
  // Today's weekly summary reads the activity view's bundle for this week, so
  // opening that week afterwards sends nothing new. It waits for the planner
  // days: an account that turns out to hold nothing shows the getting-started
  // guide instead and asks for no report at all.
  const weeklySummaryAnchor = canonicalReportAnchor("week", dayDates[0]);
  const weeklySummaryKey = scopedReportKey("week", weeklySummaryAnchor);
  const weeklySummaryWanted = workspaceShown
    && activeView === "today"
    && dayOffset === 0
    && !firstRunGuideShown
    && dayPlansLoaded(dayPlans, [dayDates[-1], dayDates[0], dayDates[1]]);
  // A bundle in the cache is current for its week: a change to the week drops
  // it, and a read that a change overtook is never stored. So the report
  // generation and the week's revision taken with it here are what it was
  // read for.
  const cachedWeeklySummary = useMemo(() => {
    const report = activityCache.current.get(weeklySummaryKey)?.focus;
    return report
      ? {
        report,
        generation: activityRequest.current,
        revision: activityKeyRevision.current.get(weeklySummaryKey) ?? 0,
      }
      : null;
  }, [reportRevision, weeklySummaryKey]);
  // Every task change drops this week's cache entry, so the card would blink
  // out on each completion. It keeps the value it last read for this week
  // while the refresh below runs, and through a refresh that fails.
  const [keptWeeklySummary, setKeptWeeklySummary] = useState<
    { key: string; report: Report } | null
  >(null);
  // What the kept value was read for: its week, and that week's generation
  // and revision then. A change to the week moves one of the two, so while
  // both match, the kept value is the week as it stands and needs no read.
  const keptWeeklySummaryRead = useRef<
    { key: string; generation: number; revision: number } | null
  >(null);
  const weeklySummaryReport = cachedWeeklySummary?.report
    ?? (keptWeeklySummary?.key === weeklySummaryKey
      ? keptWeeklySummary.report
      : null);
  useEffect(() => {
    // A new generation since this render means the whole cache was dropped,
    // as on sign-out, so the bundle is no longer anyone's to keep.
    if (
      !cachedWeeklySummary
      || cachedWeeklySummary.generation !== activityRequest.current
    ) {
      return;
    }
    const { report, generation, revision } = cachedWeeklySummary;
    keptWeeklySummaryRead.current = {
      key: weeklySummaryKey,
      generation,
      revision,
    };
    setKeptWeeklySummary((current) =>
      current?.key === weeklySummaryKey && current.report === report
        ? current
        : { key: weeklySummaryKey, report }
    );
  }, [cachedWeeklySummary, weeklySummaryKey]);
  useEffect(() => {
    if (
      !weeklySummaryWanted
      || activityCache.current.has(weeklySummaryKey)
    ) {
      return;
    }
    const kept = keptWeeklySummaryRead.current;
    if (kept?.key !== weeklySummaryKey) {
      void fetchReportBundle("week", weeklySummaryAnchor).catch(() => {
        // The summary is optional: a failed, aborted or malformed first read
        // only keeps it hidden, and the activity view reports its own
        // failures when opened.
      });
      return;
    }
    const generation = activityRequest.current;
    const revision = activityKeyRevision.current.get(weeklySummaryKey) ?? 0;
    // Coming back to today, or a change to another week, leaves this week as
    // it was read.
    if (kept.generation === generation && kept.revision === revision) return;
    // The week has already been read once, so a change only needs the summary
    // again: the activity report belongs to the activity view, which loads
    // the week itself. A half bundle in the cache would starve it, hence the
    // plain read into this card's own value. The timer, cleared when another
    // change arrives, holds one read per burst of changes.
    let cancelled = false;
    const controller = new AbortController();
    const refresh = window.setTimeout(() => {
      api.weekly(weeklySummaryAnchor, {
        signal: controller.signal,
        expectedOwnerId: user?.id,
      }).then((report) => {
        // A sign-out since then must not bring the old account's week back.
        if (cancelled || generation !== activityRequest.current) return;
        // Recorded as of the request: a change while it ran still reads again.
        keptWeeklySummaryRead.current = {
          key: weeklySummaryKey,
          generation,
          revision,
        };
        setKeptWeeklySummary({ key: weeklySummaryKey, report });
      }).catch(() => {
        // Keep showing the last value instead of an error the card has no
        // room for; the activity view reads the week again when opened.
      });
    }, WEEKLY_SUMMARY_REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(refresh);
      controller.abort();
    };
  }, [
    fetchReportBundle,
    reportRevision,
    user?.id,
    weeklySummaryAnchor,
    weeklySummaryKey,
    weeklySummaryWanted,
  ]);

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

  const beginBusyOperation = useCallback(() => {
    const token = busyOperationsRef.current!.begin();
    setBusy(true);
    return token;
  }, []);

  const finishBusyOperation = useCallback((
    token: symbol,
    generation: number,
  ) => {
    if (generation !== accountStateGeneration.current) return;
    setBusy(busyOperationsRef.current!.finish(token));
  }, []);

  const perform = useCallback(async (action: () => Promise<void>) => {
    const generation = accountStateGeneration.current;
    const busyToken = beginBusyOperation();
    setError("");
    clearRetry();
    try {
      await action();
    } catch (nextError) {
      if (nextError instanceof AccountStateChangedError) return;
      setError(errorMessage(nextError));
    } finally {
      finishBusyOperation(busyToken, generation);
    }
  }, [beginBusyOperation, clearRetry, finishBusyOperation]);

  const performRead = useCallback(async (action: () => Promise<void>) => {
    const generation = accountStateGeneration.current;
    const busyToken = beginBusyOperation();
    setError("");
    clearRetry();
    try {
      await action();
    } catch (nextError) {
      if (nextError instanceof AccountStateChangedError) return;
      showRetryableError(errorMessage(nextError), action);
    } finally {
      finishBusyOperation(busyToken, generation);
    }
  }, [
    beginBusyOperation,
    clearRetry,
    finishBusyOperation,
    showRetryableError,
  ]);

  const performCreate = useCallback(async (
    action: () => Promise<void>,
    recover?: (error: unknown) => boolean | Promise<boolean>,
  ) => {
    const generation = accountStateGeneration.current;
    const busyToken = beginBusyOperation();
    setError("");
    clearRetry();
    try {
      await action();
      return true;
    } catch (nextError) {
      if (nextError instanceof AccountStateChangedError) return false;
      if (await recover?.(nextError)) return true;
      setError(errorMessage(nextError));
      return false;
    } finally {
      finishBusyOperation(busyToken, generation);
    }
  }, [beginBusyOperation, clearRetry, finishBusyOperation]);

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
      throw new Error(t("이 할 일의 변경을 저장하는 중입니다."));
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
    busyOperationsRef.current!.clear();
    setBusy(false);
    const authGeneration = authEventGeneration.current;
    const accountGeneration = accountStateGeneration.current;
    const authenticationIsCurrent = () =>
      authEventGeneration.current === authGeneration
      && accountStateGeneration.current === accountGeneration
      && focusOwnerRef.current === authenticatedUser.id;
    dashboardRequest.current += 1;
    focusTaskRefreshQueue.clear();
    focusOwnerRef.current = authenticatedUser.id;
    setLocale(normalizeLocale(authenticatedUser.locale, locale));
    setUser(authenticatedUser);
    setFilters(initialFilters);
    setSessionError("");
    setSession("checking");
    if (authenticatedUser.consent_required) {
      setSession("authenticated");
      return;
    }
    try {
      await loadDashboard(
        initialFilters,
        authenticatedUser.id,
        authenticatedUser.timezone,
      );
    } catch (nextError) {
      if (!authenticationIsCurrent()) return;
      showRetryableError(
        t("로그인했지만 일부 데이터를 불러오지 못했습니다. {message}", {
          message: errorMessage(nextError),
        }),
        () => loadDashboard(
        initialFilters,
        authenticatedUser.id,
        authenticatedUser.timezone,
      ),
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
    let response = await api.loginWithGoogleIdToken(token, nonce, {
      timezone: browserTimeZone(),
      locale,
    });
    if (response.user.consent_required) {
      response = await api.acceptConsentFromSignIn(response, locale, {
        expectedOwnerId: response.user.id,
      });
    }
    await finishAuthentication(response.user, attempt);
  }

  async function logout() {
    await perform(async () => {
      const signingOutOwnerId = focusOwnerRef.current;
      // Before the session is cleared: the server delete still needs it.
      // pushOnSignOut never throws and gives up after 5 s in all, so sign-out
      // always goes on; the signed-out app clears what is left.
      if (signingOutOwnerId) await pushOnSignOut(signingOutOwnerId);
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

  // Settings and the consent gate end an account the same way.
  async function deleteCurrentAccount(ownerId: string): Promise<void> {
    await runForCurrentAccount((currentOwnerId) =>
      api.deleteMe({ expectedOwnerId: currentOwnerId })
    );
    clearAccountBrowserData(ownerId);
    resetAccountState("anonymous");
  }

  async function deleteAccount(): Promise<boolean> {
    const ownerId = focusOwnerRef.current;
    if (!ownerId) return false;
    return performCreate(() => deleteCurrentAccount(ownerId));
  }

  // The consent gate shows failures itself and does not render the workspace
  // error notice, so this variant rethrows instead of using performCreate.
  async function deleteAccountWithoutConsent(): Promise<void> {
    const ownerId = focusOwnerRef.current;
    if (!ownerId) throw new AccountStateChangedError();
    await deleteCurrentAccount(ownerId);
  }

  async function revokeAllOAuthActionGrants(): Promise<void> {
    await runForCurrentAccount((ownerId) =>
      api.revokeAllOAuthActionGrants({ expectedOwnerId: ownerId })
    );
  }

  async function hydrateNextOccurrence(
    task: Task,
    failureMessage: string,
  ): Promise<Task | null> {
    if (!task.next_occurrence_id) return null;
    try {
      const nextOccurrence = await runForCurrentAccount(
        (ownerId) =>
          api.task(task.next_occurrence_id as string, {
            expectedOwnerId: ownerId,
          }),
      );
      insertTaskEverywhere(nextOccurrence);
      return nextOccurrence;
    } catch (nextError) {
      if (nextError instanceof AccountStateChangedError) return null;
      setError(`${failureMessage} ${errorMessage(nextError)}`);
      return null;
    }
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
      await hydrateNextOccurrence(
        created,
        t("할 일은 추가됐지만 다음 반복 일정을 불러오지 못했습니다."),
      );
      selectOnlyTask(created.id);
      setMobileChromeDismissed(false);
      setMobileChromeClosing(false);
      const affectedDate = created.scheduled_date
        ?? dateTimeDateInTimeZone(created.due_at, user?.timezone ?? "UTC");
      invalidateReports(affectedDate);
      if (affectedDate) {
        revalidateVisibleReport(
          t("할 일은 추가됐지만 기록을 새로 불러오지 못했습니다."),
        );
      }
    });

  const createRoadmapTask = (
    input: TaskInput,
    idempotencyKey: string,
  ) => {
    const context = roadmapComposerContext;
    if (!context) return Promise.resolve(false);
    return performCreate(async () => {
      const created = await runForCurrentAccount(
        (ownerId) => api.createRoadmapTask(
          context.stage.id,
          { ...input, project_id: context.projectId },
          idempotencyKey,
          { expectedOwnerId: ownerId },
        ),
      );
      insertTaskEverywhere(created);
      rememberTasks([created]);
      setRoadmapDataRevision((current) => current + 1);
      openRoadmapTaskEditor(created, context.stage);
    });
  };

  const completeTask = async (task: Task, completed: boolean) => {
    const operationGeneration = accountStateGeneration.current;
    const completesActiveTimer = completed && timer?.task_id === task.id;
    const canonicalBeforeCompletion = focusSessionSync.getSnapshot()
      ?? timerCommandStateRef.current.canonical;
    const completionFocusRevision = (
        completed
        && canonicalBeforeCompletion?.timer?.task_id === task.id
      )
      ? canonicalBeforeCompletion.revision + 1
      : null;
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
        // Roadmap views apply the checkbox optimistically; a revision bump
        // makes them reload the canonical state after the rollback.
        setRoadmapDataRevision((current) => current + 1);
      }
      return;
    }
    replaceTaskEverywhere(updated);
    if (updated.roadmap_stage_id) {
      setRoadmapDataRevision((current) => current + 1);
    }
    if (completesActiveTimer && updated.completed_at) {
      const latestCanonical = focusSessionSync.getSnapshot();
      timerCanonicalRevisionRequiredRef.current = (
          completionFocusRevision !== null
          && (
            !latestCanonical
            || latestCanonical.revision < completionFocusRevision
          )
        )
        ? completionFocusRevision
        : null;
      // Completion and timer stop are one server transaction. Invalidate any
      // older timer reads before reflecting that canonical outcome locally.
      timerMutation.current += 1;
      timerActionPending.current = false;
      timerCommandGenerationRef.current += 1;
      timerCommandResolversRef.current.forEach((resolve) => resolve(false));
      timerCommandResolversRef.current.clear();
      timerCommandStateRef.current = createTimerCommandState(null);
      timerStartContextRef.current.clear();
      timerCommandDrainRef.current = null;
      timerCanonicalObservationRef.current = null;
      timerTaskBaselineRef.current = null;
      setTimerPending(false);
      timerUiRef.current = null;
      setTimer(null);
      timerObservationRef.current = { seconds: 0, at: performance.now() };
      setTimerObservation(timerObservationRef.current);
      try {
        await runForCurrentAccount(
          () => focusSessionSync.reconcile("completion"),
        );
      } catch (nextError) {
        if (nextError instanceof AccountStateChangedError) return;
        setError(
          t(
            "완료 상태는 저장됐지만 타이머 상태를 새로 불러오지 못했습니다. {message}",
            { message: errorMessage(nextError) },
          ),
        );
      }
    }

    const nextOccurrence = await hydrateNextOccurrence(
      updated,
      t("완료 상태는 저장됐지만 다음 반복 일정을 불러오지 못했습니다."),
    );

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
        t("완료 상태는 변경됐지만 기록을 새로 불러오지 못했습니다."),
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
          // A draft without a numeric version fails fast in the API client
          // instead of reaching the server as a confusing validation error.
          baseVersion,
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
    if (updated.roadmap_stage_id) {
      setRoadmapDataRevision((current) => current + 1);
    }
    await hydrateNextOccurrence(
      updated,
      t("변경은 저장됐지만 다음 반복 일정을 불러오지 못했습니다."),
    );
    if (draftOwnerRef.current !== mutationOwner) return updated;
    if (
      previous?.next_occurrence_id
      && previous.next_occurrence_id !== updated.next_occurrence_id
    ) {
      removeTaskEverywhere(previous.next_occurrence_id);
    }
    const previousDate = previous?.scheduled_date
      ?? dateTimeDateInTimeZone(previous?.due_at ?? null, user?.timezone ?? "UTC");
    const updatedDate = updated.scheduled_date
      ?? dateTimeDateInTimeZone(updated.due_at, user?.timezone ?? "UTC");
    invalidateReports(previousDate, updatedDate);
    if (previousDate || updatedDate) {
      revalidateVisibleReport(
        t("변경은 저장됐지만 기록을 새로 불러오지 못했습니다."),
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
            keyPrefix: `molip:${user.id}:task-draft:`,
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

  // The focus screen's "+10 min" saves through the same path as an edit, so
  // the lists, reports and an open draft all see the longer plan.
  const extendFocusBudget = async (
    task: Task,
    patch: TaskPatch,
  ): Promise<boolean> => {
    try {
      const updated = await saveTaskPatch(task.id, patch, {
        baseVersion: task.version,
        signal: new AbortController().signal,
      });
      taskDraftSync.mergeServerTask(updated);
      return true;
    } catch (nextError) {
      if (nextError instanceof ApiError && nextError.status === 409) {
        // Another device saved the task first. Showing its current plan lets
        // the next press extend what the server holds; the conflict message
        // saveTaskPatch reported stays in the error area.
        try {
          const latest = await runForCurrentAccount((ownerId) =>
            api.task(task.id, { expectedOwnerId: ownerId })
          );
          replaceTaskEverywhere(latest);
          taskDraftSync.mergeServerTask(latest);
        } catch {
          // The conflict message already asks to check the latest state.
        }
      }
      return false;
    }
  };

  const resetAccountState = useCallback((
    nextSession: "anonymous" | "checking",
  ) => {
    authEventGeneration.current += 1;
    accountStateGeneration.current += 1;
    busyOperationsRef.current!.clear();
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
    // The kept weekly summary lives outside the report cache and names the
    // account's tasks; the next sign-in reads the week through the shared
    // bundle again.
    keptWeeklySummaryRead.current = null;
    timerCommandResolversRef.current.forEach((resolve) => resolve(false));
    timerCommandResolversRef.current.clear();
    timerCommandGenerationRef.current += 1;
    timerCommandStateRef.current = createTimerCommandState(null);
    timerStartContextRef.current.clear();
    timerCommandDrainRef.current = null;
    timerCanonicalObservationRef.current = null;
    timerCanonicalRevisionRequiredRef.current = null;

    setUser(null);
    setProjects([]);
    const emptyTaskState = createTaskEntityState();
    taskEntityStateRef.current = emptyTaskState;
    setTaskEntityState(emptyTaskState);
    hadActiveTimer.current = false;
    timerTaskBaselineRef.current = null;
    timerUiRef.current = null;
    setTimer(null);
    setTimerEnded(false);
    timerObservationRef.current = { seconds: 0, at: performance.now() };
    setTimerObservation(timerObservationRef.current);
    setTimerPending(false);
    timerActionPending.current = false;
    pendingTaskIdsRef.current.clear();
    setPendingTaskIds(new Set());
    setFilters(initialFilters);
    setDayOffset(0);
    seededDayPlansRef.current = null;
    setReportPeriod("month");
    setReportAnchor("");
    setKeptWeeklySummary(null);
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
          ? t("로그인 세션이 만료되었습니다. 다시 로그인해 주세요.")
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
        t("로그인 정보를 불러오지 못했습니다. {message}", {
          message: errorMessage(nextError),
        }),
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

      // Start the dashboard read alongside /auth/me instead of after it. It is
      // only used when the confirmed profile time zone gives the same date.
      const guessedToday = todayInTimeZone(
        readLastKnownTimezone(ownerId) ?? browserTimeZone(),
      );
      const prefetchedBootstrap: PrefetchedBootstrap = {
        today: guessedToday,
        response: api.bootstrap(guessedToday, apiFilters(initialFilters), {
          expectedOwnerId: ownerId,
          reportConsentRequired: false,
        }),
      };
      prefetchedBootstrap.response.catch(() => {
        // Unused or superseded speculative reads must not surface.
      });
      // Warm the capability cache that the Today roadmap loader reads next.
      void api.cachedCapabilities().catch(() => {});

      try {
        let response: { user: User };
        try {
          response = await api.me({ expectedOwnerId: ownerId });
          if (!response.user.preferences_initialized) {
            response = await api.claimInitialPreferences(
              {
                timezone: browserTimeZone(),
                locale: localeRef.current,
              },
              { expectedOwnerId: ownerId },
            );
          }
          if (response.user.consent_required) {
            const consentLocale = api.pendingGoogleOAuthConsentLocale();
            if (consentLocale) {
              response = await api.acceptConsentFromSignIn(
                response,
                consentLocale,
                { expectedOwnerId: ownerId },
              );
              api.clearGoogleOAuthConsentIntent();
            }
          }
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
            t("로그인 세션과 사용자 정보가 일치하지 않습니다. 다시 로그인해 주세요."),
          );
          return;
        }

        setLocale(normalizeLocale(response.user.locale, locale));
        setUser(response.user);
        setFilters(initialFilters);
        setSessionError("");
        if (response.user.consent_required) {
          setSession("authenticated");
          return;
        }
        const timezone = response.user.timezone;
        rememberTimezone(ownerId, timezone);
        try {
          await loadDashboard(
            initialFilters,
            ownerId,
            timezone,
            prefetchedBootstrap,
          );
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
            t("로그인했지만 일부 데이터를 불러오지 못했습니다. {message}", {
              message: errorMessage(nextError),
            }),
            () => loadDashboard(initialFilters, ownerId, timezone),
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
        t("로그인 세션을 확인하지 못했습니다. {message}", {
          message: errorMessage(nextError),
        }),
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

  const signedInOwnerId = session === "authenticated"
    && user
    && !user.consent_required
    ? user.id
    : null;

  // Dark-launched features follow /health. The bootstrap already warmed the
  // capability cache, so this read normally shares that request.
  useEffect(() => {
    if (!signedInOwnerId) return;
    let active = true;
    api.cachedCapabilities().then(
      (capabilities) => {
        if (!active) return;
        const next = featureFlagsFromCapabilities(capabilities);
        setFeatureFlags((current) =>
          current
            && current.pushReminders === next.pushReminders
            && current.planGeneration === next.planGeneration
            ? current
            : next
        );
      },
      () => {
        // Unknown stays dark, and the start-up sync waits for a reading.
      },
    );
    return () => {
      active = false;
    };
  }, [signedInOwnerId]);

  // Once per owner and page load: send this device's subscription again, or
  // remove a worker the server no longer backs.
  useEffect(() => {
    if (!signedInOwnerId || !featureFlags) return;
    if (pushStartSyncedOwnerRef.current === signedInOwnerId) return;
    pushStartSyncedOwnerRef.current = signedInOwnerId;
    void syncPushOnStart(signedInOwnerId, featureFlags.pushReminders)
      .catch(() => {
        // The next start or the Settings switch tries again.
      });
  }, [featureFlags, signedInOwnerId]);

  // A reminder clicked while Molip is open: the worker focuses this window
  // and names the page instead of reloading it, which would drop unsaved
  // input. Only workspace views are routed; any other page stays as it is.
  const pushRemindersOn = featureFlags?.pushReminders === true;
  useEffect(() => {
    if (!signedInOwnerId || !pushRemindersOn) return;
    return listenForReminderNavigation((path) => {
      const route = appRouteForPath(path);
      if (route) applyAppRouteRef.current(route);
    });
  }, [pushRemindersOn, signedInOwnerId]);

  // Nobody is signed in, after a sign-out elsewhere, an expired session or a
  // deleted account: no reminder of the last account may keep arriving here.
  // Local only; without a worker this reads the registrations and stops.
  useEffect(() => {
    if (session !== "anonymous") return;
    pushStartSyncedOwnerRef.current = null;
    void clearPushOnThisDevice().catch(() => {});
  }, [session]);

  const featureFlagValue = featureFlags ?? DARK_FEATURE_FLAGS;

  // A legal version published while the app is open makes every data route
  // answer 403 consent_required. Route the signed-in owner to the consent gate
  // instead of leaving them on a workspace that can only show errors.
  useEffect(() => onConsentRequired((ownerId) => {
    setUser((current) => {
      if (!current || current.id !== ownerId || current.consent_required) {
        return current;
      }
      const gated = { ...current, consent_required: true };
      consentGatedByRequest.add(gated);
      return gated;
    });
  }), []);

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

  const deleteTasks = async (tasksToDelete: Task[]): Promise<void> => {
    const operationGeneration = accountStateGeneration.current;
    if (tasksToDelete.length === 0) return;
    if (
      timer
      && tasksToDelete.some((task) => task.id === timer.task_id)
    ) {
      setError(t("집중 중인 할 일은 타이머를 종료한 뒤 삭제해 주세요."));
      return;
    }
    const label = tasksToDelete.length === 1
      ? t("“{title}” 할 일을", { title: tasksToDelete[0].title })
      : t("선택한 할 일 {count}개를", { count: tasksToDelete.length });
    if (!window.confirm(t("{label} 삭제할까요?", { label }))) return;

    const results = await mapWithConcurrency(
      tasksToDelete,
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
    const deletedResultCount = results.filter((result) => result.deleted).length;
    const deletedIds = new Set(
      results
        .filter((result) => result.deleted)
        .flatMap((result) => [
          result.task.id,
          ...(result.task.next_occurrence_id
            ? [result.task.next_occurrence_id]
            : []),
        ]),
    );
    results.forEach(({ task, canonical, deleted }) => {
      if (deleted) {
        taskDraftSync.removeDraft(task.id);
        removeTaskEverywhere(task.id);
        if (task.next_occurrence_id) {
          taskDraftSync.removeDraft(task.next_occurrence_id);
          removeTaskEverywhere(task.next_occurrence_id);
        }
        return;
      }
      taskDraftSync.mergeServerTask(canonical ?? task);
    });

    if (deletedIds.size > 0) {
      if (results.some((result) =>
        result.deleted && Boolean(result.task.roadmap_stage_id)
      )) {
        setRoadmapDataRevision((current) => current + 1);
      }
      setCompactEditingTaskId((current) =>
        current && deletedIds.has(current) ? null : current
      );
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
        t("할 일은 삭제됐지만 기록을 새로 불러오지 못했습니다."),
      );
    }
    const failedCount = results.length - deletedResultCount;
    const recoveryFailedCount = results.filter(
      (result) => result.recoveryFailed,
    ).length;
    if (failedCount > 0) {
      const message = [
        deletedResultCount > 0
          ? t("{count}개를 삭제했습니다.", { count: deletedResultCount })
          : "",
        t("{count}개는 삭제되지 않아 선택 상태로 남겼습니다.", {
          count: failedCount,
        }),
        recoveryFailedCount > 0
          ? t("{count}개의 최신 상태는 다시 불러오지 못했습니다.", {
            count: recoveryFailedCount,
          })
          : "",
      ].filter(Boolean).join(" ");
      setError(message);
      announceStatus(message);
    } else {
      setError("");
      announceStatus(t("{count}개 할 일을 삭제했습니다.", {
        count: deletedResultCount,
      }));
      window.requestAnimationFrame(() => {
        const nextTask = document.querySelector<HTMLElement>(
          ".quiet-task-row .task-row-main",
        );
        (nextTask ?? document.getElementById("main-content"))?.focus();
      });
    }
  };

  const deleteSelectedTasks = () => deleteTasks(selectedTasks);
  const deleteSingleTask = (task: Task) => deleteTasks([task]);

  // Moving to today rewrites the plan date, one PATCH per task through the
  // usual mutation path, so a stale or refused task fails alone and keeps its
  // own plan. Times, durations and deadlines are left to the server, which
  // keeps them, except a clock window that has already ended today: it is sent
  // without its start (and its reminder), so it does not arrive as overdue.
  // Repeating occurrences, finished work and tasks today's list already shows
  // are not sent (src/replan.ts).
  const moveTasksToToday = async (
    candidates: readonly Task[],
    origin: "selection" | "notice",
  ): Promise<void> => {
    if (movingToTodayRef.current) return;
    const operationGeneration = accountStateGeneration.current;
    const timeZone = user?.timezone ?? "UTC";
    const today = dayDates[0];
    // One instant for the batch, so every window is judged at the same time.
    const nowMs = Date.now();
    const statuses = candidates.map((task) => ({
      task,
      status: moveToTodayStatus(task, today, timeZone),
    }));
    const tasksToMove = statuses
      .filter((entry) => entry.status === "eligible")
      .map((entry) => entry.task);
    const recurringCount = statuses.filter(
      (entry) => entry.status === "recurring",
    ).length;
    if (tasksToMove.length === 0) return;

    movingToTodayRef.current = true;
    setMovingToToday(true);
    setError("");
    clearRetry();
    // Counted on success only: a refused move keeps its time on the server.
    let timeClearedCount = 0;
    let results: Array<{
      task: Task;
      latest: Task | null;
      moved: boolean;
      removed: boolean;
    }>;
    try {
      results = await mapWithConcurrency(
        tasksToMove,
        BULK_TASK_MUTATION_CONCURRENCY,
        async (task) => {
          const patch = moveToTodayPatch(task, today, timeZone, nowMs);
          try {
            const updated = await executeTaskMutation(
              task.id,
              (ownerId) => api.updateTask(
                task.id,
                patch,
                { baseVersion: task.version, expectedOwnerId: ownerId },
              ),
            );
            if (patch.start_time === null) timeClearedCount += 1;
            return { task, latest: updated, moved: true, removed: false };
          } catch {
            // A refused move (another device saved first, or a roadmap stage
            // that does not cover today) leaves the task where the server
            // has it, so show that state instead of the one this page read.
            try {
              const latest = await runForCurrentAccount((ownerId) =>
                api.task(task.id, { expectedOwnerId: ownerId })
              );
              return { task, latest, moved: false, removed: false };
            } catch (readError) {
              return {
                task,
                latest: null,
                moved: false,
                removed: readError instanceof ApiError
                  && readError.status === 404,
              };
            }
          }
        },
      );
    } finally {
      movingToTodayRef.current = false;
      setMovingToToday(false);
    }
    if (operationGeneration !== accountStateGeneration.current) return;

    results.forEach(({ task, latest, removed }) => {
      if (removed) {
        taskDraftSync.removeDraft(task.id);
        removeTaskEverywhere(task.id);
        return;
      }
      if (!latest) return;
      replaceTaskEverywhere(latest);
      taskDraftSync.mergeServerTask(latest);
    });
    const movedTasks = results
      .filter((result) => result.moved)
      .map((result) => result.task);
    const movedIds = new Set(movedTasks.map((task) => task.id));
    if (movedIds.size > 0) {
      setTaskSelection((current) => {
        const nextIds = new Set(
          [...current.ids].filter((taskId) => !movedIds.has(taskId)),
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
      if (movedTasks.some((task) => Boolean(task.roadmap_stage_id))) {
        setRoadmapDataRevision((current) => current + 1);
      }
      invalidateReports(
        ...movedTasks.map((task) =>
          task.scheduled_date ?? dateTimeDateInTimeZone(task.due_at, timeZone)
        ),
        today,
      );
    }

    const failedCount = results.length - movedIds.size;
    const removedCount = results.filter((result) => result.removed).length;
    const recoveryFailedCount = results.filter(
      (result) => !result.moved && !result.removed && !result.latest,
    ).length;
    const message = [
      movedIds.size > 0
        ? t("{count}개를 오늘로 옮겼습니다.", { count: movedIds.size })
        : "",
      timeClearedCount > 0
        ? t("그중 {count}개는 시간이 이미 지나 날짜만 남겼습니다.", {
          count: timeClearedCount,
        })
        : "",
      failedCount === 0
        ? ""
        // A task deleted elsewhere drops out of the selection, so the
        // sentence that says the failures stay selected would be wrong.
        : origin === "selection" && removedCount === 0
          ? t("{count}개는 옮기지 못해 선택 상태로 남겼습니다.", {
            count: failedCount,
          })
          : t("{count}개는 옮기지 못했습니다.", { count: failedCount }),
      recoveryFailedCount > 0
        ? t("{count}개의 최신 상태는 다시 불러오지 못했습니다.", {
          count: recoveryFailedCount,
        })
        : "",
      recurringCount > 0
        ? t("반복 일정 {count}개는 옮기지 않았습니다.", {
          count: recurringCount,
        })
        : "",
    ].filter(Boolean).join(" ");
    if (failedCount > 0) setError(message);
    announceStatus(message);
    // The pressed control may be gone now (the notice closes once nothing is
    // left to move), so keep keyboard focus inside the workspace.
    window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected) return;
      const nextTask = document.querySelector<HTMLElement>(
        ".quiet-task-row .task-row-main",
      );
      (nextTask ?? document.getElementById("main-content"))?.focus();
    });
  };
  const moveSelectedTasksToToday = () =>
    moveTasksToToday(selectedTasks, "selection");

  async function executeTimerCommand(
    command: TimerCommand,
  ): Promise<boolean> {
    const action = command.action;
    const mutationOwner = focusOwnerRef.current;
    if (!mutationOwner) return false;
    const accountGeneration = accountStateGeneration.current;
    const accountIsCurrent = () =>
      focusOwnerRef.current === mutationOwner
      && accountStateGeneration.current === accountGeneration;
    if (!accountIsCurrent()) return false;

    const mutationNumber = ++timerMutation.current;
    const canonicalSnapshot = timerCommandStateRef.current.canonical
      ?? focusSessionSync.getSnapshot();
    const previousTimer = canonicalSnapshot?.timer ?? null;
    const previousElapsedSeconds = canonicalSnapshot
      ? snapshotElapsedSeconds(canonicalSnapshot)
      : 0;
    const previousTimerBaseline = timerTaskBaselineRef.current;
    const elapsedAtIntent = command.elapsedSeconds;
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
          previousTrackedSeconds - previousElapsedSeconds,
        );
    const trackedSecondsAtIntent = previousTimer
      ? durationElapsedSeconds(
          previousTrackedSeconds,
          matchingBaseline,
          elapsedAtIntent,
        )
      : null;
    const idempotencyKey = command.idempotencyKey;
    const baseRevision = command.baseRevision;
    let mutationApplied = false;
    let serverStateConfirmed = false;
    let unknownOutcome = false;
    let forceReconciliation = false;

    timerActionPending.current = true;
    const mutationLease = focusSessionSync.beginMutation();
    setError("");
    clearRetry();

    try {
      let commandResponse: TimerSnapshot;
      const commandOptions = {
        idempotencyKey,
        expectedTimerId: command.expectedTimerId,
        baseRevision,
        effectiveAt: command.effectiveAt,
        effectiveElapsedSeconds: command.elapsedSeconds,
        expectedOwnerId: mutationOwner,
      };
      if (action !== "start" && commandOptions.expectedTimerId === null) {
        throw new Error(t("변경할 활성 타이머가 없습니다."));
      }
      try {
        commandResponse = await api.timerAction(
          action,
          command.taskId,
          commandOptions,
        );
      } catch (initialError) {
        if (!isUnknownTimerMutationError(initialError)) throw initialError;
        unknownOutcome = true;
        commandResponse = await api.timerAction(
          action,
          command.taskId,
          commandOptions,
        );
      }
      if (mutationNumber !== timerMutation.current) return false;
      if (!timerMutationApplied(
        commandResponse,
        action,
        command.taskId ?? previousTimer?.task_id,
        baseRevision,
      )) {
        throw new Error(t("서버가 요청한 타이머 상태를 확인하지 못했습니다."));
      }
      focusSessionSync.applyCanonical(commandResponse);
      timerCommandStateRef.current = confirmTimerCommand(
        timerCommandStateRef.current,
        command.sequence,
        commandResponse,
      );
      mutationApplied =
        timerCommandStateRef.current.acknowledgedSequence >= command.sequence;
      if (!mutationApplied) {
        throw new Error(t("서버 응답을 로컬 타이머 명령과 연결하지 못했습니다."));
      }
      serverStateConfirmed = true;

      if (unknownOutcome) {
        // The stable key proves this command committed. A fresh read is only
        // used to catch up with any later command without changing ownership of
        // this acknowledgement.
        try {
          const current = await api.timer({ expectedOwnerId: mutationOwner });
          if (mutationNumber !== timerMutation.current) return false;
          focusSessionSync.applyCanonical(current);
        } catch (refreshError) {
          forceReconciliation = true;
          reportClientError(refreshError, {
            source: "focus-mutation-post-replay-refresh",
            extra: { action },
          });
        }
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
        }
        try {
          const response = await api.timer({
            expectedOwnerId: mutationOwner,
          });
          if (mutationNumber !== timerMutation.current) return false;
          focusSessionSync.applyCanonical(response);
          serverStateConfirmed = true;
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
      }
      if (!mutationApplied) setError(errorMessage(nextError));
    } finally {
      try {
        await mutationLease.finish({
          reconcile: forceReconciliation,
          reason: forceReconciliation ? "conflict" : "mutation",
        });
      } catch (nextError) {
        reportClientError(nextError, {
          source: "focus-mutation-final-reconciliation",
          extra: { action },
        });
      }
      if (mutationNumber === timerMutation.current) {
        timerActionPending.current = false;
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
        setError(t(
          "타이머 상태는 변경됐지만 누적 시간을 새로 불러오지 못했습니다. {message}",
          { message: errorMessage(nextError) },
        ));
      });
    }
    return mutationApplied;
  }

  function effectiveServerTimeAt(observedAt: number): string | null {
    const commandState = timerCommandStateRef.current;
    const latestPending =
      commandState.queued[commandState.queued.length - 1]
      ?? commandState.inFlight;
    const pendingTimestamp = latestPending?.effectiveAt
      ? Date.parse(latestPending.effectiveAt)
      : Number.NaN;
    const canonicalObservation = timerCanonicalObservationRef.current;
    const baseTimestamp = Number.isFinite(pendingTimestamp)
      ? pendingTimestamp
      : Date.parse(canonicalObservation?.serverNow ?? "");
    const baseObservedAt = Number.isFinite(pendingTimestamp)
      ? latestPending?.observedAt
      : canonicalObservation?.observedAt;
    if (
      !Number.isFinite(baseTimestamp)
      || !Number.isFinite(baseObservedAt)
    ) {
      return null;
    }
    const effectiveTimestamp =
      baseTimestamp + Math.max(0, observedAt - Number(baseObservedAt));
    try {
      return new Date(effectiveTimestamp).toISOString();
    } catch {
      return null;
    }
  }

  function renderTimerCommandState() {
    const commandState = timerCommandStateRef.current;
    const projection =
      visibleTimerProjectionForCommandState(commandState);
    const pending = hasPendingTimerCommands(commandState);

    timerUiRef.current = projection.timer;
    setTimer(projection.timer);
    setTimerPending(pending);
    if (projection.timer) {
      setTimerEnded(false);
    } else if (
      pending
      && commandState.latestDesiredIntent?.action === "stop"
    ) {
      setTimerEnded(true);
    }

    if (projection.observedAt !== null) {
      timerObservationRef.current = {
        seconds: projection.elapsedSeconds,
        at: projection.observedAt,
      };
    } else {
      timerObservationRef.current = {
        seconds: commandState.canonical
          ? snapshotElapsedSeconds(commandState.canonical)
          : 0,
        at: performance.now(),
      };
    }
    setTimerObservation(timerObservationRef.current);
  }

  function resolveTimerCommand(sequence: number, applied: boolean) {
    const resolve = timerCommandResolversRef.current.get(sequence);
    if (!resolve) return;
    timerCommandResolversRef.current.delete(sequence);
    resolve(applied);
  }

  function settleAcknowledgedTimerCommands() {
    const acknowledgedSequence =
      timerCommandStateRef.current.acknowledgedSequence;
    for (const sequence of timerCommandResolversRef.current.keys()) {
      if (sequence > acknowledgedSequence) continue;
      timerStartContextRef.current.delete(sequence);
      resolveTimerCommand(sequence, true);
    }
  }

  function rollbackTimerStart(sequence: number) {
    const context = timerStartContextRef.current.get(sequence);
    if (!context) return;
    timerStartContextRef.current.delete(sequence);
    timerTaskBaselineRef.current = context.baseline;
    setTimerEnded(false);
    setActiveView((current) =>
      current === "focus" ? context.view : current
    );
    setTaskSelection((current) =>
      current.primaryId === context.taskId ? context.selection : current
    );
  }

  function failTimerCommandBurst(message?: string) {
    const pendingSequences = [
      ...timerCommandResolversRef.current.keys(),
    ];
    const canonical = focusSessionSync.getSnapshot()
      ?? timerCommandStateRef.current.canonical;
    timerCommandStateRef.current = createTimerCommandState(canonical);
    timerActionPending.current = false;
    renderTimerCommandState();
    for (const sequence of pendingSequences) {
      rollbackTimerStart(sequence);
      resolveTimerCommand(sequence, false);
    }
    timerStartContextRef.current.clear();
    if (message) setError(message);
  }

  async function drainTimerCommandQueue(
    ownerId: string,
    accountGeneration: number,
    commandGeneration: number,
  ) {
    const drainIsCurrent = () =>
      focusOwnerRef.current === ownerId
      && accountStateGeneration.current === accountGeneration
      && timerCommandGenerationRef.current === commandGeneration;

    while (drainIsCurrent()) {
      const requiredCanonicalRevision =
        timerCanonicalRevisionRequiredRef.current;
      if (requiredCanonicalRevision !== null) {
        try {
          await focusSessionSync.reconcile("completion");
        } catch (nextError) {
          if (drainIsCurrent()) {
            failTimerCommandBurst(errorMessage(nextError));
          }
          return;
        }
        if (!drainIsCurrent()) return;
        const completionCanonical = focusSessionSync.getSnapshot();
        if (
          !completionCanonical
          || completionCanonical.revision < requiredCanonicalRevision
        ) {
          failTimerCommandBurst(
            t("완료된 타이머 상태를 확인한 뒤 다시 시도해 주세요."),
          );
          return;
        }
        timerCanonicalRevisionRequiredRef.current = null;
        timerCommandStateRef.current = observeTimerCanonicalSnapshot(
          timerCommandStateRef.current,
          completionCanonical,
        );
        renderTimerCommandState();
      }

      if (!timerCommandStateRef.current.canonical) {
        let canonical = focusSessionSync.getSnapshot();
        if (!canonical) {
          try {
            await focusSessionSync.reconcile("initial");
          } catch (nextError) {
            if (drainIsCurrent()) {
              failTimerCommandBurst(errorMessage(nextError));
            }
            return;
          }
          if (!drainIsCurrent()) return;
          canonical = focusSessionSync.getSnapshot();
        }
        if (!canonical) {
          failTimerCommandBurst(
            t("타이머의 최신 상태를 확인한 뒤 다시 시도해 주세요."),
          );
          return;
        }
        timerCommandStateRef.current = observeTimerCanonicalSnapshot(
          timerCommandStateRef.current,
          canonical,
        );
        renderTimerCommandState();
      }

      const canonicalObservation = timerCanonicalObservationRef.current;
      if (canonicalObservation) {
        timerCommandStateRef.current = resolveTimerIntentEffectiveTimes(
          timerCommandStateRef.current,
          canonicalObservation.serverNow,
          canonicalObservation.observedAt,
        );
      }
      const dispatch = dequeueTimerCommand(timerCommandStateRef.current);
      timerCommandStateRef.current = dispatch.state;
      settleAcknowledgedTimerCommands();
      renderTimerCommandState();

      if (!dispatch.command) {
        if (timerCommandStateRef.current.queued.length > 0) {
          failTimerCommandBurst(
            t("다른 기기에서 타이머 상태가 변경되어 최신 상태로 맞췄습니다."),
          );
        }
        return;
      }

      try {
        await executeTimerCommand(dispatch.command);
      } catch (nextError) {
        if (drainIsCurrent()) {
          reportClientError(nextError, {
            source: "focus-command-drain",
            extra: { action: dispatch.command.action },
          });
          failTimerCommandBurst(errorMessage(nextError));
        }
        return;
      }
      if (!drainIsCurrent()) return;

      settleAcknowledgedTimerCommands();
      if (
        timerCommandStateRef.current.acknowledgedSequence
        < dispatch.command.sequence
      ) {
        failTimerCommandBurst();
        return;
      }
      renderTimerCommandState();
    }
  }

  function ensureTimerCommandDrain() {
    if (timerCommandDrainRef.current) return;
    const ownerId = focusOwnerRef.current;
    if (!ownerId) {
      failTimerCommandBurst();
      return;
    }
    const accountGeneration = accountStateGeneration.current;
    const commandGeneration = timerCommandGenerationRef.current;
    const drain = drainTimerCommandQueue(
      ownerId,
      accountGeneration,
      commandGeneration,
    );
    timerCommandDrainRef.current = drain;
    void drain.then(
      () => {
        if (timerCommandDrainRef.current !== drain) return;
        timerCommandDrainRef.current = null;
        if (
          focusOwnerRef.current === ownerId
          && accountStateGeneration.current === accountGeneration
          && timerCommandGenerationRef.current === commandGeneration
          && hasPendingTimerCommands(timerCommandStateRef.current)
        ) {
          ensureTimerCommandDrain();
        }
      },
      (nextError) => {
        if (timerCommandDrainRef.current !== drain) return;
        timerCommandDrainRef.current = null;
        reportClientError(nextError, {
          source: "focus-command-drain-finalizer",
        });
        if (
          focusOwnerRef.current === ownerId
          && accountStateGeneration.current === accountGeneration
          && timerCommandGenerationRef.current === commandGeneration
        ) {
          failTimerCommandBurst(errorMessage(nextError));
        }
      },
    );
  }

  async function runTimerMutation(
    action: TimerMutationAction,
    task?: Task,
  ): Promise<boolean> {
    const mutationOwner = focusOwnerRef.current;
    if (!mutationOwner) return false;

    const visibleTimer = timerUiRef.current;
    const actionIsValid =
      action === "start"
        ? Boolean(task) && visibleTimer === null
        : action === "pause"
          ? visibleTimer?.status === "running"
          : action === "resume"
            ? visibleTimer?.status === "paused"
            : visibleTimer !== null;
    if (!actionIsValid) return false;

    const observedAt = performance.now();
    const elapsedAtIntent = action === "start"
      ? 0
      : elapsedFromServerObservation(
          visibleTimer,
          timerObservationRef.current.seconds,
          timerObservationRef.current.at,
          observedAt,
        );
    const nextCommandState = queueTimerIntent(
      timerCommandStateRef.current,
      {
        action,
        taskId: task?.id,
        elapsedSeconds: elapsedAtIntent,
        effectiveAt: effectiveServerTimeAt(observedAt),
        observedAt,
        idempotencyKey: newIdempotencyKey(),
      },
    );
    const sequence = nextCommandState.latestDesiredSequence;

    if (action === "start" && task) {
      timerStartContextRef.current.set(sequence, {
        taskId: task.id,
        view: activeView,
        selection: {
          ids: new Set(taskSelection.ids),
          primaryId: taskSelection.primaryId,
        },
        baseline: timerTaskBaselineRef.current,
      });
      timerTaskBaselineRef.current = {
        timerId: "pending",
        taskId: task.id,
        priorTrackedSeconds: task.tracked_seconds,
      };
      rememberTasks([task]);
    }

    timerCommandStateRef.current = nextCommandState;
    setError("");
    clearRetry();
    setTimerEnded(action === "stop");
    renderTimerCommandState();

    if (action === "start" && task) {
      openFocusView(task);
    }

    const result = new Promise<boolean>((resolve) => {
      timerCommandResolversRef.current.set(sequence, resolve);
    });
    ensureTimerCommandDrain();
    return result;
  }

  const startTimer = async (task: Task) => {
    const countdown = taskCountdownState(task, {
      elapsedSeconds: task.tracked_seconds,
      timeZone: user?.timezone ?? "UTC",
    });
    if (countdown.reason) {
      setError(countdownBlockMessage(countdown.reason));
      return;
    }
    await runTimerMutation("start", task);
  };
  const editableTaskId = editableTask?.id ?? null;
  // Every keystroke changes the draft object, but App only needs this boolean.
  // Subscribing to the derived value keeps the workspace from re-rendering
  // while a person types in the quick edit panel.
  const selectedDraftBlocked = useTaskDraftSelector(taskDraftSync, () => {
    if (!editableTaskId) return false;
    const selectedDraft = taskDraftSync.getDraft(editableTaskId);
    return Boolean(
      selectedDraft
      && (
        selectedDraft.status === "saving"
        || selectedDraft.status === "conflict"
        || selectedDraft.dirtyFields.size > 0
        || !selectedDraft.values.title.trim()
        || !validateTaskScheduleInput(selectedDraft.values).valid
      ),
    );
  });
  const selectedTaskSavePending = Boolean(
    editableTask
    && (
      pendingTaskIds.has(editableTask.id)
      || taskDraftSync.hasPendingSave(editableTask.id)
    ),
  );
  const selectedDraftStartBlocked = selectedTaskSavePending
    || selectedDraftBlocked;

  async function startTaskFromSavedState(task: Task) {
    if (
      pendingTaskIdsRef.current.has(task.id)
      || taskDraftSync.hasPendingSave(task.id)
    ) {
      setError(t("변경 저장이 끝난 뒤 집중을 시작해 주세요."));
      return;
    }
    const draft = taskDraftSync.getDraft(task.id);
    if (!draft) {
      await startTimer(task);
      return;
    }
    if (draft.status === "conflict") {
      setError(t("서버 변경과 충돌을 해결한 뒤 집중을 시작해 주세요."));
      return;
    }
    if (draft.dirtyFields.size > 0) {
      setError(t("빠른 편집의 변경 저장 버튼을 누른 뒤 집중을 시작해 주세요."));
      return;
    }
    if (
      !draft.values.title.trim()
      || !validateTaskScheduleInput(draft.values).valid
    ) {
      setError(t("할 일의 제목과 일정 입력을 확인한 뒤 집중을 시작해 주세요."));
      return;
    }
    await startTimer(draft.persisted);
  }

  const timerAction = async (action: "pause" | "resume" | "stop") => {
    await runTimerMutation(action);
  };
  const autoStopTimer = () => runTimerMutation("stop");

  function openTaskComposer() {
    setRoadmapComposerContext(null);
    setComposerOpenedAtMs(Date.now());
    setComposerOpen(true);
  }

  function openRoadmapTaskComposer(stage: RoadmapStage) {
    setRoadmapComposerContext({ projectId: stage.project_id, stage });
    setComposerOpenedAtMs(Date.now());
    setComposerOpen(true);
  }

  function openCompactTaskEditor(task: Task) {
    selectOnlyTask(task.id);
    setCompactEditingTaskId(task.id);
  }

  function openRoadmapTaskEditor(task: Task, stage: RoadmapStage) {
    rememberTasks([task]);
    setRoadmapEditStage(stage);
    selectOnlyTask(task.id);
    setCompactEditingTaskId(compactLayout ? task.id : null);
  }

  function openFocusView(task?: Task) {
    setCompactEditingTaskId(null);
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
    void performRead(loadFocusTasks);
  }

  async function openOrStartFocusForTask(task: Task) {
    if (timer?.task_id === task.id) {
      openFocusView(task);
      return;
    }
    // A phone row starts focus in one tap, as on a wide screen, and the start
    // opens the focus screen. Only a plan that cannot start opens it without
    // starting: a phone row has no room for the reason, and that screen
    // prints it next to the fix.
    if (
      compactLayout
      && taskCountdownState(task, {
        elapsedSeconds: task.tracked_seconds,
        timeZone: user?.timezone ?? "UTC",
      }).reason
    ) {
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
    } else if (nextView === "roadmap" && !roadmapProjectId && projects[0]) {
      setRoadmapProjectId(projects[0].id);
    }
  }

  function openProject(projectId: string) {
    clearTaskSelection();
    setRoadmapProjectId(projectId);
    lastWorkspaceView.current = "roadmap";
    setActiveView("roadmap");
  }

  // Assigned every render so history navigation always runs the current
  // closures rather than the ones captured when the listener was bound.
  applyAppRouteRef.current = (route: AppRoute) => {
    if (route.view === "roadmap" && route.projectId) {
      openProject(route.projectId);
      return;
    }
    navigateTo(route.view);
  };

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
    if (!sessionError && anonymousSurface === "intro") {
      return (
        <IntroScreen
          onContinue={() => navigateAnonymousSurface("login")}
        />
      );
    }
    return (
      <AuthScreen
        initialError={sessionError}
        authStorageUpgradeNotice={hasLegacyAuthRetirementNotice()}
        onBack={() => {
          setSessionError("");
          navigateAnonymousSurface("intro", "replace");
        }}
        onGoogleCredential={authenticateGoogle}
        onGoogle={async () => {
          await api.loginWithGoogle(locale);
        }}
      />
    );
  }

  if (!user) {
    return <AppLoading />;
  }

  if (user.consent_required) {
    return (
      <ConsentScreen
        email={user.email}
        requiredVersion={
          consentGatedByRequest.has(user)
            ? undefined
            : user.required_consent_version
        }
        readRequiredVersion={async () => {
          const response = await runForCurrentAccount((ownerId) =>
            api.me({ expectedOwnerId: ownerId })
          );
          return response.user.required_consent_version;
        }}
        onAccept={async () => {
          const response = await runForCurrentAccount((ownerId) =>
            api.acceptCurrentConsent(locale, { expectedOwnerId: ownerId })
          );
          await loadDashboard(
            initialFilters,
            response.user.id,
            response.user.timezone,
          );
          setLocale(normalizeLocale(response.user.locale, locale));
          setUser(response.user);
          setFilters(initialFilters);
          // Errors raised by requests refused before consent no longer apply.
          setError("");
          clearRetry();
        }}
        onDeleteAccount={deleteAccountWithoutConsent}
        onLogout={logout}
      />
    );
  }

  if (activeView === "focus") {
    const focusTasks = (
      hasFocusTaskQuery
        ? focusQueryTasks
        : Object.values(knownTasks)
    ).filter((task) =>
      isFocusTaskCandidate(task, user.timezone)
    );
    const focusSelectedTask = editableTask
      && focusTasks.some((task) => task.id === editableTask.id)
      ? editableTask
      : null;
    const focusDockTask = focusSelectedTask ?? focusTasks[0] ?? null;
    return (
      <FeatureFlagsContext value={featureFlagValue}>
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
          viewTitle={viewTitle}
          onElapsed={autoStopTimer}
        />
        <a className="skip-link" href="#main-content">
          {t("본문으로 건너뛰기")}
        </a>
        <AppSidebar
          activeView={activeView}
          dayName={selectedDayName}
          tasks={plannerPlans[selectedDayDate] ?? []}
          projects={projects}
          contextHidden={!mobileChromeClosing}
          onNavigate={navigateTo}
          onProject={openProject}
        />
        <FocusView
          tasks={focusTasks}
          projects={projects}
          timer={timer}
          activeTask={activeTask}
          selectedTask={focusSelectedTask}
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
          onExtendBudget={extendFocusBudget}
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
      </FeatureFlagsContext>
    );
  }

  const mobileControlsActive =
    compactLayout
    && !mobileChromeDismissed
    && Boolean(timer);

  return (
    <FeatureFlagsContext value={featureFlagValue}>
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
        viewTitle={viewTitle}
        onElapsed={autoStopTimer}
      />
      <a className="skip-link" href="#main-content">
        {t("본문으로 건너뛰기")}
      </a>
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
      />
      <div className="workspace">
        <PageHeader
          view={activeView}
          date={selectedDayLabel}
          dayName={selectedDayName}
          user={user}
          onAdd={openTaskComposer}
          onAddProject={() => setProjectComposerOpen(true)}
        />
        {busy || timerPending || pendingTaskIds.size > 0 ? (
          <div className="workspace-progress" role="status">
            <span aria-hidden="true" />
            <span className="visually-hidden">{t("처리 중")}</span>
          </div>
        ) : null}
        <main
          className={`workspace-main view-${activeView}`}
          id="main-content"
          tabIndex={-1}
          aria-busy={busy || timerPending || pendingTaskIds.size > 0}
        >
          <LegalRevisionBanner />
          <GlobalErrorNotice
            message={error}
            retryAvailable={retryAvailable}
            retrying={retrying}
            onRetry={() => void retryLastRead()}
          />
          {activeView === "today" ? (
            <div className="task-workspace">
              <div className="today-plan-stack">
                <DayPlanner
                  dayOffset={dayOffset}
                  dates={dayDates}
                  plans={plannerPlans}
                  notice={
                    dayOffset === 0
                    && yesterdayCandidates.length > 0
                    && dismissedYesterdayNotice !== yesterdayNoticeKey ? (
                      <YesterdayMoveNotice
                        count={yesterdayCandidates.length}
                        busy={
                          busy
                          || timerPending
                          || movingToToday
                          || yesterdayCandidates.some((task) =>
                            pendingTaskIds.has(task.id)
                          )
                        }
                        onMove={() =>
                          moveTasksToToday(yesterdayCandidates, "notice")
                        }
                        onDismiss={() =>
                          setDismissedYesterdayNotice(yesterdayNoticeKey)
                        }
                      />
                    ) : null
                  }
                  hasRoadmapContent={Boolean(
                    todayRoadmapData.loading
                    || todayRoadmapData.warning
                    || todayRoadmapData.activeProjects.length
                  )}
                  roadmapContent={(
                    <TodayRoadmapFocus
                      data={todayRoadmapData}
                      listedTasks={selectedDayTasks}
                      taskOverrides={knownTasks}
                      busy={busy || timerPending}
                      pendingTaskIds={pendingTaskIds}
                      onEditTask={openRoadmapTaskEditor}
                      onCompleteTask={completeTask}
                      onOpenRoadmap={(projectId) => {
                        clearTaskSelection();
                        setRoadmapProjectId(projectId);
                        setActiveView("roadmap");
                      }}
                    />
                  )}
                  taskListProps={{
                    emptyContent: firstRunGuideShown ? (
                      <FirstRunGuide
                        onAddTask={openTaskComposer}
                        onOpenActivity={() => navigateTo("calendar")}
                      />
                    ) : undefined,
                    projects,
                    timezone: user.timezone,
                    compact: compactLayout,
                    currentTimer: timer,
                    selectedTaskIds,
                    busy: busy || timerPending,
                    selectionBusy: movingToToday,
                    pendingTaskIds,
                    onSelect: toggleTaskSelection,
                    onEdit: openCompactTaskEditor,
                    onDelete: deleteSingleTask,
                    onDeleteSelected: deleteSelectedTasks,
                    selectedMoveCount,
                    onMoveSelectedToToday: moveSelectedTasksToToday,
                    onComplete: completeTask,
                    onStart: openOrStartFocusForTask,
                  }}
                  onDayChange={(offset) => {
                    setDayOffset(offset);
                    setTasks(plannerPlans[dayDates[offset]] ?? []);
                    clearTaskSelection();
                  }}
                />
                {/* Hidden until the week has loaded, after a failed read and
                    for an empty week, which has nothing to sum up. */}
                {weeklySummaryWanted
                && weeklySummaryReport
                && (
                  weeklySummaryReport.total_seconds > 0
                  || weeklySummaryReport.completed_tasks > 0
                ) ? (
                  <WeeklySummary
                    report={weeklySummaryReport}
                    onOpenActivity={() => {
                      setReportPeriod("week");
                      setReportAnchor(weeklySummaryAnchor);
                      navigateTo("calendar");
                    }}
                  />
                ) : null}
              </div>
              {!compactLayout || compactEditingTask ? (
                <QuickEditPanel
                  task={compactLayout ? compactEditingTask : editableTask}
                  selectedCount={
                    compactLayout
                      ? compactEditingTask ? 1 : 0
                      : selectedTaskIds.size
                  }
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
                  movingToToday={movingToToday}
                  onClose={clearTaskSelection}
                  onDeleteSelected={
                    compactLayout && compactEditingTask
                      ? () => deleteSingleTask(compactEditingTask)
                      : deleteSelectedTasks
                  }
                  moveToTodayCount={selectedMoveCount}
                  onMoveSelectedToToday={moveSelectedTasksToToday}
                  draftSync={taskDraftSync}
                  defaultScheduleDate={selectedDayDate}
                  scheduleDateMin={quickEditRoadmapStage?.start_date ?? undefined}
                  scheduleDateMax={quickEditRoadmapStage?.target_date ?? undefined}
                  timeZone={user.timezone}
                  compact={compactLayout}
                  compactOpen={
                    compactLayout && Boolean(compactEditingTask)
                  }
                />
              ) : null}
            </div>
          ) : null}

          {activeView === "inbox" ? (
            <div className="inbox-view">
              <section className="panel filter-card" aria-labelledby="task-view-title">
                <h2 className="visually-hidden" id="task-view-title">
                  {t("할 일 검색")}
                </h2>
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
              {!compactLayout ? (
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
                  movingToToday={movingToToday}
                  onClear={clearTaskSelection}
                  moveCount={selectedMoveCount}
                  onMoveToToday={moveSelectedTasksToToday}
                  onDelete={deleteSelectedTasks}
                />
              ) : null}
              <div className="find-results">
                <TaskList
                  title={hasActiveInboxSearch
                    ? t("검색 결과")
                    : t("중요 업무 Top 4")}
                  tasks={inboxTasks}
                  projects={projects}
                  timezone={user.timezone}
                  compact={compactLayout}
                  currentTimer={timer}
                  selectedTaskIds={selectedTaskIds}
                  busy={busy || timerPending}
                  selectionBusy={movingToToday}
                  pendingTaskIds={pendingTaskIds}
                  onSelect={toggleTaskSelection}
                  onEdit={openCompactTaskEditor}
                  onDelete={deleteSingleTask}
                  onDeleteSelected={deleteSelectedTasks}
                  selectedMoveCount={selectedMoveCount}
                  onMoveSelectedToToday={moveSelectedTasksToToday}
                  onComplete={completeTask}
                  onStart={openOrStartFocusForTask}
                />
              </div>
            </div>
          ) : null}

          {activeView === "roadmap" ? (
            <div className={`roadmap-edit-layout${roadmapPanelTask ? " has-editor" : ""}`}>
              <RoadmapView
                userId={user.id}
                projects={projects}
                selectedProjectId={roadmapProjectId ?? projects[0]?.id ?? null}
                today={localToday || todayInTimeZone(user.timezone)}
                refreshRevision={roadmapDataRevision}
                onProjectChange={(projectId) => {
                  clearTaskSelection();
                  setRoadmapProjectId(projectId);
                }}
                onTasksLoaded={rememberTasks}
                onRequestCreateTask={openRoadmapTaskComposer}
                onEditTask={openRoadmapTaskEditor}
                onCompleteTask={completeTask}
                onStartTask={openOrStartFocusForTask}
                currentTimer={timer}
              />
              {roadmapPanelTask ? (
                <QuickEditPanel
                  task={roadmapPanelTask}
                  selectedCount={1}
                  projects={projects}
                  currentTimer={timer}
                  busy={
                    busy
                    || timerPending
                    || pendingTaskIds.has(roadmapPanelTask.id)
                  }
                  onClose={clearTaskSelection}
                  onDeleteSelected={() => deleteSingleTask(roadmapPanelTask)}
                  draftSync={taskDraftSync}
                  defaultScheduleDate={
                    roadmapEditStage?.start_date
                    && (localToday || todayInTimeZone(user.timezone)) < roadmapEditStage.start_date
                      ? roadmapEditStage.start_date
                      : roadmapEditStage?.target_date
                        && (localToday || todayInTimeZone(user.timezone)) > roadmapEditStage.target_date
                        ? roadmapEditStage.target_date
                        : localToday || todayInTimeZone(user.timezone)
                  }
                  scheduleDateMin={roadmapEditStage?.start_date ?? undefined}
                  scheduleDateMax={roadmapEditStage?.target_date ?? undefined}
                  timeZone={user.timezone}
                  compact={compactLayout}
                  compactOpen={compactLayout && Boolean(roadmapCompactEditingTask)}
                />
              ) : null}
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
              <AccountSettings
                user={user}
                busy={busy}
                logoutDisabled={busy || timerPending}
                onLogout={() => void logout()}
                onDeleteAccount={deleteAccount}
                onDisconnectGpt={revokeAllOAuthActionGrants}
                onLocaleChange={async (nextLocale) => {
                  let persistence: "account" | "device" = "account";
                  const saved = await performCreate(
                    async () => {
                      const response = await runForCurrentAccount(
                        (ownerId) =>
                          api.updateLocale(nextLocale, {
                            expectedOwnerId: ownerId,
                          }),
                      );
                      setUser(response.user);
                    },
                    (nextError) => {
                      if (!isLocalePreferenceUnavailable(nextError)) return false;
                      persistence = "device";
                      return true;
                    },
                  );
                  return saved ? persistence : "failed";
                }}
                onUpdate={(timezone) => perform(async () => {
                  const response = await runForCurrentAccount(
                    (ownerId) =>
                      api.updateMe(timezone, {
                        expectedOwnerId: ownerId,
                      }),
                  );
                  invalidateReports();
                  setLocale(normalizeLocale(response.user.locale, locale));
                  setUser(response.user);
                  setReportAnchor(todayInTimeZone(response.user.timezone));
                  await loadTasks(filters);
                })}
              />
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
                  if (!window.confirm(t(
                    "“{name}” 프로젝트를 삭제할까요?",
                    { name: project.name },
                  ))) return;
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
          projects={roadmapComposerContext
            ? projects.filter((project) => project.id === roadmapComposerContext.projectId)
            : projects}
          today={roadmapComposerContext
            ? (() => {
                const current = localToday || todayInTimeZone(user.timezone);
                if (
                  roadmapComposerContext.stage.start_date
                  && current < roadmapComposerContext.stage.start_date
                ) return roadmapComposerContext.stage.start_date;
                if (
                  roadmapComposerContext.stage.target_date
                  && current > roadmapComposerContext.stage.target_date
                ) return roadmapComposerContext.stage.target_date;
                return current;
              })()
            : activeView === "today"
              ? selectedDayDate
              : activeView === "calendar" && reportAnchor
                ? reportAnchor
                : localToday || todayInTimeZone(user.timezone)}
          timeZone={user.timezone}
          busy={busy}
          onClose={() => {
            setComposerOpen(false);
            setRoadmapComposerContext(null);
            // A closed dialog returns focus to the control that opened it.
            // The first-run guide's "add task" button is gone once the task
            // exists, so focus would fall back to the page; keep it in the
            // workspace instead. The native close event calls this again
            // after that return has been attempted.
            if (document.activeElement === document.body) {
              (
                document.querySelector<HTMLElement>(
                  ".quiet-task-row .task-row-main",
                ) ?? document.getElementById("main-content")
              )?.focus();
            }
          }}
          onCreate={roadmapComposerContext ? createRoadmapTask : createTask}
          initialProjectId={roadmapComposerContext?.projectId ?? null}
          projectLocked={Boolean(roadmapComposerContext)}
          scheduleDateMin={roadmapComposerContext?.stage.start_date ?? undefined}
          scheduleDateMax={roadmapComposerContext?.stage.target_date ?? undefined}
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
    </FeatureFlagsContext>
  );
}
