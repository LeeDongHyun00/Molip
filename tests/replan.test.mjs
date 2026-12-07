import assert from "node:assert/strict";
import test from "node:test";

import { createServer } from "vite";

const TIME_ZONE = "Asia/Seoul";
const TODAY = "2026-12-07";
const YESTERDAY = "2026-12-06";

let vite;
let moveToTodayStatus;
let yesterdayMoveCandidates;

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  ({ moveToTodayStatus, yesterdayMoveCandidates } = await vite.ssrLoadModule(
    "/src/replan.ts",
  ));
});

test.after(async () => {
  await vite?.close();
});

let sequence = 0;

/** A task as the API returns it: an unfinished date-only plan for yesterday. */
function task(overrides = {}) {
  sequence += 1;
  return {
    id: `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    project_id: null,
    roadmap_stage_id: null,
    roadmap_position: null,
    title: `할 일 ${sequence}`,
    notes: "",
    estimate_minutes: 30,
    priority: 2,
    due_at: null,
    scheduled_date: YESTERDAY,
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
    recurrence_series_id: null,
    recurrence_sequence: 1,
    recurrence_anchor_date: null,
    next_occurrence_id: null,
    completed_at: null,
    tracked_seconds: 0,
    version: 1,
    updated_at: "2026-12-07T01:00:00.000Z",
    ...overrides,
  };
}

// The plan shapes a task can have; each one is moved by its plan date alone.
const SHAPES = {
  "date only": {},
  "clock window": { start_time: "09:00", end_time: "09:50", estimate_minutes: 50 },
  "duration": {
    schedule_input_mode: "duration",
    start_time: "14:00",
    end_time: "14:25",
    duration_minutes: 25,
    estimate_minutes: 25,
  },
  "overnight": {
    start_time: "23:30",
    end_time: "00:30",
    end_day_offset: 1,
    estimate_minutes: 60,
  },
};

test("an unfinished one-off task from another day is eligible in every plan shape", () => {
  for (const [shape, overrides] of Object.entries(SHAPES)) {
    assert.equal(
      moveToTodayStatus(task(overrides), TODAY, TIME_ZONE),
      // Yesterday's overnight plan reaches into today, so it is already listed.
      shape === "overnight" ? "already_today" : "eligible",
      shape,
    );
    assert.equal(
      moveToTodayStatus(
        task({ ...overrides, scheduled_date: "2026-12-01" }),
        TODAY,
        TIME_ZONE,
      ),
      "eligible",
      `${shape} from an earlier day`,
    );
  }
});

test("a task already planned for today is not moved in any plan shape", () => {
  for (const [shape, overrides] of Object.entries(SHAPES)) {
    assert.equal(
      moveToTodayStatus(
        task({ ...overrides, scheduled_date: TODAY }),
        TODAY,
        TIME_ZONE,
      ),
      "already_today",
      shape,
    );
  }
});

test("a due-only task is placed by its due date in the account time zone", () => {
  // 23:00 yesterday in Seoul.
  const dueYesterday = task({
    scheduled_date: null,
    due_at: "2026-12-06T14:00:00.000Z",
  });
  // 01:00 today in Seoul, while it is still yesterday in UTC.
  const dueToday = task({
    scheduled_date: null,
    due_at: "2026-12-06T16:00:00.000Z",
  });
  assert.equal(moveToTodayStatus(dueYesterday, TODAY, TIME_ZONE), "eligible");
  assert.equal(moveToTodayStatus(dueToday, TODAY, TIME_ZONE), "already_today");
  assert.equal(moveToTodayStatus(dueToday, TODAY, "UTC"), "eligible");
});

test("a task with neither a plan date nor a due date is eligible", () => {
  assert.equal(
    moveToTodayStatus(task({ scheduled_date: null }), TODAY, TIME_ZONE),
    "eligible",
  );
});

test("finished and repeating tasks are never moved", () => {
  for (const [shape, overrides] of Object.entries(SHAPES)) {
    assert.equal(
      moveToTodayStatus(
        task({ ...overrides, completed_at: "2026-12-06T12:00:00.000Z" }),
        TODAY,
        TIME_ZONE,
      ),
      "completed",
      shape,
    );
  }
  assert.equal(
    moveToTodayStatus(task({ repeat_frequency: "daily" }), TODAY, TIME_ZONE),
    "recurring",
  );
  // A one-off occurrence detached from its series still belongs to it.
  assert.equal(
    moveToTodayStatus(
      task({ recurrence_series_id: "55555555-5555-4555-8555-555555555555" }),
      TODAY,
      TIME_ZONE,
    ),
    "recurring",
  );
  // Completion wins over the series: the count leaves out finished work.
  assert.equal(
    moveToTodayStatus(
      task({
        repeat_frequency: "weekly",
        completed_at: "2026-12-06T12:00:00.000Z",
      }),
      TODAY,
      TIME_ZONE,
    ),
    "completed",
  );
  // A repeating task that is already in today's list stays a series member.
  assert.equal(
    moveToTodayStatus(
      task({ repeat_frequency: "daily", scheduled_date: TODAY }),
      TODAY,
      TIME_ZONE,
    ),
    "recurring",
  );
});

test("yesterday's notice counts eligible tasks that today's list lacks", () => {
  const dateOnly = task();
  const clockWindow = task(SHAPES["clock window"]);
  const finished = task({ completed_at: "2026-12-06T12:00:00.000Z" });
  const repeating = task({ repeat_frequency: "daily" });
  const overnight = task(SHAPES.overnight);
  // A stale copy can still sit in yesterday's list while today's list
  // already has the task.
  const alreadyMoved = task();
  const yesterday = [
    dateOnly,
    finished,
    clockWindow,
    repeating,
    overnight,
    alreadyMoved,
  ];
  const today = [overnight, { ...alreadyMoved, scheduled_date: TODAY }];

  assert.deepEqual(
    yesterdayMoveCandidates(yesterday, today, TODAY, TIME_ZONE)
      .map((item) => item.id),
    [dateOnly.id, clockWindow.id],
  );
  assert.deepEqual(yesterdayMoveCandidates([], today, TODAY, TIME_ZONE), []);
  assert.deepEqual(
    yesterdayMoveCandidates([finished, repeating], [], TODAY, TIME_ZONE),
    [],
  );
});
