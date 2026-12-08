import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createServer } from "vite";

let vite;
let state;
let draftSync;

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  state = await vite.ssrLoadModule("/src/taskState.ts");
  draftSync = await vite.ssrLoadModule("/src/useTaskDraftSync.ts");
});

test.after(async () => {
  await vite.close();
});

function task(overrides = {}) {
  return {
    id: "task-1",
    project_id: null,
    title: "Persisted title",
    notes: "",
    estimate_minutes: 25,
    priority: 0,
    due_at: null,
    scheduled_date: null,
    start_time: null,
    end_time: null,
    end_day_offset: 0,
    schedule_input_mode: "end_time",
    duration_minutes: null,
    reminder_enabled: false,
    reminder_offset_minutes: null,
    repeat_frequency: "none",
    repeat_interval: 1,
    repeat_end_type: "never",
    repeat_end_date: null,
    repeat_end_count: null,
    completed_at: null,
    tracked_seconds: 0,
    version: 1,
    updated_at: "2026-07-27T00:00:00.000Z",
    ...overrides,
  };
}

test("normalizes entities once and keeps only ordered IDs per query", () => {
  const first = task();
  const second = task({ id: "task-2", title: "Second" });
  let collection = state.createTaskEntityState();

  collection = state.replaceTaskQuery(collection, "today:2026-07-27", [
    first,
    second,
  ]);
  collection = state.replaceTaskQuery(collection, "inbox", [first]);

  assert.deepEqual(collection.queryIdsByKey, {
    "today:2026-07-27": ["task-1", "task-2"],
    inbox: ["task-1"],
  });
  assert.equal(
    state.selectTaskQuery(collection, "today:2026-07-27")[0],
    state.selectTaskQuery(collection, "inbox")[0],
  );

  const updated = task({ title: "Canonical update", version: 2 });
  collection = state.upsertTaskEntities(collection, [updated]);
  assert.equal(state.selectTaskQuery(collection, "inbox")[0].title, "Canonical update");
  collection = state.upsertTaskEntities(collection, [
    task({ title: "Stale response", version: 1 }),
  ]);
  assert.equal(
    state.selectTaskQuery(collection, "inbox")[0].title,
    "Canonical update",
  );

  collection = state.removeTaskEntity(collection, "task-1");
  assert.equal(collection.entitiesById["task-1"], undefined);
  assert.deepEqual(collection.queryIdsByKey.inbox, []);
  assert.deepEqual(collection.queryIdsByKey["today:2026-07-27"], ["task-2"]);
});

test("task write values follow the shared field list and copy each value as it is", async () => {
  const contract = await vite.ssrLoadModule(
    "/supabase/functions/_shared/data-contract.ts",
  );
  // The same array, so a field added to the contract reaches draft sync.
  assert.equal(state.TASK_INPUT_FIELDS, contract.TASK_WRITE_FIELDS);

  const copyOf = (entry) => Object.fromEntries(
    contract.TASK_WRITE_FIELDS.map((field) => [field, entry[field]]),
  );
  const empty = task();
  const emptyValues = state.taskWriteValues(empty);
  assert.deepEqual(Object.keys(emptyValues), contract.TASK_WRITE_FIELDS);
  // Nulls stay null: no date, clock, project or reminder default appears.
  assert.deepEqual(emptyValues, copyOf(empty));
  for (const field of [
    "project_id",
    "due_at",
    "scheduled_date",
    "start_time",
    "end_time",
    "duration_minutes",
    "reminder_offset_minutes",
    "repeat_end_date",
    "repeat_end_count",
  ]) {
    assert.equal(emptyValues[field], null, field);
  }

  // Every field differs from the fixture's defaults, so a field copied from
  // the wrong key or replaced by a default fails.
  const filled = task({
    project_id: "project-1",
    title: "Short stretch",
    notes: "Before lunch",
    estimate_minutes: 3,
    priority: 4,
    due_at: "2026-07-28T09:00:00.000Z",
    scheduled_date: "2026-07-27",
    start_time: "23:58",
    end_time: "00:01",
    end_day_offset: 1,
    schedule_input_mode: "duration",
    duration_minutes: 3,
    reminder_enabled: true,
    reminder_offset_minutes: 5,
    repeat_frequency: "weekly",
    repeat_interval: 2,
    repeat_end_type: "date",
    repeat_end_date: "2026-08-31",
    repeat_end_count: 7,
  });
  const filledValues = state.taskWriteValues(filled);
  assert.deepEqual(Object.keys(filledValues), contract.TASK_WRITE_FIELDS);
  assert.deepEqual(filledValues, copyOf(filled));
  for (const field of ["id", "completed_at", "tracked_seconds", "version"]) {
    assert.equal(Object.hasOwn(filledValues, field), false, field);
  }
  assert.deepEqual(state.createTaskDraft(filled).values, filledValues);
});

