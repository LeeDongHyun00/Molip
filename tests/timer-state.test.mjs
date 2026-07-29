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

function snapshot(revision, timer, elapsedSeconds = 12) {
  return {
    timer,
    revision,
    updated_at: `2026-07-27T00:00:${String(revision).padStart(2, "0")}Z`,
    server_now: `2026-07-27T00:00:${String(revision).padStart(2, "0")}Z`,
    elapsed_seconds: elapsedSeconds,
  };
}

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

test("canonical state stays separate while the latest desired intent renders immediately", async () => {
  const {
    vite,
    createTimerCommandState,
    queueTimerIntent,
    visibleTimerForCommandState,
  } = await timerStateHarness();
  try {
    const canonical = snapshot(7, runningTimer);
    const initial = createTimerCommandState(canonical);
    const paused = queueTimerIntent(initial, {
      action: "pause",
      elapsedSeconds: 19.8,
      observedAt: 1_200,
      effectiveAt: "2026-07-27T00:00:20.000Z",
      idempotencyKey: "pause-1",
    });

    assert.equal(paused.canonical, canonical);
    assert.equal(paused.canonical.timer.status, "running");
    assert.equal(paused.latestDesiredSequence, 1);
    assert.equal(paused.latestDesiredIntent.action, "pause");
    assert.equal(visibleTimerForCommandState(paused).status, "paused");
    assert.equal(
      visibleTimerForCommandState(paused).accumulated_seconds,
      19,
    );
  } finally {
    await vite.close();
  }
});

test("rapid pause, resume, and stop intents dispatch serially against successive revisions", async () => {
  const {
    vite,
    confirmTimerCommand,
    createTimerCommandState,
    dequeueTimerCommand,
    hasPendingTimerCommands,
    queueTimerIntent,
    visibleTimerForCommandState,
  } = await timerStateHarness();
  try {
    let state = createTimerCommandState(snapshot(10, runningTimer));
    state = queueTimerIntent(state, {
      action: "pause",
      elapsedSeconds: 20,
      observedAt: 2_000,
      effectiveAt: "2026-07-27T00:00:20.000Z",
      idempotencyKey: "pause-10",
    });
    let dispatch = dequeueTimerCommand(state);
    state = dispatch.state;

    assert.equal(dispatch.command.action, "pause");
    assert.equal(dispatch.command.sequence, 1);
    assert.equal(dispatch.command.baseRevision, 10);
    assert.equal(dispatch.command.expectedTimerId, runningTimer.id);

    state = queueTimerIntent(state, {
      action: "resume",
      elapsedSeconds: 20,
      observedAt: 2_050,
      effectiveAt: "2026-07-27T00:00:20.050Z",
      idempotencyKey: "resume-11",
    });
    state = queueTimerIntent(state, {
      action: "stop",
      elapsedSeconds: 20,
      observedAt: 2_100,
      effectiveAt: "2026-07-27T00:00:20.100Z",
      idempotencyKey: "stop-12",
    });

    assert.equal(state.canonical.revision, 10);
    assert.equal(state.latestDesiredSequence, 3);
    assert.equal(state.latestDesiredIntent.action, "stop");
    assert.equal(visibleTimerForCommandState(state), null);

    const pausedTimer = {
      ...runningTimer,
      status: "paused",
      segment_started_at: null,
      accumulated_seconds: 20,
    };
    state = confirmTimerCommand(state, 1, snapshot(11, pausedTimer, 20));
    assert.equal(state.canonical.timer.status, "paused");
    assert.equal(visibleTimerForCommandState(state), null);

    dispatch = dequeueTimerCommand(state);
    state = dispatch.state;
    assert.equal(dispatch.command.action, "resume");
    assert.equal(dispatch.command.sequence, 2);
    assert.equal(dispatch.command.baseRevision, 11);
    assert.equal(visibleTimerForCommandState(state), null);

    state = confirmTimerCommand(
      state,
      2,
      snapshot(12, {
        ...runningTimer,
        segment_started_at: "2026-07-27T00:00:20.050Z",
        accumulated_seconds: 20,
      }, 20),
    );
    dispatch = dequeueTimerCommand(state);
    state = dispatch.state;
    assert.equal(dispatch.command.action, "stop");
    assert.equal(dispatch.command.sequence, 3);
    assert.equal(dispatch.command.baseRevision, 12);

    state = confirmTimerCommand(state, 3, snapshot(13, null, 20));
    assert.equal(state.canonical.timer, null);
    assert.equal(state.acknowledgedSequence, 3);
    assert.equal(hasPendingTimerCommands(state), false);
    assert.equal(visibleTimerForCommandState(state), null);
  } finally {
    await vite.close();
  }
});

