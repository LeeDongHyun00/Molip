import {
  createClient,
  type Session,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { translate as t } from "./i18n";

export const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? "")
  .trim()
  .replace(/\/+$/, "");
export const supabasePublishableKey =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "").trim();
export const SUPABASE_REQUEST_TIMEOUT_MS = 15_000;

export function createBoundedSupabaseFetch(
  fetchImplementation: typeof fetch,
  timeoutMs = SUPABASE_REQUEST_TIMEOUT_MS,
): typeof fetch {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new RangeError("timeoutMs must be a finite non-negative number");
  }
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const controller = new AbortController();
    const sourceSignal = init?.signal;
    const abortFromSource = () =>
      controller.abort(
        sourceSignal?.reason
          ?? new DOMException("Request was aborted", "AbortError"),
      );
    if (sourceSignal?.aborted) abortFromSource();
    else sourceSignal?.addEventListener("abort", abortFromSource, { once: true });

    const timer = setTimeout(
      () =>
        controller.abort(
          new DOMException("Supabase request timed out", "TimeoutError"),
        ),
      Math.min(timeoutMs, 2_147_483_647),
    );
    const aborted = new Promise<never>((_, reject) => {
      const rejectOnAbort = () =>
        reject(
          controller.signal.reason
            ?? new DOMException("Request was aborted", "AbortError"),
        );
      if (controller.signal.aborted) rejectOnAbort();
      else {
        controller.signal.addEventListener("abort", rejectOnAbort, {
          once: true,
        });
      }
    });

    try {
      return await Promise.race([
        fetchImplementation(input, { ...init, signal: controller.signal }),
        aborted,
      ]);
    } finally {
      clearTimeout(timer);
      sourceSignal?.removeEventListener("abort", abortFromSource);
    }
  }) as typeof fetch;
}

const supabaseFetch = createBoundedSupabaseFetch(
  (input, init) => globalThis.fetch(input, init),
);

function authStorageKey(url: string): string {
  try {
    const projectRef = new URL(url).hostname.split(".")[0];
    return projectRef ? `sb-${projectRef}-auth-token` : "molip-auth-token";
  } catch {
    return "molip-auth-token";
  }
}

export const legacySupabaseAuthStorageKey = authStorageKey(supabaseUrl);
export const supabaseAuthStorageKey =
  `${legacySupabaseAuthStorageKey}-molip-v2`;
export const legacyAuthRetirementRequiredStorageKey =
  `${supabaseAuthStorageKey}-legacy-retirement-required`;
export const legacyAuthRetirementCompletedStorageKey =
  `${supabaseAuthStorageKey}-legacy-retirement-completed`;

const authStorageLockName = `lock:${supabaseAuthStorageKey}:storage`;
const revokedSessionsStorageKey =
  `${supabaseAuthStorageKey}-molip-revoked-sessions`;
const REVOKED_SESSION_TTL_MS = 24 * 60 * 60_000;
const MAX_REVOKED_SESSION_TOMBSTONES = 32;
const fallbackAuthLocks = new Map<string, Promise<void>>();
const memoryAuthStorage = new Map<string, string>();
const scheduledLegacyRevocations = new Set<string>();
let lastObservedAuthLineage: AuthSessionLineage | null = null;

interface AuthSessionLineage {
  ownerId: string;
  sessionId: string | null;
}

interface RevokedSessionTombstone extends AuthSessionLineage {
  expiresAt: number;
}

