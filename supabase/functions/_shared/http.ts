export interface RequestContext {
  requestId: string;
  origin: string | null;
  allowedOrigin: string | null;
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
      "x-request-id, retry-after",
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
    "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "access-control-allow-headers":
      "authorization, content-type, idempotency-key, apikey, x-client-info",
    "access-control-max-age": "600",
  });
}

export function errorResponse(
  context: RequestContext,
  error: unknown,
): Response {
  const apiError = error instanceof ApiError ? error : new ApiError(
    500,
    "internal_error",
    "The request could not be completed",
  );

  if (!(error instanceof ApiError) || apiError.status >= 500) {
    console.error(JSON.stringify({
      request_id: context.requestId,
      code: apiError.code,
      category: error instanceof ApiError
        ? error.logCategory ?? error.name
        : error instanceof Error
        ? error.name
        : "NonError",
    }));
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
