/**
 * Timer display is derived from server timestamps. The browser interval only
 * causes a re-render and never becomes the source of elapsed time.
 *
 * @param {{status:string, accumulated_seconds:number, segment_started_at:string|null}|null} timer
 * @param {number} [nowMs]
 */
export function elapsedTimerSeconds(timer, nowMs = Date.now()) {
  if (!timer) return 0;
  const accumulated = Math.max(0, Math.floor(Number(timer.accumulated_seconds) || 0));
  if (timer.status !== "running" || !timer.segment_started_at) return accumulated;

  const segmentStart = Date.parse(timer.segment_started_at);
  if (!Number.isFinite(segmentStart)) return accumulated;
  const liveSegment = Math.max(0, Math.floor((nowMs - segmentStart) / 1000));
  return accumulated + liveSegment;
}

/**
 * Advance a server-calculated elapsed baseline only for display. Monotonic time
 * avoids changes to the device wall clock affecting the running timer.
 *
 * @param {{status:string}|null} timer
 * @param {number} elapsedAtObservation
 * @param {number} observedAtMonotonicMs
 * @param {number} nowMonotonicMs
 */
export function elapsedFromServerObservation(
  timer,
  elapsedAtObservation,
  observedAtMonotonicMs,
  nowMonotonicMs,
) {
  const baseline = Math.max(0, Math.floor(Number(elapsedAtObservation) || 0));
  if (!timer || timer.status !== "running") return baseline;
  const delta = Math.max(0, Math.floor((nowMonotonicMs - observedAtMonotonicMs) / 1000));
  return baseline + delta;
}

/**
 * Prefer the server's explicit elapsed value. server_now is a compatibility
 * fallback that still avoids comparing server timestamps with the device clock.
 *
 * @param {{timer:{status:string, accumulated_seconds:number, segment_started_at:string|null}|null, server_now?:string, elapsed_seconds?:number}} snapshot
 */
export function snapshotElapsedSeconds(snapshot) {
  if (!snapshot.timer) return 0;
  if (Number.isFinite(snapshot.elapsed_seconds)) {
    return Math.max(0, Math.floor(Number(snapshot.elapsed_seconds)));
  }
  if (snapshot.timer.status !== "running" || !snapshot.timer.segment_started_at) {
    return Math.max(0, Math.floor(Number(snapshot.timer.accumulated_seconds) || 0));
  }
  const serverNow = Date.parse(snapshot.server_now ?? "");
  if (!Number.isFinite(serverNow)) return snapshot.timer.accumulated_seconds;
  return elapsedTimerSeconds(snapshot.timer, serverNow);
}

/** @param {number} seconds */
export function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;
  return [hours, minutes, remainingSeconds]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

/**
 * @param {{isSecureContext?:boolean, documentPictureInPicture?:{requestWindow?:unknown}}|null|undefined} environment
 */
export function documentPipAvailability(environment) {
  if (!environment?.isSecureContext) {
    return {
      supported: false,
      reason: "데스크톱 펫 창은 HTTPS 또는 localhost에서만 열 수 있습니다.",
    };
  }
  if (typeof environment.documentPictureInPicture?.requestWindow !== "function") {
    return {
      supported: false,
      reason: "이 브라우저는 Document Picture-in-Picture를 지원하지 않아 페이지 안 펫을 계속 표시합니다.",
    };
  }
  return { supported: true, reason: "" };
}

/** @param {string} timeZone */
export function isValidTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {number} timestampMs
 * @param {string} timeZone
 */
function zonedParts(timestampMs, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    calendar: "iso8601",
    numberingSystem: "latn",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(timestampMs));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

/** @param {number} value */
function twoDigits(value) {
  return String(value).padStart(2, "0");
}

/**
 * @param {string} timeZone
 * @param {number} [nowMs]
 */
export function todayInTimeZone(timeZone, nowMs = Date.now()) {
  const parts = zonedParts(nowMs, timeZone);
  return `${parts.year}-${twoDigits(parts.month)}-${twoDigits(parts.day)}`;
}

/**
 * Convert an instant to the value expected by datetime-local in a specific IANA
 * zone. datetime-local deliberately has no offset, so the zone stays explicit
 * at this boundary.
 *
 * @param {string|null|undefined} value
 * @param {string} timeZone
 */
export function dateTimeLocalValue(value, timeZone) {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  const parts = zonedParts(parsed.getTime(), timeZone);
  return `${parts.year}-${twoDigits(parts.month)}-${twoDigits(parts.day)}T${twoDigits(parts.hour)}:${twoDigits(parts.minute)}`;
}

/**
 * Interpret a datetime-local value inside the user's IANA time zone. Invalid
 * wall times during a DST spring-forward gap return null instead of silently
 * shifting the deadline.
 *
 * @param {string} value
 * @param {string} timeZone
 */
export function localDateTimeToIso(value, timeZone) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match || !isValidTimeZone(timeZone)) return null;
  const target = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] ?? 0),
  };
  const wallClockAsUtc = Date.UTC(
    target.year,
    target.month - 1,
    target.day,
    target.hour,
    target.minute,
    target.second,
  );
  const normalized = new Date(wallClockAsUtc);
  if (
    normalized.getUTCFullYear() !== target.year ||
    normalized.getUTCMonth() + 1 !== target.month ||
    normalized.getUTCDate() !== target.day ||
    normalized.getUTCHours() !== target.hour ||
    normalized.getUTCMinutes() !== target.minute
  ) return null;

  const offsets = new Set();
  for (const probe of [wallClockAsUtc - 129_600_000, wallClockAsUtc, wallClockAsUtc + 129_600_000]) {
    const parts = zonedParts(probe, timeZone);
    const representedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    offsets.add(representedAsUtc - Math.floor(probe / 1000) * 1000);
  }

  const candidates = [...offsets]
    .map((offset) => wallClockAsUtc - Number(offset))
    .filter((candidate) => {
      const parts = zonedParts(candidate, timeZone);
      return Object.entries(target).every(([key, expected]) => parts[key] === expected);
    })
    .sort((a, b) => a - b);
  return candidates.length ? new Date(candidates[0]).toISOString() : null;
}

/**
 * @param {string} value
 * @param {string} timeZone
 * @param {string} [locale]
 */
export function formatDateTimeInTimeZone(value, timeZone, locale = "ko-KR") {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}
