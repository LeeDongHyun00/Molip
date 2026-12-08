import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_SCHEDULE_DURATION_MINUTES,
  MIN_SCHEDULE_INPUT_MINUTES,
  addMinutesToClock,
  changeIsoDatePart,
  composeClockTime,
  formatRecurrenceSummary,
  formatScheduleTimingSummary,
  normalizeClockTime,
  parseClockTime,
  parseIsoDate,
  plannedMinutesBetween,
  plannedTaskMinutes,
  resolveScheduleTiming,
  scheduleEndDayOffset,
  shiftScheduleStartPreservingDuration,
  stepClockTime,
  stepIsoDatePart,
  validateDurationMinutes,
  validateRecurrence,
  validateReminderBeforeStart,
} from "../src/schedule.js";

test("parses PostgreSQL clock values into 12-hour display parts", () => {
  assert.deepEqual(parseClockTime("00:05:59"), {
    hour12: 12,
    minute: 5,
    period: "AM",
  });
  assert.deepEqual(parseClockTime("12:30"), {
    hour12: 12,
    minute: 30,
    period: "PM",
  });
  assert.deepEqual(parseClockTime("23:59:00"), {
    hour12: 11,
    minute: 59,
    period: "PM",
  });
  assert.equal(parseClockTime("24:00"), null);
  assert.equal(parseClockTime("09:60"), null);
  assert.equal(parseClockTime("not-a-time"), null);
});

test("composes and normalizes canonical 24-hour values", () => {
  assert.equal(composeClockTime(12, 0, "AM"), "00:00");
  assert.equal(composeClockTime(12, 0, "PM"), "12:00");
  assert.equal(composeClockTime(1, 7, "PM"), "13:07");
  assert.equal(composeClockTime(0, 7, "AM"), null);
  assert.equal(normalizeClockTime("7:05:42"), "07:05");
  assert.equal(normalizeClockTime("25:05"), null);
});

test("calculates positive civil durations and infers an overnight end", () => {
  assert.equal(plannedMinutesBetween("09:15", "10:00:59"), 45);
  assert.equal(plannedMinutesBetween("11:30", "13:05"), 95);
  assert.equal(plannedMinutesBetween("09:00", "09:00"), null);
  assert.equal(plannedMinutesBetween("23:30", "00:15"), 45);
  assert.equal(plannedMinutesBetween("23:30", "00:15", 1), 45);
  assert.equal(plannedMinutesBetween("23:30", "00:15", 0), null);
  assert.equal(scheduleEndDayOffset("23:30", "00:15"), 1);
  assert.equal(scheduleEndDayOffset("09:00", "10:00"), 0);
  assert.equal(scheduleEndDayOffset("09:00", "09:00"), null);
  assert.equal(plannedMinutesBetween("broken", "10:00"), null);
});

test("task duration prefers a saved time range and keeps legacy estimates", () => {
  assert.equal(plannedTaskMinutes({
    start_time: "09:00",
    end_time: "09:31",
    end_day_offset: 0,
    estimate_minutes: 25,
  }), 31);
  assert.equal(plannedTaskMinutes({
    start_time: "23:30",
    end_time: "00:15",
    end_day_offset: 1,
    estimate_minutes: 25,
  }), 45);
  assert.equal(plannedTaskMinutes({
    start_time: null,
    end_time: null,
    estimate_minutes: 25,
  }), 25);
  assert.equal(plannedTaskMinutes(null), 0);
});

test("steps independent clock segments with keyboard-style wrapping", () => {
  assert.equal(stepClockTime("11:59", "hour", 1), "00:59");
  assert.equal(stepClockTime("00:59", "hour", -1), "11:59");
  assert.equal(stepClockTime("11:59", "minute", 1), "11:00");
  assert.equal(stepClockTime("12:00", "minute", -1), "12:59");
  assert.equal(stepClockTime("11:30", "period", 1), "23:30");
  assert.equal(stepClockTime("23:30", "period", -1), "11:30");
  assert.equal(stepClockTime("23:30", "period", 2), "23:30");
  assert.equal(stepClockTime("23:30", "unknown", 1), null);
});