function accessTokenClaims(
  accessToken: string,
): Record<string, unknown> | null {
  const payload = accessToken.split(".")[1];
  if (!payload) return null;
  try {
    const normalized = payload.replaceAll("-", "+").replaceAll("_", "/");
    const padded = normalized.padEnd(
      normalized.length + ((4 - normalized.length % 4) % 4),
      "=",
    );
    const value: unknown = JSON.parse(atob(padded));
    return value !== null && typeof value === "object"
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function authSessionLineage(session: Session): AuthSessionLineage | null {
  const ownerId = session.user?.id;
  if (!ownerId || typeof session.access_token !== "string") return null;
  const claims = accessTokenClaims(session.access_token);
  if (typeof claims?.sub === "string" && claims.sub !== ownerId) return null;
  return {
    ownerId,
    sessionId:
      typeof claims?.session_id === "string" ? claims.session_id : null,
  };
}

type AuthLockOutcome<Result> =
  | { ok: true; value: Result }
  | { ok: false; error: unknown };

async function captureAuthLockOutcome<Result>(
  action: () => Result | Promise<Result>,
): Promise<AuthLockOutcome<Result>> {
  try {
    return { ok: true, value: await action() };
  } catch (error) {
    return { ok: false, error };
  }
}

function unwrapAuthLockOutcome<Result>(
  outcome: AuthLockOutcome<Result>,
): Result {
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

async function withFallbackAuthLock<Result>(
  name: string,
  action: () => Result | Promise<Result>,
): Promise<Result> {
  const previous = fallbackAuthLocks.get(name);
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = () => resolve();
  });
  const tail = (previous ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => current);
  fallbackAuthLocks.set(name, tail);
  const cleanup = () => {
    release();
    void tail.finally(() => {
      if (fallbackAuthLocks.get(name) === tail) {
        fallbackAuthLocks.delete(name);
      }
    });
  };

  try {
    if (previous) await previous;
    return await action();
  } finally {
    cleanup();
  }
}

async function withNamedAuthLock<Result>(
  name: string,
  action: () => Result | Promise<Result>,
): Promise<Result> {
  if (
    typeof navigator !== "undefined"
    && navigator.locks
  ) {
    const outcome = await navigator.locks.request(
      name,
      { mode: "exclusive" },
      () => captureAuthLockOutcome(action),
    );
    return unwrapAuthLockOutcome(outcome);
  }

  return withFallbackAuthLock(name, action);
}

/**
 * Serialize only the short auth-storage operations. Password and ID-token
 * network requests remain outside this lock.
 */
export function withSupabaseAuthStorageLock<Result>(
  action: () => Result | Promise<Result>,
): Promise<Result> {
  return withNamedAuthLock(authStorageLockName, action);
}

function browserStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function readStorage(key: string): string | null {
  const storage = browserStorage();
  return storage ? storage.getItem(key) : memoryAuthStorage.get(key) ?? null;
}

function writeStorage(key: string, value: string): void {
  const storage = browserStorage();
  if (storage) storage.setItem(key, value);
  else memoryAuthStorage.set(key, value);
}

function removeStorage(key: string): void {
  const storage = browserStorage();
  if (storage) storage.removeItem(key);
  else memoryAuthStorage.delete(key);
}

/**
 * Retire an old auth slot without ever copying its refresh token into v2.
 *
 * This deliberately uses idempotent localStorage operations instead of the v2
 * Web Lock. An old release does not know that lock, and browsers without Web
 * Locks cannot provide a cross-realm mutex. Concurrent v2 tabs may both capture
 * and revoke the same legacy token, but they converge on the same safe result:
 * all legacy keys are absent and the old channel has received SIGNED_OUT.
 */
export function retireLegacySupabaseSession(): Session | null {
  if (!browserStorage()) return null;

  const legacyKeys = [
    legacySupabaseAuthStorageKey,
    `${legacySupabaseAuthStorageKey}-code-verifier`,
    `${legacySupabaseAuthStorageKey}-user`,
  ];
  const legacyValues = legacyKeys.map((key) => readStorage(key));
  if (legacyValues.every((value) => value === null)) {
    return null;
  }

  let capturedSession: Session | null = null;
  try {
    const value: unknown = legacyValues[0]
      ? JSON.parse(legacyValues[0])
      : null;
    let candidate = value !== null && typeof value === "object"
      ? value as Session
      : null;
    if (candidate && !candidate.user && legacyValues[2]) {
      const storedUser: unknown = JSON.parse(legacyValues[2]);
      if (storedUser !== null && typeof storedUser === "object") {
        const nestedUser = "user" in storedUser
          ? (storedUser as { user?: unknown }).user
          : storedUser;
        if (nestedUser !== null && typeof nestedUser === "object") {
          // Newer Auth clients can split user data into `${storageKey}-user`.
          // Recombine only in memory so the captured access token can be
          // revoked; neither value is written to the v2 slot.
          candidate = { ...candidate, user: nestedUser } as Session;
        }
      }
    }
    if (candidate && authSessionLineage(candidate)) {
      capturedSession = candidate;
    }
  } catch {
    // Malformed legacy state is still removed below.
  }

  const hasValidV2Session = (() => {
    try {
      const raw = readStorage(supabaseAuthStorageKey);
      if (!raw) return false;
      const value: unknown = JSON.parse(raw);
      return value !== null
        && typeof value === "object"
        && Boolean(authSessionLineage(value as Session));
    } catch {
      return false;
    }
  })();
  const retirementAlreadyCompleted =
    readStorage(legacyAuthRetirementCompletedStorageKey) === "1";
  if (!hasValidV2Session && !retirementAlreadyCompleted) {
    try {
      writeStorage(legacyAuthRetirementRequiredStorageKey, "1");
    } catch {
      // A full/disabled storage area must not keep legacy credentials alive.
    }
  }

  for (const key of legacyKeys) {
    try {
      removeStorage(key);
    } catch {
      // Continue removing the remaining legacy credentials.
    }
  }
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const channel = new BroadcastChannel(legacySupabaseAuthStorageKey);
      channel.postMessage({ event: "SIGNED_OUT", session: null });
      channel.close();
    } catch {
      // Legacy cleanup remains complete when BroadcastChannel is unavailable.
    }
  }

  return capturedSession;
}

