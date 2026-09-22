export interface BusyOperationRegistry {
  begin(): symbol;
  finish(token: symbol): boolean;
  clear(): void;
  isBusy(): boolean;
}

/**
 * Tracks overlapping UI operations without letting the first completion make
 * still-running work appear idle.
 */
export function createBusyOperationRegistry(): BusyOperationRegistry {
  const activeTokens = new Set<symbol>();

  return {
    begin() {
      const token = Symbol("busy-operation");
      activeTokens.add(token);
      return token;
    },
    finish(token) {
      activeTokens.delete(token);
      return activeTokens.size > 0;
    },
    clear() {
      activeTokens.clear();
    },
    isBusy() {
      return activeTokens.size > 0;
    },
  };
}
