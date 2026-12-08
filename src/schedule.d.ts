export type ClockPeriod = "AM" | "PM";
export type ClockPart = "hour" | "minute" | "period";
export type IsoDatePart = "month" | "day";
export type EndDayOffset = 0 | 1;

export interface ClockTimeParts {
  hour12: number;
  minute: number;
  period: ClockPeriod;
}

export interface IsoDateParts {
  year: number;
  month: number;
  day: number;
}

export function parseClockTime(value: string | null | undefined): ClockTimeParts | null;
export function composeClockTime(
  hour12: number,
  minute: number,
  period: ClockPeriod,
): string | null;
export function normalizeClockTime(value: string | null | undefined): string | null;
export function scheduleEndDayOffset(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
): EndDayOffset | null;
export function plannedMinutesBetween(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
  endDayOffset?: EndDayOffset,
): number | null;
export function plannedTaskMinutes(task: {
  start_time?: string | null;
  end_time?: string | null;
  end_day_offset?: EndDayOffset;
  estimate_minutes?: number | null;
} | null | undefined): number;
export function stepClockTime(
  value: string | null | undefined,
  part: ClockPart,
  amount?: number,
): string | null;
export function addMinutesToClock(
  value: string | null | undefined,
  minutes: number,
): string | null;
export function parseIsoDate(value: string | null | undefined): IsoDateParts | null;
export function changeIsoDatePart(
  value: string | null | undefined,
  part: IsoDatePart,
  nextValue: number,
): string | null;
export function stepIsoDatePart(
  value: string | null | undefined,
  part: IsoDatePart,
  amount?: number,
): string | null;

export const MIN_SCHEDULE_INPUT_MINUTES: 5;
export const MAX_SCHEDULE_DURATION_MINUTES: 1439;

export type ValidationResult<T> =
  | { valid: true; value: T }
  | { valid: false; code: string; message: string };

export type ScheduleInputMode = "end-time" | "duration";

export interface ResolvedScheduleTiming {
  inputMode: ScheduleInputMode;
  startTime: string;
  endTime: string;
  endDayOffset: EndDayOffset;
  durationMinutes: number;
}

export function validateDurationMinutes(
  value: unknown,
  minimum?: number,
): ValidationResult<number>;

export function resolveScheduleTiming(input: {
  mode: ScheduleInputMode;
  startTime: string | null | undefined;
  endTime?: string | null;
  endDayOffset?: EndDayOffset;
  durationMinutes?: number | null;
  minimumDurationMinutes?: number;
}): ValidationResult<ResolvedScheduleTiming>;

export function shiftScheduleStartPreservingDuration(input: {
  startTime: string | null | undefined;
  endTime: string | null | undefined;
  endDayOffset?: EndDayOffset;
  nextStartTime: string | null | undefined;
}): ValidationResult<ResolvedScheduleTiming>;

export interface ReminderTiming {
  scheduleDate: string;
  startTime: string;
  reminderDate: string;
  reminderTime: string;
}

export function validateReminderBeforeStart(input: {
  scheduleDate: string | null | undefined;
  startTime: string | null | undefined;
  reminderDate: string | null | undefined;
  reminderTime: string | null | undefined;
}): ValidationResult<ReminderTiming>;

export type RecurrenceFrequency = "daily" | "weekly" | "monthly" | "yearly";
export type RecurrencePreset =
  | "none"
  | RecurrenceFrequency
  | "custom";
export type RecurrenceEnd =
  | { type: "never" }
  | { type: "until"; date: string }
  | { type: "count"; count: number };

export interface RecurrenceRule {
  frequency: RecurrenceFrequency;
  interval: number;
  /** Sunday = 0 through Saturday = 6, normalized Monday-first. */
  weekdays: number[];
  end: RecurrenceEnd;
}

export function validateRecurrence(
  input: {
    preset: RecurrencePreset;
    frequency?: RecurrenceFrequency;
    interval?: number;
    weekdays?: number[];
    end?: RecurrenceEnd;
  },
  startDate: string,
): ValidationResult<RecurrenceRule | null>;

export function formatScheduleTimingSummary(timing: {
  startTime: string;
  endTime: string;
  endDayOffset?: EndDayOffset;
  durationMinutes?: number;
  minimumDurationMinutes?: number;
}): string | null;

export function formatRecurrenceSummary(
  rule: RecurrenceRule | null,
): string | null;
