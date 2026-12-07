import { todayInTimeZone } from "./domain.js";
import { currentLegalVersion } from "./legal";

/**
 * Effective date (YYYY-MM-DD, Korean time) of the next revision of the terms
 * and privacy policy, or null when none is scheduled. Legal versions are their
 * effective dates, so this one value drives both releases of a revision:
 *
 * 1. Notice release: set it to the new effective date, at least 30 days after
 *    the notice goes live, and leave `currentLegalVersion` at the version in
 *    force. The sign-in and workspace screens then announce the revision
 *    until the day before it takes effect, and nobody has to consent again.
 * 2. Effective release: on that date publish the revised texts and move
 *    `currentLegalVersion` (and the database's version) to the same value.
 *    The consent gate then summarizes the changes while users accept them.
 *
 * Reset it to null when the next revision is being prepared.
 *
 * 2027-01-18: the terms promise 30 days' notice for important changes, so the
 * notice release has to be live by 2026-12-18. If it ships later, move this
 * date to at least 30 days after the day the notice actually goes live.
 */
export const scheduledLegalRevision: string | null = "2027-01-18";

/** Notices and effective dates follow Korean time, where Molip is operated. */
export const LEGAL_REVISION_TIME_ZONE = "Asia/Seoul";

export type LegalRevisionNotice =
  | { status: "off" }
  | { status: "announced" | "effective"; effectiveDate: string };

const NO_NOTICE: LegalRevisionNotice = { status: "off" };

/** True only for a real calendar date written as YYYY-MM-DD. */
export function isLegalRevisionDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  ));
  return date.toISOString().slice(0, 10) === value;
}

/**
 * What to tell users about a scheduled revision at `nowMs`: "announced" while
 * the effective date is still ahead in Korea and the app runs an older
 * version, "effective" once the app's legal version is that date, and "off"
 * otherwise. A malformed date turns the notice off instead of showing a wrong
 * date; a unit test keeps the configured value well formed.
 */
export function legalRevisionNoticeState(
  scheduledRevision: string | null,
  legalVersion: string,
  nowMs: number,
): LegalRevisionNotice {
  if (!isLegalRevisionDate(scheduledRevision)) return NO_NOTICE;
  if (scheduledRevision === legalVersion) {
    return { status: "effective", effectiveDate: scheduledRevision };
  }
  // ISO dates order correctly as strings.
  if (todayInTimeZone(LEGAL_REVISION_TIME_ZONE, nowMs) < scheduledRevision) {
    return { status: "announced", effectiveDate: scheduledRevision };
  }
  return NO_NOTICE;
}

export function currentLegalRevisionNotice(
  nowMs: number = Date.now(),
): LegalRevisionNotice {
  return legalRevisionNoticeState(
    scheduledLegalRevision,
    currentLegalVersion,
    nowMs,
  );
}
