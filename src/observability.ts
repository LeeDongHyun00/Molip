import { translate as t } from "./i18n";

export interface ClientErrorContext {
  source: string;
  componentStack?: string;
  extra?: Record<string, unknown>;
}

export interface ClientErrorEvent {
  message: string;
  name: string;
  stack?: string;
  context: ClientErrorContext;
  path: string;
  occurredAt: string;
}

const CLIENT_ERROR_EVENT = "molip:client-error";

/**
 * Browser error reporting without an SDK. The report shape follows the Sentry
 * event schema so a DSN alone is enough to ship errors, and any HTTPS endpoint
 * can receive the same JSON. Reports never carry query strings, task content,
 * or unbounded payloads: the sink is for engineers, not for user data.
 */
export interface StackFrame {
  filename: string;
  function?: string;
  lineno?: number;
  colno?: number;
}

export interface ErrorReport {
  event_id: string;
  timestamp: string;
  level: "error";
  platform: "javascript";
  release?: string;
  environment: string;
  exception: {
    values: Array<{
      type: string;
      value: string;
      stacktrace?: { frames: StackFrame[] };
    }>;
  };
  tags: Record<string, string>;
  extra: Record<string, unknown>;
  request: { url: string };
}

export interface SentryDsn {
  envelopeUrl: string;
  publicKey: string;
}

export interface ErrorTransportOptions {
  sentryDsn?: string;
  endpoint?: string;
  fetch?: typeof fetch;
  release?: string;
  environment?: string;
  now?: () => number;
  randomId?: () => string;
  /** Upper bound of reports sent by one page session. */
  maxReportsPerSession?: number;
  /** Identical name+message+source pairs inside this window are dropped. */
  dedupeWindowMs?: number;
}

export interface ErrorTransport {
  readonly enabled: boolean;
  /** Returns true when a report was handed to the network layer. */
  send(event: ClientErrorEvent): boolean;
}

const REPORTER_NAME = "molip.client";
const REPORTER_VERSION = "1.0.0";
const MAX_STACK_FRAMES = 30;
const MAX_EXTRA_STRING_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 1_000;
const MAX_COMPONENT_STACK_LENGTH = 2_000;
const DEFAULT_MAX_REPORTS_PER_SESSION = 25;
const DEFAULT_DEDUPE_WINDOW_MS = 60_000;

function toError(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  if (typeof reason === "string") return new Error(reason);

  try {
    return new Error(JSON.stringify(reason));
  } catch {
    return new Error(t("알 수 없는 클라이언트 오류"));
  }
}

function currentPath(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname;
}

function currentUrl(): string {
  if (typeof window === "undefined") return "";
  return `${window.location.origin}${window.location.pathname}`;
}

function randomEventId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function stripQuery(value: string): string {
  const cut = value.search(/[?#]/);
  return cut === -1 ? value : value.slice(0, cut);
}

const JWT_PATTERN = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g;
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const UUID_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LONG_TOKEN_PATTERN = /[A-Za-z0-9_-]{32,}/g;
const LONG_NUMBER_PATTERN = /\d{6,}/g;
// Double quotes only: JSON values of a rejected payload use them, while V8
// property names in messages ("reading 'title'") use single quotes and stay.
const DOUBLE_QUOTED_PATTERN = /"(?:[^"\\]|\\.){1,200}"/g;

/**
 * Masks values that identify a person before a report leaves the browser. The
 * privacy policy promises that error reports carry no emails or identifiers,
 * and a rejected promise can carry a whole API payload in its message.
 */
export function redactSensitiveText(value: string): string {
  return value
    .replace(JWT_PATTERN, "[token]")
    .replace(EMAIL_PATTERN, "[email]")
    .replace(UUID_PATTERN, "[id]")
    .replace(LONG_TOKEN_PATTERN, "[token]")
    .replace(LONG_NUMBER_PATTERN, "[number]")
    .replace(DOUBLE_QUOTED_PATTERN, "\"[value]\"");
}

