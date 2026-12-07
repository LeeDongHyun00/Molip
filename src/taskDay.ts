import type { Task } from "./api";
import { addIsoDate } from "./domain.js";
import { dateTimeFormat } from "./intlCache.js";

/** The civil date of a timestamp in the account's time zone. */
export function dateTimeDateInTimeZone(
  value: string | null,
  timezone: string,
): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = dateTimeFormat("en-CA", {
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

/**
 * Whether a task is listed on a day: planned for it, reaching into it from an
 * overnight plan the day before, or due on it without a plan date. The day
 * lists and moving tasks to today share this rule so they agree.
 */
export function taskBelongsToDay(
  task: Task,
  date: string,
  timezone: string,
): boolean {
  return task.scheduled_date === date
    || (
      task.end_day_offset === 1
      && task.scheduled_date !== null
      && addIsoDate(task.scheduled_date, 1) === date
    )
    || (
      !task.scheduled_date
      && dateTimeDateInTimeZone(task.due_at, timezone) === date
  );
}