export function hasLegacyAuthRetirementNotice(): boolean {
  return (
    readStorage(legacyAuthRetirementRequiredStorageKey) === "1"
    && readStorage(legacyAuthRetirementCompletedStorageKey) !== "1"
  );
}

/** @deprecated Prefer hasLegacyAuthRetirementNotice. */
export function hasLegacySupabaseSession(): boolean {
  return hasLegacyAuthRetirementNotice();
}

function activeRevokedSessions(now = Date.now()): RevokedSessionTombstone[] {
  try {
    const raw = readStorage(revokedSessionsStorageKey);
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is RevokedSessionTombstone =>
      item !== null
      && typeof item === "object"
      && typeof item.ownerId === "string"
      && (item.sessionId === null || typeof item.sessionId === "string")
      && typeof item.expiresAt === "number"
      && item.expiresAt > now
    ).slice(-MAX_REVOKED_SESSION_TOMBSTONES);
  } catch {
    return [];
  }
}

function writeRevokedSessions(items: RevokedSessionTombstone[]): void {
  if (items.length === 0) {
    removeStorage(revokedSessionsStorageKey);
    return;
  }
  writeStorage(
    revokedSessionsStorageKey,
    JSON.stringify(items.slice(-MAX_REVOKED_SESSION_TOMBSTONES)),
  );
}

function sameAuthLineage(
  left: AuthSessionLineage,
  right: AuthSessionLineage,
): boolean {
  return left.ownerId === right.ownerId
    && left.sessionId !== null
    && left.sessionId === right.sessionId;
}

function rememberRevokedLineage(lineage: AuthSessionLineage | null): void {
  // Modern Supabase sessions carry a stable session_id across token refreshes.
  // Without it there is no safe way to distinguish a late refresh from a
  // legitimate new login by the same user, so do not create an owner-wide
  // tombstone that could lock that user out.
  if (!lineage?.sessionId) return;
  const current = activeRevokedSessions().filter((item) =>
    item.ownerId !== lineage.ownerId
    || item.sessionId !== lineage.sessionId
  );
  current.push({
    ...lineage,
    expiresAt: Date.now() + REVOKED_SESSION_TTL_MS,
  });
  writeRevokedSessions(current);
}

