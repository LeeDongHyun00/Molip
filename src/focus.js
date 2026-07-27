import { localDateTimeToIso } from "./domain.js";
import { plannedTaskMinutes } from "./schedule.js";

/**
 * Convert a planned duration and server-derived elapsed time into the remaining
 * countdown. The browser clock is deliberately not read here.
 *
 * @param {number} estimateMinutes
 * @param {number} elapsedSeconds
 */
export function countdownSeconds(estimateMinutes, elapsedSeconds) {
  const numericEstimate = Number(estimateMinutes);
  const totalSeconds = Number.isFinite(numericEstimate)
    ? Math.max(0, Math.floor(numericEstimate * 60))
    : 0;
  const numericElapsed = Number(elapsedSeconds);
  const elapsed = Number.isFinite(numericElapsed)
    ? Math.max(0, Math.floor(numericElapsed))
    : 0;

  return Math.max(0, totalSeconds - elapsed);
}

/**
 * Return both normalized and percentage progress for a remaining-time ring.
 * A fresh countdown is full, and a completed countdown is empty.
 *
 * @param {number} estimateMinutes
 * @param {number} elapsedSeconds
 */
export function countdownProgress(estimateMinutes, elapsedSeconds) {
  const numericEstimate = Number(estimateMinutes);
  const totalSeconds = Number.isFinite(numericEstimate)
    ? Math.max(0, Math.floor(numericEstimate * 60))
    : 0;
  if (totalSeconds === 0) {
    return { ratio: 0, percent: 0 };
  }

  const ratio = Math.min(
    1,
    Math.max(0, countdownSeconds(estimateMinutes, elapsedSeconds) / totalSeconds),
  );
  return { ratio, percent: ratio * 100 };
}

/**
 * Normalize server-authored timer counters before using them for display.
 *
 * @param {unknown} value
 */
function normalizedSeconds(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
}

/**
 * The task payload contains aggregate time across every timer row, while the
 * active timer observation contains only the current timer row. Callers first
 * establish a session baseline that excludes the active row, then this helper
 * advances that baseline without ever adding the same active seconds twice.
 *
 * @param {number} persistedSeconds
 * @param {number} sessionBaselineSeconds
 * @param {number} activeTimerSeconds
 * @param {number} carriedElapsedSeconds
 */
export function durationElapsedSeconds(
  persistedSeconds,
  sessionBaselineSeconds,
  activeTimerSeconds,
  carriedElapsedSeconds = 0,
) {
  return Math.max(
    normalizedSeconds(persistedSeconds),
    normalizedSeconds(carriedElapsedSeconds),
    normalizedSeconds(sessionBaselineSeconds)
      + normalizedSeconds(activeTimerSeconds),
  );
}

/**
 * @typedef {{
 *   taskId: string|null,
 *   timerId: string|null,
 *   sessionBaselineSeconds: number,
 *   carriedElapsedSeconds: number,
 *   elapsedSeconds: number,
 *   hasObservedTimer: boolean,
 * }} DurationTimerAccounting
 */

/**
 * Start with this value in a ref, then pass the returned value into the next
 * render. Keeping the transition pure makes pause/resume/stop edge cases
 * deterministic and independently testable.
 *
 * A real timer first seen after page restore is paired with a task payload
 * fetched at roughly the same server instant. Its current-row observation is
 * therefore removed once to establish the prior-session baseline. An
 * optimistic "pending" timer starts from the already-persisted aggregate.
 *
 * @param {DurationTimerAccounting|null|undefined} previous
 * @param {{
 *   taskId: string|null|undefined,
 *   persistedSeconds: number,
 *   timerId: string|null|undefined,
 *   observationSeconds: number,
 *   displayedActiveSeconds: number,
 *   sessionBaselineSeconds?: number|null,
 * }} input
 * @returns {DurationTimerAccounting}
 */
