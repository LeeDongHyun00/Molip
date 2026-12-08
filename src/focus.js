import {
  addIsoDate,
  localDateTimeToIso,
  todayInTimeZone,
} from "./domain.js";
import { translate as t } from "./i18nRuntime.js";
import {
  normalizeClockTime,
  parseIsoDate,
  plannedMinutesBetween,
  plannedTaskMinutes,
} from "./schedule.js";

// Server limits for a task write: a clock range or a duration lasts 1 to 1439
// minutes, and an estimate is at most a week.
// Plain JS for Node: tests/data-contract.test.mjs ties these to the contract.
export const MAX_RANGE_MINUTES = 1_439;
export const MAX_ESTIMATE_MINUTES = 10_080;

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
 * Resolve a task's scheduled civil clock inside the account time zone.
 * The canonical end-day offset is applied only to the end clock; invalid DST
 * wall times stay invalid.
 *
 * @param {{
 *   schedule_input_mode?: string|null,
 *   scheduled_date?: string|null,
 *   start_time?: string|null,
 *   end_time?: string|null,
 *   end_day_offset?: 0|1,
 * }|null|undefined} task
 * @param {string} timeZone
 */
function scheduledTaskClockInstantMs(task, timeZone, field) {
  if (!task?.scheduled_date || !task[field]) {
    return null;
  }
  const endDayOffset = task.end_day_offset ?? 0;
  if (endDayOffset !== 0 && endDayOffset !== 1) return null;
  const scheduleDate = field === "end_time" && endDayOffset === 1
    ? addIsoDate(task.scheduled_date, 1)
    : task.scheduled_date;
  const timeMatch =
    /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d+)?)?$/.exec(
      task[field],
    );
  if (!timeMatch) return null;
  const instant = localDateTimeToIso(
    `${scheduleDate}T${timeMatch[1]}:${timeMatch[2]}:${timeMatch[3] ?? "00"}`,
    timeZone,
  );
  if (instant === null) return null;
  const deadlineMs = Date.parse(instant);
  return Number.isFinite(deadlineMs) ? deadlineMs : null;
}

function taskClockInstantMs(task, timeZone, field) {
  if (task?.schedule_input_mode !== "end_time") return null;
  return scheduledTaskClockInstantMs(task, timeZone, field);
}

export function taskEndDeadlineMs(task, timeZone) {
  return taskClockInstantMs(task, timeZone, "end_time");
}

/**
 * Resolve the canonical calendar end shared by end-time and duration plans.
 * Duration input is stored with a server-derived end_time, so the task list
 * presents both modes as the same scheduled interval.
 *
 * @param {{
 *   schedule_input_mode?: string|null,
 *   scheduled_date?: string|null,
 *   end_time?: string|null,
 *   end_day_offset?: 0|1,
 * }|null|undefined} task
 * @param {string} timeZone
 */
export function taskScheduleEndMs(task, timeZone) {
  if (!["end_time", "duration"].includes(task?.schedule_input_mode)) return null;
  return scheduledTaskClockInstantMs(task, timeZone, "end_time");
}

/**
 * An overdue task is an unfinished scheduled interval whose canonical civil
 * end is strictly before the supplied instant. Invalid or missing wall times
 * fail closed so the UI never labels a task from an ambiguous guess.
 *
 * @param {{
 *   completed_at?: string|null,
 *   schedule_input_mode?: string|null,
 *   scheduled_date?: string|null,
 *   end_time?: string|null,
 *   end_day_offset?: 0|1,
 * }|null|undefined} task
 * @param {string} timeZone
 * @param {number} [nowMs]
 */
export function isTaskScheduleOverdue(task, timeZone, nowMs = Date.now()) {
  if (task?.completed_at || !Number.isFinite(nowMs)) return false;
  const deadlineMs = taskScheduleEndMs(task, timeZone);
  return deadlineMs !== null && deadlineMs < nowMs;
}

