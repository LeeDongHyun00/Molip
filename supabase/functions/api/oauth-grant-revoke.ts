import { ApiError } from "../_shared/http.ts";
import {
  readBoundedRequestBody,
  validationError,
} from "../_shared/validation.ts";

const OAUTH_GRANT_REVOKE_MAX_DRAIN_BYTES = 16 * 1024;

export interface OAuthGrantRevocationResponse {
  disconnected: true;
}

export async function requireEmptyOAuthGrantRevokeBody(
  request: Request,
): Promise<void> {
  const body = await readBoundedRequestBody(request, {
    maxBytes: 0,
    retainText: false,
    maxDrainBytes: OAUTH_GRANT_REVOKE_MAX_DRAIN_BYTES,
  });

  if (body.failure === "timeout") {
    throw new ApiError(
      408,
      "request_timeout",
      "Request body was not received in time",
    );
  }
  if (body.failure === "stream_error") {
    throw new ApiError(
      400,
      "invalid_request_body",
      "Request body could not be read",
    );
  }
  if (body.byteLength > 0 || body.failure === "drain_limit") {
    throw validationError("Request body must be empty");
  }
}

export function parseOAuthGrantRevocationResponse(
  value: unknown,
): OAuthGrantRevocationResponse {
  if (
    typeof value !== "object" || value === null || Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    (value as Record<string, unknown>).disconnected !== true
  ) {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
      undefined,
      undefined,
      "oauth_response:grant_revoke",
    );
  }
  return { disconnected: true };
}