function rememberRevokedSession(session: Session): void {
  rememberRevokedLineage(authSessionLineage(session));
}

function observeAuthSession(session: Session | null): AuthSessionLineage | null {
  const lineage = session ? authSessionLineage(session) : null;
  if (lineage?.sessionId) lastObservedAuthLineage = lineage;
  return lineage;
}

function sessionWasRevoked(session: Session): boolean {
  const lineage = authSessionLineage(session);
  if (!lineage?.sessionId) return false;
  const current = activeRevokedSessions();
  // Reads must stay read-only: rewriting the filtered list here could erase a
  // tombstone concurrently added by an independent realm without Web Locks.
  return current.some((item) =>
    item.ownerId === lineage.ownerId
    && item.sessionId === lineage.sessionId
  );
}

export const supabaseAuthStorage = {
  getItem: (key: string) =>
    withSupabaseAuthStorageLock(() => {
      const raw = readStorage(key);
      if (key === supabaseAuthStorageKey && raw) {
        try {
          observeAuthSession(JSON.parse(raw) as Session);
        } catch {
          // Supabase owns validation/recovery for malformed stored sessions.
        }
      }
      return raw;
    }),
  setItem: async (key: string, value: string) => {
    const stored = await withSupabaseAuthStorageLock(() => {
      let parsedSession: Session | null = null;
      if (key === supabaseAuthStorageKey) {
        try {
          parsedSession = JSON.parse(value) as Session;
        } catch {
          // Supabase owns validation of malformed storage payloads.
        }
        if (parsedSession && sessionWasRevoked(parsedSession)) {
          return false;
        }
        if (parsedSession) {
          const incomingLineage = authSessionLineage(parsedSession);
          const previouslyObserved = lastObservedAuthLineage;
          try {
            const currentRaw = readStorage(key);
            const current = currentRaw
              ? JSON.parse(currentRaw) as Session
              : null;
            const currentLineage = observeAuthSession(current);
            if (
              incomingLineage?.sessionId
              && currentLineage?.sessionId
              && !sameAuthLineage(incomingLineage, currentLineage)
            ) {
              // Existing storage wins. This also protects current tabs from an
              // older app version that writes a replacement account without
              // participating in the tombstone protocol.
              rememberRevokedLineage(incomingLineage);
              return false;
            }
            if (
              !current
              && incomingLineage?.sessionId
              && previouslyObserved?.sessionId
            ) {
              if (sameAuthLineage(incomingLineage, previouslyObserved)) {
                // Storage was externally cleared after this tab read it: treat
                // a matching write as a late refresh, not a new login.
                rememberRevokedLineage(incomingLineage);
                return false;
              }
              // A distinct, explicit login after removal is allowed, while the
              // previously observed login is retired against late refreshes.
              rememberRevokedLineage(previouslyObserved);
            }
          } catch {
            // Supabase owns validation/recovery for malformed stored sessions.
          }
          observeAuthSession(parsedSession);
        }
      }
      writeStorage(key, value);

      if (key === supabaseAuthStorageKey && parsedSession) {
        // A logout in another realm can land between the pre-write tombstone
        // check and this write when Web Locks are unavailable. Recheck after
        // committing and remove only our exact value, never a replacement
        // session that won the race.
        if (
          readStorage(key) !== value
          || sessionWasRevoked(parsedSession)
        ) {
          if (readStorage(key) === value) removeStorage(key);
          return false;
        }
        try {
          writeStorage(legacyAuthRetirementCompletedStorageKey, "1");
          removeStorage(legacyAuthRetirementRequiredStorageKey);
        } catch {
          // Notice bookkeeping must not invalidate an otherwise stored login.
        }
      }
      return true;
    });
    // Resolve the Web Lock callback before rejecting the stale write. Node's
    // LockManager currently retains a lock whose callback throws, which would
    // make every later auth-storage operation wait forever in SSR tests.
    if (!stored) {
      throw new DOMException(
        "The authentication session was revoked before it could be stored",
        "AbortError",
      );
    }
  },
  removeItem: (key: string) =>
    withSupabaseAuthStorageLock(() => {
      if (key === supabaseAuthStorageKey) {
        try {
          const raw = readStorage(key);
          if (raw) {
            const current = JSON.parse(raw) as Session;
            observeAuthSession(current);
            rememberRevokedSession(current);
          }
        } catch {
          // Removal remains best-effort for an already malformed payload.
        }
      }
      removeStorage(key);
    }),
};

