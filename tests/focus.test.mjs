import assert from "node:assert/strict";
import test from "node:test";

import { elapsedFromServerObservation } from "../src/domain.js";
import {
  advanceDurationTimerAccounting,
  budgetExtensionPatch,
  countdownBlockMessage,
  countdownProgress,
  countdownSeconds,
  durationElapsedSeconds,
  isFocusTaskCandidate,
  isTaskScheduleOverdue,
  taskCountdownState,
  taskEndDeadlineMs,
  timerDocumentTitle,
  viewDocumentTitle,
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

test("end-time plans keep their civil deadline separate from tracked focus", () => {
  const task = {
    schedule_input_mode: "end_time",
    scheduled_date: "2026-07-27",
    start_time: "09:00",
    end_time: "10:00",
    estimate_minutes: 25,
  };
  const deadline = Date.parse("2026-07-27T01:00:00.000Z");
  assert.equal(taskEndDeadlineMs(task, "Asia/Seoul"), deadline);

  const stopped = taskCountdownState(task, {
    elapsedSeconds: 3_599,
    timeZone: "Asia/Seoul",
  });
  assert.equal(stopped.mode, "end_time");
  assert.equal(stopped.deadlineMs, deadline);
  assert.equal(stopped.totalSeconds, 3_600);
  assert.equal(stopped.elapsedSeconds, 3_599);
  assert.equal(stopped.remainingSeconds, 1);
});

test("marks unfinished scheduled intervals overdue after their canonical end", () => {
  const task = {
    completed_at: null,
    schedule_input_mode: "end_time",
    scheduled_date: "2026-07-27",
    start_time: "09:00",
    end_time: "10:00",
  };
  const deadline = Date.parse("2026-07-27T01:00:00.000Z");

  assert.equal(isTaskScheduleOverdue(task, "Asia/Seoul", deadline), false);
  assert.equal(isTaskScheduleOverdue(task, "Asia/Seoul", deadline + 1), true);
  assert.equal(isTaskScheduleOverdue(
    { ...task, completed_at: "2026-07-27T00:58:00.000Z" },
    "Asia/Seoul",
    deadline + 1,
  ), false);
  assert.equal(isTaskScheduleOverdue(
    { ...task, schedule_input_mode: "duration" },
    "Asia/Seoul",
    deadline + 1,
  ), true);
  assert.equal(isTaskScheduleOverdue(
    { ...task, end_time: null },
    "Asia/Seoul",
    deadline + 1,
  ), false);
  assert.equal(isTaskScheduleOverdue(
    { ...task, schedule_input_mode: "unexpected" },
    "Asia/Seoul",
    deadline + 1,
  ), false);
});

test("pause freezes end-time focus and resume consumes only new tracked time", () => {
  const task = {
    schedule_input_mode: "end_time",
    scheduled_date: "2026-07-27",
    start_time: "14:00",
    end_time: "15:00",
  };
  const running = taskCountdownState(task, {
    elapsedSeconds: 900,
    timeZone: "Asia/Seoul",
  });
  const pausedLater = taskCountdownState(task, {
    elapsedSeconds: 900,
    timeZone: "Asia/Seoul",
  });
  const resumed = taskCountdownState(task, {
    elapsedSeconds: 930,
    timeZone: "Asia/Seoul",
  });

  assert.equal(running.remainingSeconds, 2_700);
  assert.equal(pausedLater.remainingSeconds, 2_700);
  assert.equal(resumed.remainingSeconds, 2_670);
});

test("starting an end-time task early never inflates its planned budget", () => {
  const task = {
    schedule_input_mode: "end_time",
    scheduled_date: "2026-07-27",
    start_time: "14:00",
    end_time: "15:00",
  };
  const first = taskCountdownState(task, {
    elapsedSeconds: 0,
    timeZone: "Asia/Seoul",
  });
  const later = taskCountdownState(task, {
    elapsedSeconds: 2,
    timeZone: "Asia/Seoul",
  });

  assert.equal(first.totalSeconds, 3_600);
  assert.equal(first.remainingSeconds, 3_600);
  assert.equal(later.remainingSeconds, 3_598);
  assert.deepEqual(first.progress, { ratio: 1, percent: 100 });
  assert.ok(later.remainingSeconds <= later.totalSeconds);
});

test("end-time focus stays coherent through run, pause, resume, and stop", () => {
  const task = {
    id: "task-1",
    schedule_input_mode: "end_time",
    scheduled_date: "2026-07-29",
    start_time: "21:00",
    end_time: "21:30",
    tracked_seconds: 0,
  };
  const runningTimer = {
    id: "timer-1",
    task_id: task.id,
    status: "running",
  };
  let accounting = advanceDurationTimerAccounting(null, {
    taskId: task.id,
    persistedSeconds: task.tracked_seconds,
    timerId: runningTimer.id,
    observationSeconds: 0,
    displayedActiveSeconds: elapsedFromServerObservation(
      runningTimer,
      0,
      0,
      300_000,
    ),
    sessionBaselineSeconds: 0,
  });
  assert.equal(taskCountdownState(task, {
    elapsedSeconds: accounting.elapsedSeconds,
    timeZone: "Asia/Seoul",
  }).remainingSeconds, 1_500);

  const pausedTimer = { ...runningTimer, status: "paused" };
  accounting = advanceDurationTimerAccounting(accounting, {
    taskId: task.id,
    persistedSeconds: 300,
    timerId: pausedTimer.id,
    observationSeconds: 300,
    displayedActiveSeconds: elapsedFromServerObservation(
      pausedTimer,
      300,
      300_000,
      900_000,
    ),
    sessionBaselineSeconds: 0,
  });
  assert.equal(taskCountdownState(task, {
    elapsedSeconds: accounting.elapsedSeconds,
    timeZone: "Asia/Seoul",
  }).remainingSeconds, 1_500);

  accounting = advanceDurationTimerAccounting(accounting, {
    taskId: task.id,
    persistedSeconds: 300,
    timerId: runningTimer.id,
    observationSeconds: 300,
    displayedActiveSeconds: elapsedFromServerObservation(
      runningTimer,
      300,
      900_000,
      915_000,
    ),
    sessionBaselineSeconds: 0,
  });
  assert.equal(taskCountdownState(task, {
    elapsedSeconds: accounting.elapsedSeconds,
    timeZone: "Asia/Seoul",
  }).remainingSeconds, 1_485);

  accounting = advanceDurationTimerAccounting(accounting, {
    taskId: task.id,
    persistedSeconds: 300,
    timerId: null,
    observationSeconds: 315,
    displayedActiveSeconds: 0,
  });
  assert.equal(taskCountdownState(task, {
    elapsedSeconds: accounting.elapsedSeconds,
    timeZone: "Asia/Seoul",
  }).remainingSeconds, 1_485);
});

test("end-time boundaries honor an explicit overnight rollover", () => {
  const task = {
    schedule_input_mode: "end_time",
    scheduled_date: "2026-07-27",
    start_time: "23:00",
    end_time: "00:15",
    end_day_offset: 1,
  };
  const overnight = taskCountdownState(task, {
    timeZone: "UTC",
  });
  assert.equal(overnight.available, true);
  assert.equal(overnight.deadlineMs, Date.parse("2026-07-28T00:15:00.000Z"));
  assert.equal(overnight.totalSeconds, 4_500);
  assert.equal(overnight.remainingSeconds, 4_500);

  const sameDay = taskCountdownState({
    ...task,
    start_time: "00:00",
    end_time: "23:45",
    end_day_offset: 0,
  }, {
    elapsedSeconds: 45,
    timeZone: "UTC",
  });
  assert.equal(sameDay.totalSeconds, 85_500);
  assert.equal(sameDay.remainingSeconds, 85_455);
});

test("overnight schedules become overdue only after the next-day end", () => {
  const task = {
    completed_at: null,
    schedule_input_mode: "duration",
    scheduled_date: "2026-07-27",
    start_time: "23:30",
    end_time: "00:15",
    end_day_offset: 1,
  };
  const deadline = Date.parse("2026-07-27T15:15:00.000Z");

  assert.equal(isTaskScheduleOverdue(
    task,
    "Asia/Seoul",
    deadline,
  ), false);
  assert.equal(isTaskScheduleOverdue(
    task,
    "Asia/Seoul",
    deadline + 1,
  ), true);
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
    timeZone: "America/New_York",
  });
  assert.equal(state.mode, "end_time");
  assert.equal(state.available, false);
  assert.equal(state.reason, "invalid_window");
});

