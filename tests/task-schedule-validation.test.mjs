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

// A task not created yet, held to the web's minimum for a newly entered time.
// Without options the validator accepts the range the server stores.
const NEW_TASK = { persisted: null };

function scheduledTask(overrides = {}) {
  return {
    title: "집중 작업",
    due_at: "2026-07-31T15:00:00Z",
    scheduled_date: "2026-07-27",
    start_time: "09:00",
    end_time: "09:30",
    end_day_offset: 0,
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
    end_day_offset: 0,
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
  assert.equal(result.value.end_day_offset, 0);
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
    NEW_TASK,
  );
  assert.equal(durationWithoutStart.valid, false);
  assert.match(durationWithoutStart.errors.start_time, /시작 시각/);
  assert.match(durationWithoutStart.errors.duration_minutes, /소요 시간/);
});

test("rejects malformed dates, clocks, equal, short, or contradictory ranges", () => {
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

  for (const end_time of ["09:00", "09:04"]) {
    const result = validation.validateTaskScheduleInput(scheduledTask({
      end_time,
    }), NEW_TASK);
    assert.equal(result.valid, false);
    assert.equal(typeof result.errors.end_time, "string");
  }

  const overnight = validation.validateTaskScheduleInput(scheduledTask({
    start_time: "23:00",
    end_time: "01:00",
    end_day_offset: 1,
  }));
  assert.equal(overnight.valid, true);
  assert.equal(overnight.value.duration_minutes, 120);
  assert.equal(overnight.value.estimate_minutes, 120);
  assert.equal(overnight.value.end_day_offset, 1);

  const contradictory = validation.validateTaskScheduleInput(scheduledTask({
    start_time: "23:00",
    end_time: "01:00",
    end_day_offset: 0,
  }));
  assert.equal(contradictory.valid, false);
  assert.match(contradictory.errors.end_day_offset, /종료 날짜/);

  for (const end_day_offset of [null, 2, 0.5]) {
    const invalidOffset = validation.validateTaskScheduleInput(scheduledTask({
      end_day_offset,
    }));
    assert.equal(invalidOffset.valid, false);
    assert.match(invalidOffset.errors.end_day_offset, /종료 날짜/);
  }

  const inferred = validation.validateTaskScheduleInput(scheduledTask({
    start_time: "23:00",
    end_time: "01:00",
    end_day_offset: undefined,
  }));
  assert.equal(inferred.valid, true);
  assert.equal(inferred.value.end_day_offset, 1);
});

test("enforces duration 5-1439 and derives an overnight boundary", () => {
  for (const duration_minutes of [4, 1_440, 25.5]) {
    const result = validation.validateTaskScheduleInput(scheduledTask({
      schedule_input_mode: "duration",
      duration_minutes,
    }), NEW_TASK);
    assert.equal(result.valid, false);
    assert.match(result.errors.duration_minutes, /소요 시간/);
  }

  const fiveMinutes = validation.validateTaskScheduleInput(scheduledTask({
    schedule_input_mode: "duration",
    duration_minutes: 5,
  }), NEW_TASK);
  assert.equal(fiveMinutes.valid, true);

  const latestSameDay = validation.validateTaskScheduleInput(scheduledTask({
    start_time: "00:00",
    schedule_input_mode: "duration",
    duration_minutes: 1_439,
  }));
  assert.equal(latestSameDay.valid, true);
  assert.equal(latestSameDay.value.end_time, "23:59");
  assert.equal(latestSameDay.value.end_day_offset, 0);

  const overnight = validation.validateTaskScheduleInput(scheduledTask({
    start_time: "23:30",
    schedule_input_mode: "duration",
    duration_minutes: 30,
  }));
  assert.equal(overnight.valid, true);
  assert.equal(overnight.value.end_time, "00:00");
  assert.equal(overnight.value.end_day_offset, 1);

  const maximum = validation.validateTaskScheduleInput(scheduledTask({
    start_time: "00:01",
    schedule_input_mode: "duration",
    duration_minutes: 1_439,
  }));
  assert.equal(maximum.valid, true);
  assert.equal(maximum.value.end_time, "00:00");
  assert.equal(maximum.value.end_day_offset, 1);
});

