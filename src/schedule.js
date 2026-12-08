import { intlLocale, translate as t } from "./i18nRuntime.js";
import { dateTimeFormat } from "./intlCache.js";

const MINUTES_PER_DAY = 24 * 60;

/** @param {number} value */
function twoDigits(value) {
  return String(value).padStart(2, "0");
}

/** @param {number} value @param {number} divisor */
function positiveModulo(value, divisor) {
  return ((value % divisor) + divisor) % divisor;
}

/**
 * Parse a 24-hour database time into the parts used by the segmented clock UI.
 * Seconds are accepted for PostgreSQL compatibility and intentionally discarded.
 *
 * @param {string|null|undefined} value
 * @returns {{hour12:number, minute:number, period:"AM"|"PM"}|null}
 */
export function parseClockTime(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) return null;

  const hour24 = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] === undefined ? 0 : Number(match[3]);
  if (
    !Number.isInteger(hour24) ||
    hour24 < 0 ||
    hour24 > 23 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59 ||
    !Number.isInteger(second) ||
    second < 0 ||
    second > 59
  ) return null;

  return {
    hour12: hour24 % 12 || 12,
    minute,
    period: hour24 < 12 ? "AM" : "PM",
  };
}

/**
 * Compose segmented 12-hour parts into a canonical HH:MM database value.
 *
 * @param {number} hour12
 * @param {number} minute
 * @param {"AM"|"PM"} period
 */
export function composeClockTime(hour12, minute, period) {
  if (
    !Number.isInteger(hour12) ||
    hour12 < 1 ||
    hour12 > 12 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59 ||
    !["AM", "PM"].includes(period)
  ) return null;

  const hour24 = (hour12 % 12) + (period === "PM" ? 12 : 0);
  return `${twoDigits(hour24)}:${twoDigits(minute)}`;
}

/**
 * Normalize HH:MM[:SS] into the HH:MM value sent to the API.
 *
 * @param {string|null|undefined} value
 */
export function normalizeClockTime(value) {
  const parsed = parseClockTime(value);
  return parsed
    ? composeClockTime(parsed.hour12, parsed.minute, parsed.period)
    : null;
}

/** @param {string} value */
function clockMinutes(value) {
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}

/**
 * Infer the civil day containing an end clock. A clock earlier than its start
 * belongs to the following day; equal clocks remain deliberately ambiguous.
 *
 * @param {string|null|undefined} startTime
 * @param {string|null|undefined} endTime
 * @returns {0|1|null}
 */
export function scheduleEndDayOffset(startTime, endTime) {
  const start = normalizeClockTime(startTime);
  const end = normalizeClockTime(endTime);
  if (!start || !end) return null;

  const startMinutes = clockMinutes(start);
  const endMinutes = clockMinutes(end);
  if (startMinutes === endMinutes) return null;
  return endMinutes < startMinutes ? 1 : 0;
}

/**
 * Calculate a strictly positive civil plan duration shorter than 24 hours.
 * When the offset is omitted, an earlier end clock is inferred as next day.
 *
 * @param {string|null|undefined} startTime
 * @param {string|null|undefined} endTime
 * @param {0|1} [endDayOffset]
 */
export function plannedMinutesBetween(startTime, endTime, endDayOffset) {
  const start = normalizeClockTime(startTime);
  const end = normalizeClockTime(endTime);
  const inferredOffset = scheduleEndDayOffset(start, end);
  if (!start || !end || inferredOffset === null) return null;
  if (
    endDayOffset !== undefined
    && (endDayOffset !== inferredOffset)
  ) return null;

  const duration =
    clockMinutes(end) + inferredOffset * MINUTES_PER_DAY - clockMinutes(start);
  return duration > 0 && duration < MINUTES_PER_DAY ? duration : null;
}

/**
 * Prefer the persisted time range over the legacy estimate so every timer and
 * task surface resolves the same planned duration.
 *
 * @param {{
 *   start_time?: string|null,
 *   end_time?: string|null,
 *   end_day_offset?: 0|1,
 *   estimate_minutes?: number|null
 * }|null|undefined} task
 */