test("date-only and unscheduled end-time plans budget their estimate", () => {
  const dateOnly = taskCountdownState({
    schedule_input_mode: "end_time",
    scheduled_date: "2026-12-07",
    start_time: null,
    end_time: null,
    estimate_minutes: 30,
  }, {
    elapsedSeconds: 0,
    timeZone: "Asia/Seoul",
  });
  assert.deepEqual(dateOnly, {
    mode: "end_time",
    available: true,
    deadlineMs: null,
    totalSeconds: 1_800,
    elapsedSeconds: 0,
    remainingSeconds: 1_800,
    progress: { ratio: 1, percent: 100 },
    reason: null,
  });

  const unscheduled = taskCountdownState({
    schedule_input_mode: "end_time",
    scheduled_date: null,
    start_time: null,
    end_time: null,
    estimate_minutes: 30,
  }, {
    elapsedSeconds: 0,
    timeZone: "Asia/Seoul",
  });
  assert.deepEqual(unscheduled, dateOnly);

  const partlyUsed = taskCountdownState({
    schedule_input_mode: "end_time",
    scheduled_date: "2026-12-07",
    estimate_minutes: 30,
  }, {
    elapsedSeconds: 600,
    timeZone: "Asia/Seoul",
  });
  assert.equal(partlyUsed.remainingSeconds, 1_200);
  assert.equal(partlyUsed.reason, null);
});

