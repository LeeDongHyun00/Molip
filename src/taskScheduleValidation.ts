import type {
  RepeatEndType,
  RepeatFrequency,
  ScheduleInputMode,
  TaskInput,
} from "./api";
import { translate as t } from "./i18n";
import {
  MIN_SCHEDULE_INPUT_MINUTES,
  normalizeClockTime,
  parseIsoDate,
  resolveScheduleTiming,
  validateDurationMinutes,
} from "./schedule.js";
import { TASK_DURATION_MINUTES } from "../supabase/functions/_shared/data-contract";

const MAX_REMINDER_OFFSET_MINUTES = 525_600;
const MAX_REPEAT_INTERVAL = 365;
const MAX_REPEAT_END_COUNT = 10_000;

const SCHEDULE_INPUT_MODES = new Set<ScheduleInputMode>([
  "end_time",
  "duration",
]);
const REPEAT_FREQUENCIES = new Set<RepeatFrequency>([
  "none",
  "daily",
  "weekly",
  "monthly",
  "yearly",
]);
const REPEAT_END_TYPES = new Set<RepeatEndType>([
  "never",
  "date",
  "count",
]);

export const TASK_SCHEDULE_FIELDS = [
  "scheduled_date",
  "start_time",
  "end_time",
  "end_day_offset",
  "schedule_input_mode",
  "duration_minutes",
  "reminder_enabled",
  "reminder_offset_minutes",
  "repeat_frequency",
  "repeat_interval",
  "repeat_end_type",
  "repeat_end_date",
  "repeat_end_count",
] as const satisfies readonly (keyof TaskInput)[];

export type TaskScheduleField = (typeof TASK_SCHEDULE_FIELDS)[number];

/** The fields that make up a time range; changing one is new time input. */
const TASK_TIMING_FIELDS = [
  "start_time",
  "end_time",
  "end_day_offset",
  "schedule_input_mode",
  "duration_minutes",
] as const satisfies readonly TaskScheduleField[];

/** The time range of a task as the server last returned it. */
export type TaskScheduleSnapshot = Pick<
  TaskInput,
  (typeof TASK_TIMING_FIELDS)[number]
>;

export interface TaskScheduleValidationOptions {
  /**
   * The server's copy of the task being edited, or null for a task not
   * created yet. A new task, or a time range that differs from this copy, is
   * held to the web's minimum for a newly entered time. Without this option,
   * and for an unchanged range, the range the server stores is accepted, so a
   * short plan saved through the API stays editable and startable.
   */
  persisted?: TaskScheduleSnapshot | null;
}

export type TaskScheduleFieldErrors = Partial<
  Record<TaskScheduleField, string>
>;

export type TaskScheduleValidationResult =
  | {
      valid: true;
      value: TaskInput;
      errors: Readonly<Record<never, never>>;
    }
  | {
      valid: false;
      errors: TaskScheduleFieldErrors;
    };

function hasValue(value: unknown): boolean {
  return value !== null && value !== undefined;
}

function hasOwn(input: TaskInput, field: keyof TaskInput): boolean {
  return Object.prototype.hasOwnProperty.call(input, field);
}

function isIntegerInRange(
  value: unknown,
  minimum: number,
  maximum: number,
): value is number {
  return (
    Number.isInteger(value)
    && Number(value) >= minimum
    && Number(value) <= maximum
  );
}

/**
 * The shortest duration a schedule may have: the web's rule for a newly
 * entered time when the task is new (`persisted` is null) or its time range
 * differs from the server's copy, and otherwise the range the server stores.
 * The quick edit gives the same value to its timing summary.
 */
export function minimumDurationMinutesFor(
  input: TaskScheduleSnapshot,
  persisted?: TaskScheduleSnapshot | null,
): number {
  if (persisted === undefined) return TASK_DURATION_MINUTES.min;
  if (persisted === null) return MIN_SCHEDULE_INPUT_MINUTES;
  return TASK_TIMING_FIELDS.some((field) => input[field] !== persisted[field])
    ? MIN_SCHEDULE_INPUT_MINUTES
    : TASK_DURATION_MINUTES.min;
}

function inputMode(input: TaskInput): ScheduleInputMode | null {
  const rawMode: unknown = input.schedule_input_mode;
  if (rawMode === undefined) {
    return hasValue(input.duration_minutes) ? "duration" : "end_time";
  }
  return typeof rawMode === "string"
    && SCHEDULE_INPUT_MODES.has(rawMode as ScheduleInputMode)
    ? rawMode as ScheduleInputMode
    : null;
}

