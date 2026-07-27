import assert from "node:assert/strict";
import test from "node:test";

import {
  countdownProgress,
  countdownSeconds,
  timerDocumentTitle,
} from "../src/focus.js";

test("counts down from the planned duration and clamps at zero", () => {
  assert.equal(countdownSeconds(25, 0), 1_500);
  assert.equal(countdownSeconds(25, 71.9), 1_429);
  assert.equal(countdownSeconds(25, 1_500), 0);
  assert.equal(countdownSeconds(25, 99_999), 0);
});

test("normalizes invalid and negative countdown inputs", () => {
  assert.equal(countdownSeconds(-5, 0), 0);
  assert.equal(countdownSeconds(Number.NaN, 20), 0);
  assert.equal(countdownSeconds(Number.POSITIVE_INFINITY, 20), 0);
  assert.equal(countdownSeconds(1, -30), 60);
  assert.equal(countdownSeconds(0.5, 0), 30);
});

test("returns a full-to-empty progress value for a circular countdown", () => {
  assert.deepEqual(countdownProgress(20, 0), { ratio: 1, percent: 100 });
  assert.deepEqual(countdownProgress(20, 300), { ratio: 0.75, percent: 75 });
  assert.deepEqual(countdownProgress(20, 1_200), { ratio: 0, percent: 0 });
  assert.deepEqual(countdownProgress(20, 9_999), { ratio: 0, percent: 0 });
  assert.deepEqual(countdownProgress(0, 0), { ratio: 0, percent: 0 });
});

test("derives browser titles from explicit timer lifecycle states", () => {
  assert.equal(timerDocumentTitle("running", 599), "09:59");
  assert.equal(timerDocumentTitle("running", 3_661), "1:01:01");
  assert.equal(timerDocumentTitle("running", -20), "00:00");
  assert.equal(timerDocumentTitle("paused", 599), "일시정지");
  assert.equal(timerDocumentTitle("stopped", 0), "종료");
  assert.equal(timerDocumentTitle("idle", 0), "몰입");
  assert.equal(timerDocumentTitle(null, 0), "몰입");
  assert.equal(timerDocumentTitle(undefined, 0, "Molip"), "Molip");
});
