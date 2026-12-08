import type { Task, TaskPatch } from "./api";
import { isTaskScheduleOverdue } from "./focus.js";
import { taskBelongsToDay } from "./taskDay";

/**
 * What moving a task to today would do. Only `eligible` tasks are sent; the
 * other values say why a task is left alone.
 */
export type MoveToTodayStatus =
  | "completed"
  | "recurring"
  | "already_today"
  | "eligible";

/**
 * Moving a task to today rewrites its plan date, so it applies to any plan
 * shape; a clock window that has already ended today also loses its time
 * (`moveToTodayPatch`). Finished work stays where it was done. Repeating
 * occurrences are left alone because a plan date change to one of them is
 * refused while a later occurrence exists, and it moves the series' anchor on
 * the first one. A task already in today's list (including last night's
 * overnight plan) has nothing to move.
 */
export function moveToTodayStatus(
  task: Task,
  today: string,
  timeZone: string,
): MoveToTodayStatus {
  if (task.completed_at) return "completed";
  if (
    task.repeat_frequency !== "none"
    || task.recurrence_series_id !== null
  ) {
    return "recurring";
  }
  if (taskBelongsToDay(task, today, timeZone)) return "already_today";
  return "eligible";
}

/** The fields one move to today sends, before its base version. */
export type MoveToTodayPatch = Pick<
  TaskPatch,
  "scheduled_date" | "start_time" | "reminder_enabled"
>;

/**
 * What moving `task` to today sends. Usually only the plan date: the server
 * keeps times, durations and deadlines. A clock window that has already ended
 * on today's date at `nowMs` would arrive in today's list as overdue, so it is
 * sent without its start, and the server then drops the end, the duration and
 * the next-day offset itself and keeps the estimate and the input mode: the
 * task keeps its date and its length. The end, duration, offset and mode are
 * never sent, because the server infers the input mode from those keys. A
 * reminder needs a start (the server refuses an enabled one without it), so it
 * is turned off with the window.
 */
export function moveToTodayPatch(
  task: Task,
  today: string,
  timeZone: string,
  nowMs: number,
): MoveToTodayPatch {
  if (
    !task.start_time
    || !isTaskScheduleOverdue(
      { ...task, scheduled_date: today },
      timeZone,
      nowMs,
    )
  ) {
    return { scheduled_date: today };
  }
  return task.reminder_enabled
    ? { scheduled_date: today, start_time: null, reminder_enabled: false }
    : { scheduled_date: today, start_time: null };
}

/**
 * The tasks yesterday's notice offers to move: eligible ones from
 * yesterday's list that today's list does not already show.
 */
export function yesterdayMoveCandidates(
  yesterdayTasks: readonly Task[],
  todayTasks: readonly Task[],
  today: string,
  timeZone: string,
): Task[] {
  const todayIds = new Set(todayTasks.map((task) => task.id));
  return yesterdayTasks.filter((task) =>
    !todayIds.has(task.id)
    && moveToTodayStatus(task, today, timeZone) === "eligible"
  );
}