test("an older acknowledgement cannot overwrite a newer desired timer state", async () => {
  const {
    vite,
    confirmTimerCommand,
    createTimerCommandState,
    dequeueTimerCommand,
    queueTimerIntent,
    visibleTimerForCommandState,
  } = await timerStateHarness();
  try {
    let state = createTimerCommandState(snapshot(20, runningTimer));
    state = queueTimerIntent(state, {
      action: "pause",
      elapsedSeconds: 30,
      observedAt: 3_000,
      effectiveAt: "2026-07-27T00:00:30.000Z",
      idempotencyKey: "pause-20",
    });
    state = dequeueTimerCommand(state).state;
    state = queueTimerIntent(state, {
      action: "resume",
      elapsedSeconds: 30,
      observedAt: 3_100,
      effectiveAt: "2026-07-27T00:00:30.100Z",
      idempotencyKey: "resume-21",
    });

    state = confirmTimerCommand(
      state,
      1,
      snapshot(21, {
        ...runningTimer,
        status: "paused",
        segment_started_at: null,
        accumulated_seconds: 30,
      }, 30),
    );

    assert.equal(state.canonical.timer.status, "paused");
    assert.equal(state.latestDesiredIntent.action, "resume");
    assert.equal(visibleTimerForCommandState(state).status, "running");
  } finally {
    await vite.close();
  }
});

test("canonical observations never acknowledge another client's matching outcome", async () => {
  const {
    vite,
    confirmTimerCommand,
    createTimerCommandState,
    dequeueTimerCommand,
    observeTimerCanonicalSnapshot,
    queueTimerIntent,
  } = await timerStateHarness();
  try {
    let state = createTimerCommandState(snapshot(30, runningTimer));
    state = queueTimerIntent(state, {
      action: "pause",
      elapsedSeconds: 40,
      observedAt: 4_000,
      effectiveAt: "2026-07-27T00:00:40.000Z",
      idempotencyKey: "pause-30",
    });
    state = dequeueTimerCommand(state).state;

    assert.equal(
      observeTimerCanonicalSnapshot(state, snapshot(29, null)),
      state,
    );

    const matchingExternalSnapshot = snapshot(31, {
      ...runningTimer,
      status: "paused",
      segment_started_at: null,
      accumulated_seconds: 40,
    }, 40);
    state = observeTimerCanonicalSnapshot(
      state,
      matchingExternalSnapshot,
    );
    assert.equal(state.canonical.revision, 31);
    assert.equal(state.inFlight.sequence, 1);
    assert.equal(state.acknowledgedSequence, 0);

    state = observeTimerCanonicalSnapshot(
      state,
      snapshot(32, runningTimer, 41),
    );
    state = confirmTimerCommand(state, 1, matchingExternalSnapshot);
    assert.equal(state.canonical.revision, 32);
    assert.equal(state.canonical.timer.status, "running");
    assert.equal(state.inFlight, null);
    assert.equal(state.acknowledgedSequence, 1);
  } finally {
    await vite.close();
  }
});

test("a redundant queued intent is consumed without an unnecessary request", async () => {
  const {
    vite,
    createTimerCommandState,
    dequeueTimerCommand,
    queueTimerIntent,
  } = await timerStateHarness();
  try {
    let state = createTimerCommandState(snapshot(40, {
      ...runningTimer,
      status: "paused",
      segment_started_at: null,
    }));
    state = queueTimerIntent(state, {
      action: "pause",
      elapsedSeconds: 50,
      observedAt: 5_000,
      effectiveAt: "2026-07-27T00:00:50.000Z",
      idempotencyKey: "duplicate-pause",
    });
    const dispatch = dequeueTimerCommand(state);

    assert.equal(dispatch.command, null);
    assert.equal(dispatch.state.queued.length, 0);
    assert.equal(dispatch.state.acknowledgedSequence, 1);
  } finally {
    await vite.close();
  }
});