test("an undated clock window budgets its own length without a deadline", () => {
  const sameDay = taskCountdownState({
    schedule_input_mode: "end_time",
    scheduled_date: null,
    start_time: "21:00",
    end_time: "21:20",
    estimate_minutes: 90,
  }, {
    timeZone: "Asia/Seoul",
  });
  assert.equal(sameDay.available, true);
  assert.equal(sameDay.deadlineMs, null);
  assert.equal(sameDay.totalSeconds, 1_200);
  assert.equal(sameDay.remainingSeconds, 1_200);
  assert.equal(sameDay.reason, null);

  const overnight = taskCountdownState({
    schedule_input_mode: "end_time",
    scheduled_date: null,
    start_time: "23:30",
    end_time: "00:15",
    end_day_offset: 1,
  }, {
    timeZone: "Asia/Seoul",
  });
  assert.equal(overnight.totalSeconds, 2_700);
  assert.equal(overnight.deadlineMs, null);
  assert.equal(overnight.reason, null);
});

test("incomplete or impossible end-time windows block focus with a reason", () => {
  const blocked = {
    mode: "end_time",
    available: false,
    deadlineMs: null,
    totalSeconds: 0,
    elapsedSeconds: 0,
    remainingSeconds: 0,
    progress: { ratio: 0, percent: 0 },
    reason: "invalid_window",
  };
  const base = {
    schedule_input_mode: "end_time",
    scheduled_date: "2026-12-07",
    // A half-entered window must not fall back to the estimate.
    estimate_minutes: 30,
  };
  for (const window of [
    { start_time: "09:00", end_time: null },
    { start_time: null, end_time: "10:00" },
    { start_time: "10:00", end_time: "10:00" },
    { start_time: "10:00", end_time: "09:00", end_day_offset: 0 },
  ]) {
    for (const scheduledDate of ["2026-12-07", null]) {
      assert.deepEqual(
        taskCountdownState({
          ...base,
          ...window,
          scheduled_date: scheduledDate,
        }, {
          elapsedSeconds: 120,
          timeZone: "Asia/Seoul",
        }),
        blocked,
        JSON.stringify({ ...window, scheduled_date: scheduledDate }),
      );
    }
  }
});

test("a plan without any budget reports no_budget", () => {
  for (const task of [
    {
      schedule_input_mode: "end_time",
      scheduled_date: "2026-12-07",
      start_time: null,
      end_time: null,
      estimate_minutes: 0,
    },
    {
      schedule_input_mode: "duration",
      duration_minutes: null,
      estimate_minutes: 0,
    },
  ]) {
    const state = taskCountdownState(task, { timeZone: "Asia/Seoul" });
    assert.equal(state.available, false);
    assert.equal(state.totalSeconds, 0);
    assert.equal(state.remainingSeconds, 0);
    assert.equal(state.reason, "no_budget");
  }
});

test("a used-up budget reports budget_used in both input modes", () => {
  for (const [task, totalSeconds] of [
    [{
      schedule_input_mode: "end_time",
      scheduled_date: "2026-12-07",
      start_time: null,
      end_time: null,
      estimate_minutes: 30,
    }, 1_800],
    [{
      schedule_input_mode: "end_time",
      scheduled_date: "2026-12-07",
      start_time: "21:00",
      end_time: "21:20",
    }, 1_200],
    [{
      schedule_input_mode: "duration",
      duration_minutes: 25,
      estimate_minutes: 99,
    }, 1_500],
  ]) {
    for (const elapsedSeconds of [totalSeconds, totalSeconds + 4_000]) {
      const state = taskCountdownState(task, {
        elapsedSeconds,
        timeZone: "Asia/Seoul",
      });
      assert.equal(state.available, true);
      assert.equal(state.totalSeconds, totalSeconds);
      assert.equal(state.remainingSeconds, 0);
      assert.equal(state.reason, "budget_used");
    }
    const oneSecondLeft = taskCountdownState(task, {
      elapsedSeconds: totalSeconds - 1,
      timeZone: "Asia/Seoul",
    });
    assert.equal(oneSecondLeft.remainingSeconds, 1);
    assert.equal(oneSecondLeft.reason, null);
  }
});

