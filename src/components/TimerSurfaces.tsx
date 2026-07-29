import {
  useEffect,
  useRef,
  useState,
} from "react";

import type { Project, Task, Timer } from "../api";
import {
  elapsedFromServerObservation,
  formatDuration,
} from "../domain.js";
import {
  advanceDurationTimerAccounting,
  taskCountdownState,
  taskEndDeadlineMs,
  timerDocumentTitle,
} from "../focus.js";
import type {
  DurationTimerAccounting,
  TaskCountdownState,
} from "../focus.js";
import { plannedTaskMinutes } from "../schedule.js";

export type TimerObservation = {
  seconds: number;
  at: number;
};

type TimerAction = "pause" | "resume" | "stop";
type TimerSurfaceView = "today" | "inbox" | "calendar" | "focus" | "settings";
type TimerNavigationView = Exclude<TimerSurfaceView, "focus">;

/**
 * The display clock intentionally lives below App. A one-second timer should
 * repaint the clock surfaces, not the task list and every route in the app.
 */
function useDisplayedTimerSeconds(
  timer: Timer | null,
  observation: TimerObservation,
): number {
  const [nowMonotonicMs, setNowMonotonicMs] = useState(
    () => performance.now(),
  );

  useEffect(() => {
    setNowMonotonicMs(performance.now());
    if (timer?.status !== "running") return;
    const interval = window.setInterval(
      () => setNowMonotonicMs(performance.now()),
      1_000,
    );
    return () => window.clearInterval(interval);
  }, [observation.at, observation.seconds, timer?.status]);

  return elapsedFromServerObservation(
    timer,
    observation.seconds,
    observation.at,
    nowMonotonicMs,
  );
}

/**
 * Keep duration accounting and wall-clock deadlines below App so the
 * once-per-second display tick does not repaint the whole workspace.
 */
function useTaskCountdown(
  task: Task | null | undefined,
  timer: Timer | null,
  observation: TimerObservation,
  timeZone: string,
  durationSessionBaselineSeconds: number | null,
): TaskCountdownState {
  const activeTimer = timer?.task_id === task?.id ? timer : null;
  const activeTimerSeconds = useDisplayedTimerSeconds(activeTimer, observation);
  const accountingRef = useRef<DurationTimerAccounting | null>(null);
  const accounting = advanceDurationTimerAccounting(accountingRef.current, {
    taskId: task?.id,
    persistedSeconds: task?.tracked_seconds ?? 0,
    timerId: activeTimer?.id,
    observationSeconds: observation.seconds,
    displayedActiveSeconds: activeTimerSeconds,
    sessionBaselineSeconds: activeTimer
      ? durationSessionBaselineSeconds
      : null,
  });
  accountingRef.current = accounting;

  const deadlineMs = taskEndDeadlineMs(task, timeZone);
  const [wallClockNowMs, setWallClockNowMs] = useState(() => Date.now());
  useEffect(() => {
    const initialNowMs = Date.now();
    setWallClockNowMs(initialNowMs);
    if (deadlineMs === null || deadlineMs <= initialNowMs) return;

    const interval = window.setInterval(() => {
      const nextNowMs = Date.now();
      setWallClockNowMs(nextNowMs);
      if (nextNowMs >= deadlineMs) window.clearInterval(interval);
    }, 1_000);
    return () => window.clearInterval(interval);
  }, [deadlineMs]);

  return taskCountdownState(task, {
    elapsedSeconds: accounting.elapsedSeconds,
    nowMs: wallClockNowMs,
    timeZone,
  });
}

