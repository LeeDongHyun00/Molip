/**
 * Server-side error reporting for the Edge Function without an SDK.
 *
 * Events use the Sentry envelope format, so setting SENTRY_DSN is enough to turn
 * reporting on; without it nothing is sent. An event carries what the operator
 * log line already carries (request ID, method, route, status, error code,
 * category, stack frames) and never request bodies, headers, query strings,
 * user identifiers, or the raw message of an unexpected error: database and
 * runtime messages can quote user content, and the privacy policy promises that
 * error reports exclude it.
 */

export interface ServerErrorDetails {
  requestId: string;
  method: string;
  /** Query-free request path. Identifiers inside it are redacted here. */
  path: string;
  status: number;
  code: string;
  category: string;
  errorName: string;
  /**
   * Developer-written message of an ApiError. Messages of unexpected errors are
   * never passed in, and this one is still redacted before it leaves.
   */
  message?: string;
  stack?: string;
  durationMs?: number;
}

export interface SentryTarget {
  envelopeUrl: string;
  publicKey: string;
}

export interface ServerStackFrame {
  filename: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
}

export interface ServerErrorEvent {
  event_id: string;
  timestamp: string;
  level: "error";
  platform: "javascript";
  logger: string;
  release?: string;
  environment: string;
  transaction: string;
  exception: {
    values: Array<{
      type: string;
      value: string;
      stacktrace?: { frames: ServerStackFrame[] };
    }>;
  };
  tags: Record<string, string>;
  extra: Record<string, number>;
}

export interface ServerErrorReporterOptions {
  dsn?: string;
  environment?: string;
  release?: string;
  fetch?: typeof fetch;
  now?: () => number;
  randomId?: () => string;
  /** Keeps the isolate alive until delivery ends (EdgeRuntime.waitUntil). */
  waitUntil?: (promise: Promise<unknown>) => void;
  maxEventsPerMinute?: number;
  dedupeWindowMs?: number;
  timeoutMs?: number;
}

export interface ServerErrorReporter {
  readonly enabled: boolean;
  /** Returns true when an event was handed to the network layer. */
  report(details: ServerErrorDetails): boolean;
}

const CLIENT_NAME = "molip.edge";
const CLIENT_VERSION = "1.0.0";
const LOGGER = "molip.edge";
const MAX_FRAMES = 30;
const MAX_MESSAGE_LENGTH = 300;
const MAX_ROUTE_LENGTH = 200;
const DEFAULT_MAX_EVENTS_PER_MINUTE = 20;
const DEFAULT_DEDUPE_WINDOW_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 3_000;
const MAX_TRACKED_KEYS = 64;