test("creates a minimal patch and never invents schedule defaults", () => {
  const draft = state.createTaskDraft(task());
  const edited = state.editTaskDraft(draft, { title: "Local title" });

  assert.deepEqual(state.taskDraftPatch(edited), { title: "Local title" });
  assert.equal(edited.values.scheduled_date, null);
  assert.equal(edited.values.start_time, null);
  assert.equal(edited.values.end_time, null);
  assert.equal(edited.values.reminder_enabled, false);
  assert.equal(edited.values.repeat_frequency, "none");

  const reverted = state.editTaskDraft(edited, { title: "Persisted title" });
  assert.equal(reverted.status, "clean");
  assert.equal(reverted.dirtyFields.size, 0);
  assert.deepEqual(state.taskDraftPatch(reverted), {});
});

test("keeps schedule, reminder, and repeat edits in the same minimal patch", () => {
  const edited = state.editTaskDraft(state.createTaskDraft(task()), {
    schedule_input_mode: "duration",
    duration_minutes: 45,
    end_day_offset: 1,
    reminder_enabled: true,
    reminder_offset_minutes: 10,
    repeat_frequency: "weekly",
    repeat_interval: 2,
    repeat_end_type: "count",
    repeat_end_count: 8,
  });

  assert.deepEqual(state.taskDraftPatch(edited), {
    schedule_input_mode: "duration",
    duration_minutes: 45,
    end_day_offset: 1,
    reminder_enabled: true,
    reminder_offset_minutes: 10,
    repeat_frequency: "weekly",
    repeat_interval: 2,
    repeat_end_type: "count",
    repeat_end_count: 8,
  });
});

test("server refresh updates clean fields without overwriting dirty input", () => {
  const draft = state.editTaskDraft(
    state.createTaskDraft(task()),
    { title: "Unsaved typing" },
  );
  const refreshed = state.mergeServerTaskIntoDraft(
    draft,
    task({ notes: "Changed on server", tracked_seconds: 12, version: 2 }),
  );

  assert.equal(refreshed.values.title, "Unsaved typing");
  assert.equal(refreshed.values.notes, "Changed on server");
  assert.equal(refreshed.persisted.tracked_seconds, 12);
  assert.deepEqual(state.taskDraftPatch(refreshed), {
    title: "Unsaved typing",
  });
  assert.equal(refreshed.baseVersion, 2);

  const acknowledged = state.mergeServerTaskIntoDraft(
    refreshed,
    task({
      title: "Unsaved typing",
      notes: "Changed on server",
      tracked_seconds: 12,
      version: 3,
    }),
  );
  assert.equal(acknowledged.dirtyFields.size, 0);
  assert.equal(acknowledged.status, "saved");
});

test("background refresh marks a same-field concurrent edit as a conflict", () => {
  const draft = state.editTaskDraft(
    state.createTaskDraft(task()),
    { title: "Local title" },
  );
  const refreshed = state.mergeServerTaskIntoDraft(
    draft,
    task({ title: "Other tab title", version: 2 }),
  );

  assert.equal(refreshed.values.title, "Local title");
  assert.equal(refreshed.persisted.title, "Other tab title");
  assert.equal(refreshed.baseVersion, 2);
  assert.equal(refreshed.status, "conflict");
  assert.deepEqual(refreshed.error.fields, ["title"]);
});

test("a successful save keeps newer same-field typing dirty without a false conflict", () => {
  const sending = state.editTaskDraft(
    state.createTaskDraft(task()),
    { title: "First local value" },
  );
  const typedDuringSave = state.editTaskDraft(
    sending,
    { title: "Newer local value" },
  );
  const acknowledged = state.acknowledgeTaskDraftSave(
    typedDuringSave,
    task({ title: "First local value", version: 2 }),
    { title: "First local value" },
  );

  assert.equal(acknowledged.persisted.title, "First local value");
  assert.equal(acknowledged.values.title, "Newer local value");
  assert.equal(acknowledged.baseVersion, 2);
  assert.equal(acknowledged.status, "dirty");
  assert.equal(acknowledged.error, null);
  assert.deepEqual(state.taskDraftPatch(acknowledged), {
    title: "Newer local value",
  });
});

