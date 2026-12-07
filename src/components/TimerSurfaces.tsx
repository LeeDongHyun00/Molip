import {
  useEffect,
  useId,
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
  budgetExtensionPatch,
  countdownBlockMessage,
  taskCountdownState,
  timerDocumentTitle,
} from "../focus.js";
import {
  translate as t,
  useI18n,
} from "../i18n";
import type {
  BudgetExtensionPatch,
  DurationTimerAccounting,
  TaskCountdownState,
} from "../focus.js";
import { plannedTaskMinutes } from "../schedule.js";

export type TimerObservation = {
  seconds: number;
  at: number;
};

type TimerAction = "pause" | "resume" | "stop";
// What the focus screen's extend button adds to a used-up or empty plan.
const FOCUS_EXTENSION_MINUTES = 10;
type TimerSurfaceView =
  | "today"
  | "inbox"
  | "roadmap"
  | "calendar"
  | "focus"
  | "settings";
type TimerDockContext = "workspace" | "focus";

function timerLifecycleLabel(
  timer: Timer | null,
  timerEnded: boolean,
): string {
  if (timer?.status === "running") return t("집중 중");
  if (timer?.status === "paused") return t("일시정지");
  return timerEnded ? t("집중 종료") : t("집중 준비");
}

function timerLifecycleAnnouncement(
  timer: Timer | null,
  timerEnded: boolean,
  timerPending: boolean,
): string {
  const lifecycle = timerLifecycleLabel(timer, timerEnded);
  return timerPending
    ? t("{lifecycle}, 서버 저장 중", { lifecycle })
    : lifecycle;
}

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
 * Keep focus accounting below App so the once-per-second display tick does not
 * repaint the whole workspace. Planned schedule times never advance this clock;
 * only a server-confirmed running focus segment does.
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

  return taskCountdownState(task, {
    elapsedSeconds: accounting.elapsedSeconds,
    timeZone,
  });
}

/**
 * A disabled start button gives no hint about what to fix, so the plan's own
 * block reason is shown next to it. Transient blockers (a pending save or a
 * running command) clear by themselves and stay silent.
 */
function startBlockMessage(
  task: Task | null | undefined,
  timer: Timer | null,
  countdown: TaskCountdownState,
): string | null {
  if (timer || !task || task.completed_at || !countdown.reason) return null;
  return countdownBlockMessage(countdown.reason);
}