test("adds minutes deterministically and wraps at midnight", () => {
  assert.equal(addMinutesToClock("09:00:00", 25), "09:25");
  assert.equal(addMinutesToClock("23:50", 30), "00:20");
  assert.equal(addMinutesToClock("00:10", -20), "23:50");
  assert.equal(addMinutesToClock("invalid", 30), null);
  assert.equal(addMinutesToClock("09:00", 0.5), null);
});

test("parses real ISO civil dates and rejects impossible ones", () => {
  assert.deepEqual(parseIsoDate("2028-02-29"), {
    year: 2028,
    month: 2,
    day: 29,
  });
  assert.equal(parseIsoDate("2026-02-29"), null);
  assert.equal(parseIsoDate("2026-13-01"), null);
  assert.equal(parseIsoDate("26-07-27"), null);
});

test("changes visible month and day segments with calendar clamping", () => {
  assert.equal(changeIsoDatePart("2026-01-31", "month", 2), "2026-02-28");
  assert.equal(changeIsoDatePart("2028-01-31", "month", 2), "2028-02-29");
  assert.equal(changeIsoDatePart("2026-04-15", "day", 99), "2026-04-30");
  assert.equal(changeIsoDatePart("2026-04-15", "day", 0), "2026-04-01");
  assert.equal(changeIsoDatePart("invalid", "day", 1), null);
});

test("steps date segments across month and year boundaries in UTC", () => {
  assert.equal(stepIsoDatePart("2026-01-31", "month", 1), "2026-02-28");
  assert.equal(stepIsoDatePart("2026-12-31", "month", 1), "2027-01-31");
  assert.equal(stepIsoDatePart("2026-01-31", "month", -1), "2025-12-31");
  assert.equal(stepIsoDatePart("2028-02-28", "day", 1), "2028-02-29");
  assert.equal(stepIsoDatePart("2026-12-31", "day", 1), "2027-01-01");
  assert.equal(stepIsoDatePart("2026-01-01", "day", -1), "2025-12-31");
  assert.equal(stepIsoDatePart("2026-01-01", "week", 1), null);
});

test("validates the inclusive duration limits without coercion", () => {
  assert.equal(MIN_SCHEDULE_INPUT_MINUTES, 5);
  assert.equal(MAX_SCHEDULE_DURATION_MINUTES, 1_439);
  assert.deepEqual(validateDurationMinutes(5), { valid: true, value: 5 });
  assert.deepEqual(validateDurationMinutes(1_439), {
    valid: true,
    value: 1_439,
  });
  for (const value of [4, 1_440, 25.5, "25", null]) {
    const result = validateDurationMinutes(value);
    assert.equal(result.valid, false);
    assert.equal(result.code, "duration-out-of-range");
  }
});

test("checks a stored duration against the minimum its caller passes", () => {
  // The default is the rule for a newly entered time.
  assert.equal(validateDurationMinutes(3).valid, false);
  assert.deepEqual(validateDurationMinutes(3, 1), { valid: true, value: 3 });
  for (const value of [0, 1_440]) {
    const result = validateDurationMinutes(value, 1);
    assert.equal(result.valid, false);
    assert.equal(
      result.message,
      "소요 시간은 1분 이상 1439분 이하여야 합니다.",
    );
  }

  const threeMinutes = [
    { mode: "end-time", startTime: "09:00", endTime: "09:03" },
    { mode: "duration", startTime: "09:00", durationMinutes: 3 },
  ];
  for (const input of threeMinutes) {
    assert.deepEqual(
      resolveScheduleTiming({ ...input, minimumDurationMinutes: 1 }),
      {
        valid: true,
        value: {
          inputMode: input.mode,
          startTime: "09:00",
          endTime: "09:03",
          endDayOffset: 0,
          durationMinutes: 3,
        },
      },
    );
    // Without the option the same three minutes count as newly entered.
    assert.equal(resolveScheduleTiming(input).code, "duration-out-of-range");
  }

  const storedTiming = {
    startTime: "09:00",
    endTime: "09:03",
    endDayOffset: 0,
    durationMinutes: 3,
  };
  assert.equal(formatScheduleTimingSummary(storedTiming), null);
  assert.equal(
    formatScheduleTimingSummary({ ...storedTiming, minimumDurationMinutes: 1 }),
    "09:00–09:03 · 3분",
  );
});