test("a successful save preserves a value reverted while the request was in flight", () => {
  const base = task({ title: "Original value", version: 1 });
  const sending = state.editTaskDraft(
    state.createTaskDraft(base),
    { title: "Sent value" },
  );
  const reverted = state.editTaskDraft(
    sending,
    { title: "Original value" },
  );
  const acknowledged = state.acknowledgeTaskDraftSave(
    reverted,
    task({ title: "Sent value", version: 2 }),
    { title: "Sent value" },
  );

  assert.equal(acknowledged.persisted.title, "Sent value");
  assert.equal(acknowledged.values.title, "Original value");
  assert.deepEqual([...acknowledged.dirtyFields], ["title"]);
  assert.equal(acknowledged.status, "dirty");
  assert.equal(acknowledged.baseVersion, 2);
});

test("same-version timer refreshes never move tracked time backwards", () => {
  const newerTimer = task({
    tracked_seconds: 120,
    version: 3,
    updated_at: "2026-07-27T00:00:00.000Z",
  });
  const staleTimer = task({
    tracked_seconds: 60,
    version: 3,
    updated_at: "2026-07-27T00:00:00.000Z",
  });
  const initial = state.createTaskEntityState([newerTimer]);

  const next = state.upsertTaskEntities(initial, [staleTimer]);

  assert.equal(next, initial);
  assert.equal(next.entitiesById["task-1"].tracked_seconds, 120);
});

test("browser safety records store only uncommitted intent and flag stale recovery", () => {
  const draft = state.editTaskDraft(
    state.createTaskDraft(task()),
    { notes: "Crash-safe note" },
  );
  const record = state.taskDraftSafetyRecord(draft, 1234);

  assert.deepEqual(record, {
    schema: 1,
    taskId: "task-1",
    baseVersion: 1,
    changes: { notes: "Crash-safe note" },
    savedAt: 1234,
  });
  assert.equal("persisted" in record, false);

  const parsed = state.parseTaskDraftSafetyRecord(JSON.stringify(record), 1234);
  const recovered = state.recoverTaskDraft(
    task({ title: "New server title", version: 2 }),
    parsed,
  );
  assert.equal(recovered.persisted.title, "New server title");
  assert.equal(recovered.values.notes, "Crash-safe note");
  assert.equal(recovered.status, "conflict");
  assert.equal(recovered.recoveredFromSafetyStore, true);
});

test("draft retention age changes only for actual user value edits", () => {
  const firstEdit = state.editTaskDraft(
    state.createTaskDraft(task()),
    { notes: "First local edit" },
    1_000,
  );
  assert.equal(firstEdit.lastEditedAt, 1_000);
  assert.equal(state.taskDraftSafetyRecord(firstEdit).savedAt, 1_000);

  const noOpEdit = state.editTaskDraft(
    firstEdit,
    { notes: "First local edit" },
    2_000,
  );
  assert.equal(noOpEdit, firstEdit);
  assert.equal(noOpEdit.lastEditedAt, 1_000);

  const saving = state.setTaskDraftStatus(firstEdit, "saving");
  const rebased = state.mergeServerTaskIntoDraft(
    saving,
    task({ title: "Server-only update", version: 2 }),
  );
  assert.equal(rebased.lastEditedAt, 1_000);
  assert.equal(state.taskDraftSafetyRecord(rebased).savedAt, 1_000);

  const recovered = state.recoverTaskDraft(
    task({ title: "Current server value", version: 2 }),
    state.taskDraftSafetyRecord(firstEdit),
  );
  assert.equal(recovered.lastEditedAt, 1_000);
  assert.equal(state.taskDraftSafetyRecord(recovered).savedAt, 1_000);

  const secondEdit = state.editTaskDraft(
    recovered,
    { notes: "Second local edit" },
    4_000,
  );
  assert.equal(secondEdit.lastEditedAt, 4_000);
  assert.equal(state.taskDraftSafetyRecord(secondEdit).savedAt, 4_000);
});

test("expires browser safety drafts after 30 days", () => {
  const now = Date.UTC(2026, 6, 30);
  const record = {
    schema: 1,
    taskId: "task-1",
    baseVersion: 1,
    changes: { notes: "Recover me briefly" },
    savedAt: now - state.TASK_DRAFT_SAFETY_TTL_MS,
  };

  assert.equal(
    state.parseTaskDraftSafetyRecord(JSON.stringify(record), now),
    null,
  );
  assert.deepEqual(
    state.parseTaskDraftSafetyRecord(
      JSON.stringify({ ...record, savedAt: record.savedAt + 1 }),
      now,
    ),
    { ...record, savedAt: record.savedAt + 1 },
  );
});

