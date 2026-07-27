import assert from "node:assert/strict";
import test from "node:test";

import {
  advanceDurationTimerAccounting,
  countdownProgress,
  countdownSeconds,
  durationElapsedSeconds,
  taskCountdownState,
  taskEndDeadlineMs,
  timerDocumentTitle,
} from "../src/focus.js";

test("counts down from the planned duration and clamps at zero", () => {
  assert.equal(countdownSeconds(25, 0), 1_500);
  assert.equal(countdownSeconds(25, 71.9), 1_429);
  assert.equal(countdownSeconds(25, 1_500), 0);
  assert.equal(countdownSeconds(25, 99_999), 0);
});

test("normalizes invalid and negative countdown inputs", () => {
  assert.equal(countdownSeconds(-5, 0), 0);
  assert.equal(countdownSeconds(Number.NaN, 20), 0);
  assert.equal(countdownSeconds(Number.POSITIVE_INFINITY, 20), 0);
  assert.equal(countdownSeconds(1, -30), 60);
  assert.equal(countdownSeconds(0.5, 0), 30);
});

test("returns a full-to-empty progress value for a circular countdown", () => {
  assert.deepEqual(countdownProgress(20, 0), { ratio: 1, percent: 100 });
  assert.deepEqual(countdownProgress(20, 300), { ratio: 0.75, percent: 75 });
  assert.deepEqual(countdownProgress(20, 1_200), { ratio: 0, percent: 0 });
  assert.deepEqual(countdownProgress(20, 9_999), { ratio: 0, percent: 0 });
  assert.deepEqual(countdownProgress(0, 0), { ratio: 0, percent: 0 });
});

test("duration accounting subtracts current-session time exactly once", () => {
  assert.equal(durationElapsedSeconds(420, 300, 120), 420);
  assert.equal(durationElapsedSeconds(300, 300, 120), 420);
  assert.equal(durationElapsedSeconds(410, 300, 120, 420), 420);
});

test("duration accounting carries stopped time into a later resumed session", () => {
  const started = advanceDurationTimerAccounting(null, {
    taskId: "task-1",
    persistedSeconds: 300,
    timerId: "pending",
    observationSeconds: 0,
    displayedActiveSeconds: 0,
  });
  const running = advanceDurationTimerAccounting(started, {
    taskId: "task-1",
    persistedSeconds: 300,
    timerId: "timer-1",
    observationSeconds: 120,
    displayedActiveSeconds: 120,
  });
  assert.equal(running.sessionBaselineSeconds, 300);
  assert.equal(running.elapsedSeconds, 420);

  const stopped = advanceDurationTimerAccounting(running, {
    taskId: "task-1",
    persistedSeconds: 300,
    timerId: null,
    observationSeconds: 125,
    displayedActiveSeconds: 0,
  });
  assert.equal(stopped.elapsedSeconds, 425);

  const refreshed = advanceDurationTimerAccounting(stopped, {
    taskId: "task-1",
    persistedSeconds: 425,
    timerId: null,
    observationSeconds: 0,
    displayedActiveSeconds: 0,
  });
  const resumed = advanceDurationTimerAccounting(refreshed, {
    taskId: "task-1",
    persistedSeconds: 425,
    timerId: "pending",
    observationSeconds: 0,
    displayedActiveSeconds: 30,
  });
  assert.equal(resumed.sessionBaselineSeconds, 425);
  assert.equal(resumed.elapsedSeconds, 455);
});

test("restored active timers rebase aggregate task time without double counting", () => {
  const restored = advanceDurationTimerAccounting(null, {
    taskId: "task-1",
    persistedSeconds: 420,
    timerId: "timer-1",
    observationSeconds: 120,
    displayedActiveSeconds: 120,
  });
  assert.equal(restored.sessionBaselineSeconds, 300);
  assert.equal(restored.elapsedSeconds, 420);

  const refreshedWhilePaused = advanceDurationTimerAccounting(restored, {
    taskId: "task-1",
    persistedSeconds: 430,
    timerId: "timer-1",
    observationSeconds: 130,
    displayedActiveSeconds: 130,
  });
  assert.equal(refreshedWhilePaused.sessionBaselineSeconds, 300);
  assert.equal(refreshedWhilePaused.elapsedSeconds, 430);
});

test("stable session baselines survive timer surface remounts", () => {
  const remounted = advanceDurationTimerAccounting(null, {
    taskId: "task-1",
    persistedSeconds: 630,
    timerId: "timer-1",
    observationSeconds: 60,
    displayedActiveSeconds: 60,
    sessionBaselineSeconds: 600,
  });

  assert.equal(remounted.sessionBaselineSeconds, 600);
  assert.equal(remounted.elapsedSeconds, 660);
});

