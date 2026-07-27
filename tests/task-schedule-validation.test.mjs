import assert from "node:assert/strict";
import test from "node:test";

import { createServer } from "vite";

let vite;
let validation;

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  validation = await vite.ssrLoadModule("/src/taskScheduleValidation.ts");
});

test.after(async () => {
  await vite.close();
});

function scheduledTask(overrides = {}) {
  return {
    title: "집중 작업",
    due_at: "2026-07-31T15:00:00Z",
    scheduled_date: "2026-07-27",
    start_time: "09:00",
    end_time: "09:30",
    schedule_input_mode: "end_time",
    duration_minutes: 30,
    reminder_enabled: false,
    reminder_offset_minutes: null,
    repeat_frequency: "none",
    repeat_interval: 1,
    repeat_end_type: "never",
    repeat_end_date: null,
    repeat_end_count: null,
    ...overrides,
  };
}

test("preserves minimal and explicit-null Inbox tasks without inventing a schedule", () => {
  const minimal = { title: "나중에 분류" };
  const minimalResult = validation.validateTaskScheduleInput(minimal);
  assert.equal(minimalResult.valid, true);
  assert.deepEqual(minimalResult.value, minimal);

  const inbox = {
    title: "마감만 있는 Inbox 작업",
    due_at: "2026-08-01T00:00:00Z",
    scheduled_date: null,
    start_time: null,
    end_time: null,
    schedule_input_mode: "end_time",
    duration_minutes: null,
    reminder_enabled: false,
    reminder_offset_minutes: null,
    repeat_frequency: "none",
    repeat_interval: 1,
    repeat_end_type: "never",
    repeat_end_date: null,
    repeat_end_count: null,
  };
  const inboxResult = validation.validateTaskScheduleInput(inbox);
  assert.equal(inboxResult.valid, true);
  assert.deepEqual(inboxResult.value, inbox);
});

test("canonicalizes an end-time range and derives its estimate", () => {
  const input = scheduledTask({
    start_time: "9:05:00",
    end_time: "10:20:59",
    duration_minutes: 999,
    estimate_minutes: 5,
  });
  const result = validation.validateTaskScheduleInput(input);

  assert.equal(result.valid, true);
  assert.deepEqual(result.value, {
    ...input,
    start_time: "09:05",
    end_time: "10:20",
    duration_minutes: 75,
    estimate_minutes: 75,
  });
  assert.equal(result.value.due_at, input.due_at);
});

test("derives canonical end_time and estimate_minutes in duration mode", () => {
  const input = scheduledTask({
    start_time: "09:10",
    end_time: "17:00",
    schedule_input_mode: "duration",
    duration_minutes: 45,
    estimate_minutes: 10,
  });
  const result = validation.validateTaskScheduleInput(input);

  assert.equal(result.valid, true);
  assert.equal(result.value.start_time, "09:10");
  assert.equal(result.value.end_time, "09:55");
  assert.equal(result.value.duration_minutes, 45);
  assert.equal(result.value.estimate_minutes, 45);
  assert.equal(result.value.due_at, input.due_at);
});

test("keeps date-only tasks and complete undated time ranges valid", () => {
  const dateOnly = validation.validateTaskScheduleInput(scheduledTask({
    start_time: null,
    end_time: null,
    duration_minutes: null,
  }));
  assert.equal(dateOnly.valid, true);
  assert.equal(dateOnly.value.scheduled_date, "2026-07-27");
  assert.equal(dateOnly.value.start_time, null);
  assert.equal(dateOnly.value.end_time, null);

  const timesOnly = validation.validateTaskScheduleInput(scheduledTask({
    scheduled_date: null,
  }));
  assert.equal(timesOnly.valid, true);
  assert.equal(timesOnly.value.scheduled_date, null);
  assert.equal(timesOnly.value.start_time, "09:00");
  assert.equal(timesOnly.value.end_time, "09:30");
});

