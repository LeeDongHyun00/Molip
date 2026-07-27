import assert from "node:assert/strict";
import test from "node:test";

import { createServer } from "vite";

async function timerStateHarness() {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  const state = await vite.ssrLoadModule("/src/timerState.ts");
  return { vite, ...state };
}

const runningTimer = {
  id: "timer-1",
  task_id: "task-1",
  status: "running",
  started_at: "2026-07-27T00:00:00Z",
  segment_started_at: "2026-07-27T00:00:05Z",
  accumulated_seconds: 12,
};

test("optimistic timer transitions are immediate and preserve elapsed intent", async () => {
  const { vite, optimisticTimer } = await timerStateHarness();
  try {
    const started = optimisticTimer(null, "start", 0, "task-2");
    assert.equal(started.status, "running");
    assert.equal(started.task_id, "task-2");
    assert.equal(started.accumulated_seconds, 0);

    const paused = optimisticTimer(runningTimer, "pause", 18.9);
    assert.equal(paused.status, "paused");
    assert.equal(paused.accumulated_seconds, 18);
    assert.equal(paused.task_id, runningTimer.task_id);

    const resumed = optimisticTimer(paused, "resume", 18);
    assert.equal(resumed.status, "running");
    assert.equal(resumed.accumulated_seconds, 18);

    assert.equal(optimisticTimer(resumed, "stop", 19), null);
  } finally {
    await vite.close();
  }
});

test("server reconciliation only accepts the requested timer outcome", async () => {
  const { vite, timerMutationApplied } = await timerStateHarness();
  try {
    const running = {
      timer: runningTimer,
      server_now: "2026-07-27T00:00:20Z",
      elapsed_seconds: 27,
    };
    const paused = {
      ...running,
      timer: { ...runningTimer, status: "paused" },
    };

    assert.equal(timerMutationApplied(running, "start", "task-1"), true);
    assert.equal(timerMutationApplied(running, "start", "task-2"), false);
    assert.equal(timerMutationApplied(paused, "pause", "task-1"), true);
    assert.equal(timerMutationApplied(running, "pause", "task-1"), false);
    assert.equal(timerMutationApplied({ ...running, timer: null }, "stop"), true);
    assert.equal(timerMutationApplied(running, "stop"), false);
  } finally {
    await vite.close();
  }
});