export function plannedTaskMinutes(task) {
  const scheduledMinutes = plannedMinutesBetween(
    task?.start_time,
    task?.end_time,
    task?.end_day_offset,
  );
  if (scheduledMinutes !== null) return scheduledMinutes;

  const legacyEstimate = Number(task?.estimate_minutes);
  return Number.isFinite(legacyEstimate)
    ? Math.max(0, Math.round(legacyEstimate))
    : 0;
}

/**
 * Step one segmented clock part. Parts rotate independently so keyboard edits
 * do not unexpectedly change another field.
 *
 * @param {string|null|undefined} value
 * @param {"hour"|"minute"|"period"} part
 * @param {number} [amount]
 */
export function stepClockTime(value, part, amount = 1) {
  const parsed = parseClockTime(value);
  if (!parsed || !Number.isInteger(amount)) return null;

  if (part === "hour") {
    parsed.hour12 = positiveModulo(parsed.hour12 - 1 + amount, 12) + 1;
  } else if (part === "minute") {
    parsed.minute = positiveModulo(parsed.minute + amount, 60);
  } else if (part === "period") {
    if (positiveModulo(amount, 2) === 1) {
      parsed.period = parsed.period === "AM" ? "PM" : "AM";
    }
  } else {
    return null;
  }

  return composeClockTime(parsed.hour12, parsed.minute, parsed.period);
}

/**
 * Add minutes to a clock value and wrap at midnight. This is useful for
 * deriving an initial end time; same-day validity remains the form's concern.
 *
 * @param {string|null|undefined} value
 * @param {number} minutes
 */
export function addMinutesToClock(value, minutes) {
  const normalized = normalizeClockTime(value);
  if (!normalized || !Number.isInteger(minutes)) return null;
  const current =
    Number(normalized.slice(0, 2)) * 60 + Number(normalized.slice(3, 5));
  const next = positiveModulo(current + minutes, MINUTES_PER_DAY);
  return `${twoDigits(Math.floor(next / 60))}:${twoDigits(next % 60)}`;
}

/** @param {number} year @param {number} month */
function daysInMonth(year, month) {
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month, 0);
  return date.getUTCDate();
}

/** @param {{year:number, month:number, day:number}} parts */
function formatIsoDate(parts) {
  return `${String(parts.year).padStart(4, "0")}-${twoDigits(parts.month)}-${twoDigits(parts.day)}`;
}

/**
 * Parse and validate an ISO civil date without using the device time zone.
 *
 * @param {string|null|undefined} value
 * @returns {{year:number, month:number, day:number}|null}
 */
export function parseIsoDate(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const parts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
  if (
    !Number.isInteger(parts.year) ||
    parts.year < 1 ||
    parts.year > 9999 ||
    !Number.isInteger(parts.month) ||
    parts.month < 1 ||
    parts.month > 12 ||
    !Number.isInteger(parts.day) ||
    parts.day < 1 ||
    parts.day > daysInMonth(parts.year, parts.month)
  ) return null;
  return parts;
}

/**
 * Replace a visible date segment, clamping it to the real calendar. Changing
 * the month also clamps the existing day (for example, Jan 31 → Feb 28).
 *
 * @param {string|null|undefined} value
 * @param {"month"|"day"} part
 * @param {number} nextValue
 */
export function changeIsoDatePart(value, part, nextValue) {
  const parsed = parseIsoDate(value);
  if (!parsed || !Number.isInteger(nextValue)) return null;

  if (part === "month") {
    parsed.month = Math.min(12, Math.max(1, nextValue));
    parsed.day = Math.min(parsed.day, daysInMonth(parsed.year, parsed.month));
  } else if (part === "day") {
    parsed.day = Math.min(
      daysInMonth(parsed.year, parsed.month),
      Math.max(1, nextValue),
    );
  } else {
    return null;
  }

  return formatIsoDate(parsed);
}