test("rejects future-dated browser drafts beyond small clock skew", () => {
  const now = Date.UTC(2026, 6, 30);
  const record = {
    schema: 1,
    taskId: "task-1",
    baseVersion: 1,
    changes: { notes: "Clock-safe note" },
    savedAt: now + state.TASK_DRAFT_SAFETY_FUTURE_SKEW_MS,
  };

  assert.deepEqual(
    state.parseTaskDraftSafetyRecord(JSON.stringify(record), now),
    record,
  );
  assert.equal(
    state.parseTaskDraftSafetyRecord(
      JSON.stringify({ ...record, savedAt: record.savedAt + 1 }),
      now,
    ),
    null,
  );
});

test("rejects malformed browser safety values before they reach the editor", () => {
  const malformed = JSON.stringify({
    schema: 1,
    taskId: "task-1",
    baseVersion: 1,
    changes: { title: 42 },
    savedAt: 1234,
  });
  const unsafeSchedule = JSON.stringify({
    schema: 1,
    taskId: "task-1",
    baseVersion: 1,
    changes: { reminder_enabled: "yes" },
    savedAt: 1234,
  });
  const unsafeEndDayOffset = JSON.stringify({
    schema: 1,
    taskId: "task-1",
    baseVersion: 1,
    changes: { end_day_offset: 2 },
    savedAt: 1234,
  });

  assert.equal(state.parseTaskDraftSafetyRecord(malformed), null);
  assert.equal(state.parseTaskDraftSafetyRecord(unsafeSchedule), null);
  assert.equal(state.parseTaskDraftSafetyRecord(unsafeEndDayOffset), null);
});

test("coalesces same-turn changes into one minimal mutation", async () => {
  const calls = [];
  const queue = state.createTaskMutationQueue({
    execute: async (taskId, changes, context) => {
      calls.push({ taskId, changes, baseVersion: context.baseVersion });
      return task({ ...changes, version: 2 });
    },
    versionOf: state.taskVersion,
  });

  const first = queue.enqueue("task-1", { title: "A" }, 1);
  const second = queue.enqueue("task-1", { notes: "B" }, 1);
  const [firstResult, secondResult] = await Promise.all([first, second]);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    taskId: "task-1",
    changes: { title: "A", notes: "B" },
    baseVersion: 1,
  });
  assert.equal(firstResult, secondResult);
  assert.equal(queue.hasPending(), false);
});

test("serializes one Task, coalesces queued writes, and rebases their version", async () => {
  const calls = [];
  const releases = [];
  const queue = state.createTaskMutationQueue({
    execute: (taskId, changes, context) => {
      calls.push({ taskId, changes, baseVersion: context.baseVersion });
      return new Promise((resolve) => releases.push(resolve));
    },
    versionOf: state.taskVersion,
  });

  const first = queue.enqueue("task-1", { title: "First" }, 1);
  await Promise.resolve();
  assert.equal(calls.length, 1);

  const second = queue.enqueue("task-1", { notes: "Queued" }, 1);
  const third = queue.enqueue("task-1", { title: "Latest" }, 1);
  assert.equal(calls.length, 1);

  releases.shift()(task({ title: "First", version: 2 }));
  await first;
  await Promise.resolve();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], {
    taskId: "task-1",
    changes: { notes: "Queued", title: "Latest" },
    baseVersion: 2,
  });

  releases.shift()(task({ title: "Latest", notes: "Queued", version: 3 }));
  await Promise.all([second, third]);
  await queue.flush();
  assert.equal(queue.hasPending(), false);
});

test("allows unrelated Tasks to save in parallel", async () => {
  const started = [];
  const releases = new Map();
  const queue = state.createTaskMutationQueue({
    execute: (taskId, changes) => {
      started.push(taskId);
      return new Promise((resolve) => {
        releases.set(taskId, () =>
          resolve(task({ id: taskId, ...changes, version: 2 })));
      });
    },
  });

  const first = queue.enqueue("task-1", { title: "One" }, 1);
  const second = queue.enqueue("task-2", { title: "Two" }, 1);
  await Promise.resolve();
  assert.deepEqual(started.sort(), ["task-1", "task-2"]);

  releases.get("task-1")();
  releases.get("task-2")();
  await Promise.all([first, second]);
});

