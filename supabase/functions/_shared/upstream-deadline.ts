// Deadlines for the Edge Function's calls to Supabase Auth and PostgREST.
//
// The web client gives up on a request after DEFAULT_REQUEST_TIMEOUT_MS
// (15 s, src/api.ts). The upstream budget ends earlier, so the server still
// answers 503 with retry-after while the browser is listening instead of the
// browser timing out without an answer. The values live only in this file;
// tests/upstream-deadline-contract.test.mjs keeps them below the web limit.

import type { RequestContext } from "./http.ts";

/** No upstream call starts later than this after the request arrived. */
export const UPSTREAM_REQUEST_BUDGET_MS = 12_000;
/** The longest one upstream call may wait for its response headers. */
export const UPSTREAM_CALL_TIMEOUT_MS = 8_000;
/** Seconds a client should wait after a 503 for an upstream outage. */
export const UPSTREAM_RETRY_AFTER = "3";
export const UPSTREAM_DEADLINE_MESSAGE = "Molip upstream deadline exceeded";
export const UPSTREAM_FETCH_FAILED_MESSAGE = "Molip upstream request failed";
/**
 * postgrest-js reports a rejected fetch as `${name}: ${message}` with an empty
 * code, so this is the text databaseError sees for a deadline.
 */
export const POSTGREST_DEADLINE_MESSAGE =
  `AbortError: ${UPSTREAM_DEADLINE_MESSAGE}`;
/** postgrest-js waits 1, 2, then 4 seconds before retrying a GET. */
export const POSTGREST_MAX_RETRY_DELAY_MS = 4_000;

// The methods postgrest-js retries after a rejected fetch or a 503/520 answer.
const POSTGREST_RETRIED_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

type FetchInput = Parameters<typeof fetch>[0];

/** When the request's upstream budget runs out, on the performance.now() clock. */
export function requestBudgetEnd(context: RequestContext): number {
  return (context.startedAt ?? performance.now()) + UPSTREAM_REQUEST_BUDGET_MS;
}

function deadlineExceeded(): DOMException {
  return new DOMException(UPSTREAM_DEADLINE_MESSAGE, "AbortError");
}

// An AbortError, because postgrest-js never retries one.
function requestFailed(): DOMException {
  return new DOMException(UPSTREAM_FETCH_FAILED_MESSAGE, "AbortError");
}

function requestMethod(input: FetchInput, init?: RequestInit): string {
  return (init?.method ?? (input instanceof Request ? input.method : "GET"))
    .toUpperCase();
}

/**
 * Whether postgrest-js would sleep through the rest of the budget before
 * retrying this answer. It waits Retry-After seconds when the header is there
 * (a value it cannot parse counts as 0) and backs off up to 4 s otherwise.
 */
function retryWouldOutlastBudget(
  method: string,
  response: Response,
  remainingMs: number,
): boolean {
  if (!POSTGREST_RETRIED_METHODS.has(method)) return false;
  if (response.status !== 503 && response.status !== 520) return false;
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter === null) return remainingMs < POSTGREST_MAX_RETRY_DELAY_MS;
  return remainingMs <= Math.max(0, parseInt(retryAfter, 10) || 0) * 1000;
}

export interface UpstreamFetchOptions {
  callTimeoutMs?: number;
}

/**
 * A fetch for supabase-js (`global.fetch`) that gives each call the smaller of
 * the per-call limit and what is left of the request budget. A `null` budget
 * leaves the per-call limit alone, for writes that must still run after the
 * budget is spent.
 *
 * A deadline rejects with an AbortError: postgrest-js does not retry it and
 * auth-js passes its message on. A caller's own abort keeps the caller's
 * reason, so it is never counted as a deadline. The caller's signal is
 * forwarded only until the response headers arrive.
 *
 * Near the end of the budget, a failure postgrest-js would retry becomes a
 * failed request instead, so a GET answered 503 or 520 there is logged as
 * database:fetch_failed, not under the PostgREST code.
 */
export function upstreamFetch(
  budgetEndsAt: number | null,
  { callTimeoutMs = UPSTREAM_CALL_TIMEOUT_MS }: UpstreamFetchOptions = {},
): typeof fetch {
  const remainingMs = () =>
    budgetEndsAt === null
      ? Number.POSITIVE_INFINITY
      : budgetEndsAt - performance.now();
  return async (input, init) => {
    const limit = Math.min(callTimeoutMs, remainingMs());
    if (!(limit > 0)) throw deadlineExceeded();
    const callerSignal = init?.signal ??
      (input instanceof Request ? input.signal : null);
    if (callerSignal?.aborted) throw callerSignal.reason;

    const controller = new AbortController();
    const forwardAbort = () => controller.abort(callerSignal?.reason);
    callerSignal?.addEventListener("abort", forwardAbort, { once: true });
    // Ends the call when the signal fires, even for a fetch that ignores it.
    const aborted = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener(
        "abort",
        () => reject(controller.signal.reason),
        { once: true },
      );
    });
    aborted.catch(() => undefined);
    const timer = setTimeout(
      () => controller.abort(deadlineExceeded()),
      limit,
    );
    try {
      let response: Response;
      try {
        // The global is read per call, never captured when the module loads.
        response = await Promise.race([
          fetch(input, { ...init, signal: controller.signal }),
          aborted,
        ]);
      } catch (error) {
        if (controller.signal.aborted) throw controller.signal.reason;
        // A GET retry after up to 4 s of backoff would end past the budget.
        if (remainingMs() < POSTGREST_MAX_RETRY_DELAY_MS) throw requestFailed();
        throw error;
      }
      if (
        retryWouldOutlastBudget(
          requestMethod(input, init),
          response,
          remainingMs(),
        )
      ) {
        // Release the connection, but never wait for the transport to confirm.
        void response.body?.cancel().catch(() => undefined);
        throw requestFailed();
      }
      return response;
    } finally {
      // The deadline covers the wait for response headers; reading the body
      // is the caller's.
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", forwardAbort);
    }
  };
}