test("each block reason maps to the instruction that unblocks it", () => {
  assert.equal(
    countdownBlockMessage("invalid_window"),
    "시작 시각과 종료 시각을 확인한 뒤 시작해 주세요.",
  );
  assert.equal(
    countdownBlockMessage("no_budget"),
    "예상 시간을 정한 뒤 시작해 주세요.",
  );
  assert.equal(
    countdownBlockMessage("budget_used"),
    "계획한 시간을 모두 사용했습니다. 시간을 늘린 뒤 다시 시작해 주세요.",
  );
});

const DATE_ONLY_PLAN = {
  schedule_input_mode: "end_time",
  scheduled_date: "2026-12-07",
  start_time: null,
  end_time: null,
  end_day_offset: 0,
  duration_minutes: null,
  estimate_minutes: 30,
};

test("more time extends the field the server derives the focus budget from", () => {
  // A plan without a clock keeps its budget in the estimate.
  assert.deepEqual(budgetExtensionPatch(DATE_ONLY_PLAN, 1_800), {
    estimate_minutes: 40,
  });
  // A started minute counts as used.
  assert.deepEqual(budgetExtensionPatch(DATE_ONLY_PLAN, 1_830), {
    estimate_minutes: 41,
  });
  assert.deepEqual(
    budgetExtensionPatch({ ...DATE_ONLY_PLAN, scheduled_date: null }, 600),
    { estimate_minutes: 20 },
  );
  assert.deepEqual(budgetExtensionPatch(DATE_ONLY_PLAN, 1_800, 15), {
    estimate_minutes: 45,
  });
  assert.deepEqual(budgetExtensionPatch(DATE_ONLY_PLAN, -30), {
    estimate_minutes: 10,
  });

  // A clock window moves its end; the server infers the next-day offset.
  const evening = {
    ...DATE_ONLY_PLAN,
    start_time: "21:00",
    end_time: "21:20",
    estimate_minutes: 20,
  };
  assert.deepEqual(budgetExtensionPatch(evening, 1_200), { end_time: "21:30" });
  assert.deepEqual(
    budgetExtensionPatch({
      ...DATE_ONLY_PLAN,
      start_time: "23:50",
      end_time: "00:10",
      end_day_offset: 1,
      estimate_minutes: 20,
    }, 1_200),
    { end_time: "00:20" },
  );
  assert.deepEqual(
    budgetExtensionPatch({
      ...DATE_ONLY_PLAN,
      start_time: "23:00",
      end_time: "23:55",
      estimate_minutes: 55,
    }, 3_300),
    { end_time: "00:05" },
  );
  assert.deepEqual(
    budgetExtensionPatch({ ...evening, scheduled_date: null }, 1_200),
    { end_time: "21:30" },
  );
  // Clocks read with seconds are still sent as HH:MM.
  assert.deepEqual(
    budgetExtensionPatch({
      ...evening,
      start_time: "21:00:00",
      end_time: "21:20:00",
    }, 1_200),
    { end_time: "21:30" },
  );

  // A duration plan with a start keeps its mode and grows its duration.
  assert.deepEqual(
    budgetExtensionPatch({
      ...DATE_ONLY_PLAN,
      schedule_input_mode: "duration",
      start_time: "09:00",
      end_time: "09:25",
      duration_minutes: 25,
      estimate_minutes: 25,
    }, 1_500),
    { duration_minutes: 35 },
  );
  // Without a start the server drops a duration, so the estimate grows.
  assert.deepEqual(
    budgetExtensionPatch({
      ...DATE_ONLY_PLAN,
      schedule_input_mode: "duration",
      estimate_minutes: 0,
    }, 0),
    { estimate_minutes: 10 },
  );
});