test("rejects partial time shapes with field-keyed Korean errors", () => {
  const missingDuration = validation.validateTaskScheduleInput(scheduledTask({
    schedule_input_mode: "duration",
    duration_minutes: null,
    end_time: null,
  }));
  assert.equal(missingDuration.valid, false);
  assert.match(missingDuration.errors.duration_minutes, /소요 시간/);

  const missingEnd = validation.validateTaskScheduleInput(scheduledTask({
    end_time: null,
  }));
  assert.equal(missingEnd.valid, false);
  assert.match(missingEnd.errors.end_time, /종료 시각/);

  const missingStart = validation.validateTaskScheduleInput(scheduledTask({
    start_time: null,
  }));
  assert.equal(missingStart.valid, false);
  assert.match(missingStart.errors.start_time, /시작 시각/);

  const durationWithoutStart = validation.validateTaskScheduleInput(
    scheduledTask({
      schedule_input_mode: "duration",
      start_time: null,
      end_time: null,
      duration_minutes: 4,
    }),
  );
  assert.equal(durationWithoutStart.valid, false);
  assert.match(durationWithoutStart.errors.start_time, /시작 시각/);
  assert.match(durationWithoutStart.errors.duration_minutes, /소요 시간/);
});

test("rejects malformed dates, clocks, short or reversed end ranges", () => {
  const invalidDate = validation.validateTaskScheduleInput(scheduledTask({
    scheduled_date: "2026-02-29",
  }));
  assert.equal(invalidDate.valid, false);
  assert.match(invalidDate.errors.scheduled_date, /날짜/);

  const invalidStart = validation.validateTaskScheduleInput(scheduledTask({
    start_time: "24:00",
    end_time: "25:00",
  }));
  assert.equal(invalidStart.valid, false);
  assert.match(invalidStart.errors.start_time, /시작 시각/);
  assert.match(invalidStart.errors.end_time, /종료 시각/);

  for (const end_time of ["09:00", "08:59", "09:04"]) {
    const result = validation.validateTaskScheduleInput(scheduledTask({
      end_time,
    }));
    assert.equal(result.valid, false);
    assert.equal(typeof result.errors.end_time, "string");
  }
});

test("enforces duration 5-1440 and a strictly same-day range", () => {
  for (const duration_minutes of [4, 1_441, 25.5]) {
    const result = validation.validateTaskScheduleInput(scheduledTask({
      schedule_input_mode: "duration",
      duration_minutes,
    }));
    assert.equal(result.valid, false);
    assert.match(result.errors.duration_minutes, /소요 시간/);
  }

  const fiveMinutes = validation.validateTaskScheduleInput(scheduledTask({
    schedule_input_mode: "duration",
    duration_minutes: 5,
  }));
  assert.equal(fiveMinutes.valid, true);

  const latestSameDay = validation.validateTaskScheduleInput(scheduledTask({
    start_time: "00:00",
    schedule_input_mode: "duration",
    duration_minutes: 1_439,
  }));
  assert.equal(latestSameDay.valid, true);
  assert.equal(latestSameDay.value.end_time, "23:59");

  for (const [start_time, duration_minutes] of [
    ["23:30", 30],
    ["00:00", 1_440],
  ]) {
    const result = validation.validateTaskScheduleInput(scheduledTask({
      start_time,
      schedule_input_mode: "duration",
      duration_minutes,
    }));
    assert.equal(result.valid, false);
    assert.match(result.errors.duration_minutes, /같은 날짜/);
  }
});

test("requires a scheduled start and a bounded integer for enabled reminders", () => {
  const valid = validation.validateTaskScheduleInput(scheduledTask({
    reminder_enabled: true,
    reminder_offset_minutes: 525_600,
  }));
  assert.equal(valid.valid, true);

  const withoutStart = validation.validateTaskScheduleInput(scheduledTask({
    scheduled_date: null,
    start_time: null,
    end_time: null,
    duration_minutes: null,
    reminder_enabled: true,
    reminder_offset_minutes: 10,
  }));
  assert.equal(withoutStart.valid, false);
  assert.match(withoutStart.errors.reminder_enabled, /일정 날짜와 시작 시각/);

  for (const reminder_offset_minutes of [null, -1, 525_601, 1.5]) {
    const result = validation.validateTaskScheduleInput(scheduledTask({
      reminder_enabled: true,
      reminder_offset_minutes,
    }));
    assert.equal(result.valid, false);
    assert.match(result.errors.reminder_offset_minutes, /0분 이상 525600분 이하/);
  }
});