export type StoredSessionClearResult = "cleared" | "missing" | "mismatch";

export function readStoredSupabaseSession(): Promise<Session | null> {
  return withSupabaseAuthStorageLock(() => {
    try {
      const raw = readStorage(supabaseAuthStorageKey);
      if (!raw) return null;
      const value: unknown = JSON.parse(raw);
      const session = value !== null && typeof value === "object"
        ? value as Session
        : null;
      if (session && !authSessionLineage(session)) return null;
      observeAuthSession(session);
      return session;
    } catch {
      return null;
    }
  });
}

export async function clearStoredSupabaseSessionIf(
  matches: (session: Session) => boolean,
  revokedSession?: Session,
): Promise<StoredSessionClearResult> {
  return withSupabaseAuthStorageLock(async () => {
    if (revokedSession) rememberRevokedSession(revokedSession);
    let stored: Session;
    try {
      const raw = readStorage(supabaseAuthStorageKey);
      if (!raw) return "missing";
      stored = JSON.parse(raw) as Session;
      if (!authSessionLineage(stored)) return "mismatch";
      observeAuthSession(stored);
    } catch {
      return "mismatch";
    }
    if (!matches(stored)) return "mismatch";

    rememberRevokedSession(stored);
    removeStorage(supabaseAuthStorageKey);
    removeStorage(`${supabaseAuthStorageKey}-code-verifier`);
    removeStorage(`${supabaseAuthStorageKey}-user`);

    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(supabaseAuthStorageKey);
      channel.postMessage({ event: "SIGNED_OUT", session: null });
      channel.close();
    }
    return "cleared";
  });
}

let client: SupabaseClient | undefined;

function scheduleLegacySessionRevocation(
  authClient: SupabaseClient,
  session: Session | null,
): void {
  if (!session) return;
  const lineage = authSessionLineage(session);
  const key = lineage?.sessionId
    ? `${lineage.ownerId}:${lineage.sessionId}`
    : session.access_token;
  if (scheduledLegacyRevocations.has(key)) return;
  scheduledLegacyRevocations.add(key);

  queueMicrotask(() => {
    try {
      void Promise.resolve(
        authClient.auth.admin.signOut(session.access_token, "local"),
      ).catch(() => {
        // Retirement is best-effort and must never delay v2 bootstrap/login.
      });
    } catch {
      // A synchronous client failure is equally non-blocking.
    }
  });
}

export function getSupabaseClient(): SupabaseClient {
  if (!supabaseUrl || !supabasePublishableKey) {
    throw new Error(
      t(
        "Supabase 연결 정보가 없습니다. VITE_SUPABASE_URL과 VITE_SUPABASE_PUBLISHABLE_KEY를 설정하세요.",
      ),
    );
  }

  const retiredLegacySession = retireLegacySupabaseSession();
  client ??= createClient(supabaseUrl, supabasePublishableKey, {
    global: { fetch: supabaseFetch },
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      // The redirect login returns a one-time `?code=` instead of putting the
      // access and refresh tokens in the URL fragment and browser history.
      flowType: "pkce",
      storageKey: supabaseAuthStorageKey,
      storage: supabaseAuthStorage,
    },
  });
  scheduleLegacySessionRevocation(client, retiredLegacySession);
  return client;
}
