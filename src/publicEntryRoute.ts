export type AnonymousSurface = "intro" | "login";

export function anonymousSurfaceForPath(
  pathname: string,
  hasSessionError = false,
): AnonymousSurface {
  if (hasSessionError) return "login";
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return normalized === "/login" ? "login" : "intro";
}

export function anonymousSurfacePath(surface: AnonymousSurface): "/" | "/login" {
  return surface === "login" ? "/login" : "/";
}