test("dispose rejects running and flush waiters when execute ignores abort", async () => {
  let releaseExecution;
  let executionSignal;
  let versionReads = 0;
  const ignoredExecution = new Promise((resolve) => {
    releaseExecution = resolve;
  });
  const queue = state.createTaskMutationQueue({
    execute: (_taskId, _changes, context) => {
      executionSignal = context.signal;
      return ignoredExecution;
    },
    versionOf: (result) => {
      versionReads += 1;
      return state.taskVersion(result);
    },
  });

  const running = queue.enqueue("task-1", { title: "Running" }, 1);
  await Promise.resolve();
  assert.equal(executionSignal?.aborted, false);

  const queued = queue.enqueue("task-1", { notes: "Queued" }, 1);
  const flushed = queue.flush("task-1");
  const reason = new Error("Task draft owner changed");
  const rejected = [running, queued, flushed].map((promise) =>
    assert.rejects(promise, (error) => error === reason)
  );

  queue.dispose(reason);

  await Promise.all(rejected);
  assert.equal(executionSignal.aborted, true);
  assert.equal(queue.hasPending(), false);
  await assert.rejects(
    queue.flush(),
    (error) => error === reason,
  );

  releaseExecution(task({ title: "Late result", version: 2 }));
  await ignoredExecution;
  await Promise.resolve();
  assert.equal(versionReads, 0, "a late execute result must be ignored");
});

class FakeClock {
  now = 0;
  nextHandle = 1;
  timers = new Map();

  setTimeout = (callback, milliseconds) => {
    const handle = this.nextHandle++;
    this.timers.set(handle, {
      at: this.now + milliseconds,
      callback,
    });
    return handle;
  };

  clearTimeout = (handle) => {
    this.timers.delete(handle);
  };

  advance(milliseconds) {
    const end = this.now + milliseconds;
    for (;;) {
      const next = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= end)
        .sort((left, right) => left[1].at - right[1].at)[0];
      if (!next) break;
      const [handle, timer] = next;
      this.timers.delete(handle);
      this.now = timer.at;
      timer.callback();
    }
    this.now = end;
  }
}

class FakeEventTarget {
  listeners = new Map();

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ type });
    }
  }
}

function enumerableStorage(initialEntries = []) {
  const records = new Map(initialEntries);
  return {
    records,
    storage: {
      get length() {
        return records.size;
      },
      key(index) {
        return [...records.keys()][index] ?? null;
      },
      getItem(key) {
        return records.get(key) ?? null;
      },
      setItem(key, value) {
        records.set(key, value);
      },
      removeItem(key) {
        records.delete(key);
      },
    },
  };
}

test("account draft sweep removes expired orphan, future, and malformed records only for its owner", () => {
  const now = Date.UTC(2026, 6, 30);
  const ownerPrefix = "molip:owner-a:task-draft:";
  const otherPrefix = "molip:owner-b:task-draft:";
  const validRecord = (taskId, savedAt) => JSON.stringify({
    schema: 1,
    taskId,
    baseVersion: 1,
    changes: { notes: `${taskId} note` },
    savedAt,
  });
  const { storage, records } = enumerableStorage([
    [
      `${ownerPrefix}orphan`,
      validRecord("orphan", now - state.TASK_DRAFT_SAFETY_TTL_MS),
    ],
    [
      `${ownerPrefix}future`,
      validRecord(
        "future",
        now + state.TASK_DRAFT_SAFETY_FUTURE_SKEW_MS + 1,
      ),
    ],
    [`${ownerPrefix}malformed`, "{\"changes\":{\"notes\":\"broken\"}}"],
    [
      `${ownerPrefix}mismatched-key`,
      validRecord("different-task", now - 1_000),
    ],
    [`${ownerPrefix}current`, validRecord("current", now - 1_000)],
    [
      `${otherPrefix}expired`,
      validRecord("expired", now - state.TASK_DRAFT_SAFETY_TTL_MS),
    ],
  ]);

  const result = draftSync.sweepTaskDraftSafetyStore({
    storage,
    keyPrefix: ownerPrefix,
    keyForTask: (taskId) => `${ownerPrefix}${taskId}`,
  }, now);

  assert.deepEqual(result, { inspected: 5, removed: 4 });
  assert.deepEqual([...records.keys()].sort(), [
    `${otherPrefix}expired`,
    `${ownerPrefix}current`,
  ].sort());
});

