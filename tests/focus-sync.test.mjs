import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createServer } from "vite";

process.env.VITE_SUPABASE_URL = "https://molip-focus-sync-test.supabase.co";
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = "focus-sync-publishable-key";

const TASK_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const TASK_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const TIMER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaf1";
const TIMER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbf1";

let vite;
let api;
let ApiError;
let timerSnapshotFromConflict;
let supabase;
let createFocusSessionCoordinator;
let createFocusLifecycleBurstCoalescer;
let createRealtimeAuthCoordinator;
let createFocusRealtimeSetupRetry;
let readFocusRealtimeSessionWithin;
let FocusRealtimeSessionReadTimeoutError;
let createFocusTaskRefreshQueue;
let accountAuthChangeAction;
let authenticationAttemptIsCurrent;
let readAuthSessionWithin;
let AuthSessionReadTimeoutError;
let focusTransitionAffectsReports;
let timerSnapshotIsNewer;
let timerTransitionTaskIds;
let timerMutationApplied;

function session() {
  return { access_token: "same-account-access-token" };
}

function timer(overrides = {}) {
  return {
    id: TIMER_A,
    task_id: TASK_A,
    status: "running",
    started_at: "2026-07-28T00:00:00.000Z",
    segment_started_at: "2026-07-28T00:00:00.000Z",
    accumulated_seconds: 0,
    ...overrides,
  };
}

function snapshot(revision, activeTimer, overrides = {}) {
  const timestamp = new Date(
    Date.parse("2026-07-28T00:00:00.000Z") + revision * 1_000,
  ).toISOString();
  return {
    revision,
    updated_at: timestamp,
    timer: activeTimer,
    server_now: timestamp,
    elapsed_seconds: activeTimer?.accumulated_seconds ?? 0,
    ...overrides,
  };
}

class FocusConflict extends Error {
  constructor(current) {
    super("Focus state is stale");
    this.status = 409;
    this.current = current;
  }
}

class FakeFocusServer {
  revision = 0;
  activeTimer = null;
  timerSequence = 0;
  readCount = 0;
  listeners = new Set();

  current() {
    return structuredClone(snapshot(this.revision, this.activeTimer));
  }

  readCurrent = async () => {
    this.readCount += 1;
    return this.current();
  };

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async publish() {
    await Promise.all([...this.listeners].map((listener) => listener()));
  }

  action(action, taskId, expectedTimerId, baseRevision) {
    if (
      baseRevision !== this.revision
      || expectedTimerId !== (this.activeTimer?.id ?? null)
    ) {
      throw new FocusConflict(this.current());
    }

    if (action === "start") {
      const id = this.timerSequence++ === 0 ? TIMER_A : TIMER_B;
      this.activeTimer = timer({
        id,
        task_id: taskId,
        started_at: "2026-07-28T00:00:00.000Z",
        segment_started_at: "2026-07-28T00:00:00.000Z",
      });
    } else if (action === "pause") {
      this.activeTimer = {
        ...this.activeTimer,
        status: "paused",
        segment_started_at: null,
        accumulated_seconds: 10,
      };
    } else if (action === "resume") {
      this.activeTimer = {
        ...this.activeTimer,
        status: "running",
        segment_started_at: "2026-07-28T00:00:12.000Z",
      };
    } else if (action === "stop") {
      this.activeTimer = null;
    } else {
      throw new Error(`unsupported action: ${action}`);
    }

    this.revision += 1;
    return this.current();
  }
}

function createTestClient(server) {
  const applied = [];
  const transitions = [];
  const errors = [];
  const coordinator = createFocusSessionCoordinator({
    readCurrent: server.readCurrent,
    applySnapshot(next, previous) {
      applied.push({ next, previous });
    },
    onTransition(transition) {
      transitions.push(transition);
    },
    onError(error, reason) {
      errors.push({ error, reason });
    },
  });
  const unsubscribe = server.subscribe(() =>
    coordinator.invalidate("realtime")
  );
  return { coordinator, applied, transitions, errors, unsubscribe };
}

async function mutateFrom(client, server, action, taskId) {
  const observed = client.coordinator.getSnapshot();
  assert.ok(observed, "client must reconcile before issuing a command");
  const mutationLease = client.coordinator.beginMutation();
  try {
    const result = server.action(
      action,
      taskId,
      observed.timer?.id ?? null,
      observed.revision,
    );
    client.coordinator.applyCanonical(result);
    await server.publish();
    return result;
  } finally {
    await mutationLease.finish();
  }
}

async function waitFor(condition, message) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (condition()) return;
    await Promise.resolve();
  }
  assert.fail(message);
}

function createManualScheduler() {
  let sequence = 0;
  const callbacks = new Map();
  const scheduledDelays = [];
  return {
    schedule(callback, delayMs = 0) {
      const handle = ++sequence;
      scheduledDelays.push(delayMs);
      callbacks.set(handle, { callback, delayMs });
      return handle;
    },
    cancel(handle) {
      callbacks.delete(handle);
    },
    runNext() {
      const next = callbacks.entries().next().value;
      assert.ok(next, "expected a scheduled retry");
      callbacks.delete(next[0]);
      next[1].callback();
      return next[1].delayMs;
    },
    size: () => callbacks.size,
    scheduledDelays: () => [...scheduledDelays],
  };
}

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  ({
    api,
    ApiError,
    timerSnapshotFromConflict,
  } = await vite.ssrLoadModule("/src/api.ts"));
  ({
    createFocusSessionCoordinator,
    createFocusLifecycleBurstCoalescer,
    createRealtimeAuthCoordinator,
    createFocusRealtimeSetupRetry,
    readFocusRealtimeSessionWithin,
    FocusRealtimeSessionReadTimeoutError,
    focusTransitionAffectsReports,
    timerSnapshotIsNewer,
    timerTransitionTaskIds,
  } = await vite.ssrLoadModule("/src/useFocusSessionSync.ts"));
  ({
    accountAuthChangeAction,
    authenticationAttemptIsCurrent,
    readAuthSessionWithin,
    AuthSessionReadTimeoutError,
  } = await vite.ssrLoadModule("/src/authSessionSync.ts"));
  ({ createFocusTaskRefreshQueue } = await vite.ssrLoadModule(
    "/src/focusTaskRefreshQueue.ts",
  ));
  ({ timerMutationApplied } = await vite.ssrLoadModule("/src/timerState.ts"));
  const supabaseModule = await vite.ssrLoadModule("/src/supabase.ts");
  supabase = supabaseModule.getSupabaseClient();
  supabase.auth.getSession = async () => ({
    data: { session: session() },
    error: null,
  });
});

test.after(async () => {
  await vite.close();
});