export function parseSentryDsn(value: string | undefined): SentryTarget | null {
  const raw = value?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  // A DSN without TLS would send the public key and events in clear text.
  if (url.protocol !== "https:" || !url.username) return null;
  const segments = url.pathname.split("/").filter(Boolean);
  const projectId = segments.pop();
  if (!projectId || !/^\d+$/.test(projectId)) return null;
  const prefix = segments.length ? `/${segments.join("/")}` : "";
  const query = new URLSearchParams({
    sentry_key: url.username,
    sentry_version: "7",
    sentry_client: `${CLIENT_NAME}/${CLIENT_VERSION}`,
  });
  return {
    publicKey: url.username,
    envelopeUrl:
      `https://${url.host}${prefix}/api/${projectId}/envelope/?${query}`,
  };
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const JWT = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g;
const LONG_TOKEN = /[A-Za-z0-9_-]{32,}/g;
const LONG_NUMBER = /\d{6,}/g;
const QUOTED = /(["'`])(?:(?!\1).){1,200}\1/g;

/**
 * Removes values that can identify a person or carry user content: emails,
 * UUIDs (user, task, and project IDs), tokens, long numbers, and quoted values,
 * which is how PostgreSQL and runtime messages quote input.
 */
export function redactText(value: string): string {
  return value
    .replace(JWT, "[token]")
    .replace(EMAIL, "[email]")
    .replace(UUID, "[id]")
    .replace(LONG_TOKEN, "[token]")
    .replace(LONG_NUMBER, "[number]")
    .replace(QUOTED, "[value]")
    .slice(0, MAX_MESSAGE_LENGTH);
}

const UUID_SEGMENT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Turns `/api/v1/tasks/<uuid>` into `/api/v1/tasks/:id` so events group by route. */
export function normalizeRoute(path: string): string {
  const segments = path.split(/[?#]/)[0].split("/").map((segment) => {
    if (UUID_SEGMENT.test(segment)) return ":id";
    if (/^\d+$/.test(segment)) return ":n";
    if (/^[A-Za-z0-9_-]{24,}$/.test(segment)) return ":token";
    if (segment.includes("@")) return ":value";
    return segment;
  });
  return segments.join("/").slice(0, MAX_ROUTE_LENGTH) || "/";
}

const V8_FRAME = /^\s*at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?\s*$/;

function shortenFilename(filename: string): string {
  const withoutQuery = filename.replace(/[?#].*$/, "");
  const marker = withoutQuery.lastIndexOf("/functions/");
  return marker >= 0 ? withoutQuery.slice(marker + 1) : withoutQuery;
}

/**
 * Parses V8 frames and returns them oldest first, the order Sentry expects.
 * The first stack line repeats the error message, so it is never read.
 */
export function parseServerStack(
  stack: string | undefined,
): ServerStackFrame[] {
  if (!stack) return [];
  const frames: ServerStackFrame[] = [];
  for (const line of stack.split("\n")) {
    const match = V8_FRAME.exec(line);
    if (!match) continue;
    const [, fn, filename, lineno, colno] = match;
    if (!filename) continue;
    const shortName = shortenFilename(filename);
    frames.push({
      filename: shortName,
      ...(fn && fn.trim() ? { function: fn.trim() } : {}),
      lineno: Number(lineno),
      colno: Number(colno),
      in_app: shortName.startsWith("functions/"),
    });
    if (frames.length >= MAX_FRAMES) break;
  }
  return frames.reverse();
}

function exceptionValue(details: ServerErrorDetails): string {
  if (details.message) return `${details.code}: ${redactText(details.message)}`;
  return `${details.code} (${details.category})`;
}

export function buildServerEvent(
  details: ServerErrorDetails,
  options: {
    eventId: string;
    timestamp: string;
    environment: string;
    release?: string;
  },
): ServerErrorEvent {
  const route = normalizeRoute(details.path);
  const method = details.method.toUpperCase().slice(0, 16);
  const frames = parseServerStack(details.stack);
  const extra: Record<string, number> = {};
  if (details.durationMs !== undefined) extra.duration_ms = details.durationMs;
  return {
    event_id: options.eventId,
    timestamp: options.timestamp,
    level: "error",
    platform: "javascript",
    logger: LOGGER,
    ...(options.release ? { release: options.release } : {}),
    environment: options.environment,
    transaction: `${method} ${route}`,
    exception: {
      values: [{
        type: details.errorName || "Error",
        value: exceptionValue(details),
        ...(frames.length ? { stacktrace: { frames } } : {}),
      }],
    },
    tags: {
      request_id: details.requestId,
      method,
      route,
      status: String(details.status),
      code: details.code,
      category: details.category,
      runtime: "edge",
    },
    extra,
  };
}

export function serverEnvelope(
  event: ServerErrorEvent,
  sentAt: string,
): string {
  const header = JSON.stringify({
    event_id: event.event_id,
    sent_at: sentAt,
    sdk: { name: CLIENT_NAME, version: CLIENT_VERSION },
  });
  const item = JSON.stringify({
    type: "event",
    content_type: "application/json",
  });
  return `${header}\n${item}\n${JSON.stringify(event)}\n`;
}

function randomEventId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

export function createServerErrorReporter(
  options: ServerErrorReporterOptions = {},
): ServerErrorReporter {
  const target = parseSentryDsn(options.dsn);
  const fetchImplementation = options.fetch ??
    ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const enabled = target !== null;
  const now = options.now ?? Date.now;
  const randomId = options.randomId ?? randomEventId;
  const maxPerMinute = options.maxEventsPerMinute ??
    DEFAULT_MAX_EVENTS_PER_MINUTE;
  const dedupeWindowMs = options.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const environment = options.environment?.trim() || "production";
  const release = options.release?.trim() || undefined;
  const recent = new Map<string, number>();
  let windowStartedAt = 0;
  let sentInWindow = 0;

  function admit(details: ServerErrorDetails, timestamp: number): boolean {
    if (timestamp - windowStartedAt >= 60_000) {
      windowStartedAt = timestamp;
      sentInWindow = 0;
    }
    if (sentInWindow >= maxPerMinute) return false;
    const key = [
      details.errorName,
      details.code,
      details.status,
      normalizeRoute(details.path),
    ].join("|");
    const previous = recent.get(key);
    if (previous !== undefined && timestamp - previous < dedupeWindowMs) {
      return false;
    }
    recent.set(key, timestamp);
    if (recent.size > MAX_TRACKED_KEYS) {
      const oldest = recent.keys().next().value;
      if (oldest !== undefined) recent.delete(oldest);
    }
    sentInWindow += 1;
    return true;
  }

  return {
    enabled,
    report(details) {
      if (!target) return false;
      try {
        const timestamp = now();
        if (!admit(details, timestamp)) return false;
        const sentAt = new Date(timestamp).toISOString();
        const event = buildServerEvent(details, {
          eventId: randomId(),
          timestamp: sentAt,
          environment,
          release,
        });
        const delivery = Promise.resolve()
          .then(() =>
            fetchImplementation(target.envelopeUrl, {
              method: "POST",
              body: serverEnvelope(event, sentAt),
              headers: { "content-type": "application/x-sentry-envelope" },
              signal: AbortSignal.timeout(timeoutMs),
            })
          )
          .then(() => undefined)
          .catch(() => {
            // Reporting is best effort; its failure must never reach the caller.
          });
        options.waitUntil?.(delivery);
        return true;
      } catch {
        return false;
      }
    },
  };
}

type EdgeRuntimeGlobal = {
  EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void };
};

function edgeRuntimeWaitUntil():
  | ((promise: Promise<unknown>) => void)
  | undefined {
  const runtime = (globalThis as EdgeRuntimeGlobal).EdgeRuntime;
  const waitUntil = runtime?.waitUntil;
  return typeof waitUntil === "function"
    ? (promise) => waitUntil.call(runtime, promise)
    : undefined;
}

let activeReporter: ServerErrorReporter | null = null;

/** Replaces the process-wide reporter; tests pass null to restore the default. */
export function useServerErrorReporter(
  reporter: ServerErrorReporter | null,
): void {
  activeReporter = reporter;
}

function defaultReporter(): ServerErrorReporter {
  if (!activeReporter) {
    activeReporter = createServerErrorReporter({
      dsn: Deno.env.get("SENTRY_DSN"),
      environment: Deno.env.get("SENTRY_ENVIRONMENT"),
      release: Deno.env.get("SENTRY_RELEASE"),
      waitUntil: edgeRuntimeWaitUntil(),
    });
  }
  return activeReporter;
}

/** Never throws: a reporting problem must not change the API response. */
export function reportServerError(details: ServerErrorDetails): void {
  try {
    defaultReporter().report(details);
  } catch {
    // See above.
  }
}
