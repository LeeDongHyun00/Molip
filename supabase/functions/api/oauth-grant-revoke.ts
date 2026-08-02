import { ApiError } from "../_shared/http.ts";
import { validationError } from "../_shared/validation.ts";

export interface OAuthGrantRevocationResponse {
  disconnected: true;
}

export async function requireEmptyOAuthGrantRevokeBody(
  request: Request,
): Promise<void> {
  const reader = request.body?.getReader();
  if (!reader) return;

  let hasContent = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > 0) hasContent = true;
    }
  } finally {
    reader.releaseLock();
  }

  if (hasContent) {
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