test("converts end-time and duration modes into one canonical timing", () => {
  assert.deepEqual(resolveScheduleTiming({
    mode: "end-time",
    startTime: "09:00:30",
    endTime: "10:35:59",
  }), {
    valid: true,
    value: {
      inputMode: "end-time",
      startTime: "09:00",
      endTime: "10:35",
      endDayOffset: 0,
      durationMinutes: 95,
    },
  });

  assert.deepEqual(resolveScheduleTiming({
    mode: "duration",
    startTime: "09:00",
    durationMinutes: 95,
  }), {
    valid: true,
    value: {
      inputMode: "duration",
      startTime: "09:00",
      endTime: "10:35",
      endDayOffset: 0,
      durationMinutes: 95,
    },
  });

  assert.deepEqual(resolveScheduleTiming({
    mode: "end-time",
    startTime: "23:30",
    endTime: "00:15",
  }), {
    valid: true,
    value: {
      inputMode: "end-time",
      startTime: "23:30",
      endTime: "00:15",
      endDayOffset: 1,
      durationMinutes: 45,
    },
  });

  assert.deepEqual(resolveScheduleTiming({
    mode: "duration",
    startTime: "23:30",
    durationMinutes: 45,
  }), {
    valid: true,
    value: {
      inputMode: "duration",
      startTime: "23:30",
      endTime: "00:15",
      endDayOffset: 1,
      durationMinutes: 45,
    },
  });
});

test("rejects short, equal, contradictory, and 24-hour ranges", () => {
  const short = resolveScheduleTiming({
    mode: "end-time",
    startTime: "09:00",
    endTime: "09:04",
  });
  assert.equal(short.valid, false);
  assert.equal(short.code, "duration-out-of-range");

  const equal = resolveScheduleTiming({
    mode: "end-time",
    startTime: "09:00",
    endTime: "09:00",
  });
  assert.equal(equal.valid, false);
  assert.equal(equal.code, "equal-time-boundary");

  const contradictoryOffset = resolveScheduleTiming({
    mode: "end-time",
    startTime: "23:30",
    endTime: "00:15",
    endDayOffset: 0,
  });
  assert.equal(contradictoryOffset.valid, false);
  assert.equal(contradictoryOffset.code, "end-day-offset-mismatch");

  const fullDay = resolveScheduleTiming({
    mode: "duration",
    startTime: "00:00",
    durationMinutes: 1_440,
  });
  assert.equal(fullDay.valid, false);
  assert.equal(fullDay.code, "duration-out-of-range");

  assert.deepEqual(resolveScheduleTiming({
    mode: "duration",
    startTime: "00:01",
    durationMinutes: 1_439,
  }), {
    valid: true,
    value: {
      inputMode: "duration",
      startTime: "00:01",
      endTime: "00:00",
      endDayOffset: 1,
      durationMinutes: 1_439,
    },
  });
});

test("moves a start clock while preserving duration across midnight", () => {
  assert.deepEqual(shiftScheduleStartPreservingDuration({
    startTime: "09:00",
    endTime: "09:30",
    endDayOffset: 0,
    nextStartTime: "23:45",
  }), {
    valid: true,
    value: {
      inputMode: "duration",
      startTime: "23:45",
      endTime: "00:15",
      endDayOffset: 1,
      durationMinutes: 30,
    },
  });

  assert.equal(shiftScheduleStartPreservingDuration({
    startTime: "09:00",
    endTime: "09:00",
    endDayOffset: 0,
    nextStartTime: "10:00",
  }).code, "invalid-current-timing");
});

test("validates reminders strictly before the scheduled civil start", () => {
  assert.deepEqual(validateReminderBeforeStart({
    scheduleDate: "2026-07-27",
    startTime: "09:00:00",
    reminderDate: "2026-07-27",
    reminderTime: "08:50:00",
  }), {
    valid: true,
    value: {
      scheduleDate: "2026-07-27",
      startTime: "09:00",
      reminderDate: "2026-07-27",
      reminderTime: "08:50",
    },
  });
  assert.equal(validateReminderBeforeStart({
    scheduleDate: "2026-07-27",
    startTime: "00:05",
    reminderDate: "2026-07-26",
    reminderTime: "23:55",
  }).valid, true);

  for (const reminderTime of ["09:00", "09:01"]) {
    const result = validateReminderBeforeStart({
      scheduleDate: "2026-07-27",
      startTime: "09:00",
      reminderDate: "2026-07-27",
      reminderTime,
    });
    assert.equal(result.valid, false);
    assert.equal(result.code, "reminder-not-before-start");
  }
  assert.equal(validateReminderBeforeStart({
    scheduleDate: "2026-02-29",
    startTime: "09:00",
    reminderDate: "2026-02-28",
    reminderTime: "09:00",
  }).code, "invalid-schedule-date");
});