export function TimerRuntime({
  timer,
  task,
  observation,
  timeZone,
  timerEnded,
  timerPending,
  durationSessionBaselineSeconds,
  viewTitle,
  onElapsed,
}: {
  timer: Timer | null;
  task: Task | undefined;
  observation: TimerObservation;
  timeZone: string;
  timerEnded: boolean;
  timerPending: boolean;
  durationSessionBaselineSeconds: number | null;
  /** Tab title of the shown view, used while no timer state takes over. */
  viewTitle: string;
  onElapsed(): Promise<boolean>;
}) {
  const { locale } = useI18n();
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
      viewTitle,
    );
  }, [locale, remainingSeconds, timer?.status, timerEnded, viewTitle]);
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
      || timer.status !== "running"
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
  onClose,
  mobileOnly = false,
  context = "workspace",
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
  onOpenFocus?(): void;
  onClose(): void;
  mobileOnly?: boolean;
  context?: TimerDockContext;
}) {
  useI18n();
  const dockTask = task ?? fallbackTask;
  const countdown = useTaskCountdown(
    dockTask,
    timer,
    observation,
    timeZone,
    durationSessionBaselineSeconds,
  );
  const visibleRemainingSeconds = countdown.remainingSeconds;
  const labeledPrimaryAction = context === "focus";
  const blockedMessage = startBlockMessage(fallbackTask, timer, countdown);
  const blockedMessageId = useId();

  return (
    <section
      className={[
        "timer-dock",
        `view-${view}`,
        `context-${context}`,
        timer ? "has-timer" : "",
        mobileOnly ? "is-mobile-only" : "",
      ].filter(Boolean).join(" ")}
      aria-label={t("집중 타이머")}
    >
      <button
        type="button"
        className="timer-task-copy"
        disabled={!timer || !onOpenFocus}
        onClick={onOpenFocus}
      >
        <span>
          {timerLifecycleLabel(timer, timerEnded)}
          {timerPending ? t(" · 저장 중") : ""}
        </span>
        <strong>{dockTask?.title ?? t("할 일을 선택하세요")}</strong>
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
              onClick={() =>
                void onAction(timer.status === "running" ? "pause" : "resume")
              }
              aria-label={
                timer.status === "running"
                  ? t("타이머 일시정지")
                  : t("타이머 재개")
              }
            >
              <span className="timer-primary-symbol" aria-hidden="true">
                {timer.status === "running"
                  ? "Ⅱ"
                  : <img src="/assets/figma/icon-play-white.svg" alt="" />}
              </span>
              {labeledPrimaryAction ? (
                <span className="timer-primary-label">
                  {timer.status === "running"
                    ? t("일시정지")
                    : t("집중 재개")}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              className="timer-stop"
              onClick={() => void onAction("stop")}
            >
              {t("종료")}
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
                ? t("{title} 집중 시작", { title: fallbackTask.title })
                : t("집중할 할 일을 선택하세요")
            }
            aria-describedby={blockedMessage ? blockedMessageId : undefined}
            title={blockedMessage ?? undefined}
          >
            <span className="timer-primary-symbol" aria-hidden="true">
              <img src="/assets/figma/icon-play-white.svg" alt="" />
            </span>
            {labeledPrimaryAction ? (
              <span className="timer-primary-label">
                {timerEnded ? t("다시 집중") : t("집중 시작")}
              </span>
            ) : null}
          </button>
        )}
        <button
          type="button"
          className="timer-mobile-close"
          onClick={onClose}
          aria-label={
            context === "focus"
              ? t("집중 화면 닫기")
              : t("타이머 닫기")
          }
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
          <span>{t("닫기")}</span>
        </button>
      </div>
      {blockedMessage ? (
        // The dock has no room for a sentence; the focus screen shows it in
        // full, and here it stays reachable as the button's description.
        <span className="visually-hidden" id={blockedMessageId}>
          {blockedMessage}
        </span>
      ) : null}
      <span className="visually-hidden" aria-live="polite">
        {timerLifecycleAnnouncement(timer, timerEnded, timerPending)}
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
  onExtendBudget,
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
  /** Saves the extension; resolves true once the task holds the new plan. */
  onExtendBudget(task: Task, patch: BudgetExtensionPatch): Promise<boolean>;
  onExit(): void;
}) {
  useI18n();
  const [extending, setExtending] = useState(false);
  const [startFocusTaskId, setStartFocusTaskId] = useState<string | null>(
    null,
  );
  const displayTask = activeTask
    ?? selectedTask
    ?? tasks.find((task) => !task.completed_at);
  const project = projects.find((item) => item.id === displayTask?.project_id);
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
  const blockedMessage = startBlockMessage(displayTask, timer, countdown);
  // Only a plan without time left can be fixed by adding time; a broken
  // clock window still needs the editor.
  const extensionPatch = blockedMessage
    && (countdown.reason === "budget_used" || countdown.reason === "no_budget")
    ? budgetExtensionPatch(
      displayTask,
      countdown.elapsedSeconds,
      FOCUS_EXTENSION_MINUTES,
    )
    : null;

  const extendBudget = async (task: Task, patch: BudgetExtensionPatch) => {
    setExtending(true);
    try {
      if (await onExtendBudget(task, patch)) setStartFocusTaskId(task.id);
    } finally {
      setExtending(false);
    }
  };

  // The extend button leaves with the reason once the plan has time again,
  // which would drop keyboard focus to the page. Focus goes to the start
  // control this layout shows (this screen's own button, or the dock on a
  // phone) as soon as the saved plan has enabled it.
  useEffect(() => {
    if (!startFocusTaskId) return;
    if (startFocusTaskId !== displayTask?.id || timer) {
      setStartFocusTaskId(null);
      return;
    }
    if (blockedMessage || startBlocked || timerPending) return;
    setStartFocusTaskId(null);
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        ".focus-action-primary, .timer-dock .timer-primary",
      ),
    )
      .find((button) =>
        !button.disabled && button.getClientRects().length > 0
      )
      ?.focus();
  }, [
    blockedMessage,
    displayTask?.id,
    startBlocked,
    startFocusTaskId,
    timer,
    timerPending,
  ]);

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
      if (event.code === "Space" && timer) {
        event.preventDefault();
        void onAction(timer.status === "running" ? "pause" : "resume");
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [onAction, onExit, timer]);

  return (
    <main className="focus-screen" id="main-content" tabIndex={-1}>
      <header className="focus-topbar">
        <button
          type="button"
          className="focus-desktop-close"
          onClick={onExit}
        >
          {t("집중 화면 닫기")} <kbd>Esc</kbd>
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
          <span className="focus-session-name">{t("몰입 타이머")}</span>
          <span className="focus-session-separator" aria-hidden="true">·</span>
          {timerLifecycleLabel(timer, timerEnded)}
          {timerPending ? t(" · 저장 중") : ""}
        </p>
        <p className="visually-hidden" aria-live="polite">
          {timerLifecycleAnnouncement(timer, timerEnded, timerPending)}
        </p>
        <h1 id="focus-task-title">
          {displayTask?.title ?? t("집중할 일을 선택하세요")}
        </h1>
        <p className="focus-task-meta">
          {project?.name ?? t("개인")} ·{" "}
          {t("{minutes}분", { minutes: plannedMinutes })}
        </p>
        {timerEnded && !timer ? (
          <p className="focus-ended-message" role="status">
            {t(
              "집중 기록을 저장했습니다. 다시 시작하거나 집중할 일을 선택하세요.",
            )}
          </p>
        ) : null}
        <div
          className={[
            "focus-countdown",
            timer?.status !== "running" ? "is-static" : "",
          ].filter(Boolean).join(" ")}
          role="progressbar"
          aria-label={t("남은 집중 시간")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress.percent)}
          aria-valuetext={t("{duration} 남음", {
            duration: formatDuration(remainingSeconds),
          })}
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
            <span>{t("남은 시간")}</span>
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
                onClick={() =>
                  void onAction(
                    timer.status === "running" ? "pause" : "resume",
                  )
                }
              >
                {timer.status === "running"
                  ? t("일시정지")
                  : t("집중 재개")}
              </button>
              <button
                className="focus-action-secondary"
                type="button"
                onClick={() => void onAction("stop")}
              >
                {t("종료")}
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
              aria-describedby={
                blockedMessage ? "focus-start-blocked" : undefined
              }
            >
              {timerEnded ? t("다시 집중") : t("집중 시작")}
            </button>
          )}
        </div>
        {blockedMessage ? (
          // Outside the action row on purpose: compact layouts hide that row
          // and start from the dock, but the reason still has to be visible.
          <p
            className="focus-start-blocked"
            id="focus-start-blocked"
            role="status"
          >
            {blockedMessage}
          </p>
        ) : null}
        {extensionPatch && displayTask ? (
          // Here rather than in the list or the dock: this screen shows the
          // reason it resolves, on every layout.
          <button
            className="focus-budget-extend"
            type="button"
            disabled={extending || timerPending || startBlocked}
            onClick={() => void extendBudget(displayTask, extensionPatch)}
          >
            {t("+{minutes}분", { minutes: FOCUS_EXTENSION_MINUTES })}
          </button>
        ) : null}
      </section>
      <aside className="focus-controls" aria-label={t("집중 할 일")}>
        <div className="focus-task-picker">
          <span className="focus-task-picker-label" id="focus-task-picker-label">
            {t("집중 할 일")}
          </span>
          {!timer ? (
            <select
              id="focus-task-select"
              aria-labelledby="focus-task-picker-label"
              value={displayTask?.id ?? ""}
              onChange={(event) => {
                const task = tasks.find(
                  (item) => item.id === event.target.value,
                );
                if (task) onSelect(task);
              }}
            >
              <option value="">{t("할 일을 선택하세요")}</option>
              {tasks.filter((task) => !task.completed_at).map((task) => (
                <option key={task.id} value={task.id}>{task.title}</option>
              ))}
            </select>
          ) : (
            <strong className="focus-task-current">
              {displayTask?.title ?? t("선택한 할 일이 없습니다")}
            </strong>
          )}
        </div>
      </aside>
    </main>
  );
}
