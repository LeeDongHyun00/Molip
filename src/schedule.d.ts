export type ClockPeriod = "AM" | "PM";
export type ClockPart = "hour" | "minute" | "period";
export type IsoDatePart = "month" | "day";

export interface ClockTimeParts {
  hour12: number;
  minute: number;
  period: ClockPeriod;
}

export interface IsoDateParts {
  year: number;
  month: number;
  day: number;
}

export function parseClockTime(value: string | null | undefined): ClockTimeParts | null;
export function composeClockTime(
  hour12: number,
  minute: number,
  period: ClockPeriod,
): string | null;
export function normalizeClockTime(value: string | null | undefined): string | null;
export function plannedMinutesBetween(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
): number | null;
export function plannedTaskMinutes(task: {
  start_time?: string | null;
  end_time?: string | null;
  estimate_minutes?: number | null;
} | null | undefined): number;
export function stepClockTime(
  value: string | null | undefined,
  part: ClockPart,
  amount?: number,
): string | null;
export function addMinutesToClock(
  value: string | null | undefined,
  minutes: number,
): string | null;
export function parseIsoDate(value: string | null | undefined): IsoDateParts | null;
export function changeIsoDatePart(
  value: string | null | undefined,
  part: IsoDatePart,
  nextValue: number,
): string | null;
export function stepIsoDatePart(
  value: string | null | undefined,
  part: IsoDatePart,
  amount?: number,
): string | null;