test("a stored range shorter than the input minimum stays valid until its time changes", () => {
  const storedRanges = [
    scheduledTask({ end_time: "09:03", duration_minutes: 3 }),
    scheduledTask({
      schedule_input_mode: "duration",
      end_time: "09:03",
      duration_minutes: 3,
    }),
  ];
  for (const stored of storedRanges) {
    const mode = stored.schedule_input_mode;
    const timeField = mode === "duration" ? "duration_minutes" : "end_time";

    // No options: the range the server and the database accept.
    const saved = validation.validateTaskScheduleInput(stored);
    assert.equal(saved.valid, true, mode);
    assert.equal(saved.value.end_time, "09:03", mode);
    assert.equal(saved.value.duration_minutes, 3, mode);
    assert.equal(saved.value.estimate_minutes, 3, mode);

    // Only the title changed against the server's copy.
    const retitled = validation.validateTaskScheduleInput(
      { ...stored, title: "다른 제목" },
      { persisted: stored },
    );
    assert.equal(retitled.valid, true, mode);
    assert.equal(retitled.value.duration_minutes, 3, mode);

    // The same three minutes entered for a task not created yet.
    const created = validation.validateTaskScheduleInput(stored, NEW_TASK);
    assert.equal(created.valid, false, mode);
    assert.equal(
      created.errors[timeField],
      "소요 시간은 5분 이상 1439분 이하여야 합니다.",
      mode,
    );

    // The stored three minutes changed to four: a newly entered time.
    const changed = validation.validateTaskScheduleInput(
      mode === "duration"
        ? { ...stored, duration_minutes: 4 }
        : { ...stored, end_time: "09:04" },
      { persisted: stored },
    );
    assert.equal(changed.valid, false, mode);
    assert.equal(
      changed.errors[timeField],
      "소요 시간은 5분 이상 1439분 이하여야 합니다.",
      mode,
    );
  }

  // The same choice, which the quick edit gives to its timing summary.
  const [stored] = storedRanges;
  assert.equal(validation.minimumDurationMinutesFor(stored), 1);
  assert.equal(validation.minimumDurationMinutesFor(stored, null), 5);
  assert.equal(
    validation.minimumDurationMinutesFor({ ...stored, title: "다른 제목" }, stored),
    1,
  );
  for (const [field, changed] of Object.entries({
    start_time: "08:59",
    end_time: "09:04",
    end_day_offset: 1,
    schedule_input_mode: "duration",
    duration_minutes: 4,
  })) {
    assert.equal(
      validation.minimumDurationMinutesFor({ ...stored, [field]: changed }, stored),
      5,
      field,
    );
  }

  // The storage contract's own minimum and maximum.
  const oneMinute = scheduledTask({ end_time: "09:01", duration_minutes: 1 });
  assert.equal(validation.validateTaskScheduleInput(oneMinute).valid, true);
  assert.equal(
    validation.validateTaskScheduleInput(oneMinute, { persisted: oneMinute })
      .valid,
    true,
  );
});

test("0 and 1440 minutes fail with and without the server's copy", () => {
  for (const duration_minutes of [0, 1_440]) {
    const input = scheduledTask({
      schedule_input_mode: "duration",
      duration_minutes,
    });
    for (const options of [undefined, { persisted: input }]) {
      const result = validation.validateTaskScheduleInput(input, options);
      assert.equal(result.valid, false, `${duration_minutes}`);
      assert.equal(
        result.errors.duration_minutes,
        "소요 시간은 1분 이상 1439분 이하여야 합니다.",
      );
    }
    const created = validation.validateTaskScheduleInput(input, NEW_TASK);
    assert.equal(created.valid, false, `${duration_minutes}`);
    assert.match(created.errors.duration_minutes, /5분 이상 1439분 이하/);
  }

  // An end clock equal to the start is 0 minutes the same day and 1440
  // minutes across midnight.
  for (const end_day_offset of [0, 1]) {
    const input = scheduledTask({ end_time: "09:00", end_day_offset });
    for (const options of [undefined, { persisted: input }, NEW_TASK]) {
      const result = validation.validateTaskScheduleInput(input, options);
      assert.equal(result.valid, false, `${end_day_offset}`);
      assert.equal(typeof result.errors.end_time, "string");
    }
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
