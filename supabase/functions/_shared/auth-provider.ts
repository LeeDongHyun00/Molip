import { ApiError } from "./http.ts";

function objectValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function hasOnlyProvider(
  claims: unknown,
  expectedProvider: "google" | "email",
): boolean {
  const payload = objectValue(claims);
  const appMetadata = objectValue(payload?.app_metadata);
  if (appMetadata?.provider !== expectedProvider) return false;

  const providers = appMetadata.providers;
  return Array.isArray(providers) &&
    providers.length === 1 &&
    providers[0] === expectedProvider;
}

export function hasGoogleOnlyProvider(claims: unknown): boolean {
  return hasOnlyProvider(claims, "google");
}

export function requireGoogleOnlyAuthProvider(claims: unknown): void {
  if (hasGoogleOnlyProvider(claims)) return;

  // Use 401 so clients discard a previously valid email session instead of
  // leaving the app in an authenticated-but-permanently-forbidden state.
  throw new ApiError(
    401,
    "authentication_provider_not_allowed",
    "Google authentication is required",
  );
}
