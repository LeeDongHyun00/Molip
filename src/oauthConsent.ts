export const OAUTH_CONSENT_PATH = "/oauth/consent";
export const OAUTH_CONSENT_RETURN_TTL_MS = 10 * 60 * 1_000;

const AUTHORIZATION_ID_PARAMETER = "authorization_id";
const OAUTH_CONSENT_RETURN_STORAGE_KEY = "molip.oauth-consent-return.v1";
const safeAuthorizationIdPattern = /^[A-Za-z0-9._~-]+$/;
// Same ceiling as the API decoder applies to broker URLs.
const MAX_CLIENT_REDIRECT_LENGTH = 2_048;
const loopbackHostnames = new Set(["localhost", "127.0.0.1", "[::1]"]);
// The authority exactly as written: a loopback name, an optional port in its
// canonical form (no leading zero, so no :0 or :080), then the path, the
// query or the end. No userinfo, no trailing dot, no other case.
const loopbackHttpAuthority =
  /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::[1-9]\d{0,4})?(?=[/?]|$)/;

interface ConsentLocation {
  origin: string;
  pathname: string;
  search: string;
}

interface ConsentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface StoredConsentReturn {
  authorizationId: string;
  createdAt: number;
}

export type OAuthConsentRequest =
  | {
    authorizationId: string;
    source: "query" | "storage";
  }
  | {
    authorizationId: null;
    reason: "invalid" | "missing";
  };

export interface OAuthClientRedirect {
  url: URL;
  /** Host with its port, for display only. */
  host: string;
  /** The redirect returns to an app on the user's own computer. */
  loopback: boolean;
}

function browserSessionStorage(): ConsentStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function isSafeOAuthAuthorizationId(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= 512
    && safeAuthorizationIdPattern.test(value);
}

export function isOAuthConsentPath(pathname: string): boolean {
  return pathname.replace(/\/+$/, "") === OAUTH_CONSENT_PATH;
}

export function oauthConsentReturnTarget(
  origin: string,
  authorizationId: string,
): string {
  if (!isSafeOAuthAuthorizationId(authorizationId)) {
    throw new RangeError("Invalid OAuth authorization ID");
  }
  const target = new URL(OAUTH_CONSENT_PATH, origin);
  target.searchParams.set(AUTHORIZATION_ID_PARAMETER, authorizationId);
  return target.toString();
}

export function canonicalOAuthConsentReturnTarget(
  value: string,
  origin: string,
): string | null {
  try {
    const target = new URL(value, origin);
    const ids = target.searchParams.getAll(AUTHORIZATION_ID_PARAMETER);
    const onlyAuthorizationId = [...target.searchParams].length === 1;
    if (
      target.origin !== origin
      || target.pathname !== OAUTH_CONSENT_PATH
      || target.hash !== ""
      || ids.length !== 1
      || !onlyAuthorizationId
      || !isSafeOAuthAuthorizationId(ids[0])
    ) {
      return null;
    }
    return oauthConsentReturnTarget(origin, ids[0]);
  } catch {
    return null;
  }
}

export function rememberOAuthConsentAuthorization(
  authorizationId: string,
  storage: ConsentStorage | null = browserSessionStorage(),
  now = Date.now(),
): void {
  if (!storage || !isSafeOAuthAuthorizationId(authorizationId)) return;
  const value: StoredConsentReturn = { authorizationId, createdAt: now };
  try {
    storage.setItem(OAUTH_CONSENT_RETURN_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // If session storage is unavailable, the query parameter remains canonical.
  }
}

export function clearOAuthConsentAuthorization(
  storage: ConsentStorage | null = browserSessionStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(OAUTH_CONSENT_RETURN_STORAGE_KEY);
  } catch {
    // A blocked storage implementation cannot retain a usable return record.
  }
}

function restoredAuthorizationId(
  storage: ConsentStorage | null,
  now: number,
): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(OAUTH_CONSENT_RETURN_STORAGE_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<StoredConsentReturn>;
    const current = typeof stored.createdAt === "number"
      && Number.isFinite(stored.createdAt)
      && stored.createdAt <= now
      && now - stored.createdAt <= OAUTH_CONSENT_RETURN_TTL_MS
      && isSafeOAuthAuthorizationId(stored.authorizationId);
    if (!current) {
      storage.removeItem(OAUTH_CONSENT_RETURN_STORAGE_KEY);
      return null;
    }
    return isSafeOAuthAuthorizationId(stored.authorizationId)
      ? stored.authorizationId
      : null;
  } catch {
    clearOAuthConsentAuthorization(storage);
    return null;
  }
}

export function resolveOAuthConsentRequest(
  location: ConsentLocation,
  storage: ConsentStorage | null = browserSessionStorage(),
  now = Date.now(),
): OAuthConsentRequest {
  if (!isOAuthConsentPath(location.pathname)) {
    return { authorizationId: null, reason: "invalid" };
  }

  const ids = new URLSearchParams(location.search).getAll(
    AUTHORIZATION_ID_PARAMETER,
  );
  if (ids.length > 0) {
    if (ids.length !== 1 || !isSafeOAuthAuthorizationId(ids[0])) {
      clearOAuthConsentAuthorization(storage);
      return { authorizationId: null, reason: "invalid" };
    }
    rememberOAuthConsentAuthorization(ids[0], storage, now);
    return { authorizationId: ids[0], source: "query" };
  }

  const restored = restoredAuthorizationId(storage, now);
  return restored
    ? { authorizationId: restored, source: "storage" }
    : { authorizationId: null, reason: "missing" };
}

/**
 * The one rule for where a consent decision may send the browser; every check
 * of a client redirect uses it. Returns null for anything else.
 *
 * HTTPS is accepted for any host: the broker only hands out the redirect a
 * client registered. Native and command-line clients cannot receive an HTTPS
 * callback, so they listen on a loopback port instead (RFC 8252 §7.3), which
 * is why plain http is accepted for localhost, 127.0.0.1 and [::1] only. That
 * authority is matched as written rather than as parsed, because the URL
 * parser folds look-alikes (LOCALHOST, 127.1, 0x7f.0.0.1, 127.0.0.1 with a
 * trailing dot, [0:0:0:0:0:0:0:1], embedded tabs, ports such as :080) into
 * those names; any other spelling is a malformed or tampered redirect. A raw
 * "#" is refused for both schemes, because url.hash hides an empty fragment.
 *
 * `loopback` is for display. It checks the parsed name, so LOCALHOST or 127.1
 * over HTTPS still get the this-computer warning, but over HTTPS it flags only
 * those three names: other loopback spellings such as 127.0.0.2 or
 * *.localhost can only be registered by the operator.
 */
export function parseOAuthClientRedirect(
  value: string,
): OAuthClientRedirect | null {
  if (
    typeof value !== "string"
    || value.length === 0
    || value.length > MAX_CLIENT_REDIRECT_LENGTH
    || value.includes("#")
  ) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username !== "" || url.password !== "" || url.hash !== "") {
    return null;
  }
  if (url.protocol === "https:") {
    return {
      url,
      host: url.host,
      loopback: loopbackHostnames.has(url.hostname),
    };
  }
  if (url.protocol !== "http:") return null;
  const authority = loopbackHttpAuthority.exec(value);
  if (!authority || url.hostname !== authority[1]) return null;
  return { url, host: url.host, loopback: true };
}
