import type { AuthChangeEvent } from "@supabase/supabase-js";

export const AUTH_SESSION_READ_TIMEOUT_MS = 5_000;

export type AccountAuthChangeAction = "ignore" | "clear" | "bootstrap";

export interface AuthenticationAttemptState {
  authGeneration: number;
  accountGeneration: number;
  ownerId: string | null;
}

export function authenticationAttemptIsCurrent(
  attempt: AuthenticationAttemptState,
  current: AuthenticationAttemptState,
): boolean {
  return attempt.authGeneration === current.authGeneration
    && attempt.accountGeneration === current.accountGeneration
    && attempt.ownerId === current.ownerId;
}

export class AuthSessionReadTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Authentication session lookup timed out after ${timeoutMs}ms`);
    this.name = "AuthSessionReadTimeoutError";
  }
}

export async function readAuthSessionWithin<Result>(
  read: () => Promise<Result>,
  timeoutMs = AUTH_SESSION_READ_TIMEOUT_MS,
): Promise<Result> {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new RangeError("timeoutMs must be a finite non-negative number");
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new AuthSessionReadTimeoutError(timeoutMs)),
          Math.min(timeoutMs, 2_147_483_647),
        );
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Every auth event either preserves the current owner, clears it synchronously,
 * or bootstraps the new owner before account-scoped state can be committed.
 * INITIAL_SESSION deliberately follows the same path so startup and cross-tab
 * authentication share one recovery policy.
 */
export function accountAuthChangeAction(
  _event: AuthChangeEvent,
  currentOwnerId: string | null,
  nextOwnerId: string | null,
): AccountAuthChangeAction {
  if (!nextOwnerId) return "clear";
  if (nextOwnerId === currentOwnerId) return "ignore";
  return "bootstrap";
}
