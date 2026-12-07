import type { Task } from "./api";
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
 * Moving a task to today only rewrites its plan date, so it applies to any
 * plan shape. Finished work stays where it was done. Repeating occurrences are
 * left alone because a plan date change to one of them is refused while a
 * later occurrence exists, and it moves the series' anchor on the first one.
 * A task already in today's list (including last night's overnight plan) has
 * nothing to move.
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
