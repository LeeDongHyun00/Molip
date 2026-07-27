import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  addIsoDate,
  dateTimeLocalValue,
  dayOffsetAfterDrag,
  documentPipAvailability,
  elapsedFromServerObservation,
  elapsedTimerSeconds,
  formatDateTimeInTimeZone,
  formatDuration,
  importantTasksTop4,
  isValidTimeZone,
  localDateTimeToIso,
  snapshotElapsedSeconds,
  shiftReportAnchor,
  todayInTimeZone,
} from "../src/domain.js";

const runningTimer = {
  id: "timer-1",
  task_id: "task-1",
  status: "running",
  started_at: "2026-07-21T00:00:00.000Z",
  segment_started_at: "2026-07-21T00:01:00.000Z",
  accumulated_seconds: 30,
};

test("derives a running timer from server wall-clock timestamps", () => {
  assert.equal(elapsedTimerSeconds(runningTimer, Date.parse("2026-07-21T00:01:45.900Z")), 75);
  assert.equal(
    elapsedTimerSeconds({ ...runningTimer, segment_started_at: "not-a-date" }, Date.now()),
    30,
  );
  assert.equal(
    elapsedTimerSeconds({ ...runningTimer, segment_started_at: "2026-07-21T00:02:00Z" }, Date.parse("2026-07-21T00:01:00Z")),
    30,
  );
});

test("uses a server elapsed baseline and monotonic display time", () => {
  assert.equal(elapsedFromServerObservation(runningTimer, 125, 4_000, 9_999), 130);
  assert.equal(
    elapsedFromServerObservation({ ...runningTimer, status: "paused" }, 125, 4_000, 99_999),
    125,
  );
  assert.equal(elapsedFromServerObservation(runningTimer, 125, 10_000, 9_000), 125);
});

test("prefers server elapsed_seconds and falls back to server_now without device clock", () => {
  assert.equal(
    snapshotElapsedSeconds({
      timer: runningTimer,
      server_now: "1999-01-01T00:00:00Z",
      elapsed_seconds: 88,
    }),
    88,
  );
  assert.equal(
    snapshotElapsedSeconds({
      timer: runningTimer,
      server_now: "2026-07-21T00:01:45Z",
    }),
    75,
  );
  assert.equal(
    snapshotElapsedSeconds({ timer: null, server_now: "2026-07-21T00:01:45Z", elapsed_seconds: 999 }),
    0,
  );
});

test("formats durations without client-side accumulation", () => {
  assert.equal(formatDuration(0), "00:00:00");
  assert.equal(formatDuration(3_661.9), "01:01:01");
  assert.equal(formatDuration(-10), "00:00:00");
});

test("derives today from the account time zone rather than the device zone", () => {
  const instant = Date.parse("2026-07-21T16:30:00.000Z");
  assert.equal(todayInTimeZone("Asia/Seoul", instant), "2026-07-22");
  assert.equal(todayInTimeZone("America/Los_Angeles", instant), "2026-07-21");
});

