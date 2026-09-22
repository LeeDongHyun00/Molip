import { appRouteForPath, pathForAppRoute, type AppRoute } from "./appRoute";

const KEY = "molip.loginReturn.v1";
const MAX_AGE_MS = 30 * 60 * 1000;

// A tab-local navigation intent, never an authentication credential. Only known
// workspace paths can be restored; external URLs and arbitrary redirects cannot.
export function rememberLoginReturn(pathname: string, now = Date.now()): void {
  const route = appRouteForPath(pathname);
  if (!route) return;
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({
      path: pathForAppRoute(route), at: now,
    }));
  } catch {
    // The current deep link still works if browser storage is unavailable.
  }
}

export function takeLoginReturn(now = Date.now()): AppRoute | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    if (!raw) return null;
    const record = JSON.parse(raw);
    if (!record || typeof record.path !== "string"
      || typeof record.at !== "number" || !Number.isFinite(record.at)
      || record.at > now || now - record.at > MAX_AGE_MS) return null;
    return appRouteForPath(record.path);
  } catch {
    return null;
  }
}
