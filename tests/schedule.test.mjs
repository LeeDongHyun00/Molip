import assert from "node:assert/strict";
import test from "node:test";

import {
  addMinutesToClock,
  changeIsoDatePart,
  composeClockTime,
  normalizeClockTime,
  parseClockTime,
  parseIsoDate,
  plannedMinutesBetween,
  plannedTaskMinutes,
  stepClockTime,
  stepIsoDatePart,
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

test("calculates only positive same-day planned durations", () => {
  assert.equal(plannedMinutesBetween("09:15", "10:00:59"), 45);
  assert.equal(plannedMinutesBetween("11:30", "13:05"), 95);
  assert.equal(plannedMinutesBetween("09:00", "09:00"), null);
  assert.equal(plannedMinutesBetween("23:30", "00:15"), null);
  assert.equal(plannedMinutesBetween("broken", "10:00"), null);
});

test("task duration prefers a saved time range and keeps legacy estimates", () => {
  assert.equal(plannedTaskMinutes({
    start_time: "09:00",
    end_time: "09:31",
    estimate_minutes: 25,
  }), 31);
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