test("normalizes recurrence presets and weekly weekdays", () => {
  assert.deepEqual(validateRecurrence(
    { preset: "none" },
    "2026-07-27",
  ), { valid: true, value: null });

  assert.deepEqual(validateRecurrence({
    preset: "daily",
    interval: 20,
  }, "2026-07-27"), {
    valid: true,
    value: {
      frequency: "daily",
      interval: 1,
      weekdays: [],
      end: { type: "never" },
    },
  });

  assert.deepEqual(validateRecurrence({
    preset: "weekly",
    weekdays: [5, 1, 5, 0],
    end: { type: "count", count: 8 },
  }, "2026-07-27"), {
    valid: true,
    value: {
      frequency: "weekly",
      interval: 1,
      weekdays: [1, 5, 0],
      end: { type: "count", count: 8 },
    },
  });

  const noWeekday = validateRecurrence(
    { preset: "weekly", weekdays: [] },
    "2026-07-27",
  );
  assert.equal(noWeekday.valid, false);
  assert.equal(noWeekday.code, "invalid-recurrence-weekdays");

  const invalidWeekday = validateRecurrence(
    { preset: "weekly", weekdays: [1, 7] },
    "2026-07-27",
  );
  assert.equal(invalidWeekday.valid, false);
  assert.equal(invalidWeekday.code, "invalid-recurrence-weekdays");
});

test("validates custom recurrence intervals and end conditions", () => {
  assert.deepEqual(validateRecurrence({
    preset: "custom",
    frequency: "weekly",
    interval: 2,
    weekdays: [2, 4],
    end: { type: "until", date: "2026-12-31" },
  }, "2026-07-27"), {
    valid: true,
    value: {
      frequency: "weekly",
      interval: 2,
      weekdays: [2, 4],
      end: { type: "until", date: "2026-12-31" },
    },
  });

  const beforeStart = validateRecurrence({
    preset: "monthly",
    end: { type: "until", date: "2026-07-26" },
  }, "2026-07-27");
  assert.equal(beforeStart.valid, false);
  assert.equal(beforeStart.code, "recurrence-until-before-start");

  assert.equal(validateRecurrence({
    preset: "custom",
    frequency: "daily",
    interval: 0,
  }, "2026-07-27").code, "invalid-recurrence-interval");
  assert.equal(validateRecurrence({
    preset: "yearly",
    end: { type: "count", count: 0 },
  }, "2026-07-27").code, "invalid-recurrence-count");
  assert.equal(validateRecurrence({
    preset: "monthly",
    end: { type: "until", date: "2026-02-29" },
  }, "2026-01-01").code, "invalid-recurrence-until");
});

test("formats compact timing and recurrence summaries", () => {
  assert.equal(formatScheduleTimingSummary({
    startTime: "09:00",
    endTime: "10:35",
  }), "09:00–10:35 · 1시간 35분");
  assert.equal(formatScheduleTimingSummary({
    startTime: "23:30",
    endTime: "00:30",
    endDayOffset: 1,
  }), "23:30–다음 날 00:30 · 1시간");

  assert.equal(formatRecurrenceSummary(null), "반복 안 함");
  assert.equal(formatRecurrenceSummary({
    frequency: "weekly",
    interval: 1,
    weekdays: [5, 1, 3],
    end: { type: "never" },
  }), "매주 월·수·금");
  assert.equal(formatRecurrenceSummary({
    frequency: "daily",
    interval: 2,
    weekdays: [],
    end: { type: "count", count: 10 },
  }), "2일마다 · 10회");
  assert.equal(formatRecurrenceSummary({
    frequency: "monthly",
    interval: 1,
    weekdays: [],
    end: { type: "until", date: "2026-12-31" },
  }), "매월 · 2026. 12. 31.까지");
});