export function advanceDurationTimerAccounting(previous, input) {
  const taskId = input.taskId ?? null;
  if (!taskId) {
    return {
      taskId: null,
      timerId: null,
      sessionBaselineSeconds: 0,
      carriedElapsedSeconds: 0,
      elapsedSeconds: 0,
      hasObservedTimer: false,
    };
  }

  const persistedSeconds = normalizedSeconds(input.persistedSeconds);
  const observationSeconds = normalizedSeconds(input.observationSeconds);
  const displayedActiveSeconds = normalizedSeconds(
    input.displayedActiveSeconds,
  );
  const timerId = input.timerId ?? null;
  const suppliedSessionBaseline =
    input.sessionBaselineSeconds === null
    || input.sessionBaselineSeconds === undefined
      ? null
      : normalizedSeconds(input.sessionBaselineSeconds);
  const sameTask = previous?.taskId === taskId;
  let sessionBaselineSeconds = sameTask
    ? normalizedSeconds(previous.sessionBaselineSeconds)
    : persistedSeconds;
  let carriedElapsedSeconds = sameTask
    ? Math.max(
      persistedSeconds,
      normalizedSeconds(previous.carriedElapsedSeconds),
    )
    : persistedSeconds;
  let hasObservedTimer = sameTask
    ? Boolean(previous.hasObservedTimer)
    : false;
  const previousTimerId = sameTask ? previous.timerId : null;

  if (timerId) {
    const optimisticTimerWasReconciled =
      previousTimerId === "pending" && timerId !== "pending";
    if (suppliedSessionBaseline !== null) {
      sessionBaselineSeconds = suppliedSessionBaseline;
    } else if (previousTimerId !== timerId && !optimisticTimerWasReconciled) {
      if (timerId === "pending") {
        sessionBaselineSeconds = carriedElapsedSeconds;
      } else if (hasObservedTimer) {
        sessionBaselineSeconds = Math.max(
          carriedElapsedSeconds,
          persistedSeconds - observationSeconds,
        );
      } else {
        sessionBaselineSeconds = Math.max(
          0,
          persistedSeconds - observationSeconds,
        );
      }
    }

    hasObservedTimer = true;
    const elapsedSeconds = durationElapsedSeconds(
      persistedSeconds,
      sessionBaselineSeconds,
      displayedActiveSeconds,
      carriedElapsedSeconds,
    );
    carriedElapsedSeconds = Math.max(carriedElapsedSeconds, elapsedSeconds);
    return {
      taskId,
      timerId,
      sessionBaselineSeconds,
      carriedElapsedSeconds,
      elapsedSeconds,
      hasObservedTimer,
    };
  }

  if (hasObservedTimer) {
    carriedElapsedSeconds = durationElapsedSeconds(
      persistedSeconds,
      sessionBaselineSeconds,
      observationSeconds,
      carriedElapsedSeconds,
    );
  }
  return {
    taskId,
    timerId: null,
    sessionBaselineSeconds,
    carriedElapsedSeconds,
    elapsedSeconds: carriedElapsedSeconds,
    hasObservedTimer,
  };
}

/**
 * Resolve an end-time task's civil deadline inside the account time zone.
 * There is deliberately no implicit overnight rollover: scheduled_date owns
 * the calendar day, and invalid DST wall times stay invalid.
 *
 * @param {{
 *   schedule_input_mode?: string|null,
 *   scheduled_date?: string|null,
 *   end_time?: string|null,
 * }|null|undefined} task
 * @param {string} timeZone
 */
function taskClockInstantMs(task, timeZone, field) {
  if (
    task?.schedule_input_mode !== "end_time"
    || !task.scheduled_date
    || !task[field]
  ) {
    return null;
  }
  const timeMatch =
    /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d+)?)?$/.exec(
      task[field],
    );
  if (!timeMatch) return null;
  const instant = localDateTimeToIso(
    `${task.scheduled_date}T${timeMatch[1]}:${timeMatch[2]}:${timeMatch[3] ?? "00"}`,
    timeZone,
  );
  if (instant === null) return null;
  const deadlineMs = Date.parse(instant);
  return Number.isFinite(deadlineMs) ? deadlineMs : null;
}

export function taskEndDeadlineMs(task, timeZone) {
  return taskClockInstantMs(task, timeZone, "end_time");
}

