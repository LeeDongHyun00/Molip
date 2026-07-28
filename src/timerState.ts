import type { Timer, TimerSnapshot } from "./api";

export type TimerMutationAction = "start" | "pause" | "resume" | "stop";

export function optimisticTimer(
  current: Timer | null,
  action: TimerMutationAction,
  elapsedSeconds: number,
  taskId?: string,
): Timer | null {
  if (action === "stop") return null;
  if (action === "start" && taskId) {
    return {
      id: "pending",
      task_id: taskId,
      status: "running",
      started_at: "",
      segment_started_at: null,
      accumulated_seconds: 0,
    };
  }
  if (!current) return current;
  return {
    ...current,
    status: action === "pause" ? "paused" : "running",
    segment_started_at: null,
    accumulated_seconds: Math.max(0, Math.floor(elapsedSeconds)),
  };
}

export function timerMutationApplied(
  snapshot: TimerSnapshot,
  action: TimerMutationAction,
  taskId?: string,
  baseRevision?: number,
): boolean {
  if (
    baseRevision !== undefined
    && snapshot.revision <= baseRevision
  ) {
    return false;
  }
  if (action === "stop") return snapshot.timer === null;
  if (!snapshot.timer) return false;
  if (taskId && snapshot.timer.task_id !== taskId) return false;
  if (action === "start") return snapshot.timer.status === "running";
  return snapshot.timer.status === (action === "pause" ? "paused" : "running");
}
