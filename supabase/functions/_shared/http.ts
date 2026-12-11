import { reportServerError } from "./error-reporting.ts";

export interface RequestContext {
  requestId: string;
  origin: string | null;
  allowedOrigin: string | null;
  /** Request method and query-free path, kept for operator logs only. */
  method?: string;
  path?: string;
  /** performance.now() at context creation, for duration logging. */
  startedAt?: number;
}

const SLOW_REQUEST_MS = 3_000;
const MAX_LOGGED_STACK_FRAMES = 12;

export function requestLogPath(url: string): string {
  try {
    return new URL(url).pathname.slice(0, 200);
  } catch {
    return "";
  }
}

/**
 * Keeps only stack frame lines. The first line of a V8 stack repeats the error
 * message, which may quote database or user content, so it is never logged.
 */
export function redactedStackFrames(stack: string | undefined): string[] {
  if (!stack) return [];
  const frames: string[] = [];
  for (const line of stack.split("\n")) {
    if (!/^\s+at\s/.test(line)) continue;
    // Drop query strings inside frame URLs but keep the trailing line:column.
    frames.push(
      line.trim().replace(/\?[^\s)]*?(?=:\d+:\d+\)?$|\)|$)/, ""),
    );
    if (frames.length >= MAX_LOGGED_STACK_FRAMES) break;
  }
  return frames;
}

function requestDurationMs(context: RequestContext): number | undefined {
  if (context.startedAt === undefined) return undefined;
  return Math.round(performance.now() - context.startedAt);
}

/** Emits one structured warning for requests that exceed the slow threshold. */
export function logSlowRequest(context: RequestContext, status: number): void {
  const durationMs = requestDurationMs(context);
  if (durationMs === undefined || durationMs < SLOW_REQUEST_MS) return;
  console.warn(JSON.stringify({
    request_id: context.requestId,
    method: context.method ?? "UNKNOWN",
    path: context.path ?? "",
    status,
    duration_ms: durationMs,
    slow: true,
  }));
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly headers?: HeadersInit;
  readonly logCategory?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
    headers?: HeadersInit,
    logCategory?: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
    this.logCategory = logCategory;
  }
}

export function internalError(
  logCategory?: string,
  message = "The request could not be completed",
): ApiError {
  const error = new ApiError(
    500,
    "internal_error",
    message,
    undefined,
    undefined,
    logCategory,
  );
  // The log and Sentry lead with the first frame, so it names the caller.
  Error.captureStackTrace(error, internalError);
  return error;
}

const LOCAL_DEVELOPMENT_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
] as const;

function configuredOrigins(): Set<string> {
  const raw = Deno.env.get("ALLOWED_ORIGINS");
  const entries = raw?.split(",").map((entry) => entry.trim()).filter(Boolean);
  const origins = entries?.length ? entries : [...LOCAL_DEVELOPMENT_ORIGINS];
  const parsed = new Set<string>();

  for (const entry of origins) {
    if (entry === "*") {
      throw new ApiError(
        500,
        "configuration_error",
        "ALLOWED_ORIGINS must contain explicit origins, not a wildcard",
      );
    }

    try {
      const url = new URL(entry);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        (url.pathname !== "/" && url.pathname !== "") ||
        url.search ||
        url.hash
      ) {
        throw new Error("not an origin");
      }
      parsed.add(url.origin);
    } catch {
      throw new ApiError(
        500,
        "configuration_error",
        "ALLOWED_ORIGINS contains an invalid origin",
      );
    }
  }

  return parsed;
}

export function createRequestContext(request: Request): RequestContext {
  const origin = request.headers.get("origin");
  const allowedOrigin = origin && configuredOrigins().has(origin)
    ? origin
    : null;
  return {
    requestId: crypto.randomUUID(),
    origin,
    allowedOrigin,
    method: request.method,
    path: requestLogPath(request.url),
    startedAt: performance.now(),
  };
}

export function requireAllowedOrigin(context: RequestContext): void {
  if (context.origin && !context.allowedOrigin) {
    throw new ApiError(
      403,
      "origin_not_allowed",
      "Request origin is not allowed",
    );
  }
}

// The MCP route sets headers on the SDK's response itself and reads this list
// too, so a browser can read Retry-After and WWW-Authenticate on every answer.
export const CORS_EXPOSED_HEADERS =
  "x-request-id, retry-after, www-authenticate";

function responseHeaders(
  context: RequestContext,
  extraHeaders?: HeadersInit,
): Headers {
  const headers = new Headers(extraHeaders);
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-request-id", context.requestId);
  headers.append("vary", "Origin");

  if (context.allowedOrigin) {
    headers.set("access-control-allow-origin", context.allowedOrigin);
    headers.set("access-control-allow-credentials", "true");
    headers.set(
      "access-control-expose-headers",
      CORS_EXPOSED_HEADERS,
    );
  }

  return headers;
}

export function jsonResponse(
  context: RequestContext,
  body: unknown,
  status = 200,
  extraHeaders?: HeadersInit,
): Response {
  const headers = responseHeaders(context, extraHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

export function emptyResponse(
  context: RequestContext,
  status = 204,
  extraHeaders?: HeadersInit,
): Response {
  return new Response(null, {
    status,
    headers: responseHeaders(context, extraHeaders),
  });
}

export function optionsResponse(context: RequestContext): Response {
  requireAllowedOrigin(context);
  return emptyResponse(context, 204, {
    // PUT is only PUT /push/subscriptions, an upsert by endpoint.
    "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "access-control-allow-headers":
      "authorization, content-type, idempotency-key, apikey, x-client-info, mcp-protocol-version",
    "access-control-max-age": "600",
  });
}

export function errorResponse(
  context: RequestContext,
  error: unknown,
): Response {
  const apiError = error instanceof ApiError ? error : internalError();

  if (!(error instanceof ApiError) || apiError.status >= 500) {
    const category = error instanceof ApiError
      ? error.logCategory ?? error.name
      : error instanceof Error
      ? error.name
      : "NonError";
    const errorName = error instanceof Error ? error.name : "NonError";
    const durationMs = requestDurationMs(context);
    // Message text is deliberately absent: it can quote database or user
    // content. Frames, method, path, and latency are enough to locate a bug.
    console.error(JSON.stringify({
      request_id: context.requestId,
      method: context.method ?? "UNKNOWN",
      path: context.path ?? "",
      status: apiError.status,
      code: apiError.code,
      category,
      error_name: errorName,
      duration_ms: durationMs,
      stack: error instanceof Error ? redactedStackFrames(error.stack) : [],
    }));
    // The same fields go to Sentry when SENTRY_DSN is set. Only an ApiError's
    // developer-written message is included, and it is redacted again there.
    reportServerError({
      requestId: context.requestId,
      method: context.method ?? "UNKNOWN",
      path: context.path ?? "",
      status: apiError.status,
      code: apiError.code,
      category,
      errorName,
      message: error instanceof ApiError ? error.message : undefined,
      stack: error instanceof Error ? error.stack : undefined,
      durationMs,
    });
  }

  return jsonResponse(
    context,
    {
      error: {
        code: apiError.code,
        message: apiError.message,
        ...(apiError.details === undefined
          ? {}
          : { details: apiError.details }),
      },
    },
    apiError.status,
    apiError.headers,
  );
}