test("browser-wide draft sweep enforces retention across every account", () => {
  const now = Date.UTC(2026, 6, 30);
  const keyFor = (owner, taskId) =>
    `molip:${owner}:task-draft:${taskId}`;
  const validRecord = (taskId, savedAt) => JSON.stringify({
    schema: 1,
    taskId,
    baseVersion: 1,
    changes: { notes: `${taskId} note` },
    savedAt,
  });
  const { storage, records } = enumerableStorage([
    [
      keyFor("owner-a", "expired"),
      validRecord("expired", now - state.TASK_DRAFT_SAFETY_TTL_MS),
    ],
    [
      keyFor("owner-a", "current-a"),
      validRecord("current-a", now - 1_000),
    ],
    [keyFor("owner-b", "malformed"), "{\"schema\":1"],
    [
      keyFor("owner-b", "current-b"),
      validRecord("current-b", now - 2_000),
    ],
    [
      keyFor("owner-c", "future"),
      validRecord(
        "future",
        now + state.TASK_DRAFT_SAFETY_FUTURE_SKEW_MS + 1,
      ),
    ],
    [
      keyFor("owner-c", "mismatched"),
      validRecord("different-task", now - 1_000),
    ],
    ["molip.locale", "ja"],
    ["molip:owner-a:report:cached", "{\"report\":true}"],
  ]);

  const result = draftSync.sweepAllTaskDraftSafetyStores(storage, now);

  assert.deepEqual(result, { inspected: 6, removed: 4 });
  assert.deepEqual([...records.keys()].sort(), [
    keyFor("owner-a", "current-a"),
    keyFor("owner-b", "current-b"),
    "molip.locale",
    "molip:owner-a:report:cached",
  ].sort());
});

test("draft sweep does not erase a fresh value written by another tab", () => {
  const now = Date.UTC(2026, 6, 30);
  const key = "molip:owner-a:task-draft:shared-task";
  const record = (savedAt) => JSON.stringify({
    schema: 1,
    taskId: "shared-task",
    baseVersion: 1,
    changes: { notes: "Concurrent edit" },
    savedAt,
  });
  const expiredValue = record(now - state.TASK_DRAFT_SAFETY_TTL_MS);
  const freshValue = record(now - 1_000);
  const records = new Map([[key, expiredValue]]);
  let reads = 0;
  const storage = {
    get length() {
      return records.size;
    },
    key(index) {
      return [...records.keys()][index] ?? null;
    },
    getItem(storageKey) {
      reads += 1;
      if (storageKey === key && reads === 2) {
        records.set(key, freshValue);
      }
      return records.get(storageKey) ?? null;
    },
    setItem(storageKey, value) {
      records.set(storageKey, value);
    },
    removeItem(storageKey) {
      records.delete(storageKey);
    },
  };

  const result = draftSync.sweepAllTaskDraftSafetyStores(storage, now);

  assert.deepEqual(result, { inspected: 1, removed: 0 });
  assert.equal(records.get(key), freshValue);
});

test("draft retention lifecycle sweeps on startup, bounded visibility, and periodic boundaries", () => {
  const documentTarget = new FakeEventTarget();
  documentTarget.visibilityState = "visible";
  let now = 10_000;
  let intervalCallback = null;
  let intervalDelay = null;
  let intervalCleared = false;
  let sweeps = 0;
  const intervalHandle = {};

  const dispose = draftSync.bindTaskDraftSafetyRetentionLifecycle(
    () => {
      sweeps += 1;
    },
    {
      documentTarget,
      periodicMs: 5_000,
      visibilityMinIntervalMs: 1_000,
      clock: {
        now: () => now,
        setInterval: (callback, delay) => {
          intervalCallback = callback;
          intervalDelay = delay;
          return intervalHandle;
        },
        clearInterval: (handle) => {
          assert.equal(handle, intervalHandle);
          intervalCleared = true;
        },
      },
    },
  );

  assert.equal(sweeps, 1);
  assert.equal(intervalDelay, 5_000);

  documentTarget.dispatch("visibilitychange");
  assert.equal(sweeps, 1, "immediate visibility churn is throttled");

  now += 1_000;
  documentTarget.dispatch("visibilitychange");
  assert.equal(sweeps, 2);

  documentTarget.visibilityState = "hidden";
  now += 1_000;
  documentTarget.dispatch("visibilitychange");
  assert.equal(sweeps, 2);

  intervalCallback();
  assert.equal(sweeps, 3);

  dispose();
  assert.equal(intervalCleared, true);
  documentTarget.visibilityState = "visible";
  now += 1_000;
  documentTarget.dispatch("visibilitychange");
  assert.equal(sweeps, 3);
});

