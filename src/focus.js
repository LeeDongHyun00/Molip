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
