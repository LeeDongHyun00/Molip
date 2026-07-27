export interface CountdownProgress {
  ratio: number;
  percent: number;
}

export type TimerDocumentStatus =
  | "running"
  | "paused"
  | "stopped"
  | "idle"
  | null
  | undefined;

export function countdownSeconds(
  estimateMinutes: number,
  elapsedSeconds: number,
): number;

export function countdownProgress(
  estimateMinutes: number,
  elapsedSeconds: number,
): CountdownProgress;

export function timerDocumentTitle(
  timerStatus: TimerDocumentStatus,
  remainingSeconds: number,
  idleTitle?: string,
): string;