test("uses trailing debounce, maxWait, and explicit flush for dirty IDs only", async () => {
  const clock = new FakeClock();
  const flushed = [];
  const scheduler = state.createDraftFlushScheduler({
    debounceMs: 100,
    maxWaitMs: 250,
    clock,
    flush: async (taskId) => flushed.push(taskId),
  });

  scheduler.schedule("task-1");
  clock.advance(80);
  scheduler.schedule("task-1");
  clock.advance(80);
  scheduler.schedule("task-1");
  clock.advance(89);
  await Promise.resolve();
  assert.deepEqual(flushed, []);

  clock.advance(1);
  await Promise.resolve();
  assert.deepEqual(flushed, ["task-1"]);

  scheduler.schedule("task-2");
  assert.equal(scheduler.hasPending("task-2"), true);
  await scheduler.flush("task-2");
  assert.deepEqual(flushed, ["task-1", "task-2"]);
  assert.equal(scheduler.hasPending(), false);
});

test("flush event binding reacts only to useful lifecycle signals", async () => {
  const windowTarget = new FakeEventTarget();
  const documentTarget = new FakeEventTarget();
  documentTarget.visibilityState = "visible";
  let flushes = 0;
  const unbind = state.bindDraftFlushEvents(
    { flush: async () => { flushes += 1; } },
    { windowTarget, documentTarget },
  );

  documentTarget.dispatch("visibilitychange");
  await Promise.resolve();
  assert.equal(flushes, 0);

  documentTarget.visibilityState = "hidden";
  documentTarget.dispatch("visibilitychange");
  windowTarget.dispatch("online");
  windowTarget.dispatch("pagehide");
  await Promise.resolve();
  assert.equal(flushes, 3);

  unbind();
  windowTarget.dispatch("online");
  assert.equal(flushes, 3);
});

test("manual draft sync lifecycle never flushes on visibility, pagehide, online, or dispose", async () => {
  const windowTarget = new FakeEventTarget();
  const documentTarget = new FakeEventTarget();
  documentTarget.visibilityState = "hidden";
  let flushes = 0;
  let cancellations = 0;

  const dispose = draftSync.bindTaskDraftSyncLifecycle(
    {
      isAutoSaveEnabled: () => false,
      flushAll: async () => {
        flushes += 1;
      },
      cancelScheduled: () => {
        cancellations += 1;
      },
    },
    { windowTarget, documentTarget },
  );

  documentTarget.dispatch("visibilitychange");
  windowTarget.dispatch("pagehide");
  windowTarget.dispatch("online");
  await Promise.resolve();
  assert.equal(flushes, 0);

  dispose();
  await Promise.resolve();
  assert.equal(flushes, 0);
  assert.equal(cancellations, 1);

  windowTarget.dispatch("pagehide");
  assert.equal(flushes, 0);
});

test("manual draft sync persists locally and saves only through an explicit flush", async () => {
  const persisted = task();
  const saves = [];
  const safetyRecords = new Map();
  let controls;

  function Harness() {
    controls = draftSync.useTaskDraftSync({
      autoSave: false,
      debounceMs: 0,
      maxWaitMs: 0,
      safetyStore: {
        keyForTask: (taskId) => `draft:${taskId}`,
        storage: {
          getItem: (key) => safetyRecords.get(key) ?? null,
          setItem: (key, value) => safetyRecords.set(key, value),
          removeItem: (key) => safetyRecords.delete(key),
        },
      },
      saveTask: async (taskId, changes) => {
        saves.push({ taskId, changes });
        return task({
          ...changes,
          version: 2,
          updated_at: "2026-07-27T00:01:00.000Z",
        });
      },
    });
    return null;
  }

  renderToString(createElement(Harness));
  controls.registerTask(persisted);
  controls.updateDraft("task-1", { title: "Save with the button" });
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(controls.hasPendingSave("task-1"), false);
  assert.deepEqual(saves, []);
  assert.equal(
    JSON.parse(safetyRecords.get("draft:task-1")).changes.title,
    "Save with the button",
  );

  const saved = await controls.flushTaskFully("task-1");
  assert.equal(saved.title, "Save with the button");
  assert.deepEqual(saves, [
    {
      taskId: "task-1",
      changes: { title: "Save with the button" },
    },
  ]);
  assert.equal(safetyRecords.has("draft:task-1"), false);

  safetyRecords.set("draft:orphan", "{\"changes\":{\"title\":\"old\"}}");
  controls.removeDraft("orphan");
  assert.equal(safetyRecords.has("draft:orphan"), false);
});