/**
 * Step a month or day through real calendar boundaries. Month stepping keeps
 * the day when possible and clamps it otherwise; day stepping crosses months
 * and years using UTC-only civil-date math.
 *
 * @param {string|null|undefined} value
 * @param {"month"|"day"} part
 * @param {number} [amount]
 */
export function stepIsoDatePart(value, part, amount = 1) {
  const parsed = parseIsoDate(value);
  if (!parsed || !Number.isInteger(amount)) return null;

  if (part === "month") {
    const monthIndex = parsed.year * 12 + parsed.month - 1 + amount;
    const year = Math.floor(monthIndex / 12);
    const month = positiveModulo(monthIndex, 12) + 1;
    if (year < 1 || year > 9999) return null;
    return formatIsoDate({
      year,
      month,
      day: Math.min(parsed.day, daysInMonth(year, month)),
    });
  }

  if (part !== "day") return null;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(parsed.year, parsed.month - 1, parsed.day);
  date.setUTCDate(date.getUTCDate() + amount);
  const year = date.getUTCFullYear();
  if (year < 1 || year > 9999) return null;
  return formatIsoDate({
    year,
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  });
}

// The web's rule for a time a person enters. Stored tasks may be shorter:
// TASK_DURATION_MINUTES in supabase/functions/_shared/data-contract.ts is the
// range the server keeps, and data-contract.test.mjs ties these values to it.
export const MIN_SCHEDULE_INPUT_MINUTES = 5;
export const MAX_SCHEDULE_DURATION_MINUTES = MINUTES_PER_DAY - 1;

/** @template T @param {T} value */
function valid(value) {
  return { valid: true, value };
}

/** @param {string} code @param {string} message */
function invalid(code, message) {
  return { valid: false, code, message };
}

/**
 * Validate a user-entered duration independently from its start time.
 *
 * @param {unknown} value
 * @param {number} [minimum] Shortest accepted length. A schedule the server
 *   already stores is checked against the storage contract's shorter minimum.
 * @returns {{valid:true,value:number}|{valid:false,code:string,message:string}}
 */
export function validateDurationMinutes(
  value,
  minimum = MIN_SCHEDULE_INPUT_MINUTES,
) {
  if (
    !Number.isInteger(value)
    || value < minimum
    || value > MAX_SCHEDULE_DURATION_MINUTES
  ) {
    return invalid(
      "duration-out-of-range",
      t(
        "소요 시간은 {minimum}분 이상 {maximum}분 이하여야 합니다.",
        {
          minimum,
          maximum: MAX_SCHEDULE_DURATION_MINUTES,
        },
      ),
    );
  }
  return valid(value);
}

/** @param {number} value */
function formatClockMinutes(value) {
  const normalized = positiveModulo(value, MINUTES_PER_DAY);
  return `${twoDigits(Math.floor(normalized / 60))}:${twoDigits(normalized % 60)}`;
}

/**
 * Resolve either end-time or duration input into one canonical civil
 * schedule. Both the derived end time and duration are returned so switching
 * input modes never loses information.
 *
 * @param {{
 *   mode:"end-time"|"duration",
 *   startTime:string|null|undefined,
 *   endTime?:string|null,
 *   endDayOffset?:0|1,
 *   durationMinutes?:number|null,
 *   minimumDurationMinutes?:number
 * }} input `minimumDurationMinutes` defaults to the rule for a newly entered
 *   time (see validateDurationMinutes).
 * @returns {{
 *   valid:true,
 *   value:{
 *     inputMode:"end-time"|"duration",
 *     startTime:string,
 *     endTime:string,
 *     endDayOffset:0|1,
 *     durationMinutes:number
 *   }
 * }|{valid:false,code:string,message:string}}
 */