test("clears inactive reminder and repeat metadata in the canonical value", () => {
  const result = validation.validateTaskScheduleInput(scheduledTask({
    reminder_enabled: false,
    reminder_offset_minutes: 15,
    repeat_frequency: "none",
    repeat_interval: 3,
    repeat_end_type: "count",
    repeat_end_date: "2026-09-01",
    repeat_end_count: 8,
  }));

  assert.equal(result.valid, true);
  assert.equal(result.value.reminder_offset_minutes, null);
  assert.equal(result.value.repeat_interval, 1);
  assert.equal(result.value.repeat_end_type, "never");
  assert.equal(result.value.repeat_end_date, null);
  assert.equal(result.value.repeat_end_count, null);
});

test("validates active recurrence frequency, schedule, interval, and end shape", () => {
  const withoutSchedule = validation.validateTaskScheduleInput(scheduledTask({
    scheduled_date: null,
    start_time: null,
    end_time: null,
    duration_minutes: null,
    repeat_frequency: "weekly",
  }));
  assert.equal(withoutSchedule.valid, false);
  assert.match(withoutSchedule.errors.repeat_frequency, /일정 날짜/);

  for (const repeat_interval of [0, 366, 1.5]) {
    const result = validation.validateTaskScheduleInput(scheduledTask({
      repeat_frequency: "daily",
      repeat_interval,
    }));
    assert.equal(result.valid, false);
    assert.match(result.errors.repeat_interval, /1 이상 365 이하/);
  }

  const invalidFrequency = validation.validateTaskScheduleInput(scheduledTask({
    repeat_frequency: "hourly",
  }));
  assert.equal(invalidFrequency.valid, false);
  assert.match(invalidFrequency.errors.repeat_frequency, /반복 주기/);

  const invalidEnd = validation.validateTaskScheduleInput(scheduledTask({
    repeat_frequency: "daily",
    repeat_end_type: "sometimes",
  }));
  assert.equal(invalidEnd.valid, false);
  assert.match(invalidEnd.errors.repeat_end_type, /종료 조건/);
});

test("validates recurrence date and count endings against API limits", () => {
  const validDate = validation.validateTaskScheduleInput(scheduledTask({
    repeat_frequency: "monthly",
    repeat_interval: 365,
    repeat_end_type: "date",
    repeat_end_date: "2026-07-27",
  }));
  assert.equal(validDate.valid, true);
  assert.equal(validDate.value.repeat_end_count, null);

  for (const repeat_end_date of [null, "2026-02-29", "2026-07-26"]) {
    const result = validation.validateTaskScheduleInput(scheduledTask({
      repeat_frequency: "monthly",
      repeat_end_type: "date",
      repeat_end_date,
    }));
    assert.equal(result.valid, false);
    assert.match(result.errors.repeat_end_date, /반복 종료 날짜/);
  }

  const validCount = validation.validateTaskScheduleInput(scheduledTask({
    repeat_frequency: "yearly",
    repeat_end_type: "count",
    repeat_end_count: 10_000,
  }));
  assert.equal(validCount.valid, true);
  assert.equal(validCount.value.repeat_end_date, null);

  for (const repeat_end_count of [null, 0, 10_001, 2.5]) {
    const result = validation.validateTaskScheduleInput(scheduledTask({
      repeat_frequency: "yearly",
      repeat_end_type: "count",
      repeat_end_count,
    }));
    assert.equal(result.valid, false);
    assert.match(result.errors.repeat_end_count, /1 이상 10000 이하/);
  }
});
