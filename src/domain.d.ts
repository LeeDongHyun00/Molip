import type { Timer, TimerSnapshot } from "./api";

export interface DocumentPipEnvironment {
  isSecureContext?: boolean;
  documentPictureInPicture?: { requestWindow?: unknown };
}

export function elapsedTimerSeconds(timer: Timer | null, nowMs?: number): number;
export function elapsedFromServerObservation(
  timer: Timer | null,
  elapsedAtObservation: number,
  observedAtMonotonicMs: number,
  nowMonotonicMs: number,
): number;
export function snapshotElapsedSeconds(snapshot: TimerSnapshot): number;
export function formatDuration(seconds: number): string;
export function documentPipAvailability(environment: DocumentPipEnvironment | null | undefined): {
  supported: boolean;
  reason: string;
};
export function isValidTimeZone(timeZone: string): boolean;
export function todayInTimeZone(timeZone: string, nowMs?: number): string;
export function dateTimeLocalValue(
  value: string | null | undefined,
  timeZone: string,
): string;
export function localDateTimeToIso(value: string, timeZone: string): string | null;
export function formatDateTimeInTimeZone(
  value: string,
  timeZone: string,
  locale?: string,
): string;
