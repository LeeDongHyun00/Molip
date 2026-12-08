const KEY = "molip:chunk-reload-at";
const RELOAD_INTERVAL_MS = 60_000;
/**
 * A same-origin HEAD answers within a round trip or two. Past this the person
 * has waited long enough: the error boundary holds the error screen until the
 * answer, and the import page stays usable while it shows its message, so a
 * late answer must not reload under them.
 */
const CHECK_TIMEOUT_MS = 5_000;

export interface ChunkReloadCheck {
  /**
   * Null until the check settles, then whether this page is reloading. Once
   * a check of the page started the reload, every check that settles later
   * is true as well, whatever its own answer: the page is being replaced.
   */
  reloading: boolean | null;
  /** Never rejects, so whoever waits for it always gets an answer. */
  decided: Promise<boolean>;
}

// Keyed by the error Vite puts on the event: the failed import rejects with
// that same object, so it is also the error the error boundary receives.
const checks = new WeakMap<object, ChunkReloadCheck>();

/**
 * The reload check started for a load error, if any. While it may still end
 * in a reload, the error screen and its report would describe a page that is
 * about to be replaced, so the error boundary waits for it.
 */
export function chunkReloadCheck(error: unknown): ChunkReloadCheck | undefined {
  return typeof error === "object" && error !== null
    ? checks.get(error)
    : undefined;
}

/**
 * Takes a reload and records it under `key` for the page the reload brings,
 * so that page can refuse to reload again for the same reason. `allow` reads
 * the record an earlier page of this tab left there, if any. Without
 * sessionStorage the reload cannot be recorded, so it does not happen: the
 * reloaded page could not tell, and the tab could loop.
 */
export function claimReload(
  key: string,
  record: string,
  allow: (previous: string | null) => boolean,
): boolean {
  try {
    if (!allow(window.sessionStorage.getItem(key))) return false;
    window.sessionStorage.setItem(key, record);
    return true;
  } catch {
    return false;
  }
}

/**
 * Takes the one reload allowed per minute and records it for the reloaded
 * page. If the chunk is still missing after the reload, the next failure finds
 * the record and the error screen shows instead of a reload loop.
 */
export function claimChunkReload(now = Date.now()): boolean {
  return claimReload(
    KEY,
    String(now),
    (previous) => !(now - Number(previous ?? 0) < RELOAD_INTERVAL_MS),
  );
}

/**
 * The same-origin file a failed load names. Chromium and Firefox put the
 * module URL in the import error and Vite puts the stylesheet URL in its CSS
 * error; Safari's "Importing a module script failed." names none.
 */
export function failedChunkUrl(payload: unknown): string | null {
  const message = payload instanceof Error
    ? payload.message
    : typeof payload === "string" ? payload : "";
  const match = /https?:\/\/[^\s"'<>]+/.exec(message);
  if (!match) return null;
  try {
    // A sentence may end right after the URL; a stray period would turn an
    // existing file into a 404 and reload on a lost connection.
    const url = new URL(match[0].replace(/[.,;:)\]]+$/, ""));
    return url.origin === window.location.origin ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Only the server can tell a file removed by a deploy from a lost connection,
 * so only its answer counts: the request skips the HTTP cache, which keeps the
 * hashed assets for a year. A failed or unanswered request means the
 * connection, and so does any status other than 404.
 */
export async function isChunkGone(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  try {
    const response = await window.fetch(url, {
      method: "HEAD",
      cache: "no-store",
      signal: controller.signal,
    });
    return response.status === 404;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * A deploy removes the previous build's hashed chunks, so a tab opened before
 * it fails to load its next lazy screen. Reload once so the tab picks up the
 * new index.html, but only when the server confirms the file is gone: offline
 * or on a flaky connection the tab keeps the error screen and the import
 * page's message. The event stays uncancelled:
 * Vite then rethrows the import error, which those paths and a repeated
 * failure need, while a cancelled event would resolve the import to
 * undefined and React.lazy would fail on that instead.
 *
 * `entryUrl` is this build's entry chunk, which this module is bundled into.
 * It answers for a failure that names no file: every chunk and stylesheet
 * name is part of the content of the chunk that imports it, so a deploy that
 * removed any of them also renamed, and removed, the entry.
 */
export function installChunkReload(entryUrl = import.meta.url): void {
  // A page installs this once, so this is the page's own reload. A check
  // that settles after it started belongs to a page on its way out: the
  // claim would refuse it, its file may have survived the deploy, or its
  // request may fail as the page goes. None of that may bring up the error
  // screen or a report, and the page reloads only once.
  let reloadStarted = false;
  window.addEventListener("vite:preloadError", (event) => {
    // Offline, a reload would trade the error screen for the browser's own
    // offline page.
    if (window.navigator.onLine === false) return;
    const payload: unknown = event.payload;
    const url = failedChunkUrl(payload) ?? entryUrl;
    const check: ChunkReloadCheck = {
      reloading: null,
      decided: isChunkGone(url)
        .then((gone) => {
          if (!reloadStarted && gone && claimChunkReload()) {
            window.location.reload();
            // Only after reload() returned: one that throws leaves the page
            // here, where the error screen still has to come.
            reloadStarted = true;
          }
          return reloadStarted;
        })
        // A check that cannot finish counts as a lost connection unless the
        // page is already reloading: never a loading screen without buttons.
        .catch(() => reloadStarted)
        .then((reloading) => {
          check.reloading = reloading;
          return reloading;
        }),
    };
    if (typeof payload === "object" && payload !== null) {
      checks.set(payload, check);
    }
  });
}
