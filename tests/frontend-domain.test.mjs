import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  dateTimeLocalValue,
  documentPipAvailability,
  elapsedFromServerObservation,
  elapsedTimerSeconds,
  formatDateTimeInTimeZone,
  formatDuration,
  isValidTimeZone,
  localDateTimeToIso,
  snapshotElapsedSeconds,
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