test("duration tasks subtract aggregate tracked time after stop", () => {
  const state = taskCountdownState({
    schedule_input_mode: "duration",
    duration_minutes: 25,
    estimate_minutes: 99,
  }, {
    elapsedSeconds: 425,
    nowMs: 0,
    timeZone: "Asia/Seoul",
  });
  assert.equal(state.mode, "duration");
  assert.equal(state.totalSeconds, 1_500);
  assert.equal(state.remainingSeconds, 1_075);
  assert.deepEqual(state.progress, {
    ratio: 1_075 / 1_500,
    percent: (1_075 / 1_500) * 100,
  });
});

test("end-time tasks follow their zoned wall-clock while stopped", () => {
  const task = {
    schedule_input_mode: "end_time",
    scheduled_date: "2026-07-27",
    start_time: "09:00",
    end_time: "10:00",
    estimate_minutes: 25,
  };
  const deadline = Date.parse("2026-07-27T01:00:00.000Z");
  assert.equal(taskEndDeadlineMs(task, "Asia/Seoul"), deadline);

  const first = taskCountdownState(task, {
    elapsedSeconds: 3_599,
    nowMs: Date.parse("2026-07-27T00:30:00.000Z"),
    timeZone: "Asia/Seoul",
  });
  const later = taskCountdownState(task, {
    elapsedSeconds: 0,
    nowMs: Date.parse("2026-07-27T00:30:30.000Z"),
    timeZone: "Asia/Seoul",
  });
  assert.equal(first.mode, "end_time");
  assert.equal(first.remainingSeconds, 1_800);
  assert.equal(later.remainingSeconds, 1_770);
});

test("end-time tasks wait for their planned start before wall-clock countdown", () => {
  const task = {
    schedule_input_mode: "end_time",
    scheduled_date: "2026-07-27",
    start_time: "14:00",
    end_time: "15:00",
  };
  const beforeStart = taskCountdownState(task, {
    nowMs: Date.parse("2026-07-27T01:00:00.000Z"),
    timeZone: "Asia/Seoul",
  });
  const afterStart = taskCountdownState(task, {
    nowMs: Date.parse("2026-07-27T05:15:00.000Z"),
    timeZone: "Asia/Seoul",
  });

  assert.equal(beforeStart.totalSeconds, 3_600);
  assert.equal(beforeStart.elapsedSeconds, 0);
  assert.equal(beforeStart.remainingSeconds, 3_600);
  assert.equal(afterStart.elapsedSeconds, 900);
  assert.equal(afterStart.remainingSeconds, 2_700);
});

test("end-time boundaries do not invent an overnight rollover", () => {
  const task = {
    schedule_input_mode: "end_time",
    scheduled_date: "2026-07-27",
    start_time: "23:00",
    end_time: "00:15",
  };
  assert.equal(taskCountdownState(task, {
    nowMs: Date.parse("2026-07-27T23:45:00.000Z"),
    timeZone: "UTC",
  }).remainingSeconds, 0);
  assert.equal(taskCountdownState({
    ...task,
    start_time: "00:00",
    end_time: "23:45",
  }, {
    nowMs: Date.parse("2026-07-27T23:45:00.000Z"),
    timeZone: "UTC",
  }).remainingSeconds, 0);
});

test("invalid DST gap deadlines remain unavailable", () => {
  const task = {
    schedule_input_mode: "end_time",
    scheduled_date: "2026-03-08",
    start_time: "01:00",
    end_time: "02:30",
  };
  assert.equal(taskEndDeadlineMs(task, "America/New_York"), null);
  const state = taskCountdownState(task, {
    nowMs: Date.parse("2026-03-08T06:00:00.000Z"),
    timeZone: "America/New_York",
  });
  assert.equal(state.mode, "end_time");
  assert.equal(state.available, false);
});

test("ambiguous DST deadlines use the domain's deterministic first instant", () => {
  assert.equal(taskEndDeadlineMs({
    schedule_input_mode: "end_time",
    scheduled_date: "2026-11-01",
    start_time: "00:30",
    end_time: "01:30",
  }, "America/New_York"), Date.parse("2026-11-01T05:30:00.000Z"));
});

test("derives browser titles from explicit timer lifecycle states", () => {
  assert.equal(timerDocumentTitle("running", 599), "09:59");
  assert.equal(timerDocumentTitle("running", 3_661), "1:01:01");
  assert.equal(timerDocumentTitle("running", -20), "00:00");
  assert.equal(timerDocumentTitle("paused", 599), "일시정지");
  assert.equal(timerDocumentTitle("stopped", 0), "종료");
  assert.equal(timerDocumentTitle("idle", 0), "몰입");
  assert.equal(timerDocumentTitle(null, 0), "몰입");
  assert.equal(timerDocumentTitle(undefined, 0, "Molip"), "Molip");
});