export function parseSentryDsn(value: string | undefined): SentryDsn | null {
  const raw = value?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || !url.username) {
    return null;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const projectId = segments.pop();
  if (!projectId || !/^\d+$/.test(projectId)) return null;
  const prefix = segments.length ? `/${segments.join("/")}` : "";
  const query = new URLSearchParams({
    sentry_key: url.username,
    sentry_version: "7",
    sentry_client: `${REPORTER_NAME}/${REPORTER_VERSION}`,
  });
  return {
    publicKey: url.username,
    envelopeUrl:
      `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/?${query}`,
  };
}

const V8_FRAME = /^\s*at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?\s*$/;
const GECKO_FRAME = /^\s*(?:(.*?)@)?(.+?):(\d+):(\d+)\s*$/;

/** Parses V8 (Chrome, Edge, Node) and Gecko/JavaScriptCore stack formats. */
export function parseStackFrames(stack: string | undefined): StackFrame[] {
  if (!stack) return [];
  const frames: StackFrame[] = [];
  for (const line of stack.split("\n")) {
    const match = V8_FRAME.exec(line) ?? GECKO_FRAME.exec(line);
    if (!match) continue;
    const [, fn, filename, lineno, colno] = match;
    if (!filename || filename.startsWith("Error")) continue;
    frames.push({
      filename: stripQuery(filename),
      ...(fn && fn.trim() ? { function: fn.trim() } : {}),
      lineno: Number(lineno),
      colno: Number(colno),
    });
    if (frames.length >= MAX_STACK_FRAMES) break;
  }
  return frames;
}

function isPrimitive(value: unknown): value is string | number | boolean {
  return (
    typeof value === "string"
    || typeof value === "number"
    || typeof value === "boolean"
  );
}

/**
 * Keeps only primitive context values so a caller cannot accidentally attach
 * whole tasks, responses, or DOM nodes to a report.
 */
export function sanitizeExtra(
  extra: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (!extra) return result;
  for (const [key, value] of Object.entries(extra)) {
    if (value === null || value === undefined) {
      result[key] = value;
      continue;
    }
    if (isPrimitive(value)) {
      result[key] = typeof value === "string"
        ? redactSensitiveText(value).slice(0, MAX_EXTRA_STRING_LENGTH)
        : value;
      continue;
    }
    result[key] = `[${typeof value}]`;
  }
  return result;
}

export function buildErrorReport(
  event: ClientErrorEvent,
  options: {
    release?: string;
    environment: string;
    eventId: string;
  },
): ErrorReport {
  const frames = parseStackFrames(event.stack);
  const extra = sanitizeExtra(event.context.extra);
  if (event.context.componentStack) {
    extra.component_stack = event.context.componentStack
      .slice(0, MAX_COMPONENT_STACK_LENGTH);
  }
  return {
    event_id: options.eventId,
    timestamp: event.occurredAt,
    level: "error",
    platform: "javascript",
    ...(options.release ? { release: options.release } : {}),
    environment: options.environment,
    exception: {
      values: [{
        type: event.name || "Error",
        value: redactSensitiveText(event.message).slice(0, MAX_MESSAGE_LENGTH),
        ...(frames.length ? { stacktrace: { frames } } : {}),
      }],
    },
    tags: {
      source: event.context.source,
      path: redactSensitiveText(stripQuery(event.path)),
    },
    extra,
    request: { url: redactSensitiveText(stripQuery(currentUrl())) },
  };
}

export function sentryEnvelope(report: ErrorReport, sentAt: string): string {
  const header = JSON.stringify({
    event_id: report.event_id,
    sent_at: sentAt,
    sdk: { name: REPORTER_NAME, version: REPORTER_VERSION },
  });
  const item = JSON.stringify({ type: "event", content_type: "application/json" });
  return `${header}\n${item}\n${JSON.stringify(report)}\n`;
}

