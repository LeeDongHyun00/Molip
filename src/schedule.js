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

/**
 * Calculate a strictly positive, same-day plan duration.
 *
 * @param {string|null|undefined} startTime
 * @param {string|null|undefined} endTime
 */
export function plannedMinutesBetween(startTime, endTime) {
  const start = parseClockTime(startTime);
  const end = parseClockTime(endTime);
  if (!start || !end) return null;

  const startCanonical = composeClockTime(start.hour12, start.minute, start.period);
  const endCanonical = composeClockTime(end.hour12, end.minute, end.period);
  if (!startCanonical || !endCanonical) return null;

  const startMinutes =
    Number(startCanonical.slice(0, 2)) * 60 + Number(startCanonical.slice(3, 5));
  const endMinutes =
    Number(endCanonical.slice(0, 2)) * 60 + Number(endCanonical.slice(3, 5));
  const duration = endMinutes - startMinutes;
  return duration > 0 ? duration : null;
}

/**
 * Prefer the persisted time range over the legacy estimate so every timer and
 * task surface resolves the same planned duration.
 *
 * @param {{
 *   start_time?: string|null,
 *   end_time?: string|null,
 *   estimate_minutes?: number|null
 * }|null|undefined} task
 */
export function plannedTaskMinutes(task) {
  const scheduledMinutes = plannedMinutesBetween(
    task?.start_time,
    task?.end_time,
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
