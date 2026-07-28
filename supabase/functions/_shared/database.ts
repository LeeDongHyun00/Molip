const CONTROLLED_DATABASE_MESSAGE_PATTERN = /^MOLIP_[A-Z_]+:\s*(.+)$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMER_SNAPSHOT_KEYS = new Set([
  "timer",
  "server_now",
  "elapsed_seconds",
  "revision",
  "updated_at",
]);
const TIMER_KEYS = new Set([
  "id",
  "task_id",
  "status",
  "started_at",
  "segment_started_at",
  "accumulated_seconds",
]);

export function controlledDatabaseMessage(
  message: string,
  fallback: string,
): string {
  const match = CONTROLLED_DATABASE_MESSAGE_PATTERN.exec(message);
  if (!match) return fallback;

  const controlled = match[1].trim();
  if (
    !controlled ||
    controlled.length > 240 ||
    /(?:select|insert|update|delete)\s/i.test(controlled)
  ) {
    return fallback;
  }
  return controlled;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" &&
    value.length <= 64 &&
    Number.isFinite(Date.parse(value));
}

function isTimerSnapshot(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  if (
    Object.keys(value).some((key) => !TIMER_SNAPSHOT_KEYS.has(key)) ||
    !Number.isSafeInteger(value.revision) ||
    (value.revision as number) < 0 ||
    !Number.isSafeInteger(value.elapsed_seconds) ||
    (value.elapsed_seconds as number) < 0 ||
    !isTimestamp(value.server_now) ||
    !isTimestamp(value.updated_at)
  ) {
    return false;
  }

  const timer = value.timer;
  if (timer === null) return true;
  if (!isRecord(timer)) return false;
  return !Object.keys(timer).some((key) => !TIMER_KEYS.has(key)) &&
    typeof timer.id === "string" &&
    UUID_PATTERN.test(timer.id) &&
    typeof timer.task_id === "string" &&
    UUID_PATTERN.test(timer.task_id) &&
    (timer.status === "running" || timer.status === "paused") &&
    isTimestamp(timer.started_at) &&
    (timer.segment_started_at === null ||
      isTimestamp(timer.segment_started_at)) &&
    Number.isSafeInteger(timer.accumulated_seconds) &&
    (timer.accumulated_seconds as number) >= 0;
}

/**
 * Database DETAIL is private by default. A controlled focus conflict may expose
 * only a fully validated canonical timer snapshot so a stale client can
 * converge immediately without learning schema or SQL internals.
 */
export function controlledDatabaseDetails(
  message: string,
  details: string | undefined,
): { current: Record<string, unknown> } | undefined {
  if (
    !message.startsWith("MOLIP_CONFLICT:") ||
    !details ||
    details.length > 4096
  ) {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(details);
    if (
      !isRecord(parsed) ||
      Object.keys(parsed).some((key) => key !== "current") ||
      !isTimerSnapshot(parsed.current)
    ) {
      return undefined;
    }
    return { current: parsed.current };
  } catch {
    return undefined;
  }
}
