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
export function addIsoDate(value: string, days: number): string;
export function shiftReportAnchor(
  value: string,
  period: "day" | "week" | "month",
  amount: number,
): string;
export function dayOffsetAfterDrag(
  currentOffset: -1 | 0 | 1,
  distance: number,
  width: number,
): -1 | 0 | 1;
export function dateTimeLocalValue(
  value: string | null | undefined,
  timeZone: string,
): string;
export function localDateTimeToIso(value: string, timeZone: string): string | null;

export interface ImportantTaskCandidate {
  id: string;
  priority: number;
  completed_at: string | null;
  due_at?: string | null;
  scheduled_date?: string | null;
  start_time?: string | null;
}

export function importantTasksTop4<T extends ImportantTaskCandidate>(
  tasks: readonly T[],
  timeZone: string,
  nowMs?: number,
): T[];

export function formatDateTimeInTimeZone(
  value: string,
  timeZone: string,
  locale?: string,
): string;
