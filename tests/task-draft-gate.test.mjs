import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createServer } from "vite";

// #71: after a 409, draft sync rebases a draft on the other device's copy and
// sends it again within the same save. The save gate checks the rebased
// draft against that copy, so a range the merge shortened is new input and
// keeps the web's 5-minute rule, while a short range the server stores and
// the draft leaves alone still saves (#70).

let vite;
let state;
let validation;
let draftSync;

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  state = await vite.ssrLoadModule("/src/taskState.ts");
  validation = await vite.ssrLoadModule("/src/taskScheduleValidation.ts");
  draftSync = await vite.ssrLoadModule("/src/useTaskDraftSync.ts");
});

test.after(async () => {
  await vite.close();
});

const TASK_ID = "task-71";
const NEW_INPUT_ERROR = "소요 시간은 5분 이상 1439분 이하여야 합니다.";

/** A one-hour meeting from 09:00, as the API returns it at version 1. */
function task(overrides = {}) {
  return {
    id: TASK_ID,
    project_id: null,
    title: "회의 자료 검토",
    notes: "",
    estimate_minutes: 60,
    priority: 0,
    due_at: null,
    scheduled_date: "2026-07-27",
    start_time: "09:00",
    end_time: "10:00",
    end_day_offset: 0,
    schedule_input_mode: "end_time",
    duration_minutes: 60,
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

/** A 3-minute plan stored through the API, shorter than the input rule. */
function shortPlan(overrides = {}) {
  return task({
    title: "3분 스트레칭",
    end_time: "09:03",
    duration_minutes: 3,
    estimate_minutes: 3,
    ...overrides,
  });
}

/**
 * Version 2 after another device moved the start: the server keeps the end
 * and stores the new length as the duration and the estimate.
 */
function movedStart(start_time, minutes) {
  return task({
    start_time,
    duration_minutes: minutes,
    estimate_minutes: minutes,
    version: 2,
    updated_at: "2026-07-27T00:01:00.000Z",
  });
}

/**
 * The patch the quick edit makes when a person types an end time
 * (updateQuickEndTime): the end on the start's day and the range's length,
 * which also becomes the estimate.
 */
function quickEndTime(end_time, minutes) {
  return {
    end_time,
    end_day_offset: 0,
    duration_minutes: minutes,
    estimate_minutes: minutes,
  };
}

function edited(persisted, changes) {
  return state.editTaskDraft(state.createTaskDraft(persisted), changes);
}

/**
 * Draft sync as App configures its save gate. The first save, based on
 * version 1, meets another device's write and gets a 409; a later save
 * succeeds on top of `latest`.
 */
function renderDraftSync(latest, saves) {
  let controls;
  function Harness() {
    controls = draftSync.useTaskDraftSync({
      autoSave: false,
      debounceMs: 60_000,
      maxWaitMs: 60_000,
      canFlush: (draft) => validation.taskDraftScheduleIsValid(draft),
      loadLatestTaskOnConflict: async () => latest,
      saveTask: async (_taskId, changes, context) => {
        saves.push({ changes, baseVersion: context.baseVersion });
        if (context.baseVersion === 1) {
          throw Object.assign(new Error("Task version is stale"), {
            status: 409,
            code: "conflict",
          });
        }
        return { ...latest, ...changes, version: 3 };
      },
    });
    return null;
  }
  renderToString(createElement(Harness));
  return controls;
}

test("a range the merge with another device's start shortened is new input", () => {
  // The issue's numbers with only the end edited: the end cut to 09:30 here
  // and the start moved to 09:27 there merge silently into 3 minutes.
  const endOnly = state.mergeServerTaskIntoDraft(
    edited(task(), { end_time: "09:30" }),
    movedStart("09:27", 33),
  );
  assert.equal(endOnly.status, "dirty");
  assert.deepEqual([...endOnly.dirtyFields], ["end_time"]);
  assert.equal(endOnly.values.start_time, "09:27");
  assert.equal(endOnly.values.end_time, "09:30");
  // The storage minimum of 1 minute, which the gates applied, accepts it.
  assert.equal(
    validation.validateTaskScheduleInput(endOnly.values).valid,
    true,
  );
  assert.equal(validation.taskDraftScheduleIsValid(endOnly), false);
  assert.equal(
    validation.validateTaskScheduleInput(endOnly.values, {
      persisted: endOnly.persisted,
    }).errors.end_time,
    NEW_INPUT_ERROR,
  );

  // The quick edit's own patch: 32 minutes before the merge, while the other
  // device's start leaves 09:28–09:32. Its length matches the server's, so
  // only the end stays dirty and the merge is silent.
  const cut = edited(task(), quickEndTime("09:32", 32));
  assert.equal(validation.taskDraftScheduleIsValid(cut), true);
  const merged = state.mergeServerTaskIntoDraft(cut, movedStart("09:28", 32));
  assert.equal(merged.status, "dirty");
  assert.deepEqual([...merged.dirtyFields], ["end_time"]);
  assert.equal(merged.values.start_time, "09:28");
  assert.equal(merged.values.end_time, "09:32");
  assert.equal(validation.taskDraftScheduleIsValid(merged), false);
  const fiveMinutes = state.editTaskDraft(merged, quickEndTime("09:33", 5));
  assert.equal(validation.taskDraftScheduleIsValid(fiveMinutes), true);

  // The issue's numbers through the quick edit's patch change the length on
  // both sides, which is a field conflict the person resolves, not a silent
  // merge; the browser test uses the numbers above for that reason.
  const lengthConflict = state.mergeServerTaskIntoDraft(
    edited(task(), quickEndTime("09:30", 30)),
    movedStart("09:27", 33),
  );
  assert.equal(lengthConflict.status, "conflict");
});

test("a short range the server stores stays valid while the draft leaves it alone", () => {
  const untouched = state.createTaskDraft(shortPlan());
  assert.equal(validation.taskDraftScheduleIsValid(untouched), true);

  // A title-only edit rebased on a version whose notes changed elsewhere.
  const retitled = state.mergeServerTaskIntoDraft(
    edited(shortPlan(), { title: "3분 스트레칭 다시 보기" }),
    shortPlan({
      notes: "다른 기기에서 남긴 메모",
      version: 2,
      updated_at: "2026-07-27T00:01:00.000Z",
    }),
  );
  assert.equal(retitled.status, "dirty");
  assert.deepEqual([...retitled.dirtyFields], ["title"]);
  assert.equal(retitled.values.notes, "다른 기기에서 남긴 메모");
  assert.equal(validation.taskDraftScheduleIsValid(retitled), true);
});

test("a save stops before re-sending a range the 409 merge cut below 5 minutes", async () => {
  const latest = movedStart("09:28", 32);
  const saves = [];
  const controls = renderDraftSync(latest, saves);
  controls.registerTask(task());
  controls.updateDraft(TASK_ID, quickEndTime("09:32", 32));

  const stopped = await controls.flushTaskFully(TASK_ID);
  assert.deepEqual(saves, [
    {
      changes: { end_time: "09:32", duration_minutes: 32, estimate_minutes: 32 },
      baseVersion: 1,
    },
  ]);
  assert.equal(stopped, null);
  const blocked = controls.getDraft(TASK_ID);
  assert.equal(blocked.status, "dirty");
  assert.equal(blocked.persisted, latest);
  assert.equal(blocked.values.start_time, "09:28");
  assert.equal(blocked.values.end_time, "09:32");

  // Twelve minutes from the merged start is a valid new range, sent on top
  // of the version the 409 read back.
  controls.updateDraft(TASK_ID, quickEndTime("09:40", 12));
  const saved = await controls.flushTaskFully(TASK_ID);
  assert.deepEqual(saves, [
    {
      changes: { end_time: "09:32", duration_minutes: 32, estimate_minutes: 32 },
      baseVersion: 1,
    },
    {
      changes: { end_time: "09:40", duration_minutes: 12, estimate_minutes: 12 },
      baseVersion: 2,
    },
  ]);
  assert.equal(saved?.version, 3);
  assert.equal(controls.getDraft(TASK_ID).status, "saved");
});

test("a title-only edit of a stored 3-minute plan is sent again after a 409", async () => {
  const title = "3분 스트레칭 다시 보기";
  const latest = shortPlan({
    notes: "다른 기기에서 남긴 메모",
    version: 2,
    updated_at: "2026-07-27T00:01:00.000Z",
  });
  const saves = [];
  const controls = renderDraftSync(latest, saves);
  controls.registerTask(shortPlan());
  controls.updateDraft(TASK_ID, { title });

  const saved = await controls.flushTaskFully(TASK_ID);
  assert.deepEqual(saves, [
    { changes: { title }, baseVersion: 1 },
    { changes: { title }, baseVersion: 2 },
  ]);
  assert.equal(saved?.version, 3);
  const draft = controls.getDraft(TASK_ID);
  assert.equal(draft.status, "saved");
  assert.equal(draft.values.notes, "다른 기기에서 남긴 메모");
  assert.equal(draft.values.end_time, "09:03");
});