/**
 * Derive one mode-aware display state.
 *
 * Duration mode subtracts the aggregate tracked time supplied by the timer
 * accounting helper. End-time mode ignores tracked time and follows the civil
 * wall-clock deadline, so it keeps moving while focus is paused or stopped.
 * Unscheduled legacy tasks retain their estimate-based duration countdown.
 *
 * @param {{
 *   schedule_input_mode?: string|null,
 *   scheduled_date?: string|null,
 *   start_time?: string|null,
 *   end_time?: string|null,
 *   duration_minutes?: number|null,
 *   estimate_minutes?: number|null,
 * }|null|undefined} task
 * @param {{
 *   elapsedSeconds?: number,
 *   nowMs?: number,
 *   timeZone?: string,
 * }} [options]
 */
export function taskCountdownState(task, options = {}) {
  const nowMs = Number.isFinite(options.nowMs)
    ? Number(options.nowMs)
    : Date.now();
  const timeZone = options.timeZone ?? "UTC";
  const deadlineMs = taskEndDeadlineMs(task, timeZone);

  if (deadlineMs !== null) {
    const startMs = taskClockInstantMs(task, timeZone, "start_time");
    if (startMs === null || startMs >= deadlineMs) {
      return {
        mode: "end_time",
        available: false,
        deadlineMs: null,
        totalSeconds: 0,
        elapsedSeconds: 0,
        remainingSeconds: 0,
        progress: { ratio: 0, percent: 0 },
      };
    }
    const totalSeconds = normalizedSeconds((deadlineMs - startMs) / 1_000);
    // An end-time schedule begins following the wall clock at its planned
    // start. Before then, show the planned interval rather than inflating a
    // one-hour task into "five hours remaining".
    const remainingSeconds = nowMs < startMs
      ? totalSeconds
      : Math.max(0, Math.ceil((deadlineMs - nowMs) / 1_000));
    const ratio = totalSeconds > 0
      ? Math.min(1, remainingSeconds / totalSeconds)
      : 0;
    return {
      mode: "end_time",
      available: true,
      deadlineMs,
      totalSeconds,
      elapsedSeconds: Math.max(0, totalSeconds - remainingSeconds),
      remainingSeconds,
      progress: { ratio, percent: ratio * 100 },
    };
  }
  if (
    task?.schedule_input_mode === "end_time"
    && task.scheduled_date
    && task.end_time
  ) {
    return {
      mode: "end_time",
      available: false,
      deadlineMs: null,
      totalSeconds: 0,
      elapsedSeconds: 0,
      remainingSeconds: 0,
      progress: { ratio: 0, percent: 0 },
    };
  }

  const explicitDuration = Number(task?.duration_minutes);
  const plannedMinutes =
    task?.schedule_input_mode === "duration"
    && Number.isFinite(explicitDuration)
    && explicitDuration > 0
      ? explicitDuration
      : plannedTaskMinutes(task);
  const elapsedSeconds = normalizedSeconds(options.elapsedSeconds);
  const totalSeconds = normalizedSeconds(plannedMinutes * 60);
  const remainingSeconds = Math.max(0, totalSeconds - elapsedSeconds);
  const ratio = totalSeconds > 0 ? remainingSeconds / totalSeconds : 0;
  return {
    mode: "duration",
    available: totalSeconds > 0,
    deadlineMs: null,
    totalSeconds,
    elapsedSeconds,
    remainingSeconds,
    progress: { ratio, percent: ratio * 100 },
  };
}

/**
 * @param {number} seconds
 */
function formatCountdown(seconds) {
  const numericSeconds = Number(seconds);
  const total = Number.isFinite(numericSeconds)
    ? Math.max(0, Math.floor(numericSeconds))
    : 0;
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const remainingSeconds = total % 60;
  const minuteSecond = `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;

  return hours > 0 ? `${hours}:${minuteSecond}` : minuteSecond;
}

/**
 * Derive the browser tab title from an explicit lifecycle state. "stopped" is
 * distinct from an absent/idle timer so the end state is not lost when the
 * server no longer returns an active timer.
 *
 * @param {"running"|"paused"|"stopped"|"idle"|null|undefined} timerStatus
 * @param {number} remainingSeconds
 * @param {string} [idleTitle]
 */
export function timerDocumentTitle(
  timerStatus,
  remainingSeconds,
  idleTitle = "몰입",
) {
  if (timerStatus === "running") return formatCountdown(remainingSeconds);
  if (timerStatus === "paused") return "일시정지";
  if (timerStatus === "stopped") return "종료";
  return idleTitle;
}