export function resolveScheduleTiming(input) {
  if (!input || !["end-time", "duration"].includes(input.mode)) {
    return invalid("invalid-input-mode", t("시간 입력 방식을 확인해 주세요."));
  }

  const startTime = normalizeClockTime(input.startTime);
  if (!startTime) {
    return invalid("invalid-start-time", t("시작 시각을 확인해 주세요."));
  }
  const startMinutes = clockMinutes(startTime);

  if (input.mode === "end-time") {
    const endTime = normalizeClockTime(input.endTime);
    if (!endTime) {
      return invalid("invalid-end-time", t("종료 시각을 확인해 주세요."));
    }

    const inferredOffset = scheduleEndDayOffset(startTime, endTime);
    if (inferredOffset === null) {
      return invalid(
        "equal-time-boundary",
        t("시작 시각과 종료 시각은 같을 수 없습니다."),
      );
    }
    if (
      input.endDayOffset !== undefined
      && input.endDayOffset !== inferredOffset
    ) {
      return invalid(
        "end-day-offset-mismatch",
        t("종료 날짜 경계를 다시 확인해 주세요."),
      );
    }

    const duration = validateDurationMinutes(
      clockMinutes(endTime)
        + inferredOffset * MINUTES_PER_DAY
        - startMinutes,
      input.minimumDurationMinutes,
    );
    if (!duration.valid) return duration;
    return valid({
      inputMode: "end-time",
      startTime,
      endTime,
      endDayOffset: inferredOffset,
      durationMinutes: duration.value,
    });
  }

  const duration = validateDurationMinutes(
    input.durationMinutes,
    input.minimumDurationMinutes,
  );
  if (!duration.valid) return duration;
  const endMinutes = startMinutes + duration.value;

  return valid({
    inputMode: "duration",
    startTime,
    endTime: formatClockMinutes(endMinutes),
    endDayOffset: endMinutes >= MINUTES_PER_DAY ? 1 : 0,
    durationMinutes: duration.value,
  });
}

/**
 * Move a schedule's start while preserving its current civil duration.
 *
 * @param {{
 *   startTime:string|null|undefined,
 *   endTime:string|null|undefined,
 *   endDayOffset?:0|1,
 *   nextStartTime:string|null|undefined
 * }} input
 */
export function shiftScheduleStartPreservingDuration(input) {
  const durationMinutes = plannedMinutesBetween(
    input?.startTime,
    input?.endTime,
    input?.endDayOffset,
  );
  if (durationMinutes === null) {
    return invalid(
      "invalid-current-timing",
      t("현재 시작 시각과 종료 시각을 확인해 주세요."),
    );
  }
  return resolveScheduleTiming({
    mode: "duration",
    startTime: input?.nextStartTime,
    durationMinutes,
  });
}

/**
 * Validate an absolute civil reminder without applying the device time zone.
 * A reminder must be strictly earlier than the scheduled start; reminders on
 * previous dates are valid.
 *
 * @param {{
 *   scheduleDate:string|null|undefined,
 *   startTime:string|null|undefined,
 *   reminderDate:string|null|undefined,
 *   reminderTime:string|null|undefined
 * }} input
 * @returns {{
 *   valid:true,
 *   value:{
 *     scheduleDate:string,
 *     startTime:string,
 *     reminderDate:string,
 *     reminderTime:string
 *   }
 * }|{valid:false,code:string,message:string}}
 */
export function validateReminderBeforeStart(input) {
  if (!parseIsoDate(input?.scheduleDate)) {
    return invalid("invalid-schedule-date", t("일정 날짜를 확인해 주세요."));
  }
  const startTime = normalizeClockTime(input?.startTime);
  if (!startTime) {
    return invalid("invalid-start-time", t("시작 시각을 확인해 주세요."));
  }
  if (!parseIsoDate(input?.reminderDate)) {
    return invalid("invalid-reminder-date", t("알림 날짜를 확인해 주세요."));
  }
  const reminderTime = normalizeClockTime(input?.reminderTime);
  if (!reminderTime) {
    return invalid("invalid-reminder-time", t("알림 시각을 확인해 주세요."));
  }

  const scheduleDate = input.scheduleDate;
  const reminderDate = input.reminderDate;
  const scheduledStart = `${scheduleDate}T${startTime}`;
  const reminderAt = `${reminderDate}T${reminderTime}`;
  if (reminderAt >= scheduledStart) {
    return invalid(
      "reminder-not-before-start",
      t("알림은 일정 시작 전으로 설정해 주세요."),
    );
  }

  return valid({
    scheduleDate,
    startTime,
    reminderDate,
    reminderTime,
  });
}

