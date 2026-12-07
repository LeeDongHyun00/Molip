const KEY = "molip:chunk-reload-at";
const RELOAD_INTERVAL_MS = 60_000;

/**
 * Takes the one reload allowed per minute and records it for the reloaded
 * page. If the chunk is still missing after the reload, the next failure finds
 * the record and the error screen shows instead of a reload loop. Without
 * sessionStorage the reload cannot be recorded, so it does not happen.
 */
export function claimChunkReload(now = Date.now()): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(KEY) ?? 0);
    if (now - last < RELOAD_INTERVAL_MS) return false;
    window.sessionStorage.setItem(KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/**
 * A deploy removes the previous build's hashed chunks, so a tab opened before
 * it fails to load its next lazy screen. Reload once so the tab picks up the
 * new index.html. The event stays uncancelled: Vite then rethrows the import
 * error, which a repeated failure needs to reach the error screen, while a
 * cancelled event would resolve the import to undefined and React.lazy would
 * fail on that instead.
 */
export function installChunkReload(): void {
  window.addEventListener("vite:preloadError", () => {
    if (claimChunkReload()) window.location.reload();
  });
}
