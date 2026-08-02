export const OAUTH_CONSENT_PATH = "/oauth/consent";
export const OAUTH_CONSENT_RETURN_TTL_MS = 10 * 60 * 1_000;

const AUTHORIZATION_ID_PARAMETER = "authorization_id";
const OAUTH_CONSENT_RETURN_STORAGE_KEY = "molip.oauth-consent-return.v1";
const safeAuthorizationIdPattern = /^[A-Za-z0-9._~-]+$/;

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