const RECURRENCE_FREQUENCIES = ["daily", "weekly", "monthly", "yearly"];
const RECURRENCE_PRESETS = ["none", ...RECURRENCE_FREQUENCIES, "custom"];
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
function weekdayName(day) {
  return dateTimeFormat(intlLocale(), {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2024, 0, 7 + day)));
}

/** @param {unknown} values */
function normalizeWeekdays(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  if (
    values.some(
      (value) => !Number.isInteger(value) || value < 0 || value > 6,
    )
  ) return null;
  const unique = new Set(values);
  return WEEKDAY_ORDER.filter((weekday) => unique.has(weekday));
}

/**
 * Normalize recurrence presets and validate custom weekly/end rules.
 *
 * @param {{
 *   preset:"none"|"daily"|"weekly"|"monthly"|"yearly"|"custom",
 *   frequency?:"daily"|"weekly"|"monthly"|"yearly",
 *   interval?:number,
 *   weekdays?:number[],
 *   end?:
 *     |{type:"never"}
 *     |{type:"until",date:string}
 *     |{type:"count",count:number}
 * }} input
 * @param {string} startDate
 * @returns {{
 *   valid:true,
 *   value:null|{
 *     frequency:"daily"|"weekly"|"monthly"|"yearly",
 *     interval:number,
 *     weekdays:number[],
 *     end:
 *       |{type:"never"}
 *       |{type:"until",date:string}
 *       |{type:"count",count:number}
 *   }
 * }|{valid:false,code:string,message:string}}
 */
export function validateRecurrence(input, startDate) {
  if (!input || !RECURRENCE_PRESETS.includes(input.preset)) {
    return invalid("invalid-recurrence-preset", t("반복 방식을 확인해 주세요."));
  }
  if (input.preset === "none") return valid(null);
  if (!parseIsoDate(startDate)) {
    return invalid(
      "invalid-recurrence-start",
      t("반복 시작 날짜를 확인해 주세요."),
    );
  }

  const frequency =
    input.preset === "custom" ? input.frequency : input.preset;
  if (!RECURRENCE_FREQUENCIES.includes(frequency)) {
    return invalid(
      "invalid-recurrence-frequency",
      t("반복 주기를 확인해 주세요."),
    );
  }

  const interval = input.preset === "custom" ? input.interval ?? 1 : 1;
  if (!Number.isInteger(interval) || interval < 1 || interval > 99) {
    return invalid(
      "invalid-recurrence-interval",
      t("반복 간격은 1 이상 99 이하의 정수여야 합니다."),
    );
  }

  let weekdays = [];
  if (frequency === "weekly") {
    const normalized = normalizeWeekdays(input.weekdays);
    if (!normalized) {
      return invalid(
        "invalid-recurrence-weekdays",
        t("매주 반복할 요일을 하나 이상 선택해 주세요."),
      );
    }
    weekdays = normalized;
  }

  const end = input.end ?? { type: "never" };
  if (!end || !["never", "until", "count"].includes(end.type)) {
    return invalid(
      "invalid-recurrence-end",
      t("반복 종료 조건을 확인해 주세요."),
    );
  }
  if (end.type === "until") {
    if (!parseIsoDate(end.date)) {
      return invalid(
        "invalid-recurrence-until",
        t("반복 종료 날짜를 확인해 주세요."),
      );
    }
    if (end.date < startDate) {
      return invalid(
        "recurrence-until-before-start",
        t("반복 종료 날짜는 시작 날짜보다 빠를 수 없습니다."),
      );
    }
  }
  if (
    end.type === "count"
    && (
      !Number.isInteger(end.count)
      || end.count < 1
      || end.count > 999
    )
  ) {
    return invalid(
      "invalid-recurrence-count",
      t("반복 횟수는 1 이상 999 이하의 정수여야 합니다."),
    );
  }

  return valid({
    frequency,
    interval,
    weekdays,
    end:
      end.type === "until"
        ? { type: "until", date: end.date }
        : end.type === "count"
          ? { type: "count", count: end.count }
          : { type: "never" },
  });
}

