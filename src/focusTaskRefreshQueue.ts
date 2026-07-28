import type { TimerSnapshot } from "./api";

export interface FocusTaskRefreshRequest {
  ownerId: string;
  taskId: string;
  observedSnapshot: TimerSnapshot;
}

interface PendingFocusTaskRefresh extends FocusTaskRefreshRequest {
  generation: number;
  attempts: number;
  inFlight: boolean;
  timeoutId: number | null;
}

export interface FocusTaskRefreshQueueOptions {
  currentOwnerId(): string | null;
  refresh(request: FocusTaskRefreshRequest): Promise<boolean>;
  schedule(callback: () => void, delayMs: number): number;
  cancel(handle: number): void;
  onError?(
    error: unknown,
    request: FocusTaskRefreshRequest,
    attempt: number,
  ): void;
  shouldRetry?(error: unknown): boolean;
  retryDelaysMs?: readonly number[];
}

export interface FocusTaskRefreshQueue {
  enqueue(request: FocusTaskRefreshRequest): void;
  retryPending(): void;
  retainOwner(ownerId: string | null): void;
  clear(): void;
  size(): number;
}

const DEFAULT_RETRY_DELAYS_MS = [1_000, 5_000, 15_000] as const;

/**
 * Keeps transition-related Task refreshes durable across transient failures.
 * Entries are owner-scoped, generation-aware, and retained after bounded
 * backoff so online/focus/visibility/poll signals can resume them later.
 */
export function createFocusTaskRefreshQueue(
  options: FocusTaskRefreshQueueOptions,
): FocusTaskRefreshQueue {
  const entries = new Map<string, PendingFocusTaskRefresh>();
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const keyFor = (request: FocusTaskRefreshRequest) =>
    `${request.ownerId}:${request.taskId}`;

  const remove = (key: string, entry: PendingFocusTaskRefresh) => {
    if (entry.timeoutId !== null) options.cancel(entry.timeoutId);
    entries.delete(key);
  };

  const scheduleRetry = (
    key: string,
    entry: PendingFocusTaskRefresh,
  ) => {
    entry.attempts += 1;
    const delay = retryDelays[entry.attempts - 1];
    if (delay === undefined) return;
    entry.timeoutId = options.schedule(() => {
      entry.timeoutId = null;
      run(key);
    }, delay);
  };

  function run(key: string) {
    const entry = entries.get(key);
    if (!entry || entry.inFlight || entry.timeoutId !== null) return;
    if (options.currentOwnerId() !== entry.ownerId) {
      remove(key, entry);
      return;
    }

    entry.inFlight = true;
    const generation = entry.generation;
    const request: FocusTaskRefreshRequest = {
      ownerId: entry.ownerId,
      taskId: entry.taskId,
      observedSnapshot: entry.observedSnapshot,
    };

    void options.refresh(request).then((refreshed) => {
      const current = entries.get(key);
      if (current !== entry) return;
      current.inFlight = false;
      if (options.currentOwnerId() !== current.ownerId) {
        remove(key, current);
        return;
      }
      if (current.generation !== generation) {
        current.attempts = 0;
        run(key);
        return;
      }
      if (refreshed) {
        remove(key, current);
      } else {
        scheduleRetry(key, current);
      }
    }).catch((error: unknown) => {
      const current = entries.get(key);
      if (current !== entry) return;
      current.inFlight = false;
      if (options.currentOwnerId() !== current.ownerId) {
        remove(key, current);
        return;
      }
      if (current.generation !== generation) {
        current.attempts = 0;
        run(key);
        return;
      }
      options.onError?.(error, request, current.attempts + 1);
      if (options.shouldRetry && !options.shouldRetry(error)) {
        remove(key, current);
        return;
      }
      scheduleRetry(key, current);
    });
  }

  return {
    enqueue(request) {
      const key = keyFor(request);
      const existing = entries.get(key);
      if (existing) {
        existing.observedSnapshot = request.observedSnapshot;
        existing.generation += 1;
        existing.attempts = 0;
        if (existing.timeoutId !== null) {
          options.cancel(existing.timeoutId);
          existing.timeoutId = null;
        }
        if (!existing.inFlight) run(key);
        return;
      }
      entries.set(key, {
        ...request,
        generation: 0,
        attempts: 0,
        inFlight: false,
        timeoutId: null,
      });
      run(key);
    },
    retryPending() {
      for (const [key, entry] of entries) {
        if (options.currentOwnerId() !== entry.ownerId) {
          remove(key, entry);
          continue;
        }
        if (entry.timeoutId !== null) {
          options.cancel(entry.timeoutId);
          entry.timeoutId = null;
        }
        entry.attempts = 0;
        if (!entry.inFlight) run(key);
      }
    },
    retainOwner(ownerId) {
      for (const [key, entry] of entries) {
        if (entry.ownerId !== ownerId) remove(key, entry);
      }
    },
    clear() {
      for (const [key, entry] of entries) remove(key, entry);
    },
    size: () => entries.size,
  };
}