test("timer commands carry the expected timer identity and base revision", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const responses = [
    snapshot(1, timer()),
    snapshot(2, timer({
      status: "paused",
      segment_started_at: null,
      accumulated_seconds: 10,
    })),
    snapshot(3, timer({
      status: "running",
      accumulated_seconds: 10,
    })),
    snapshot(4, null, { elapsed_seconds: 20 }),
  ];

  try {
    globalThis.fetch = async (url, init) => {
      requests.push({
        path: new URL(String(url)).pathname,
        key: new Headers(init.headers).get("idempotency-key"),
        body: JSON.parse(init.body),
      });
      return new Response(JSON.stringify(responses.shift()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await api.timerAction("start", TASK_A, {
      idempotencyKey: "focus-start-command",
      expectedTimerId: null,
      baseRevision: 0,
      effectiveAt: "2026-07-27T00:00:00.000Z",
      effectiveElapsedSeconds: 0,
    });
    await api.timerAction("pause", undefined, {
      idempotencyKey: "focus-pause-command",
      expectedTimerId: TIMER_A,
      baseRevision: 1,
      effectiveAt: "2026-07-27T00:00:10.000Z",
      effectiveElapsedSeconds: 10,
    });
    await api.timerAction("resume", undefined, {
      idempotencyKey: "focus-resume-command",
      expectedTimerId: TIMER_A,
      baseRevision: 2,
      effectiveAt: "2026-07-27T00:00:10.050Z",
      effectiveElapsedSeconds: 10,
    });
    await api.timerAction("stop", undefined, {
      idempotencyKey: "focus-stop-command",
      expectedTimerId: TIMER_A,
      baseRevision: 3,
      effectiveAt: "2026-07-27T00:00:20.000Z",
      effectiveElapsedSeconds: 20,
    });

    assert.deepEqual(requests.map(({ body }) => body), [
      {
        task_id: TASK_A,
        expected_timer_id: null,
        base_revision: 0,
        effective_at: "2026-07-27T00:00:00.000Z",
        effective_elapsed_seconds: 0,
      },
      {
        expected_timer_id: TIMER_A,
        base_revision: 1,
        effective_at: "2026-07-27T00:00:10.000Z",
        effective_elapsed_seconds: 10,
      },
      {
        expected_timer_id: TIMER_A,
        base_revision: 2,
        effective_at: "2026-07-27T00:00:10.050Z",
        effective_elapsed_seconds: 10,
      },
      {
        expected_timer_id: TIMER_A,
        base_revision: 3,
        effective_at: "2026-07-27T00:00:20.000Z",
        effective_elapsed_seconds: 20,
      },
    ]);
    assert.deepEqual(requests.map(({ key }) => key), [
      "focus-start-command",
      "focus-pause-command",
      "focus-resume-command",
      "focus-stop-command",
    ]);
    assert.ok(requests.every(({ path }) => path.includes("/timers/")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a 409 exposes the canonical snapshot for immediate reconciliation", async () => {
  const originalFetch = globalThis.fetch;
  const canonical = snapshot(7, timer({
    status: "paused",
    segment_started_at: null,
    accumulated_seconds: 42,
  }));
  let conflictError;

  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({
        error: {
          code: "conflict",
          message: "Focus state is stale",
          details: { current: canonical },
        },
      }), {
        status: 409,
        headers: { "content-type": "application/json" },
      });

    await assert.rejects(
      api.timerAction("start", TASK_A, {
        idempotencyKey: "stale-focus-start-command",
        expectedTimerId: null,
        baseRevision: 0,
        effectiveAt: "2026-07-27T00:00:00.000Z",
        effectiveElapsedSeconds: 0,
      }),
      (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 409);
        assert.deepEqual(error.details, { current: canonical });
        conflictError = error;
        return true;
      },
    );
    assert.deepEqual(timerSnapshotFromConflict(conflictError), canonical);
    assert.equal(
      timerSnapshotFromConflict(
        new ApiError(409, {
          error: {
            code: "conflict",
            details: { current: { ...canonical, revision: -1 } },
          },
        }),
      ),
      null,
      "malformed conflict details never enter canonical client state",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("two clients converge across start, pause, resume, and remote stop", async () => {
  const server = new FakeFocusServer();
  const clientA = createTestClient(server);
  const clientB = createTestClient(server);

  try {
    await Promise.all([
      clientA.coordinator.reconcile("initial"),
      clientB.coordinator.reconcile("initial"),
    ]);

    await mutateFrom(clientA, server, "start", TASK_A);
    assert.equal(clientA.coordinator.getSnapshot().timer.id, TIMER_A);
    assert.equal(clientB.coordinator.getSnapshot().timer.id, TIMER_A);
    assert.equal(clientB.coordinator.getRevision(), 1);

    await mutateFrom(clientB, server, "pause");
    assert.equal(clientA.coordinator.getSnapshot().timer.status, "paused");
    assert.equal(clientA.coordinator.getRevision(), 2);

    await mutateFrom(clientB, server, "resume");
    assert.equal(clientA.coordinator.getSnapshot().timer.status, "running");
    assert.equal(clientA.coordinator.getRevision(), 3);

    await mutateFrom(clientA, server, "stop");
    assert.equal(clientB.coordinator.getSnapshot().timer, null);
    assert.equal(clientB.coordinator.getRevision(), 4);
    assert.deepEqual(
      clientB.transitions.at(-1).taskIds,
      [TASK_A],
      "the remote stop identifies the task whose tracked time must refresh",
    );
    assert.deepEqual(
      timerTransitionTaskIds(
        snapshot(3, timer()),
        snapshot(4, null),
      ),
      [TASK_A],
    );
    assert.deepEqual(clientA.errors, []);
    assert.deepEqual(clientB.errors, []);
  } finally {
    clientA.unsubscribe();
    clientB.unsubscribe();
    clientA.coordinator.dispose();
    clientB.coordinator.dispose();
  }
});

test("cross-tab account changes clear the old owner before bootstrapping the new one", () => {
  assert.equal(
    accountAuthChangeAction("INITIAL_SESSION", null, "owner-a"),
    "bootstrap",
    "startup and cross-tab sign-in must share the same recoverable bootstrap",
  );
  assert.equal(
    accountAuthChangeAction("INITIAL_SESSION", null, null),
    "clear",
  );
  assert.equal(
    accountAuthChangeAction("TOKEN_REFRESHED", "owner-a", "owner-a"),
    "ignore",
  );
  assert.equal(
    accountAuthChangeAction("SIGNED_OUT", "owner-a", null),
    "clear",
  );
  assert.equal(
    accountAuthChangeAction("SIGNED_OUT", null, null),
    "clear",
    "sign-out must invalidate an initial account bootstrap before owner discovery",
  );
  assert.equal(
    accountAuthChangeAction("SIGNED_IN", null, "owner-b"),
    "bootstrap",
  );
  assert.equal(
    accountAuthChangeAction("SIGNED_IN", "owner-a", "owner-b"),
    "bootstrap",
  );

  const attempt = {
    authGeneration: 3,
    accountGeneration: 5,
    ownerId: "owner-a",
  };
  assert.equal(authenticationAttemptIsCurrent(attempt, { ...attempt }), true);
  assert.equal(
    authenticationAttemptIsCurrent(attempt, {
      authGeneration: 4,
      accountGeneration: 6,
      ownerId: null,
    }),
    false,
  );
  assert.equal(
    authenticationAttemptIsCurrent(attempt, {
      authGeneration: 5,
      accountGeneration: 7,
      ownerId: "owner-b",
    }),
    false,
  );
  assert.equal(
    authenticationAttemptIsCurrent(attempt, {
      authGeneration: 5,
      accountGeneration: 7,
      ownerId: "owner-a",
    }),
    false,
    "same-owner ABA is stale even when the owner id returns to A",
  );
});

test("auth session discovery has a bounded wait", async () => {
  await assert.rejects(
    readAuthSessionWithin(
      () => new Promise(() => undefined),
      10,
    ),
    (error) => error instanceof AuthSessionReadTimeoutError,
  );
  assert.equal(
    await readAuthSessionWithin(async () => "owner-a", 10),
    "owner-a",
  );
});

test("remote pause, stop, and revision gaps invalidate reports", () => {
  const running = snapshot(1, timer());
  const paused = snapshot(2, timer({
    status: "paused",
    segment_started_at: null,
  }));
  const resumed = snapshot(3, timer());

  assert.equal(focusTransitionAffectsReports({
    previous: running,
    current: paused,
    taskIds: [TASK_A],
    requiresTaskRefresh: false,
  }), true);
  assert.equal(focusTransitionAffectsReports({
    previous: paused,
    current: snapshot(3, null),
    taskIds: [TASK_A],
    requiresTaskRefresh: false,
  }), true);
  assert.equal(focusTransitionAffectsReports({
    previous: paused,
    current: resumed,
    taskIds: [TASK_A],
    requiresTaskRefresh: false,
  }), false);
  assert.equal(focusTransitionAffectsReports({
    previous: running,
    current: snapshot(4, null),
    taskIds: [],
    requiresTaskRefresh: true,
  }), true);
});

test("a coalesced start and stop requests a broad Task refresh", async () => {
  const server = new FakeFocusServer();
  const client = createTestClient(server);

  try {
    await client.coordinator.reconcile("initial");
    server.action("start", TASK_A, null, 0);
    server.action("stop", undefined, TIMER_A, 1);

    await client.coordinator.invalidate("reconnected");
    assert.equal(client.coordinator.getRevision(), 2);
    assert.equal(client.coordinator.getSnapshot().timer, null);
    assert.deepEqual(client.transitions.at(-1).taskIds, []);
    assert.equal(
      client.transitions.at(-1).requiresTaskRefresh,
      true,
      "a revision gap must recover Task IDs hidden by intermediate transitions",
    );
  } finally {
    client.unsubscribe();
    client.coordinator.dispose();
  }
});

test("an initial nonzero idle revision repairs Task reads raced by dashboard loading", async () => {
  const transitions = [];
  const coordinator = createFocusSessionCoordinator({
    readCurrent: async () => snapshot(4, null),
    applySnapshot: () => {},
    onTransition: (transition) => transitions.push(transition),
  });

  try {
    await coordinator.reconcile("initial");
    assert.equal(transitions.length, 1);
    assert.deepEqual(transitions[0].taskIds, []);
    assert.equal(transitions[0].requiresTaskRefresh, true);
  } finally {
    coordinator.dispose();
  }
});

test("a stale 409 snapshot makes the losing client canonical immediately", async () => {
  const server = new FakeFocusServer();
  const clientA = createTestClient(server);
  const clientB = createTestClient(server);

  try {
    await Promise.all([
      clientA.coordinator.reconcile("initial"),
      clientB.coordinator.reconcile("initial"),
    ]);
    const started = server.action("start", TASK_A, null, 0);
    clientA.coordinator.applyCanonical(started);

    let conflict;
    try {
      server.action("start", TASK_B, null, 0);
      assert.fail("the stale start must conflict");
    } catch (error) {
      conflict = error;
    }

    assert.ok(conflict instanceof FocusConflict);
    assert.equal(clientB.coordinator.getRevision(), 0);
    assert.equal(clientB.coordinator.applyCanonical(conflict.current), true);
    assert.equal(clientB.coordinator.getRevision(), 1);
    assert.equal(clientB.coordinator.getSnapshot().timer.id, TIMER_A);
    assert.equal(
      server.readCount,
      2,
      "canonical conflict details avoid waiting for the 30-second poll",
    );
  } finally {
    clientA.unsubscribe();
    clientB.unsubscribe();
    clientA.coordinator.dispose();
    clientB.coordinator.dispose();
  }
});

test("an event received during a mutation is reconciled after the mutation", async () => {
  const server = new FakeFocusServer();
  const client = createTestClient(server);

  try {
    await client.coordinator.reconcile("initial");
    const readsBeforeMutation = server.readCount;
    const mutationLease = client.coordinator.beginMutation();

    server.action("start", TASK_A, null, 0);
    assert.equal(
      await client.coordinator.invalidate("realtime"),
      false,
      "the in-flight optimistic state must not be overwritten",
    );
    assert.equal(server.readCount, readsBeforeMutation);
    assert.equal(client.coordinator.getRevision(), 0);

    assert.equal(await mutationLease.finish(), true);
    assert.equal(server.readCount, readsBeforeMutation + 1);
    assert.equal(client.coordinator.getRevision(), 1);
    assert.equal(client.coordinator.getSnapshot().timer.id, TIMER_A);
  } finally {
    client.unsubscribe();
    client.coordinator.dispose();
  }
});

test("many mutation-time invalidations collapse into one canonical read", async () => {
  const server = new FakeFocusServer();
  const client = createTestClient(server);

  try {
    await client.coordinator.reconcile("initial");
    const readsBeforeMutation = server.readCount;
    const mutationLease = client.coordinator.beginMutation();
    server.action("start", TASK_A, null, 0);

    const invalidations = await Promise.all([
      client.coordinator.invalidate("realtime"),
      client.coordinator.invalidate("visible"),
      client.coordinator.invalidate("online"),
      client.coordinator.invalidate("poll"),
    ]);
    assert.deepEqual(invalidations, [false, false, false, false]);
    assert.equal(server.readCount, readsBeforeMutation);

    assert.equal(await mutationLease.finish(), true);
    assert.equal(
      server.readCount,
      readsBeforeMutation + 1,
      "all deferred signals must share one post-mutation canonical read",
    );
    assert.equal(client.coordinator.getRevision(), 1);
  } finally {
    client.unsubscribe();
    client.coordinator.dispose();
  }
});

test("mutation leases finish only the coordinator that created them", async () => {
  const serverA = new FakeFocusServer();
  const serverB = new FakeFocusServer();
  const clientA = createTestClient(serverA);
  const clientB = createTestClient(serverB);

  try {
    await Promise.all([
      clientA.coordinator.reconcile("initial"),
      clientB.coordinator.reconcile("initial"),
    ]);
    const leaseA = clientA.coordinator.beginMutation();
    const leaseB = clientB.coordinator.beginMutation();
    serverA.action("start", TASK_A, null, 0);
    serverB.action("start", TASK_B, null, 0);

    assert.equal(
      await clientA.coordinator.reconcile("task-refresh"),
      false,
      "task refreshes must respect the mutation barrier",
    );
    assert.equal(await clientB.coordinator.invalidate("realtime"), false);
    assert.equal(await leaseA.finish(), true);
    assert.equal(clientA.coordinator.getRevision(), 1);
    assert.equal(
      clientB.coordinator.getRevision(),
      0,
      "finishing owner A must not release owner B's mutation barrier",
    );
    assert.equal(serverB.readCount, 1);

    assert.equal(
      await leaseA.finish(),
      true,
      "a mutation lease is idempotent",
    );
    assert.equal(serverA.readCount, 2);
    assert.equal(serverB.readCount, 1);

    assert.equal(await leaseB.finish(), true);
    assert.equal(clientB.coordinator.getRevision(), 1);
    assert.equal(clientB.coordinator.getSnapshot().timer.task_id, TASK_B);
  } finally {
    clientA.unsubscribe();
    clientB.unsubscribe();
    clientA.coordinator.dispose();
    clientB.coordinator.dispose();
  }
});

test("Realtime auth generations serialize token writes and leave the newest owner active", async () => {
  const auth = createRealtimeAuthCoordinator();
  const calls = [];
  let releaseOld;
  const oldBlocked = new Promise((resolve) => {
    releaseOld = resolve;
  });
  const oldGeneration = auth.claim();
  const oldAuth = oldGeneration.apply(async () => {
    calls.push("old:start");
    await oldBlocked;
    calls.push("old:end");
  });
  await waitFor(
    () => calls.length === 1,
    "the old Realtime token write did not start",
  );

  const newGeneration = auth.claim();
  const newAuth = newGeneration.apply(() => {
    calls.push("new");
  });
  oldGeneration.invalidate();
  assert.equal(
    newGeneration.isCurrent(),
    true,
    "cleanup from an old owner must not invalidate the newest owner",
  );
  releaseOld();

  assert.equal(await oldAuth, false);
  assert.equal(await newAuth, true);
  assert.deepEqual(calls, ["old:start", "old:end", "new"]);
});

test("Realtime session lookup is abortable and bounded", async () => {
  const abortedLookup = new AbortController();
  const pending = readFocusRealtimeSessionWithin(
    () => new Promise(() => {}),
    abortedLookup.signal,
    60_000,
  );
  abortedLookup.abort();
  await assert.rejects(
    pending,
    (error) => error?.name === "AbortError",
    "a lifecycle retry must detach from an Auth lookup that ignores its signal",
  );

  await assert.rejects(
    readFocusRealtimeSessionWithin(
      () => new Promise(() => {}),
      new AbortController().signal,
      0,
    ),
    FocusRealtimeSessionReadTimeoutError,
    "an Auth lookup must fail within its configured deadline",
  );
});

test("Realtime retry replaces an abort-ignoring setup attempt", async () => {
  const scheduler = createManualScheduler();
  let attempts = 0;
  const setupRetry = createFocusRealtimeSetupRetry({
    async setup() {
      attempts += 1;
      if (attempts === 1) await new Promise(() => {});
    },
    schedule: (callback, delayMs) =>
      scheduler.schedule(callback, delayMs),
    cancel: (handle) => scheduler.cancel(handle),
    retryDelaysMs: [10],
  });

  try {
    setupRetry.start();
    await waitFor(() => attempts === 1, "the initial setup did not start");
    setupRetry.retryNow();
    setupRetry.retryNow();
    await waitFor(
      () => attempts === 2,
      "an abort-ignoring setup permanently occupied the retry slot",
    );
    await Promise.resolve();
    await Promise.resolve();
    setupRetry.retryNow();
    await Promise.resolve();
    assert.equal(attempts, 2, "a recovered setup must not be duplicated");
  } finally {
    setupRetry.dispose();
  }
});

test("a terminal live channel rearms setup with bounded backoff", async () => {
  const scheduler = createManualScheduler();
  let attempts = 0;
  const setupRetry = createFocusRealtimeSetupRetry({
    async setup() {
      attempts += 1;
    },
    schedule: (callback, delayMs) =>
      scheduler.schedule(callback, delayMs),
    cancel: (handle) => scheduler.cancel(handle),
    retryDelaysMs: [10, 20],
  });

  try {
    setupRetry.start();
    await waitFor(() => attempts === 1, "the live setup did not complete");
    await Promise.resolve();
    setupRetry.rearm();
    assert.equal(
      scheduler.size(),
      1,
      "a terminal channel must schedule one fresh setup",
    );
    assert.equal(
      scheduler.runNext(),
      10,
      "terminal reconnects need backoff to avoid a hot join/leave loop",
    );
    await waitFor(() => attempts === 2, "the terminal channel did not recover");
  } finally {
    setupRetry.dispose();
  }
});

test("initial Realtime setup retries with capped backoff and lifecycle recovery", async () => {
  const scheduler = createManualScheduler();
  const errors = [];
  let attempts = 0;
  let activeAttempts = 0;
  let maxActiveAttempts = 0;

  const setupRetry = createFocusRealtimeSetupRetry({
    async setup(signal) {
      attempts += 1;
      const attempt = attempts;
      activeAttempts += 1;
      maxActiveAttempts = Math.max(maxActiveAttempts, activeAttempts);
      try {
        if (attempt === 1) throw new Error("getSession failed");
        if (attempt === 2) throw new Error("setAuth failed");
        if (attempt === 3) {
          await new Promise((resolve, reject) => {
            const abort = () => reject(new Error("subscribe attempt aborted"));
            signal.addEventListener("abort", abort, { once: true });
            if (signal.aborted) abort();
          });
          return;
        }
        if (attempt === 4) throw new Error("subscribe failed");
      } finally {
        activeAttempts -= 1;
      }
    },
    onError(error) {
      errors.push(error.message);
    },
    schedule: (callback, delayMs) =>
      scheduler.schedule(callback, delayMs),
    cancel: (handle) => scheduler.cancel(handle),
    retryDelaysMs: [10, 20],
  });

  try {
    setupRetry.start();
    await waitFor(
      () => attempts === 1 && scheduler.size() === 1,
      "getSession failure did not schedule the first setup retry",
    );
    assert.equal(scheduler.runNext(), 10);
    await waitFor(
      () => attempts === 2 && scheduler.size() === 1,
      "setAuth failure did not schedule the second setup retry",
    );

    setupRetry.retryNow(); // online brings the pending retry forward.
    await waitFor(
      () => attempts === 3 && scheduler.size() === 0,
      "online recovery did not start a fresh subscription attempt",
    );
    setupRetry.retryNow(); // focus replaces the stuck setup.
    setupRetry.retryNow(); // a lifecycle burst must still queue only one retry.
    await waitFor(
      () => attempts === 4 && scheduler.size() === 1,
      "focus recovery did not replace the stuck subscription setup",
    );
    assert.equal(
      scheduler.runNext(),
      20,
      "the retry delay must remain capped after repeated failures",
    );
    await waitFor(
      () => attempts === 5 && activeAttempts === 0,
      "the bounded retry did not recover the Realtime subscription",
    );

    assert.equal(maxActiveAttempts, 1, "setup attempts must stay single-flight");
    assert.deepEqual(
      errors,
      ["getSession failed", "setAuth failed", "subscribe failed"],
      "an aborted superseded attempt must not surface as a setup failure",
    );
    assert.deepEqual(scheduler.scheduledDelays(), [10, 20, 20]);
    setupRetry.retryNow();
    await Promise.resolve();
    assert.equal(attempts, 5, "a live subscription must not be duplicated");
    assert.equal(scheduler.size(), 0);
  } finally {
    setupRetry.dispose();
  }
});

test("focus and visibility restoration signals coalesce into one dispatch", () => {
  const callbacks = new Map();
  const cancelled = [];
  const dispatched = [];
  let nextHandle = 1;
  const coalescer = createFocusLifecycleBurstCoalescer(
    (reason) => dispatched.push(reason),
    (callback) => {
      const handle = nextHandle++;
      callbacks.set(handle, () => {
        callbacks.delete(handle);
        callback();
      });
      return handle;
    },
    (handle) => {
      cancelled.push(handle);
      callbacks.delete(handle);
    },
  );

  coalescer.signal("focus");
  coalescer.signal("visible");
  assert.equal(callbacks.size, 1);
  assert.deepEqual(dispatched, []);
  callbacks.get(1)();
  assert.deepEqual(dispatched, ["focus"]);

  coalescer.signal("visible");
  assert.equal(callbacks.size, 1);
  coalescer.dispose();
  assert.deepEqual(cancelled, [2]);
  assert.deepEqual(dispatched, ["focus"]);
});

test("failed transition task refreshes retry and remain recoverable", async () => {
  const scheduler = createManualScheduler();
  let ownerId = "owner-a";
  let attempts = 0;
  let succeed = false;
  const queue = createFocusTaskRefreshQueue({
    currentOwnerId: () => ownerId,
    refresh: async () => {
      attempts += 1;
      return succeed;
    },
    schedule: (callback) => scheduler.schedule(callback),
    cancel: (handle) => scheduler.cancel(handle),
    retryDelaysMs: [1],
  });
  const request = {
    ownerId,
    taskId: TASK_A,
    observedSnapshot: snapshot(1, timer()),
  };

  queue.enqueue(request);
  await waitFor(
    () => scheduler.size() === 1,
    "the first failed refresh did not schedule a retry",
  );
  scheduler.runNext();
  await waitFor(
    () => attempts === 2,
    "the scheduled refresh retry did not run",
  );
  assert.equal(queue.size(), 1, "exhausted work must remain recoverable");

  succeed = true;
  queue.retryPending();
  await waitFor(
    () => queue.size() === 0,
    "a lifecycle retry did not clear the recovered Task refresh",
  );
  assert.equal(attempts, 3);

  ownerId = null;
  queue.clear();
});

test("permanent Task refresh failures are not retried", async () => {
  const scheduler = createManualScheduler();
  const permanentError = new Error("permanent");
  let reportedError = null;
  const queue = createFocusTaskRefreshQueue({
    currentOwnerId: () => "owner-a",
    refresh: async () => {
      throw permanentError;
    },
    schedule: (callback) => scheduler.schedule(callback),
    cancel: (handle) => scheduler.cancel(handle),
    shouldRetry: () => false,
    onError: (error) => {
      reportedError = error;
    },
  });

  queue.enqueue({
    ownerId: "owner-a",
    taskId: TASK_A,
    observedSnapshot: snapshot(1, timer()),
  });
  await waitFor(
    () => queue.size() === 0,
    "a permanent refresh failure remained queued",
  );
  assert.equal(reportedError, permanentError);
  assert.equal(scheduler.size(), 0);
});

test("Task refresh work is isolated across account changes", async () => {
  const scheduler = createManualScheduler();
  let ownerId = "owner-a";
  let resolveOldRefresh;
  const refreshedOwners = [];
  const queue = createFocusTaskRefreshQueue({
    currentOwnerId: () => ownerId,
    refresh: (request) => {
      refreshedOwners.push(request.ownerId);
      if (request.ownerId === "owner-a") {
        return new Promise((resolve) => {
          resolveOldRefresh = resolve;
        });
      }
      return Promise.resolve(true);
    },
    schedule: (callback) => scheduler.schedule(callback),
    cancel: (handle) => scheduler.cancel(handle),
  });

  queue.enqueue({
    ownerId,
    taskId: TASK_A,
    observedSnapshot: snapshot(1, timer()),
  });
  await waitFor(
    () => refreshedOwners.length === 1,
    "the old owner's refresh did not start",
  );
  ownerId = "owner-b";
  queue.retainOwner(ownerId);
  assert.equal(queue.size(), 0);
  resolveOldRefresh(true);
  await Promise.resolve();

  queue.enqueue({
    ownerId,
    taskId: TASK_B,
    observedSnapshot: snapshot(2, timer({
      id: TIMER_B,
      task_id: TASK_B,
    })),
  });
  await waitFor(
    () => queue.size() === 0,
    "the new owner's refresh did not complete independently",
  );
  assert.deepEqual(refreshedOwners, ["owner-a", "owner-b"]);
});

test("invalidation is not lost before read resolution or after loop completion", async () => {
  const pendingReads = [];
  const applied = [];
  const readCurrent = () =>
    new Promise((resolve) => {
      pendingReads.push(resolve);
    });
  const coordinator = createFocusSessionCoordinator({
    readCurrent,
    applySnapshot(next) {
      applied.push(next);
    },
  });

  try {
    const firstRead = coordinator.reconcile("initial");
    await waitFor(
      () => pendingReads.length === 1,
      "the first canonical read did not start",
    );

    const queuedRead = coordinator.invalidate("realtime");
    pendingReads.shift()(snapshot(1, timer()));
    await waitFor(
      () => pendingReads.length === 1,
      "an invalidation received before resolution did not queue a second read",
    );
    pendingReads.shift()(snapshot(2, timer({
      status: "paused",
      segment_started_at: null,
      accumulated_seconds: 8,
    })));
    await Promise.all([firstRead, queuedRead]);

    assert.equal(applied.length, 2);
    assert.equal(coordinator.getRevision(), 2);
    assert.equal(coordinator.getSnapshot().timer.status, "paused");

    const afterLoop = coordinator.invalidate("reconnected");
    await waitFor(
      () => pendingReads.length === 1,
      "an invalidation after loop completion did not start a fresh read",
    );
    pendingReads.shift()(snapshot(3, timer({
      status: "running",
      accumulated_seconds: 8,
    })));
    assert.equal(await afterLoop, true);
    assert.equal(coordinator.getRevision(), 3);
    assert.equal(coordinator.getSnapshot().timer.status, "running");
  } finally {
    coordinator.dispose();
  }
});

test("lower revisions and older equal-revision observations are discarded", () => {
  const base = snapshot(8, timer({
    accumulated_seconds: 20,
  }), {
    server_now: "2026-07-28T00:00:20.000Z",
  });
  const lowerRevision = snapshot(7, timer({
    accumulated_seconds: 99,
  }), {
    server_now: "2026-07-28T00:01:00.000Z",
  });
  const olderObservation = snapshot(8, timer({
    accumulated_seconds: 19,
  }), {
    server_now: "2026-07-28T00:00:19.000Z",
  });
  const newerObservation = snapshot(8, timer({
    accumulated_seconds: 21,
  }), {
    server_now: "2026-07-28T00:00:21.000Z",
  });
  const applied = [];
  const coordinator = createFocusSessionCoordinator({
    readCurrent: async () => {
      throw new Error("not used");
    },
    applySnapshot(next) {
      applied.push(next);
    },
  });

  try {
    assert.equal(timerSnapshotIsNewer(base, lowerRevision), false);
    assert.equal(timerSnapshotIsNewer(base, olderObservation), false);
    assert.equal(timerSnapshotIsNewer(base, newerObservation), true);
    assert.equal(coordinator.applyCanonical(base), true);
    assert.equal(coordinator.applyCanonical(lowerRevision), false);
    assert.equal(coordinator.applyCanonical(olderObservation), false);
    assert.equal(coordinator.applyCanonical(newerObservation), true);
    assert.equal(coordinator.getRevision(), 8);
    assert.equal(coordinator.getSnapshot().elapsed_seconds, 21);
    assert.deepEqual(applied, [base, newerObservation]);
  } finally {
    coordinator.dispose();
  }
});

test("a timer command is confirmed only by a newer matching revision", () => {
  const stoppedAtBaseRevision = snapshot(5, null);
  const unrelatedNewTimer = snapshot(6, timer({
    id: TIMER_B,
    task_id: TASK_B,
  }));
  const correctlyStopped = snapshot(6, null);

  assert.equal(
    timerMutationApplied(stoppedAtBaseRevision, "stop", TASK_A, 5),
    false,
    "an idempotency replay at the base revision is not a new mutation",
  );
  assert.equal(
    timerMutationApplied(unrelatedNewTimer, "stop", TASK_A, 5),
    false,
    "a newer timer B cannot confirm a stale stop intended for timer A",
  );
  assert.equal(
    timerMutationApplied(correctlyStopped, "stop", TASK_A, 5),
    true,
  );
});

test("reconnect and visibility recovery read the canonical snapshot", async () => {
  const server = new FakeFocusServer();
  const client = createTestClient(server);

  try {
    await client.coordinator.reconcile("initial");
    const started = server.action("start", TASK_A, null, 0);
    assert.equal(client.coordinator.getRevision(), 0);

    assert.equal(await client.coordinator.invalidate("reconnected"), true);
    assert.equal(client.coordinator.getSnapshot().timer.id, started.timer.id);
    assert.equal(client.coordinator.getRevision(), 1);

    server.action("pause", undefined, TIMER_A, 1);
    assert.equal(await client.coordinator.invalidate("visible"), true);
    assert.equal(client.coordinator.getSnapshot().timer.status, "paused");
    assert.equal(client.coordinator.getRevision(), 2);
  } finally {
    client.unsubscribe();
    client.coordinator.dispose();
  }
});

test("the hook is StrictMode-safe and wires every recovery signal", async () => {
  const source = await readFile(
    new URL("../src/useFocusSessionSync.ts", import.meta.url),
    "utf8",
  );

  assert.match(source, /const mountedRef = useRef\(false\)/);
  assert.match(source, /callbacksRef\.current\.userId === ownerId/);
  assert.doesNotMatch(source, /coordinatorRef\.current\?\.dispose\(\)/);
  assert.match(
    source,
    /pendingDisposal[\s\S]*?window\.clearTimeout\(pendingDisposal\)/,
    "StrictMode's second setup must cancel the first cleanup's deferred disposal",
  );
  assert.match(
    source,
    /window\.setTimeout\(\(\) => \{[\s\S]*?coordinatorRef\.current !== coordinator[\s\S]*?coordinator\.dispose\(\)/,
    "a real unmount or owner change must eventually dispose the old coordinator",
  );
  assert.match(source, /removeRealtimeChannel\(channel\)/);
  assert.match(source, /realtimeAuthCoordinatorFor\(client\.realtime\)\.claim\(\)/);
  assert.match(source, /authGeneration\.invalidate\(\)/);
  assert.match(source, /createFocusRealtimeSetupRetry\(\{/);
  assert.match(source, /retry\.dispose\(\)/);
  assert.match(source, /readFocusRealtimeSessionWithin\([\s\S]*?client\.auth\.getSession/);
  assert.match(
    source,
    /authGeneration\.apply\(\(\) =>[\s\S]*?waitForFocusRealtimeOperation\([\s\S]*?client\.realtime\.setAuth\(\)[\s\S]*?FOCUS_REALTIME_SESSION_READ_TIMEOUT_MS/,
    "Realtime authentication must use the latest token and a bounded wait",
  );
  assert.doesNotMatch(
    source,
    /client\.realtime\.setAuth\(data\.session\.access_token\)/,
    "a captured token must not overwrite a newer TOKEN_REFRESHED token",
  );
  assert.match(source, /FOCUS_REALTIME_SUBSCRIBE_TIMEOUT_MS = 15_000/);
  assert.match(
    source,
    /new Promise<void>[\s\S]*?FOCUS_REALTIME_SUBSCRIBE_TIMEOUT_MS[\s\S]*?"Realtime subscription"/,
    "the subscribe wait must exceed the SDK's ten-second join timeout",
  );
  assert.match(
    source,
    /const removal = removeRealtimeChannel\(nextChannel\)[\s\S]*?FOCUS_REALTIME_REMOVE_TIMEOUT_MS[\s\S]*?"Realtime channel removal"/,
    "failed setup teardown must also have a deadline",
  );
  assert.match(
    source,
    /`focus:\$\{options\.userId\}:\$\{focusRealtimeChannelSequence\}`/,
    "every recovery attempt needs a unique topic while old teardown completes",
  );
  assert.match(source, /table:\s*"focus_states"/);
  assert.match(source, /filter:\s*`user_id=eq\.\$\{options\.userId\}`/);
  assert.match(source, /status === "CHANNEL_ERROR"/);
  assert.match(source, /status === "TIMED_OUT"/);
  assert.match(source, /status === "CLOSED"/);
  assert.match(
    source,
    /const removal = removeRealtimeChannel\(subscribingChannel\)[\s\S]*?\.then\(\(\) => \{[\s\S]*?setupRetry\?\.rearm\(\)/,
    "a terminal live channel must finish bounded teardown before rearming",
  );
  assert.match(
    source,
    /subscribedOnce\s*\?\s*"reconnected"\s*:\s*"subscribed"/,
  );
  assert.match(
    source,
    /postSubscribeReconciles = \[2_500, 10_000\]\.map\([\s\S]*?if \(active\) signal\(reason\)/,
    "bounded trailing canonical reads must close a cold Realtime subscription gap",
  );
  assert.match(source, /addEventListener\("focus",\s*reconcileWhenFocused\)/);
  assert.match(source, /addEventListener\("online",\s*reconcileWhenOnline\)/);
  assert.match(
    source,
    /const reconcileWhenFocused = \(\) => \{[\s\S]*?realtimeSetupRef\.current\?\.retryNow\(\)[\s\S]*?lifecycleSignals\.signal\("focus"\)/,
  );
  assert.match(
    source,
    /const reconcileWhenOnline = \(\) => \{[\s\S]*?realtimeSetupRef\.current\?\.retryNow\(\)[\s\S]*?signal\("online"\)/,
  );
  assert.match(
    source,
    /addEventListener\("visibilitychange",\s*reconcileWhenVisible\)/,
  );
  assert.match(source, /createFocusLifecycleBurstCoalescer\(/);
  assert.match(source, /signal\("poll"\)/);
});

test("App brackets mutations and immediately reconciles known conflicts", async () => {
  const source = await readFile(
    new URL("../src/App.tsx", import.meta.url),
    "utf8",
  );
  const refreshQueueSource = await readFile(
    new URL("../src/focusTaskRefreshQueue.ts", import.meta.url),
    "utf8",
  );

  assert.match(
    source,
    /const mutationLease = focusSessionSync\.beginMutation\(\)/,
  );
  assert.match(
    source,
    /async function drainTimerCommandQueue\([\s\S]*?const drainIsCurrent = \(\) =>[\s\S]*?accountStateGeneration\.current === accountGeneration[\s\S]*?await focusSessionSync\.reconcile\("initial"\)[\s\S]*?if \(!drainIsCurrent\(\)\) return/,
    "the command drain must not survive an account switch",
  );
  assert.match(
    source,
    /expectedTimerId:\s*command\.expectedTimerId/,
  );
  assert.match(source, /dequeueTimerCommand\(timerCommandStateRef\.current\)/);
  assert.match(source, /baseRevision/);
  assert.match(
    source,
    /const conflictSnapshot = timerSnapshotFromConflict\(nextError\)[\s\S]*?focusSessionSync\.applyCanonical\(conflictSnapshot\)[\s\S]*?await api\.timer\(\{[\s\S]*?expectedOwnerId: mutationOwner[\s\S]*?focusSessionSync\.applyCanonical\(response\)/,
  );
  assert.match(
    source,
    /finally \{[\s\S]*?await mutationLease\.finish\(/,
  );
  assert.match(
    source,
    /timerMutationApplied\(\s*commandResponse[\s\S]*?confirmTimerCommand\([\s\S]*?commandResponse/,
    "only the direct idempotent response may acknowledge the local command",
  );
  assert.doesNotMatch(
    source,
    /finalReconciliationSucceeded[\s\S]*?mutationApplied = true/,
    "a matching external reconciliation must not claim the local command",
  );
  const refreshFocusTaskSource = source.slice(
    source.indexOf("const refreshFocusTask"),
    source.indexOf("const refreshFocusTransitionTasks"),
  );
  assert.match(
    refreshFocusTaskSource,
    /await sync\.reconcile\("task-refresh"\)/,
  );
  assert.match(
    refreshFocusTaskSource,
    /updated\.next_occurrence_id[\s\S]*?const nextOccurrenceGeneration = taskDataGeneration\.current[\s\S]*?await api\.task\(updated\.next_occurrence_id,[\s\S]*?expectedOwnerId: ownerId[\s\S]*?taskDataGeneration\.current !== nextOccurrenceGeneration[\s\S]*?insertTaskEverywhereRef\.current\(nextOccurrence\)/,
    "remote recurring completion must insert its next occurrence",
  );
  assert.match(
    refreshFocusTaskSource,
    /taskId === ALL_FOCUS_TASKS_REFRESH_KEY[\s\S]*?api\.allTasks\([\s\S]*?expectedOwnerId: ownerId[\s\S]*?commitTaskEntityState\([\s\S]*?replaceTaskQuery\([\s\S]*?ACTIVE_TASK_QUERY[\s\S]*?DAY_TASK_QUERY_PREFIX/,
    "a coalesced revision gap must rebuild visible query memberships from the canonical Task set",
  );
  assert.match(
    refreshFocusTaskSource,
    /const observedTaskDataGeneration = taskDataGeneration\.current[\s\S]*?await api\.allTasks\([\s\S]*?expectedOwnerId: ownerId[\s\S]*?taskDataGeneration\.current !== observedTaskDataGeneration[\s\S]*?return false/,
    "a broad refresh raced by a local Task write must discard stale memberships and retry",
  );
  assert.match(
    refreshFocusTaskSource,
    /taskDataGeneration\.current \+= 1[\s\S]*?commitTaskEntityState\(/,
    "an applied broad repair must invalidate older dashboard and day-plan Task reads",
  );
  assert.match(
    source,
    /const replaceTaskEverywhere[\s\S]*?taskDataGeneration\.current \+= 1[\s\S]*?const insertTaskEverywhere[\s\S]*?taskDataGeneration\.current \+= 1[\s\S]*?const removeTaskEverywhere[\s\S]*?taskDataGeneration\.current \+= 1/,
    "Task update, insert, and delete applies must invalidate older collection reads",
  );
  assert.match(
    refreshFocusTaskSource,
    /const accountGeneration = accountStateGeneration\.current[\s\S]*?refreshIsCurrent[\s\S]*?accountStateGeneration\.current === accountGeneration/,
    "focus Task reconciliation must reject same-owner ABA account changes",
  );
  assert.doesNotMatch(
    refreshFocusTaskSource,
    /api\.timer\(\)/,
    "task refreshes must use the mutation-aware coordinator read path",
  );
  assert.match(source, /const dashboardRequest = useRef\(0\)/);
  assert.match(
    source,
    /const loadDashboard = useCallback\(async \([\s\S]*?ownerId: string[\s\S]*?observedTaskDataGeneration = taskDataGeneration\.current[\s\S]*?requestNumber !== dashboardRequest\.current[\s\S]*?focusOwnerRef\.current !== ownerId[\s\S]*?while \([\s\S]*?observedTaskDataGeneration !== taskDataGeneration\.current[\s\S]*?api\.allTasks\(\s*apiFilters\(nextFilters\)/,
    "dashboard responses must be scoped to the request generation and account",
  );
  assert.match(
    source,
    /const loadTasks = useCallback[\s\S]*?for \(;;\) \{[\s\S]*?observedTaskDataGeneration = taskDataGeneration\.current[\s\S]*?requestNumber !== taskRequest\.current[\s\S]*?observedTaskDataGeneration !== taskDataGeneration\.current[\s\S]*?continue/,
    "the latest filtered collection read must retry after a concurrent Task apply",
  );
  assert.match(
    source,
    /const loadDayPlans = useCallback[\s\S]*?for \(;;\) \{[\s\S]*?observedTaskDataGeneration = taskDataGeneration\.current[\s\S]*?requestNumber !== dayPlanRequest\.current[\s\S]*?observedTaskDataGeneration !== taskDataGeneration\.current[\s\S]*?continue/,
    "the latest day-plan read must retry after a concurrent Task apply",
  );
  assert.match(
    source,
    /const resetAccountState = useCallback\([\s\S]*?dashboardRequest\.current \+= 1[\s\S]*?focusOwnerRef\.current = null/,
    "account reset must invalidate dashboard reads before clearing the owner",
  );
  assert.match(
    source,
    /function startOwnerBootstrap\(ownerId: string\)[\s\S]*?focusOwnerRef\.current = ownerId[\s\S]*?function beginOwnerBootstrap\(ownerId: string\)[\s\S]*?resetAccountState\("checking"\)[\s\S]*?startOwnerBootstrap\(ownerId\)/,
    "cross-tab auth changes must clear the old account before bootstrapping the new owner",
  );
  assert.match(
    source,
    /onAuthStateChange\([\s\S]*?accountAuthChangeAction\([\s\S]*?resetAccountState\("checking"\)[\s\S]*?reconcileStoredSession\(reconciliationGeneration, 1\)/,
    "auth event ordering must reconcile against the owner actually stored",
  );
  assert.match(
    source,
    /function registerSessionReadRetry[\s\S]*?sessionBootstrapRetryRef\.current = retry[\s\S]*?async function reconcileStoredSession[\s\S]*?readCurrentAuthSession\(\)[\s\S]*?if \(current\.error\) throw current\.error[\s\S]*?initialReconciliationGeneration[\s\S]*?reconcileStoredSession\(initialReconciliationGeneration, 1\)/,
    "startup and auth-event session discovery must time out into a recoverable loading state",
  );
  assert.match(
    source,
    /function registerBootstrapRetry[\s\S]*?sessionBootstrapRetryRef\.current = retry[\s\S]*?navigator\.onLine !== false[\s\S]*?window\.setTimeout\(retry, 1_200\)[\s\S]*?window\.addEventListener\("online", retryWhenOnline\)/,
    "initial and cross-tab authentication must recover from transient profile failures",
  );
  assert.match(
    source,
    /reconcileBootstrapFailure[\s\S]*?readCurrentAuthSession\(\)[\s\S]*?storedOwnerId !== ownerId[\s\S]*?nextError instanceof ApiAccountChangedError[\s\S]*?storedOwnerId === ownerId[\s\S]*?beginOwnerBootstrap\(ownerId\)[\s\S]*?isTerminalAuthBootstrapError[\s\S]*?resetAccountState\("anonymous"\)/,
    "only a missing, replaced, or terminal auth session may leave the recoverable loading state",
  );
  assert.match(
    source,
    /async function currentAuthenticatedUser[\s\S]*?before\.data\.session\.user\.id !== expectedOwnerId[\s\S]*?api\.me\(\{ expectedOwnerId \}\)[\s\S]*?after\.data\.session\.access_token !== accessToken[\s\S]*?async function finishAuthentication[\s\S]*?authenticationAttemptIsCurrent\(attempt[\s\S]*?currentAuthenticatedUser\(nextUser\.id\)[\s\S]*?const authGeneration = authEventGeneration\.current[\s\S]*?const accountGeneration = accountStateGeneration\.current[\s\S]*?authenticationIsCurrent[\s\S]*?if \(authenticationIsCurrent\(\)\) \{[\s\S]*?setSession\("authenticated"\)[\s\S]*?async function authenticateGoogle[\s\S]*?const attempt: AuthenticationAttemptState[\s\S]*?api\.loginWithGoogleIdToken[\s\S]*?finishAuthentication\(response\.user, attempt\)/,
    "same-owner authentication ABA must not expose a stale dashboard bootstrap",
  );
  assert.match(
    source,
    /async function authenticateGoogle[\s\S]*?const attempt: AuthenticationAttemptState[\s\S]*?await api\.loginWithGoogleIdToken[\s\S]*?finishAuthentication\(response\.user, attempt\)/,
    "Google credential login must carry the same pre-request account guard",
  );
  assert.match(
    source,
    /response = await api\.me\(\{ expectedOwnerId: ownerId \}\)[\s\S]*?!response\.user\.preferences_initialized[\s\S]*?api\.claimInitialPreferences\([\s\S]*?timezone: browserTimeZone\(\)[\s\S]*?locale: localeRef\.current[\s\S]*?\{ expectedOwnerId: ownerId \}/,
    "redirect OAuth bootstrap must atomically initialize only claimable preferences",
  );
  assert.match(
    source,
    /response\.user\.id !== ownerId[\s\S]*?auth-bootstrap-owner-mismatch[\s\S]*?resetAccountState\("anonymous"\)[\s\S]*?setSessionError\(/,
    "a current auth bootstrap owner mismatch must fail closed instead of hanging",
  );
  assert.match(
    source,
    /const runForCurrentAccount = useCallback\([\s\S]*?accountStateGeneration\.current[\s\S]*?focusOwnerRef\.current !== ownerId/,
    "late account-scoped mutations must be rejected after an auth switch",
  );
  assert.match(
    source,
    /const operationGeneration = accountStateGeneration\.current[\s\S]*?if \(!updated\) \{[\s\S]*?operationGeneration === accountStateGeneration\.current[\s\S]*?replaceTaskEverywhere\(task\)/,
    "a stale completion must not restore the previous account's optimistic Task",
  );
  assert.match(
    source,
    /await mutationLease\.finish\([\s\S]*?if \(!accountIsCurrent\(\) \|\| mutationNumber !== timerMutation\.current\) \{[\s\S]*?return false[\s\S]*?refreshTrackedTask\(previousTimer\.task_id, mutationOwner\)/,
    "post-reconciliation timer side effects must remain scoped to their original account",
  );
  assert.match(
    source,
    /refreshFocusReportsRef\.current\(transition, ownerId\)[\s\S]*?transition\.requiresTaskRefresh/,
    "remote focus transitions must invalidate reports before refreshing Task aggregates",
  );
  assert.doesNotMatch(
    source,
    /refreshFocusReportAfterTimer/,
    "local pause and stop must not duplicate the transition-driven report refresh",
  );
  assert.match(
    refreshQueueSource,
    /DEFAULT_RETRY_DELAYS_MS = \[1_000, 5_000, 15_000\][\s\S]*?const entries = new Map/,
    "failed transition task refreshes must remain in a bounded retry queue",
  );
  assert.match(
    source,
    /transition\.requiresTaskRefresh[\s\S]*?taskId: ALL_FOCUS_TASKS_REFRESH_KEY/,
    "revision gaps must enqueue an account-wide Task aggregate refresh",
  );
  assert.match(
    source,
    /addEventListener\("online", retryPendingFocusTaskRefreshes\)/,
    "pending task refreshes must recover when connectivity returns",
  );
  assert.match(
    source,
    /setInterval\(\s*retryPendingFocusTaskRefreshes,\s*30_000/,
    "pending task refreshes must retain a polling recovery path",
  );
});