/** @param {number} minutes */
function formatMinuteDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  if (hours === 0) return t("{minutes}분", { minutes: remaining });
  if (remaining === 0) return t("{hours}시간", { hours });
  return t("{hours}시간 {minutes}분", { hours, minutes: remaining });
}

/**
 * Format a canonical timing value without depending on the device locale.
 *
 * @param {{
 *   startTime:string,
 *   endTime:string,
 *   endDayOffset?:0|1,
 *   durationMinutes?:number,
 *   minimumDurationMinutes?:number
 * }} timing
 */
export function formatScheduleTimingSummary(timing) {
  const resolved = resolveScheduleTiming({
    mode: "end-time",
    startTime: timing?.startTime,
    endTime: timing?.endTime,
    endDayOffset: timing?.endDayOffset,
    minimumDurationMinutes: timing?.minimumDurationMinutes,
  });
  if (!resolved.valid) return null;
  const endLabel = resolved.value.endDayOffset === 1
    ? t("다음 날 {time}", { time: resolved.value.endTime })
    : resolved.value.endTime;
  return `${resolved.value.startTime}–${endLabel} · ${formatMinuteDuration(resolved.value.durationMinutes)}`;
}

/**
 * Format a normalized recurrence rule for compact task and editor surfaces.
 *
 * @param {{
 *   frequency:"daily"|"weekly"|"monthly"|"yearly",
 *   interval:number,
 *   weekdays:number[],
 *   end:
 *     |{type:"never"}
 *     |{type:"until",date:string}
 *     |{type:"count",count:number}
 * }|null} rule
 */
export function formatRecurrenceSummary(rule) {
  if (rule === null) return t("반복 안 함");
  if (
    !rule
    || !RECURRENCE_FREQUENCIES.includes(rule.frequency)
    || !Number.isInteger(rule.interval)
    || rule.interval < 1
  ) return null;

  let summary;
  if (rule.frequency === "daily") {
    summary = rule.interval === 1
      ? t("매일")
      : t("{interval}일마다", { interval: rule.interval });
  } else if (rule.frequency === "weekly") {
    const weekdays = normalizeWeekdays(rule.weekdays);
    if (!weekdays) return null;
    const prefix = rule.interval === 1
      ? t("매주")
      : t("{interval}주마다", { interval: rule.interval });
    summary = `${prefix} ${weekdays.map(weekdayName).join("·")}`;
  } else if (rule.frequency === "monthly") {
    summary = rule.interval === 1
      ? t("매월")
      : t("{interval}개월마다", { interval: rule.interval });
  } else {
    summary = rule.interval === 1
      ? t("매년")
      : t("{interval}년마다", { interval: rule.interval });
  }

  if (rule.end?.type === "until" && parseIsoDate(rule.end.date)) {
    const date = parseIsoDate(rule.end.date);
    return t(
      "{summary} · {year}. {month}. {day}.까지",
      {
        summary,
        year: date.year,
        month: date.month,
        day: date.day,
      },
    );
  }
  if (
    rule.end?.type === "count"
    && Number.isInteger(rule.end.count)
    && rule.end.count > 0
  ) {
    return t("{summary} · {count}회", {
      summary,
      count: rule.end.count,
    });
  }
  if (rule.end?.type !== "never") return null;
  return summary;
}