function repeatFrequency(input: TaskInput): RepeatFrequency | null {
  const rawFrequency: unknown = input.repeat_frequency ?? "none";
  return typeof rawFrequency === "string"
    && REPEAT_FREQUENCIES.has(rawFrequency as RepeatFrequency)
    ? rawFrequency as RepeatFrequency
    : null;
}

function repeatEndType(input: TaskInput): RepeatEndType | null {
  const rawEndType: unknown = input.repeat_end_type ?? "never";
  return typeof rawEndType === "string"
    && REPEAT_END_TYPES.has(rawEndType as RepeatEndType)
    ? rawEndType as RepeatEndType
    : null;
}

/**
 * Validate and canonicalize the scheduling portion of a TaskInput before it is
 * sent to the API.
 *
 * No date or clock values are invented for Inbox and due-only tasks. A date
 * and a time range are independent API concepts: date-only tasks and complete
 * time ranges without a date remain valid. Only partial time shapes fail.
 */
export function validateTaskScheduleInput(
  input: TaskInput,
  options: TaskScheduleValidationOptions = {},
): TaskScheduleValidationResult {
  const errors: TaskScheduleFieldErrors = {};
  const value: TaskInput = { ...input };
  const mode = inputMode(input);
  const minimumDuration = minimumDurationMinutesFor(input, options.persisted);

  if (!mode) {
    errors.schedule_input_mode = t("시간 입력 방식을 확인해 주세요.");
  }

  const hasScheduledDate = hasValue(input.scheduled_date);
  const hasStartTime = hasValue(input.start_time);
  const hasEndTime = hasValue(input.end_time);
  const hasEndDayOffset = input.end_day_offset !== undefined;
  const hasDuration = hasValue(input.duration_minutes);

  const scheduledDateIsValid = (
    hasScheduledDate
    && parseIsoDate(input.scheduled_date) !== null
  );
  if (hasScheduledDate && !scheduledDateIsValid) {
    errors.scheduled_date = t("일정 날짜를 확인해 주세요.");
  }
  if (hasStartTime && !normalizeClockTime(input.start_time)) {
    errors.start_time = t("시작 시각을 확인해 주세요.");
  }
  if (
    hasEndDayOffset
    && input.end_day_offset !== 0
    && input.end_day_offset !== 1
  ) {
    errors.end_day_offset = t("종료 날짜 경계를 확인해 주세요.");
  }

  if (mode === "end_time") {
    if (hasStartTime && !hasEndTime) {
      errors.end_time = t("종료 시각을 입력해 주세요.");
    }
    if (!hasStartTime && hasEndTime) {
      errors.start_time = t("종료 시각과 함께 시작 시각을 입력해 주세요.");
    }
    if (hasEndTime && !normalizeClockTime(input.end_time)) {
      errors.end_time = t("종료 시각을 확인해 주세요.");
    }
  } else if (mode === "duration") {
    if (hasStartTime && !hasDuration) {
      errors.duration_minutes = t("소요 시간을 입력해 주세요.");
    }
    if (!hasStartTime && hasDuration) {
      errors.start_time = t("소요 시간과 함께 시작 시각을 입력해 주세요.");
    }
    if (hasDuration) {
      const duration = validateDurationMinutes(
        input.duration_minutes,
        minimumDuration,
      );
      if (!duration.valid) {
        errors.duration_minutes = duration.message;
      }
    }
  }

  const hasCompleteTimingInput = (
    mode !== null
    && hasStartTime
    && (
      (mode === "end_time" && hasEndTime)
      || (mode === "duration" && hasDuration)
    )
  );

  const timingFieldsAreValid = (
    !errors.start_time
    && (
      mode === "duration"
        ? !errors.duration_minutes
        : !errors.end_time
    )
    && !errors.end_day_offset
  );

  if (hasCompleteTimingInput && mode && timingFieldsAreValid) {
    const timing = resolveScheduleTiming({
      mode: mode === "end_time" ? "end-time" : "duration",
      startTime: input.start_time,
      endTime: input.end_time,
      endDayOffset:
        mode === "end_time" ? input.end_day_offset : undefined,
      durationMinutes: input.duration_minutes,
      minimumDurationMinutes: minimumDuration,
    });

    if (!timing.valid) {
      if (timing.code === "invalid-start-time") {
        errors.start_time = timing.message;
      } else if (timing.code === "end-day-offset-mismatch") {
        errors.end_day_offset = timing.message;
      } else if (mode === "duration") {
        errors.duration_minutes = timing.message;
      } else {
        errors.end_time = timing.message;
      }
    } else {
      value.schedule_input_mode = mode;
      value.start_time = timing.value.startTime;
      value.end_time = timing.value.endTime;
      value.end_day_offset = timing.value.endDayOffset;
      value.duration_minutes = timing.value.durationMinutes;
      value.estimate_minutes = timing.value.durationMinutes;
    }
  } else {
    // Inactive values survive while the editor is open, but must not turn a
    // date-only or Inbox task into a partial schedule at the API boundary.
    if (mode === "end_time" && !hasStartTime && !hasEndTime && hasDuration) {
      value.duration_minutes = null;
    }
    if (mode === "duration" && !hasStartTime && !hasDuration && hasEndTime) {
      value.end_time = null;
    }
    if (
      hasOwn(input, "end_day_offset")
      && !hasStartTime
      && !hasEndTime
      && !hasDuration
      && !errors.end_day_offset
    ) {
      value.end_day_offset = 0;
    }
  }

  const rawReminderEnabled: unknown = input.reminder_enabled ?? false;
  if (typeof rawReminderEnabled !== "boolean") {
    errors.reminder_enabled = t("알림 설정 저장 여부를 확인해 주세요.");
  } else if (rawReminderEnabled) {
    if (!scheduledDateIsValid || !hasStartTime || errors.start_time) {
      errors.reminder_enabled = t(
        "알림을 사용하려면 일정 날짜와 시작 시각을 입력해 주세요.",
      );
    }
    if (
      !isIntegerInRange(
        input.reminder_offset_minutes,
        0,
        MAX_REMINDER_OFFSET_MINUTES,
      )
    ) {
      errors.reminder_offset_minutes = t(
        "알림 시점은 0분 이상 525600분 이하의 정수여야 합니다.",
      );
    }
  } else if (hasValue(input.reminder_offset_minutes)) {
    value.reminder_offset_minutes = null;
  }

  const frequency = repeatFrequency(input);
  const endType = repeatEndType(input);
  const hasRepeatMetadata = (
    hasOwn(input, "repeat_frequency")
    || hasOwn(input, "repeat_interval")
    || hasOwn(input, "repeat_end_type")
    || hasOwn(input, "repeat_end_date")
    || hasOwn(input, "repeat_end_count")
  );

  if (!frequency) {
    errors.repeat_frequency = t("반복 주기를 확인해 주세요.");
  }
  if (!endType) {
    errors.repeat_end_type = t("반복 종료 조건을 확인해 주세요.");
  }

  if (frequency === "none") {
    if (hasRepeatMetadata) {
      value.repeat_frequency = "none";
      value.repeat_interval = 1;
      value.repeat_end_type = "never";
      value.repeat_end_date = null;
      value.repeat_end_count = null;
    }
  } else if (frequency) {
    if (!scheduledDateIsValid) {
      errors.repeat_frequency = t("반복할 일에는 일정 날짜가 필요합니다.");
    }

    const interval: unknown = input.repeat_interval ?? 1;
    if (!isIntegerInRange(interval, 1, MAX_REPEAT_INTERVAL)) {
      errors.repeat_interval = t(
        "반복 간격은 1 이상 365 이하의 정수여야 합니다.",
      );
    }

    if (endType === "date") {
      const endDate = input.repeat_end_date;
      if (!parseIsoDate(endDate)) {
        errors.repeat_end_date = t("반복 종료 날짜를 확인해 주세요.");
      } else if (
        scheduledDateIsValid
        && typeof input.scheduled_date === "string"
        && typeof endDate === "string"
        && endDate < input.scheduled_date
      ) {
        errors.repeat_end_date = t(
          "반복 종료 날짜는 일정 날짜보다 빠를 수 없습니다.",
        );
      }
      value.repeat_end_count = null;
    } else if (endType === "count") {
      if (
        !isIntegerInRange(
          input.repeat_end_count,
          1,
          MAX_REPEAT_END_COUNT,
        )
      ) {
        errors.repeat_end_count = t(
          "반복 횟수는 1 이상 10000 이하의 정수여야 합니다.",
        );
      }
      value.repeat_end_date = null;
    } else if (endType === "never") {
      value.repeat_end_date = null;
      value.repeat_end_count = null;
    }
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }
  return { valid: true, value, errors: {} };
}

/**
 * Whether a draft's schedule may be sent, judged against the server's copy
 * the draft is based on. After a 409 the draft is rebased on the other
 * device's copy and sent again in the same save, so a range that the merge
 * shortened is new input and keeps the web's minimum, while a short range the
 * server stored, left as it is, stays valid.
 */
export function taskDraftScheduleIsValid(draft: {
  values: TaskInput;
  persisted: TaskScheduleSnapshot;
}): boolean {
  return validateTaskScheduleInput(draft.values, {
    persisted: draft.persisted,
  }).valid;
}
