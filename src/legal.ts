export const currentLegalVersion = "2026-12-14";

export type LegalPageKind = "privacy" | "terms" | "support";

/** Resolve public legal routes without loading the legal document bundle. */
export function resolveLegalPage(pathname: string): LegalPageKind | null {
  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  if (normalizedPath === "/privacy") return "privacy";
  if (normalizedPath === "/terms") return "terms";
  if (normalizedPath === "/support") return "support";
  return null;
}