test("moves civil day and report anchors across calendar boundaries", () => {
  assert.equal(addIsoDate("2026-03-01", -1), "2026-02-28");
  assert.equal(addIsoDate("2028-02-28", 1), "2028-02-29");
  assert.equal(addIsoDate("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftReportAnchor("2026-07-27", "week", -1), "2026-07-20");
  assert.equal(shiftReportAnchor("2026-01-31", "month", 1), "2026-02-28");
});

test("adjacent-day drag respects threshold, direction, and boundaries", () => {
  assert.equal(dayOffsetAfterDrag(0, 80, 320), -1);
  assert.equal(dayOffsetAfterDrag(0, -80, 320), 1);
  assert.equal(dayOffsetAfterDrag(0, 40, 320), 0);
  assert.equal(dayOffsetAfterDrag(-1, 100, 320), -1);
  assert.equal(dayOffsetAfterDrag(1, -100, 320), 1);
  assert.equal(dayOffsetAfterDrag(0, 100, 0), 0);
});

test("round-trips datetime-local deadlines through an explicit IANA time zone", () => {
  const instant = "2026-07-21T15:30:00.000Z";
  assert.equal(dateTimeLocalValue(instant, "Asia/Seoul"), "2026-07-22T00:30");
  assert.equal(localDateTimeToIso("2026-07-22T00:30", "Asia/Seoul"), instant);
  assert.match(formatDateTimeInTimeZone(instant, "Asia/Seoul"), /2026.*7.*22/);
  assert.equal(isValidTimeZone("Asia/Seoul"), true);
  assert.equal(isValidTimeZone("not/a-zone"), false);
});

test("rejects nonexistent DST wall times instead of silently moving the deadline", () => {
  assert.equal(
    localDateTimeToIso("2026-03-08T02:30", "America/New_York"),
    null,
  );
});

test("selects only incomplete high-priority tasks and caps the important list at four", () => {
  const now = Date.parse("2026-07-27T03:00:00.000Z");
  const tasks = [
    {
      id: "priority-3-now",
      priority: 3,
      completed_at: null,
      due_at: "2026-07-27T03:00:00.000Z",
    },
    {
      id: "priority-4-near",
      priority: 4,
      completed_at: null,
      due_at: "2026-07-27T03:05:00.000Z",
    },
    {
      id: "priority-4-local-time",
      priority: 4,
      completed_at: null,
      scheduled_date: "2026-07-27",
      start_time: "12:10:00",
    },
    {
      id: "priority-4-far",
      priority: 4,
      completed_at: null,
      due_at: "2026-07-30T03:00:00.000Z",
    },
    {
      id: "priority-4-unscheduled",
      priority: 4,
      completed_at: null,
    },
    {
      id: "completed",
      priority: 4,
      completed_at: "2026-07-27T02:00:00.000Z",
      due_at: "2026-07-27T03:00:00.000Z",
    },
    {
      id: "normal-priority",
      priority: 2,
      completed_at: null,
      due_at: "2026-07-27T03:00:00.000Z",
    },
  ];

  assert.deepEqual(
    importantTasksTop4(tasks, "Asia/Seoul", now).map((task) => task.id),
    [
      "priority-4-near",
      "priority-4-local-time",
      "priority-4-far",
      "priority-4-unscheduled",
    ],
  );
});

test("uses due_at over local schedule and breaks equal ranking deterministically", () => {
  const now = Date.parse("2026-07-27T03:00:00.000Z");
  const tasks = [
    {
      id: "z-equal",
      priority: 3,
      completed_at: null,
      scheduled_date: "2026-07-27",
      start_time: "11:50",
    },
    {
      id: "a-equal",
      priority: 3,
      completed_at: null,
      scheduled_date: "2026-07-27",
      start_time: "12:10",
    },
    {
      id: "due-wins-over-date",
      priority: 3,
      completed_at: null,
      due_at: "2026-07-27T03:05:00.000Z",
      scheduled_date: "2026-12-31",
      start_time: "23:59",
    },
    {
      id: "invalid-schedule",
      priority: 3,
      completed_at: null,
      scheduled_date: "2026-07-27",
      start_time: "25:00",
    },
  ];

  assert.deepEqual(
    importantTasksTop4(tasks, "Asia/Seoul", now).map((task) => task.id),
    ["due-wins-over-date", "z-equal", "a-equal", "invalid-schedule"],
  );
});

test("branches Document Picture-in-Picture capability without throwing", () => {
  assert.deepEqual(documentPipAvailability({
    isSecureContext: true,
    documentPictureInPicture: { requestWindow() {} },
  }), { supported: true, reason: "" });

  const insecure = documentPipAvailability({
    isSecureContext: false,
    documentPictureInPicture: { requestWindow() {} },
  });
  assert.equal(insecure.supported, false);
  assert.match(insecure.reason, /HTTPS|localhost/);

  const unsupported = documentPipAvailability({ isSecureContext: true });
  assert.equal(unsupported.supported, false);
  assert.match(unsupported.reason, /페이지 안 펫/);
});

test("PiP implementation uses text nodes for task content and cleans both window lifecycles", async () => {
  const source = await readFile(new URL("../src/pet.ts", import.meta.url), "utf8");
  assert.match(source, /taskTitle\.textContent/);
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|document\.write/);
  assert.match(source, /pipWindow\.addEventListener\("pagehide"/);
  assert.match(source, /window\.addEventListener\("pagehide"/);
  assert.match(source, /removeEventListener/);
  assert.match(source, /elapsedFromServerObservation/);
});
