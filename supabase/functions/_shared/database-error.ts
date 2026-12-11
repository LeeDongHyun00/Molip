import {
  controlledDatabaseDetails,
  controlledDatabaseMessage,
} from "./database.ts";
import { ApiError } from "./http.ts";
import {
  POSTGREST_DEADLINE_MESSAGE,
  UPSTREAM_RETRY_AFTER,
} from "./upstream-deadline.ts";

export interface DatabaseError {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
}

// The database cannot serve the request right now: statement timeout, too
// many connections, and PostgREST without a usable connection or schema cache
// (PGRST000-PGRST003). Class 08 (connection exceptions) is matched as a class
// because its codes are not contiguous.
const UNAVAILABLE_DATABASE_CODES = new Set([
  "57014",
  "53300",
  "PGRST000",
  "PGRST001",
  "PGRST002",
  "PGRST003",
]);
const CONNECTION_EXCEPTION_CODE = /^08[0-9A-Z]{3}$/;
// Functions that do not use _molip_require_user(), such as
// api_import_gpt_roadmap, still raise a missing profile with this text.
const LEGACY_PROFILE_MISSING_MESSAGE =
  "MOLIP_AUTH: Authenticated profile is unavailable";
// api_oauth_authorization_details raises this for an account without an
// email. Signing in again cannot fix that, so it stays a reported 500.
const MISSING_EMAIL_MESSAGE = "MOLIP_AUTH: Authenticated email is unavailable";

function unavailable(logCategory: string): ApiError {
  return new ApiError(
    503,
    "unavailable",
    "The service is temporarily unavailable. Try again shortly",
    undefined,
    { "retry-after": UPSTREAM_RETRY_AFTER },
    logCategory,
  );
}

export function databaseError(
  error: DatabaseError,
  resource?: string,
): ApiError {
  const message = error.message ?? "";
  const lowerMessage = message.toLowerCase();

  // postgrest-js answers a fetch that failed or hit its deadline with an empty
  // code and the transport's `${name}: ${message}`, while PostgREST's own
  // errors always carry a code. These come first so transport text is never
  // matched as a database message below.
  if (error.code === "") {
    return unavailable(
      message === POSTGREST_DEADLINE_MESSAGE
        ? "upstream_timeout"
        : "database:fetch_failed",
    );
  }
  if (
    error.code !== undefined &&
    (UNAVAILABLE_DATABASE_CODES.has(error.code) ||
      CONNECTION_EXCEPTION_CODE.test(error.code))
  ) {
    return unavailable(`database:${error.code}`);
  }
  // _molip_require_user() raises 28000 for a deleted account, which a JWT can
  // outlive, and for an account without its profile row, an operator fault
  // that is reported. A missing profile must not answer 401, or a client would
  // sign in again into the same failure. api_delete_account raises MOLIP_AUTH:
  // as 42501, which stays a 403 below.
  if (error.code === "28000") {
    if (
      message.startsWith("MOLIP_PROFILE_MISSING:") ||
      message === LEGACY_PROFILE_MISSING_MESSAGE
    ) {
      return new ApiError(
        500,
        "profile_missing",
        "User profile has not been initialized",
        undefined,
        undefined,
        "database:profile_missing",
      );
    }
    if (
      message.startsWith("MOLIP_AUTH:") &&
      message !== MISSING_EMAIL_MESSAGE
    ) {
      return new ApiError(401, "unauthorized", "Authentication required");
    }
  }

  if (message.startsWith("MOLIP_REAUTH:")) {
    return new ApiError(
      401,
      "reauth_required",
      "Sign in again before deleting your account",
    );
  }
  if (message.startsWith("MOLIP_CONSENT_REQUIRED:")) {
    return new ApiError(
      403,
      "consent_required",
      "Accept the current legal documents before using the service",
    );
  }
  if (message.startsWith("MOLIP_OAUTH_AUTHORIZATION_RATE_LIMIT:")) {
    return new ApiError(
      429,
      "rate_limited",
      "Too many authorization requests. Try again later",
      undefined,
      { "retry-after": "600" },
    );
  }
  if (message.startsWith("MOLIP_RATE_LIMIT:")) {
    return new ApiError(
      429,
      "rate_limited",
      "Too many roadmap imports. Try again later",
      undefined,
      { "retry-after": "3600" },
    );
  }
  if (message.startsWith("MOLIP_PLAN_QUOTA:")) {
    return new ApiError(
      429,
      "plan_quota_exceeded",
      "Today's plan generations are used up. Try again tomorrow",
    );
  }
  if (message.startsWith("MOLIP_PLAN_CAPACITY:")) {
    return new ApiError(
      503,
      "plan_generation_busy",
      "Plan generation is at capacity today. Try again later",
      undefined,
      { "retry-after": "3600" },
    );
  }
  if (message.startsWith("MOLIP_AI_CONSENT_REQUIRED:")) {
    return new ApiError(
      403,
      "ai_consent_required",
      "Accept sending goals to the model provider before generating plans",
    );
  }
  if (error.code === "PGRST116" || error.code === "P0002") {
    return new ApiError(
      404,
      "not_found",
      `${resource ?? "Resource"} not found`,
    );
  }
  if (
    error.code === "23505" ||
    error.code === "23503" ||
    error.code === "40001" ||
    lowerMessage.includes("molip_conflict:") ||
    lowerMessage.includes("already has an active timer") ||
    lowerMessage.includes("already paused") ||
    lowerMessage.includes("already running") ||
    lowerMessage.includes("no active timer") ||
    lowerMessage.includes("stop the active timer") ||
    lowerMessage.includes("different request")
  ) {
    return new ApiError(
      409,
      "conflict",
      controlledDatabaseMessage(
        message,
        "Request conflicts with current state",
      ),
      controlledDatabaseDetails(message, error.details),
    );
  }
  if (
    error.code === "23514" ||
    error.code === "22007" ||
    error.code === "22023" ||
    error.code === "22P02" ||
    error.code === "P0001"
  ) {
    if (lowerMessage.includes("not found")) {
      return new ApiError(
        404,
        "not_found",
        controlledDatabaseMessage(
          message,
          `${resource ?? "Resource"} not found`,
        ),
      );
    }
    return new ApiError(
      422,
      "validation_error",
      controlledDatabaseMessage(message, "Request data is invalid"),
    );
  }
  if (error.code === "42501") {
    return new ApiError(403, "forbidden", "Operation is not permitted");
  }

  return new ApiError(
    500,
    "internal_error",
    "The request could not be completed",
    undefined,
    undefined,
    error.code && /^[0-9A-Z]{5}$/.test(error.code)
      ? `database:${error.code}`
      : "database:unknown",
  );
}