test("more time is not offered where the server would refuse the plan", () => {
  const hourWindow = {
    ...DATE_ONLY_PLAN,
    start_time: "09:00",
    end_time: "10:00",
    estimate_minutes: 60,
  };
  // A clock range lasts at most 1439 minutes.
  assert.deepEqual(budgetExtensionPatch(hourWindow, 1_429 * 60), {
    end_time: "08:59",
  });
  assert.equal(budgetExtensionPatch(hourWindow, 1_430 * 60), null);

  const duration = {
    ...hourWindow,
    schedule_input_mode: "duration",
    duration_minutes: 60,
  };
  assert.deepEqual(budgetExtensionPatch(duration, 1_429 * 60), {
    duration_minutes: 1_439,
  });
  assert.equal(budgetExtensionPatch(duration, 1_430 * 60), null);

  // An estimate is at most a week.
  assert.deepEqual(budgetExtensionPatch(DATE_ONLY_PLAN, 10_070 * 60), {
    estimate_minutes: 10_080,
  });
  assert.equal(budgetExtensionPatch(DATE_ONLY_PLAN, 10_071 * 60), null);

  // Half a window, or a clock the server cannot read, is not a plan to grow.
  for (const clocks of [
    { start_time: "09:00" },
    { end_time: "10:00" },
    { schedule_input_mode: "duration", end_time: "10:00" },
    { start_time: "23:00", end_time: "24:10" },
  ]) {
    assert.equal(
      budgetExtensionPatch({ ...DATE_ONLY_PLAN, ...clocks }, 1_800),
      null,
      JSON.stringify(clocks),
    );
  }
  assert.equal(budgetExtensionPatch(null, 0), null);
  assert.equal(budgetExtensionPatch(DATE_ONLY_PLAN, Number.NaN), null);
});

test("ambiguous DST deadlines use the domain's deterministic first instant", () => {
  assert.equal(taskEndDeadlineMs({
    schedule_input_mode: "end_time",
    scheduled_date: "2026-11-01",
    start_time: "00:30",
    end_time: "01:30",
  }, "America/New_York"), Date.parse("2026-11-01T05:30:00.000Z"));
});

test("focus candidates exclude prior civil dates while retaining future and undated tasks", () => {
  const now = Date.parse("2026-07-29T03:00:00.000Z");

  assert.equal(isFocusTaskCandidate({
    completed_at: null,
    scheduled_date: "2026-07-28",
    due_at: null,
  }, "Asia/Seoul", now), false);
  assert.equal(isFocusTaskCandidate({
    completed_at: null,
    scheduled_date: "2026-07-29",
    due_at: null,
  }, "Asia/Seoul", now), true);
  assert.equal(isFocusTaskCandidate({
    completed_at: null,
    scheduled_date: "2026-07-30",
    due_at: null,
  }, "Asia/Seoul", now), true);
  assert.equal(isFocusTaskCandidate({
    completed_at: null,
    scheduled_date: null,
    due_at: "2026-07-28T14:59:00.000Z",
  }, "Asia/Seoul", now), false);
  assert.equal(isFocusTaskCandidate({
    completed_at: null,
    scheduled_date: null,
    due_at: "2026-07-28T15:00:00.000Z",
  }, "Asia/Seoul", now), true);
  assert.equal(isFocusTaskCandidate({
    completed_at: null,
    scheduled_date: null,
    due_at: null,
  }, "Asia/Seoul", now), true);
  assert.equal(isFocusTaskCandidate({
    completed_at: "2026-07-29T02:00:00.000Z",
    scheduled_date: "2026-07-30",
    due_at: null,
  }, "Asia/Seoul", now), false);
  assert.equal(isFocusTaskCandidate({
    completed_at: null,
    scheduled_date: "not-a-date",
    due_at: null,
  }, "Asia/Seoul", now), false);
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

test("each workspace view titles the tab until a timer state takes over", () => {
  assert.equal(viewDocumentTitle("today", "오늘"), "오늘 · 몰입");
  assert.equal(viewDocumentTitle("today", "어제"), "어제 · 몰입");
  assert.equal(viewDocumentTitle("today", "내일"), "내일 · 몰입");
  assert.equal(viewDocumentTitle("inbox", "오늘"), "검색 · 몰입");
  assert.equal(viewDocumentTitle("roadmap", "오늘"), "로드맵 · 몰입");
  assert.equal(viewDocumentTitle("calendar", "오늘"), "기록 · 몰입");
  assert.equal(viewDocumentTitle("focus", "오늘"), "집중 · 몰입");
  assert.equal(viewDocumentTitle("settings", "오늘"), "설정 · 몰입");

  // The view title is only the idle title: a running, paused or just-ended
  // timer keeps its own title, and the view title returns once that ends.
  const viewTitle = viewDocumentTitle("roadmap", "오늘");
  assert.equal(timerDocumentTitle("running", 1_500, viewTitle), "25:00");
  assert.equal(timerDocumentTitle("paused", 1_500, viewTitle), "일시정지");
  assert.equal(timerDocumentTitle("stopped", 0, viewTitle), "종료");
  assert.equal(timerDocumentTitle("idle", 0, viewTitle), "로드맵 · 몰입");
});