test("detaching a draft owner aborts and ignores an in-flight manual save", async () => {
  const persisted = task();
  let controls;
  let resolveSave;
  let started;
  const saveStarted = new Promise((resolve) => {
    started = resolve;
  });

  function Harness() {
    controls = draftSync.useTaskDraftSync({
      autoSave: false,
      saveTask: async (_taskId, changes, context) => {
        started(context.signal);
        return new Promise((resolve) => {
          resolveSave = () => resolve(task({
            ...changes,
            version: 2,
            updated_at: "2026-07-27T00:01:00.000Z",
          }));
        });
      },
    });
    return null;
  }

  renderToString(createElement(Harness));
  controls.registerTask(persisted);
  controls.updateDraft("task-1", { title: "Old owner edit" });
  const pendingSave = controls.flushTaskFully("task-1");
  const signal = await saveStarted;

  controls.detachAllDrafts();
  assert.equal(signal.aborted, true);
  resolveSave();

  assert.equal(await pendingSave, null);
  assert.throws(
    () => controls.updateDraft("task-1", { title: "Must be registered" }),
    /must be registered/,
  );
});

test("draft sync leaves invalid intermediate input dirty until canFlush allows it", async () => {
  const persisted = task();
  const saves = [];
  let controls;

  function Harness() {
    controls = draftSync.useTaskDraftSync({
      debounceMs: 60_000,
      maxWaitMs: 60_000,
      canFlush: (draft) => draft.values.title.trim().length > 0,
      saveTask: async (taskId, changes) => {
        saves.push({ taskId, changes });
        return task({
          ...changes,
          version: 2,
          updated_at: "2026-07-27T00:01:00.000Z",
        });
      },
    });
    return null;
  }

  renderToString(createElement(Harness));
  controls.registerTask(persisted);
  const invalid = controls.updateDraft("task-1", { title: "" });
  assert.equal(invalid.status, "dirty");

  assert.equal(await controls.flushTask("task-1"), null);
  assert.equal(saves.length, 0);
  const retained = controls.registerTask(persisted);
  assert.equal(retained.status, "dirty");
  assert.equal(retained.values.title, "");

  controls.updateDraft("task-1", { title: "Ready to save" });
  await controls.flushTask("task-1");
  assert.deepEqual(saves, [
    { taskId: "task-1", changes: { title: "Ready to save" } },
  ]);
  controls.discardDraft("task-1");
});

test("draft sync automatically rebases disjoint version conflicts", async () => {
  const persisted = task();
  const remote = task({
    notes: "Changed in another tab",
    version: 2,
    updated_at: "2026-07-27T00:01:00.000Z",
  });
  const saves = [];
  let controls;

  function Harness() {
    controls = draftSync.useTaskDraftSync({
      debounceMs: 60_000,
      maxWaitMs: 60_000,
      isConflict: () => true,
      loadLatestTaskOnConflict: async () => remote,
      saveTask: async (taskId, changes, context) => {
        saves.push({ taskId, changes, baseVersion: context.baseVersion });
        if (saves.length === 1) throw new Error("version conflict");
        return task({
          ...remote,
          ...changes,
          version: 3,
          updated_at: "2026-07-27T00:02:00.000Z",
        });
      },
    });
    return null;
  }

  renderToString(createElement(Harness));
  controls.registerTask(persisted);
  controls.updateDraft("task-1", { title: "Local title" });

  assert.equal(await controls.flushTask("task-1"), remote);
  const rebased = controls.registerTask(remote);
  assert.equal(rebased.status, "dirty");
  assert.equal(rebased.values.title, "Local title");
  assert.equal(rebased.values.notes, "Changed in another tab");

  const saved = await controls.flushTask("task-1");
  assert.equal(saved.version, 3);
  assert.deepEqual(saves, [
    {
      taskId: "task-1",
      changes: { title: "Local title" },
      baseVersion: 1,
    },
    {
      taskId: "task-1",
      changes: { title: "Local title" },
      baseVersion: 2,
    },
  ]);
  controls.discardDraft("task-1");
});