test("visible projection keeps elapsed time paired with its observation baseline", async () => {
  const {
    vite,
    createTimerCommandState,
    dequeueTimerCommand,
    queueTimerIntent,
    visibleTimerProjectionForCommandState,
  } = await timerStateHarness();
  try {
    const canonical = createTimerCommandState(
      snapshot(50, runningTimer, 63.9),
    );
    assert.deepEqual(
      visibleTimerProjectionForCommandState(canonical),
      {
        timer: runningTimer,
        elapsedSeconds: 63,
        observedAt: null,
      },
    );

    let pending = queueTimerIntent(canonical, {
      action: "pause",
      elapsedSeconds: 65.8,
      observedAt: 9_500.25,
      effectiveAt: "2026-07-27T00:01:05.800Z",
      idempotencyKey: "projection-pause",
    });
    pending = dequeueTimerCommand(pending).state;
    pending = queueTimerIntent(pending, {
      action: "resume",
      elapsedSeconds: 65.8,
      observedAt: 9_600.75,
      effectiveAt: "2026-07-27T00:01:05.900Z",
      idempotencyKey: "projection-resume",
    });

    const projection = visibleTimerProjectionForCommandState(pending);
    assert.equal(projection.timer.status, "running");
    assert.equal(projection.elapsedSeconds, 65);
    assert.equal(projection.observedAt, 9_600.75);
  } finally {
    await vite.close();
  }
});

test("a start intent queued before initial canonical sync receives a server-relative effective time", async () => {
  const {
    vite,
    createTimerCommandState,
    dequeueTimerCommand,
    observeTimerCanonicalSnapshot,
    queueTimerIntent,
    resolveTimerIntentEffectiveTimes,
  } = await timerStateHarness();
  try {
    let state = createTimerCommandState(null);
    state = queueTimerIntent(state, {
      action: "start",
      taskId: "task-2",
      elapsedSeconds: 0,
      observedAt: 1_000,
      effectiveAt: null,
      idempotencyKey: "start-before-canonical",
    });

    assert.equal(dequeueTimerCommand(state).command, null);
    state = observeTimerCanonicalSnapshot(
      state,
      snapshot(0, null, 0),
    );
    assert.equal(
      dequeueTimerCommand(state).command,
      null,
      "a null effective time must not be dispatched",
    );

    state = resolveTimerIntentEffectiveTimes(
      state,
      "2026-07-27T09:00:02.000Z",
      3_000,
    );
    const dispatch = dequeueTimerCommand(state);

    assert.equal(
      dispatch.command.effectiveAt,
      "2026-07-27T09:00:00.000Z",
    );
    assert.equal(dispatch.command.observedAt, 1_000);
    assert.equal(dispatch.command.baseRevision, 0);
    assert.equal(dispatch.command.expectedTimerId, null);
    assert.equal(
      dispatch.state.latestDesiredIntent.effectiveAt,
      "2026-07-27T09:00:00.000Z",
    );
  } finally {
    await vite.close();
  }
});

test("server clock resolution corrects every unresolved intent and preserves known times", async () => {
  const {
    vite,
    createTimerCommandState,
    dequeueTimerCommand,
    queueTimerIntent,
    resolveTimerIntentEffectiveTimes,
  } = await timerStateHarness();
  try {
    let state = createTimerCommandState(snapshot(60, runningTimer, 80));
    state = queueTimerIntent(state, {
      action: "pause",
      elapsedSeconds: 81,
      observedAt: 10_000,
      effectiveAt: "2026-07-27T10:00:01.250Z",
      idempotencyKey: "known-pause-time",
    });
    state = dequeueTimerCommand(state).state;
    state = queueTimerIntent(state, {
      action: "resume",
      elapsedSeconds: 81,
      observedAt: 10_250,
      effectiveAt: null,
      idempotencyKey: "unresolved-resume-time",
    });
    state = queueTimerIntent(state, {
      action: "stop",
      elapsedSeconds: 82,
      observedAt: 10_900,
      effectiveAt: null,
      idempotencyKey: "unresolved-stop-time",
    });

    const resolved = resolveTimerIntentEffectiveTimes(
      state,
      "2026-07-27T10:00:10.000Z",
      11_000,
    );
    assert.equal(
      resolved.inFlight.effectiveAt,
      "2026-07-27T10:00:01.250Z",
      "an already trusted timestamp must not be shifted",
    );
    assert.equal(
      resolved.queued[0].effectiveAt,
      "2026-07-27T10:00:09.250Z",
    );
    assert.equal(
      resolved.queued[1].effectiveAt,
      "2026-07-27T10:00:09.900Z",
    );
    assert.equal(
      resolved.latestDesiredIntent.effectiveAt,
      "2026-07-27T10:00:09.900Z",
    );
    assert.equal(
      resolveTimerIntentEffectiveTimes(
        state,
        "not-a-server-time",
        11_000,
      ),
      state,
      "an invalid server clock must preserve the original state identity",
    );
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
