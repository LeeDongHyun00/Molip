import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createServer } from "vite";

const TIME_ZONE = "Asia/Seoul";
const TODAY = "2026-12-07";
const YESTERDAY = "2026-12-06";
// 10:00 on today's date in Seoul.
const NOW_MS = Date.parse("2026-12-07T10:00:00+09:00");

let vite;
let moveToTodayPatch;
let moveToTodayStatus;
let yesterdayMoveCandidates;

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  ({
    moveToTodayPatch,
    moveToTodayStatus,
    yesterdayMoveCandidates,
  } = await vite.ssrLoadModule("/src/replan.ts"));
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

// Item 2 of #51: a clock window that has already ended on today's clock would
// be listed as overdue the moment it arrives, so the move drops its time.
// `start_time: null` alone makes the server drop the end, duration and
// next-day offset and keep the estimate and the input mode.
const DATE_ONLY_MOVE = { scheduled_date: TODAY };
const TIME_CLEARED_MOVE = { scheduled_date: TODAY, start_time: null };

test("moveToTodayPatch clears only a clock window that already ended today", () => {
  const endedWindow = task({
    start_time: "09:00",
    end_time: "09:30",
    duration_minutes: 30,
  });
  const endedDuration = task({
    schedule_input_mode: "duration",
    start_time: "08:00",
    end_time: "08:45",
    duration_minutes: 45,
    estimate_minutes: 45,
  });
  const endedLastWeek = task({
    scheduled_date: "2026-12-01",
    start_time: "07:00",
    end_time: "07:40",
    estimate_minutes: 40,
  });
  for (const ended of [endedWindow, endedDuration, endedLastWeek]) {
    assert.deepStrictEqual(
      moveToTodayPatch(ended, TODAY, TIME_ZONE, NOW_MS),
      TIME_CLEARED_MOVE,
      `${ended.start_time}-${ended.end_time}`,
    );
  }

  // Overdue means an end strictly before now, as in today's list.
  const endingNow = task({ start_time: "09:00", end_time: "10:00" });
  assert.deepStrictEqual(
    moveToTodayPatch(endingNow, TODAY, TIME_ZONE, NOW_MS),
    DATE_ONLY_MOVE,
  );
  assert.deepStrictEqual(
    moveToTodayPatch(endingNow, TODAY, TIME_ZONE, NOW_MS + 1),
    TIME_CLEARED_MOVE,
  );
  // The plan's own date does not count; only its clock on today's date.
  assert.equal(endedWindow.scheduled_date, YESTERDAY);
});

test("moveToTodayPatch turns off a reminder together with the window", () => {
  // The server refuses an enabled reminder on a task without a start.
  const endedWithReminder = task({
    start_time: "08:00",
    end_time: "08:20",
    estimate_minutes: 20,
    reminder_enabled: true,
    reminder_offset_minutes: 10,
  });
  assert.deepStrictEqual(
    moveToTodayPatch(endedWithReminder, TODAY, TIME_ZONE, NOW_MS),
    { ...TIME_CLEARED_MOVE, reminder_enabled: false },
  );
  // A kept window keeps its reminder untouched.
  const laterWithReminder = task({
    start_time: "14:00",
    end_time: "15:30",
    estimate_minutes: 90,
    reminder_enabled: true,
    reminder_offset_minutes: 10,
  });
  assert.deepStrictEqual(
    moveToTodayPatch(laterWithReminder, TODAY, TIME_ZONE, NOW_MS),
    DATE_ONLY_MOVE,
  );
});

test("moveToTodayPatch keeps future, running, overnight, date-only and due-only plans", () => {
  const kept = {
    "a window later today": task({
      start_time: "14:00",
      end_time: "15:30",
      estimate_minutes: 90,
    }),
    "a window running now": task({
      start_time: "09:30",
      end_time: "10:30",
      estimate_minutes: 60,
    }),
    "a duration running now": task({
      schedule_input_mode: "duration",
      start_time: "09:50",
      end_time: "10:20",
      duration_minutes: 30,
      estimate_minutes: 30,
    }),
    "an overnight window from an earlier day": task({
      ...SHAPES.overnight,
      scheduled_date: "2026-12-01",
    }),
    "a date-only plan": task(),
    "a due-only task": task({
      scheduled_date: null,
      due_at: "2026-12-06T09:00:00.000Z",
    }),
  };
  for (const [name, entry] of Object.entries(kept)) {
    assert.deepStrictEqual(
      moveToTodayPatch(entry, TODAY, TIME_ZONE, NOW_MS),
      DATE_ONLY_MOVE,
      name,
    );
  }
});

test("every way to move to today sends the patch moveToTodayPatch builds", async () => {
  // Yesterday's notice and every selection's move run moveTasksToToday, so
  // they share one rule; the browser specs that press them do not run in CI.
  const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
  const start = app.indexOf("const moveTasksToToday = async (");
  const end = app.indexOf("const moveSelectedTasksToToday = () =>", start);
  assert.ok(start >= 0 && end > start);
  const move = app.slice(start, end);
  assert.match(move, /const nowMs = Date\.now\(\);/);
  assert.match(move, /moveToTodayPatch\(task, today, timeZone, nowMs\)/);
  assert.doesNotMatch(move, /\{ scheduled_date: today \}/);
  assert.match(
    app,
    /const moveSelectedTasksToToday = \(\) =>\s*moveTasksToToday\(selectedTasks, "selection"\);/,
  );
  assert.match(app, /moveTasksToToday\(yesterdayCandidates, "notice"\)/);
});
