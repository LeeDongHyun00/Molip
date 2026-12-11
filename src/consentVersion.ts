import { claimReload } from "./chunkReload";
import { currentLegalVersion } from "./legal";

/**
 * How the legal version the server requires relates to the one this page was
 * built with. A consent can only name this page's version, and the server
 * refuses any other (422 "document_version is not current").
 *
 * - `same`: the consent this page shows is the one the server records.
 * - `server-newer`: a deploy published newer documents; a reload brings them.
 * - `bundle-newer`: the page is ahead of the server (the web went out first,
 *   or the database was rolled back); a reload cannot help.
 * - `unknown`: the server named no version this page can read, so the gate
 *   behaves as it did before this check existed.
 */
export type LegalVersionMatch =
  | "same"
  | "server-newer"
  | "bundle-newer"
  | "unknown";

const LEGAL_VERSION = /^\d{4}-\d{2}-\d{2}$/;

/** Legal versions are effective dates written as YYYY-MM-DD. */
function isLegalVersion(value: unknown): value is string {
  if (typeof value !== "string" || !LEGAL_VERSION.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime())
    && date.toISOString().slice(0, 10) === value;
}

export function compareLegalVersion(
  required: unknown,
  bundle: unknown = currentLegalVersion,
): LegalVersionMatch {
  if (!isLegalVersion(required) || !isLegalVersion(bundle)) return "unknown";
  if (required === bundle) return "same";
  // Dates of one fixed width sort as text in calendar order.
  return required > bundle ? "server-newer" : "bundle-newer";
}

/**
 * Whether this page may post its consent for the version the server named.
 * Only on a mismatch it may not: the post would fail with 422, or record
 * documents this page does not show.
 */
export function canPostConsent(required: unknown): boolean {
  const match = compareLegalVersion(required);
  return match === "same" || match === "unknown";
}

const RELOAD_KEY = "molip:legal-version-reload";

/**
 * Reloads once so the tab picks up the build that shows the documents the
 * server requires. The record names both versions, so a reloaded page that
 * still differs in the same way (a deploy still in progress, a rolled-back
 * web deploy, a stale cache) shows the notice instead of reloading again,
 * however long it stays open; only a later version may reload the tab again.
 * Offline, or without sessionStorage to record it, nothing reloads.
 */
export function reloadForLegalVersion(required: string): boolean {
  // Offline, a reload would trade the notice for the browser's offline page.
  if (window.navigator.onLine === false) return false;
  const record = `${currentLegalVersion}>${required}`;
  if (!claimReload(RELOAD_KEY, record, (previous) => previous !== record)) {
    return false;
  }
  try {
    window.location.reload();
  } catch {
    return false;
  }
  return true;
}

/**
 * What the consent gate shows for the version the server requires:
 * - `form`: the consent form, as before this check existed.
 * - `reloading`: the page has started its one reload.
 * - `reload`: the server requires newer documents and the reload was used or
 *   cannot happen; the notice asks for a manual reload.
 * - `update`: this page is ahead of the server; the notice asks to retry.
 */
export type ConsentVersionStep = "form" | "reloading" | "reload" | "update";

/**
 * The one judgement every consent path uses. Call it from an effect or an
 * event, never while rendering: a server that requires newer documents
 * reloads the page.
 */
export function consentVersionStep(required: unknown): ConsentVersionStep {
  switch (compareLegalVersion(required)) {
    case "server-newer":
      return reloadForLegalVersion(required as string) ? "reloading" : "reload";
    case "bundle-newer":
      return "update";
    default:
      return "form";
  }
}
