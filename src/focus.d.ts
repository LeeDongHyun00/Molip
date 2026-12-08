export interface CountdownProgress {
  ratio: number;
  percent: number;
}

export interface DurationTimerAccounting {
  taskId: string | null;
  timerId: string | null;
  sessionBaselineSeconds: number;
  carriedElapsedSeconds: number;
  elapsedSeconds: number;
  hasObservedTimer: boolean;
}

export interface TimerCountdownTask {
  completed_at?: string | null;
  schedule_input_mode?: string | null;
  scheduled_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  end_day_offset?: 0 | 1;
  duration_minutes?: number | null;
  estimate_minutes?: number | null;
}

export type CountdownBlockReason =
  | "invalid_window"
  | "no_budget"
  | "budget_used";

export interface TaskCountdownState {
  mode: "duration" | "end_time";
  available: boolean;
  deadlineMs: number | null;
  totalSeconds: number;
  elapsedSeconds: number;
  remainingSeconds: number;
  progress: CountdownProgress;
  /** Why focus cannot start now; null exactly when it can. */
  reason: CountdownBlockReason | null;
}

export type TimerDocumentStatus =
  | "running"
  | "paused"
  | "stopped"
  | "idle"
  | null
  | undefined;

export const MAX_RANGE_MINUTES: 1439;
export const MAX_ESTIMATE_MINUTES: 10080;

export function countdownSeconds(
  estimateMinutes: number,
  elapsedSeconds: number,
): number;

export function countdownProgress(
  estimateMinutes: number,
  elapsedSeconds: number,
): CountdownProgress;

export function durationElapsedSeconds(
  persistedSeconds: number,
  sessionBaselineSeconds: number,
  activeTimerSeconds: number,
  carriedElapsedSeconds?: number,
): number;

export function advanceDurationTimerAccounting(
  previous: DurationTimerAccounting | null | undefined,
  input: {
    taskId: string | null | undefined;
    persistedSeconds: number;
    timerId: string | null | undefined;
    observationSeconds: number;
    displayedActiveSeconds: number;
    sessionBaselineSeconds?: number | null;
  },
): DurationTimerAccounting;

export function taskEndDeadlineMs(
  task: TimerCountdownTask | null | undefined,
  timeZone: string,
): number | null;

export function taskScheduleEndMs(
  task: TimerCountdownTask | null | undefined,
  timeZone: string,
): number | null;

export function isTaskScheduleOverdue(
  task: TimerCountdownTask | null | undefined,
  timeZone: string,
  nowMs?: number,
): boolean;

export function isFocusTaskCandidate(
  task: {
    completed_at?: string | null;
    scheduled_date?: string | null;
    due_at?: string | null;
  } | null | undefined,
  timeZone: string,
  nowMs?: number,
): boolean;

export function taskCountdownState(
  task: TimerCountdownTask | null | undefined,
  options?: {
    elapsedSeconds?: number;
    timeZone?: string;
  },
): TaskCountdownState;

export function countdownBlockMessage(reason: CountdownBlockReason): string;

/** A one-field task PATCH that gives a used-up or empty plan more time. */
export type BudgetExtensionPatch =
  | { end_time: string }
  | { duration_minutes: number }
  | { estimate_minutes: number };

export function budgetExtensionPatch(
  task: TimerCountdownTask | null | undefined,
  elapsedSeconds: number,
  minutes?: number,
): BudgetExtensionPatch | null;

export function timerDocumentTitle(
  timerStatus: TimerDocumentStatus,
  remainingSeconds: number,
  idleTitle?: string,
): string;

export function viewDocumentTitle(
  view: "today" | "inbox" | "roadmap" | "calendar" | "focus" | "settings",
  dayName: string,
): string;
