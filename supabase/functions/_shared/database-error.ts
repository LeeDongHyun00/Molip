import {
  controlledDatabaseDetails,
  controlledDatabaseMessage,
} from "./database.ts";
import { ApiError } from "./http.ts";

export interface DatabaseError {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
}

export function databaseError(
  error: DatabaseError,
  resource?: string,
): ApiError {
  const message = error.message ?? "";
  const lowerMessage = message.toLowerCase();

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
