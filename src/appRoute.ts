import type { AppView } from "./components/AppChrome";

/**
 * Signed-in views get real URLs so back/forward, refresh, and deep links work.
 * Public entry surfaces ("/", "/login", legal pages, OAuth consent) are handled
 * before App mounts and never match here.
 */
export interface AppRoute {
  view: AppView;
  projectId: string | null;
}

const VIEW_PATHS: Record<AppView, string> = {
  today: "/today",
  inbox: "/find",
  roadmap: "/roadmap",
  calendar: "/calendar",
  focus: "/focus",
  settings: "/settings",
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function appRouteForPath(pathname: string): AppRoute | null {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0 || segments.length > 2) return null;
  const [head, detail] = segments;
  const view = (Object.keys(VIEW_PATHS) as AppView[]).find(
    (candidate) => VIEW_PATHS[candidate] === `/${head}`,
  );
  if (!view) return null;
  if (detail === undefined) return { view, projectId: null };
  if (view !== "roadmap" || !UUID_PATTERN.test(detail)) return null;
  return { view, projectId: detail.toLowerCase() };
}

export function pathForAppRoute(route: AppRoute): string {
  const base = VIEW_PATHS[route.view];
  return route.view === "roadmap" && route.projectId
    ? `${base}/${route.projectId}`
    : base;
}

export function isAppRoutePath(pathname: string): boolean {
  return appRouteForPath(pathname) !== null;
}