export function createErrorTransport(
  options: ErrorTransportOptions = {},
): ErrorTransport {
  const dsn = parseSentryDsn(options.sentryDsn);
  const endpoint = options.endpoint?.trim() || null;
  const fetchImplementation = options.fetch
    ?? (typeof fetch === "function"
      ? (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init)
      : null);
  const enabled = Boolean((dsn || endpoint) && fetchImplementation);
  const now = options.now ?? Date.now;
  const randomId = options.randomId ?? randomEventId;
  const maxReports = options.maxReportsPerSession
    ?? DEFAULT_MAX_REPORTS_PER_SESSION;
  const dedupeWindowMs = options.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS;
  const environment = options.environment ?? "production";
  const recentReports = new Map<string, number>();
  let sentCount = 0;

  function deliver(url: string, body: string, contentType: string): void {
    if (!fetchImplementation) return;
    try {
      const pending = fetchImplementation(url, {
        method: "POST",
        body,
        keepalive: true,
        mode: "cors",
        credentials: "omit",
        headers: { "content-type": contentType },
      });
      void Promise.resolve(pending).catch(() => {
        // Error reporting is best effort and must never surface its own failure.
      });
    } catch {
      // A synchronous fetch failure (for example an oversized keepalive body)
      // is dropped for the same reason.
    }
  }

  return {
    enabled,
    send(event) {
      if (!enabled) return false;
      if (sentCount >= maxReports) return false;
      const dedupeKey = `${event.name}|${event.message}|${event.context.source}`;
      const timestamp = now();
      const previous = recentReports.get(dedupeKey);
      if (previous !== undefined && timestamp - previous < dedupeWindowMs) {
        return false;
      }
      recentReports.set(dedupeKey, timestamp);
      if (recentReports.size > 64) {
        const oldest = recentReports.keys().next().value;
        if (oldest !== undefined) recentReports.delete(oldest);
      }

      const report = buildErrorReport(event, {
        release: options.release,
        environment,
        eventId: randomId(),
      });
      const sentAt = new Date(timestamp).toISOString();
      // text/plain keeps keepalive requests simple (no CORS preflight), which
      // matters when the report is sent while the page is unloading.
      if (dsn) {
        deliver(
          dsn.envelopeUrl,
          sentryEnvelope(report, sentAt),
          "text/plain;charset=UTF-8",
        );
      }
      if (endpoint) {
        deliver(endpoint, JSON.stringify(report), "text/plain;charset=UTF-8");
      }
      sentCount += 1;
      return true;
    },
  };
}

let activeTransport: ErrorTransport | null = null;

function defaultTransport(): ErrorTransport {
  if (activeTransport) return activeTransport;
  const env = import.meta.env;
  activeTransport = createErrorTransport({
    sentryDsn: env.VITE_SENTRY_DSN,
    endpoint: env.VITE_ERROR_REPORT_URL,
    release: env.VITE_APP_RELEASE?.trim() || undefined,
    environment: env.MODE,
  });
  return activeTransport;
}

/** Replaces the report sink; pass null to restore the environment default. */
export function configureErrorReporting(
  transport: ErrorTransport | null,
): void {
  activeTransport = transport;
}

export function reportClientError(
  reason: unknown,
  context: ClientErrorContext,
): ClientErrorEvent {
  const error = toError(reason);
  const event: ClientErrorEvent = {
    message: error.message,
    name: error.name,
    stack: error.stack,
    context,
    path: currentPath(),
    occurredAt: new Date().toISOString(),
  };

  console.error("[molip]", event);
  try {
    defaultTransport().send(event);
  } catch {
    // The console record above is the floor; the sink never throws upward.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<ClientErrorEvent>(CLIENT_ERROR_EVENT, { detail: event }),
    );
  }
  return event;
}

export function installGlobalErrorReporting(): () => void {
  const handleError = (event: ErrorEvent) => {
    reportClientError(event.error ?? event.message, {
      source: "window-error",
      extra: {
        filename: event.filename || undefined,
        line: event.lineno || undefined,
        column: event.colno || undefined,
      },
    });
  };
  const handleRejection = (event: PromiseRejectionEvent) => {
    reportClientError(event.reason, { source: "unhandled-rejection" });
  };

  window.addEventListener("error", handleError);
  window.addEventListener("unhandledrejection", handleRejection);

  return () => {
    window.removeEventListener("error", handleError);
    window.removeEventListener("unhandledrejection", handleRejection);
  };
}

export { CLIENT_ERROR_EVENT };