export function TimerRuntime({
  timer,
  task,
  observation,
  timeZone,
  timerEnded,
  timerPending,
  durationSessionBaselineSeconds,
  onElapsed,
}: {
  timer: Timer | null;
  task: Task | undefined;
  observation: TimerObservation;
  timeZone: string;
  timerEnded: boolean;
  timerPending: boolean;
  durationSessionBaselineSeconds: number | null;
  onElapsed(): Promise<boolean>;
}) {
  const countdown = useTaskCountdown(
    task,
    timer,
    observation,
    timeZone,
    durationSessionBaselineSeconds,
  );
  const remainingSeconds = countdown.remainingSeconds;
  const elapsedTimerIdRef = useRef<string | null>(null);
  const retryTimeoutRef = useRef<number | null>(null);
  const autoStopGenerationRef = useRef(0);
  const [retryRevision, setRetryRevision] = useState(0);

  useEffect(() => {
    document.title = timerDocumentTitle(
      timer?.status ?? (timerEnded ? "stopped" : "idle"),
      remainingSeconds,
      "몰입",
    );
  }, [remainingSeconds, timer?.status, timerEnded]);
  useEffect(() => () => {
    autoStopGenerationRef.current += 1;
    elapsedTimerIdRef.current = null;
    if (retryTimeoutRef.current !== null) {
      window.clearTimeout(retryTimeoutRef.current);
      retryTimeoutRef.current = null;
    }
  }, []);
  useEffect(() => {
    if (!timer || remainingSeconds > 0) {
      elapsedTimerIdRef.current = null;
      if (retryTimeoutRef.current !== null) {
        window.clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
      return;
    }
    if (
      timerPending
      || (
        countdown.mode === "duration"
        && timer.status !== "running"
      )
      || !countdown.available
      || elapsedTimerIdRef.current === timer.id
    ) {
      return;
    }
    const timerId = timer.id;
    const generation = autoStopGenerationRef.current;
    const scheduleRetry = () => {
      if (
        generation !== autoStopGenerationRef.current
        || elapsedTimerIdRef.current !== timerId
      ) {
        return;
      }
      retryTimeoutRef.current = window.setTimeout(() => {
        retryTimeoutRef.current = null;
        if (
          generation !== autoStopGenerationRef.current
          || elapsedTimerIdRef.current !== timerId
        ) {
          return;
        }
        elapsedTimerIdRef.current = null;
        setRetryRevision((current) => current + 1);
      }, 1_000);
    };
    elapsedTimerIdRef.current = timerId;
    void onElapsed().then(
      (applied) => {
        if (!applied) scheduleRetry();
      },
      scheduleRetry,
    );
  }, [
    countdown.available,
    countdown.mode,
    onElapsed,
    remainingSeconds,
    retryRevision,
    timer,
    timerPending,
  ]);
  return null;
}

export function TimerDock({
  view,
  timer,
  task,
  fallbackTask,
  observation,
  timeZone,
  timerEnded,
  timerPending,
  durationSessionBaselineSeconds,
  startBlocked,
  onStart,
  onAction,
  onOpenFocus,
  onNavigate,
  onAddProject,
}: {
  view: TimerSurfaceView;
  timer: Timer | null;
  task: Task | undefined;
  fallbackTask: Task | null;
  observation: TimerObservation;
  timeZone: string;
  timerEnded: boolean;
  timerPending: boolean;
  durationSessionBaselineSeconds: number | null;
  startBlocked: boolean;
  onStart(task: Task): Promise<void>;
  onAction(action: TimerAction): Promise<void>;
  onOpenFocus(): void;
  onNavigate(view: TimerNavigationView): void;
  onAddProject(): void;
}) {
  const [navigationOpen, setNavigationOpen] = useState(false);
  const navigationButtonRef = useRef<HTMLButtonElement>(null);
  const dockTask = task ?? fallbackTask;
  const countdown = useTaskCountdown(
    dockTask,
    timer,
    observation,
    timeZone,
    durationSessionBaselineSeconds,
  );
  const visibleRemainingSeconds = countdown.remainingSeconds;

  return (
    <section
      className={`timer-dock view-${view} ${timer ? "has-timer" : ""}`}
      aria-label="집중 타이머"
    >
      <button
        type="button"
        className="timer-task-copy"
        disabled={!timer}
        onClick={onOpenFocus}
      >
        <span>
          {timerPending
            ? "상태 동기화 중"
            : timer
              ? (timer.status === "running" ? "집중 중" : "일시정지")
              : timerEnded
                ? "집중 종료"
              : "집중 준비"}
        </span>
        <strong>{dockTask?.title ?? "할 일을 선택하세요"}</strong>
      </button>
      <p className="timer-display" role="timer" aria-live="off">
        {dockTask ? formatDuration(visibleRemainingSeconds) : "00:00:00"}
      </p>
      <div className="timer-actions">
        {timer ? (
          <>
            <button
              type="button"
              className="timer-primary"
              disabled={timerPending}
              onClick={() =>
                void onAction(timer.status === "running" ? "pause" : "resume")
              }
              aria-label={
                timer.status === "running"
                  ? "타이머 일시정지"
                  : "타이머 재개"
              }
            >
              {timer.status === "running"
                ? "Ⅱ"
                : <img src="/assets/figma/icon-play-white.svg" alt="" />}
            </button>
            <button
              type="button"
              className="timer-stop"
              disabled={timerPending}
              onClick={() => void onAction("stop")}
            >
              종료
            </button>
          </>
        ) : (
          <button
            type="button"
            className="timer-primary"
            disabled={
              timerPending
              || startBlocked
              || !fallbackTask
              || Boolean(fallbackTask.completed_at)
              || !countdown.available
              || visibleRemainingSeconds <= 0
            }
            onClick={() => fallbackTask && void onStart(fallbackTask)}
            aria-label={
              fallbackTask
                ? `${fallbackTask.title} 집중 시작`
                : "집중할 할 일을 선택하세요"
            }
          >
            <img src="/assets/figma/icon-play-white.svg" alt="" />
          </button>
        )}
        <div
          className="timer-mobile-nav"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !navigationOpen) return;
            event.preventDefault();
            setNavigationOpen(false);
            navigationButtonRef.current?.focus();
          }}
        >
          <button
            ref={navigationButtonRef}
            type="button"
            className="timer-nav-trigger"
            aria-expanded={navigationOpen}
            aria-controls="timer-navigation-menu"
            onClick={() => setNavigationOpen((current) => !current)}
          >
            이동
          </button>
          {navigationOpen ? (
            <div
              className="timer-navigation-popover"
              id="timer-navigation-menu"
              aria-label="다른 화면으로 이동"
            >
              {([
                ["today", "오늘"],
                ["inbox", "검색"],
                ["calendar", "기록"],
                ["settings", "설정"],
              ] as const).map(([destination, label]) => (
                <button
                  key={destination}
                  type="button"
                  aria-current={view === destination ? "page" : undefined}
                  onClick={() => {
                    setNavigationOpen(false);
                    onNavigate(destination);
                  }}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setNavigationOpen(false);
                  onAddProject();
                }}
              >
                프로젝트 추가
              </button>
            </div>
          ) : null}
        </div>
      </div>
      <span className="visually-hidden" aria-live="polite">
        {timerPending
          ? "타이머 상태를 서버와 동기화하는 중"
          : timer
            ? `타이머 ${timer.status === "running" ? "진행 중" : "일시정지"}`
            : timerEnded
              ? "집중 타이머가 종료되었습니다"
            : "활성 타이머 없음"}
      </span>
    </section>
  );
}