/**
 * Decide whether an unfinished task belongs in the focus picker. Scheduled
 * civil dates take precedence over due timestamps; tasks without either remain
 * available, while anything dated before today in the account zone is hidden.
 *
 * @param {{
 *   completed_at?: string|null,
 *   scheduled_date?: string|null,
 *   due_at?: string|null,
 * }|null|undefined} task
 * @param {string} timeZone
 * @param {number} [nowMs]
 */
export function isFocusTaskCandidate(task, timeZone, nowMs = Date.now()) {
  if (!task || task.completed_at || !Number.isFinite(nowMs)) return false;

  let today;
  try {
    today = todayInTimeZone(timeZone, nowMs);
  } catch {
    return false;
  }

  if (task.scheduled_date) {
    return parseIsoDate(task.scheduled_date) !== null
      && task.scheduled_date >= today;
  }
  if (task.due_at) {
    const dueMs = Date.parse(task.due_at);
    if (!Number.isFinite(dueMs)) return false;
    try {
      return todayInTimeZone(timeZone, dueMs) >= today;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * A plan may leave its clock window empty: a date-only or unscheduled task is
 * still planned work, and its estimate is the focus budget. A window that was
 * entered has to be complete and positive, because guessing a budget from half
 * a window would start a countdown the user never planned.
 *
 * @param {{
 *   scheduled_date?: string|null,
 *   start_time?: string|null,
 *   end_time?: string|null,
 *   end_day_offset?: 0|1,
 * }|null|undefined} task
 * @param {string} timeZone
 * @param {number|null} deadlineMs
 */
function isEndTimeWindowInvalid(task, timeZone, deadlineMs) {
  const hasStart = Boolean(task?.start_time);
  const hasEnd = Boolean(task?.end_time);
  if (!hasStart && !hasEnd) return false;
  if (!hasStart || !hasEnd) return true;
  if (!task.scheduled_date) {
    // No civil date means no instant to resolve, so the two clocks alone have
    // to describe a positive range.
    return plannedMinutesBetween(
      task.start_time,
      task.end_time,
      task.end_day_offset,
    ) === null;
  }
  const startMs = taskClockInstantMs(task, timeZone, "start_time");
  return startMs === null || deadlineMs === null || startMs >= deadlineMs;
}

/**
 * Derive the focus budget independently from the calendar schedule.
 *
 * `schedule_input_mode` records how a user planned the task. It must not change
 * the runtime meaning of pause or stop. Both input modes therefore resolve to a
 * planned effort budget, and only server-tracked focus segments consume it.
 * The civil deadline is returned as schedule metadata but never becomes the
 * focus clock's source of truth.
 *
 * `reason` is null exactly when focus can start now. Otherwise it names what
 * the user has to fix, so every surface can explain a blocked start instead of
 * silently refusing it.
 *
 * @param {{
 *   schedule_input_mode?: string|null,
 *   scheduled_date?: string|null,
 *   start_time?: string|null,
 *   end_time?: string|null,
 *   end_day_offset?: 0|1,
 *   duration_minutes?: number|null,
 *   estimate_minutes?: number|null,
 * }|null|undefined} task
 * @param {{
 *   elapsedSeconds?: number,
 *   timeZone?: string,
 * }} [options]
 */
export function taskCountdownState(task, options = {}) {
  const timeZone = options.timeZone ?? "UTC";
  const endTimeMode = task?.schedule_input_mode === "end_time";
  const deadlineMs = endTimeMode
    ? taskEndDeadlineMs(task, timeZone)
    : null;

  if (endTimeMode && isEndTimeWindowInvalid(task, timeZone, deadlineMs)) {
    return {
      mode: "end_time",
      available: false,
      deadlineMs: null,
      totalSeconds: 0,
      elapsedSeconds: 0,
      remainingSeconds: 0,
      progress: { ratio: 0, percent: 0 },
      reason: "invalid_window",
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
  const available = totalSeconds > 0;
  return {
    mode: endTimeMode ? "end_time" : "duration",
    available,
    deadlineMs,
    totalSeconds,
    elapsedSeconds,
    remainingSeconds,
    progress: { ratio, percent: ratio * 100 },
    reason: !available
      ? "no_budget"
      : remainingSeconds <= 0
        ? "budget_used"
        : null,
  };
}

/**
 * Tell the user what to change before focus can start. Each reason maps to the
 * one edit that unblocks it, so the text is an instruction rather than a
 * status the user can do nothing about.
 *
 * @param {"invalid_window"|"no_budget"|"budget_used"} reason
 */
export function countdownBlockMessage(reason) {
  if (reason === "invalid_window") {
    return t("시작 시각과 종료 시각을 확인한 뒤 시작해 주세요.");
  }
  if (reason === "no_budget") {
    return t("예상 시간을 정한 뒤 시작해 주세요.");
  }
  return t(
    "계획한 시간을 모두 사용했습니다. 시간을 늘린 뒤 다시 시작해 주세요.",
  );
}

/**
 * The one-field edit that leaves `minutes` of focus after the time already
 * tracked, so a used-up or empty plan can start again without the editor.
 * Each plan shape is extended in the field the server derives its budget
 * from: a clock window moves its end (the server infers the next-day offset
 * from the clocks), a duration plan with a start grows its duration, and a
 * plan without a clock grows its estimate, because the server drops a
 * duration that has no start. A started minute counts as used.
 *
 * Returns null when the server would refuse the new value, or when the plan
 * has only one of its two clocks and there is no window to grow.
 *
 * @param {{
 *   schedule_input_mode?: string|null,
 *   start_time?: string|null,
 *   end_time?: string|null,
 * }|null|undefined} task
 * @param {number} elapsedSeconds
 * @param {number} [minutes]
 * @returns {{ end_time: string }
 *   | { duration_minutes: number }
 *   | { estimate_minutes: number }
 *   | null}
 */
export function budgetExtensionPatch(task, elapsedSeconds, minutes = 10) {
  const elapsed = Number(elapsedSeconds);
  if (
    !task
    || !Number.isFinite(elapsed)
    || !Number.isInteger(minutes)
    || minutes <= 0
  ) {
    return null;
  }
  const next = Math.ceil(Math.max(0, elapsed) / 60) + minutes;
  const start = normalizeClockTime(task.start_time);
  const end = normalizeClockTime(task.end_time);
  if ((task.start_time && !start) || (task.end_time && !end)) return null;

  if (task.schedule_input_mode === "duration" && start) {
    return next <= MAX_RANGE_MINUTES ? { duration_minutes: next } : null;
  }
  if (start && end) {
    if (next > MAX_RANGE_MINUTES) return null;
    const endMinutes =
      (Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5)) + next)
      % (24 * 60);
    const clock = [Math.floor(endMinutes / 60), endMinutes % 60]
      .map((part) => String(part).padStart(2, "0"))
      .join(":");
    return { end_time: clock };
  }
  if (start || end) return null;
  return next <= MAX_ESTIMATE_MINUTES ? { estimate_minutes: next } : null;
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
  idleTitle = t("몰입"),
) {
  if (timerStatus === "running") return formatCountdown(remainingSeconds);
  if (timerStatus === "paused") return t("일시정지");
  if (timerStatus === "stopped") return t("종료");
  return idleTitle;
}

/**
 * Name the tab after the workspace view so tabs and history entries can be
 * told apart. It serves as the idle title of timerDocumentTitle, so a running,
 * paused or just-ended timer still takes precedence over it.
 *
 * @param {"today"|"inbox"|"roadmap"|"calendar"|"focus"|"settings"} view
 * @param {string} dayName translated name of the day the today view shows
 */
export function viewDocumentTitle(view, dayName) {
  const names = {
    today: dayName,
    inbox: t("검색"),
    roadmap: t("로드맵"),
    calendar: t("기록"),
    focus: t("집중"),
    settings: t("설정"),
  };
  return t("{view} · 몰입", { view: names[view] ?? dayName });
}