export function FocusView({
  tasks,
  projects,
  timer,
  activeTask,
  selectedTask,
  observation,
  timeZone,
  timerEnded,
  timerPending,
  durationSessionBaselineSeconds,
  startBlocked,
  onSelect,
  onStart,
  onAction,
  onExit,
}: {
  tasks: Task[];
  projects: Project[];
  timer: Timer | null;
  activeTask: Task | undefined;
  selectedTask: Task | null;
  observation: TimerObservation;
  timeZone: string;
  timerEnded: boolean;
  timerPending: boolean;
  durationSessionBaselineSeconds: number | null;
  startBlocked: boolean;
  onSelect(task: Task): void;
  onStart(task: Task): Promise<void>;
  onAction(action: TimerAction): Promise<void>;
  onExit(): void;
}) {
  const displayTask = activeTask
    ?? selectedTask
    ?? tasks.find((task) => !task.completed_at);
  const project = projects.find((item) => item.id === displayTask?.project_id);
  const nextTask = tasks.find(
    (task) => !task.completed_at && task.id !== displayTask?.id,
  );
  const plannedMinutes = plannedTaskMinutes(displayTask);
  const countdown = useTaskCountdown(
    displayTask,
    timer,
    observation,
    timeZone,
    durationSessionBaselineSeconds,
  );
  const remainingSeconds = countdown.remainingSeconds;
  const progress = countdown.progress;

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, select, button, a, summary, "
          + "[contenteditable='true'], [role='button']",
        )
      ) {
        return;
      }
      if (event.key === "Escape") onExit();
      if (event.code === "Space" && timer && !timerPending) {
        event.preventDefault();
        void onAction(timer.status === "running" ? "pause" : "resume");
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [onAction, onExit, timer, timerPending]);

  return (
    <main className="focus-screen" id="main-content" tabIndex={-1}>
      <header className="focus-topbar">
        <div className="focus-brand">
          <span className="brand-mark">
            <img src="/assets/figma/focus-brand-mark.svg" alt="" />
          </span>
          <strong>몰입</strong>
        </div>
        <button type="button" onClick={onExit}>
          집중 화면 닫기 <kbd>Esc</kbd>
        </button>
      </header>
      <section className="focus-content" aria-labelledby="focus-task-title">
        <p
          className={`focus-session-label ${
            timer?.status === "paused"
              ? "is-paused"
              : timerEnded && !timer
                ? "is-ended"
                : ""
          }`}
        >
          <span className="focus-session-symbol" aria-hidden="true">
            <i />
            <i />
          </span>
          <span className="focus-session-name">몰입 타이머</span>
          <span className="focus-session-separator" aria-hidden="true">·</span>
          {timerPending
            ? "동기화 중"
            : timer
              ? (timer.status === "running" ? "집중 중" : "일시정지")
              : timerEnded
                ? "집중 종료"
              : "준비"}
        </p>
        <p className="visually-hidden" aria-live="polite">
          {timerPending
            ? "타이머 상태 동기화 중"
            : timer?.status === "running"
              ? "집중 타이머 실행 중"
              : timer?.status === "paused"
                ? "집중 타이머 일시정지"
                : timerEnded
                  ? "집중 타이머가 종료되었습니다"
                : "집중 타이머 준비"}
        </p>
        <h1 id="focus-task-title">
          {displayTask?.title ?? "집중할 일을 선택하세요"}
        </h1>
        <p className="focus-task-meta">
          {project?.name ?? "개인"} · {plannedMinutes}분
        </p>
        {timerEnded && !timer ? (
          <p className="focus-ended-message" role="status">
            집중 기록을 저장했습니다. 다시 시작하거나 다음 할 일을 선택하세요.
          </p>
        ) : null}
        <div
          className="focus-countdown"
          role="progressbar"
          aria-label="남은 집중 시간"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress.percent)}
          aria-valuetext={`${formatDuration(remainingSeconds)} 남음`}
        >
          <svg viewBox="0 0 280 280" aria-hidden="true">
            <circle
              className="focus-countdown-track"
              cx="140"
              cy="140"
              r="118"
              pathLength="100"
            />
            <circle
              className="focus-countdown-value"
              cx="140"
              cy="140"
              r="118"
              pathLength="100"
              strokeDasharray="100"
              strokeDashoffset={100 - progress.percent}
            />
          </svg>
          <div>
            <span>남은 시간</span>
            <strong className="focus-time" role="timer" aria-live="off">
              {formatDuration(remainingSeconds)}
            </strong>
          </div>
        </div>
        <div className="focus-primary-actions">
          {timer ? (
            <>
              <button
                className="focus-action-primary"
                type="button"
                disabled={timerPending}
                onClick={() =>
                  void onAction(
                    timer.status === "running" ? "pause" : "resume",
                  )
                }
              >
                {timer.status === "running" ? "일시정지" : "집중 재개"}
              </button>
              <button
                className="focus-action-secondary"
                type="button"
                disabled={timerPending}
                onClick={() => void onAction("stop")}
              >
                종료
              </button>
            </>
          ) : (
            <button
              className="focus-action-primary"
              type="button"
              disabled={
                timerPending
                || startBlocked
                || !displayTask
                || Boolean(displayTask.completed_at)
                || !countdown.available
                || remainingSeconds <= 0
              }
              onClick={() => displayTask && void onStart(displayTask)}
            >
              {timerEnded ? "다시 집중" : "집중 시작"}
            </button>
          )}
        </div>
        {nextTask ? (
          <button
            type="button"
            className="next-task-card"
            disabled={Boolean(timer)}
            onClick={() => onSelect(nextTask)}
          >
            <span>
              <small>다음 작업</small>
              <strong>{nextTask.title}</strong>
            </span>
            <span>
              {timer ? "종료 후 선택" : `${plannedTaskMinutes(nextTask)}분`}
            </span>
          </button>
        ) : null}
      </section>
      <aside className="focus-controls" aria-labelledby="focus-controls-title">
        <div className="focus-controls-heading">
          <h2 id="focus-controls-title">집중 도구</h2>
        </div>
        {!timer ? (
          <div className="focus-task-picker">
            <label htmlFor="focus-task-select">집중할 할 일</label>
            <select
              id="focus-task-select"
              value={displayTask?.id ?? ""}
              onChange={(event) => {
                const task = tasks.find(
                  (item) => item.id === event.target.value,
                );
                if (task) onSelect(task);
              }}
            >
              <option value="">할 일을 선택하세요</option>
              {tasks.filter((task) => !task.completed_at).map((task) => (
                <option key={task.id} value={task.id}>{task.title}</option>
              ))}
            </select>
          </div>
        ) : null}
        <p className="focus-shortcuts">
          <kbd>Space</kbd> 일시정지 <span aria-hidden="true">·</span>{" "}
          <kbd>Esc</kbd> 화면 닫기
        </p>
      </aside>
    </main>
  );
}
