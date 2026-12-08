import assert from "node:assert/strict";
import test from "node:test";

import {
  affectedReportCacheKeys,
  canonicalReportAnchor,
  reportCacheKey,
  reportNavigationLabel,
  reportPrefetchAnchors,
  reportPrefetchPlan,
} from "../src/reportCache.js";

test("invalidates only report periods touched by changed dates", () => {
  assert.deepEqual(
    new Set(affectedReportCacheKeys("2026-07-27", "2026-08-03", null)),
    new Set([
      "day:2026-07-27",
      "week:2026-07-27",
      "month:2026-07-01",
      "day:2026-08-03",
      "week:2026-08-03",
      "month:2026-08-01",
    ]),
  );
  assert.deepEqual(affectedReportCacheKeys("not-a-date"), []);
});

test("canonicalizes reports to one stable cache interval", () => {
  assert.equal(canonicalReportAnchor("day", "2026-07-29"), "2026-07-29");
  assert.equal(canonicalReportAnchor("week", "2026-07-29"), "2026-07-27");
  // Sunday 2026-08-02 still belongs to the week that starts Monday 2026-07-27.
  assert.equal(canonicalReportAnchor("week", "2026-08-02"), "2026-07-27");
  assert.equal(canonicalReportAnchor("month", "2026-07-29"), "2026-07-01");

  assert.equal(
    reportCacheKey("week", "2026-08-02"),
    reportCacheKey("week", "2026-07-27"),
  );
  assert.equal(reportCacheKey("month", "2026-07-29"), "month:2026-07-01");
});

test("defaults to the center and one adjacent interval in interaction order", () => {
  const plan = reportPrefetchPlan("week", "2026-07-30");

  assert.equal(plan.length, 3);
  assert.deepEqual(
    plan.map(({ offset }) => offset),
    [0, -1, 1],
  );
  assert.deepEqual(
    plan.map(({ anchor }) => anchor),
    [
      "2026-07-27",
      "2026-07-20",
      "2026-08-03",
    ],
  );
  assert.ok(plan.every(({ anchor, key }) => key === `week:${anchor}`));
});

test("supports a larger plan only when the caller requests it", () => {
  assert.equal(reportPrefetchPlan("day", "2026-07-27", 5).length, 11);
});

test("keeps monthly prefetch anchors stable across different month lengths", () => {
  assert.deepEqual(
    reportPrefetchAnchors("month", "2026-01-31", 2),
    [
      "2026-01-01",
      "2025-12-01",
      "2026-02-01",
      "2025-11-01",
      "2026-03-01",
    ],
  );
});

test("supports a zero-radius plan and rejects unusable planning input", () => {
  assert.deepEqual(
    reportPrefetchPlan("day", "2026-07-27", 0),
    [{ offset: 0, anchor: "2026-07-27", key: "day:2026-07-27" }],
  );
  assert.deepEqual(reportPrefetchPlan("day", "not-a-date"), []);
  assert.deepEqual(reportPrefetchPlan("day", "2026-07-27", -1), []);
});

test("labels day navigation with both relationship and exact date", () => {
  assert.equal(
    reportNavigationLabel("day", "2026-07-27", "2026-07-27"),
    "오늘 · 2026년 7월 27일",
  );
  assert.equal(
    reportNavigationLabel("day", "2026-07-26", "2026-07-27"),
    "어제 · 2026년 7월 26일",
  );
  assert.equal(
    reportNavigationLabel("day", "2026-07-28", "2026-07-27"),
    "내일 · 2026년 7월 28일",
  );
  assert.equal(
    reportNavigationLabel("day", "2026-07-20", "2026-07-27"),
    "2026년 7월 20일",
  );
});

test("labels week and month navigation using their own current periods", () => {
  assert.equal(
    reportNavigationLabel("week", "2026-07-30", "2026-07-27"),
    "이번 주 · 2026년 7월 27일–8월 2일",
  );
  assert.equal(
    reportNavigationLabel("week", "2026-07-20", "2026-07-27"),
    "지난 주 · 2026년 7월 20일–26일",
  );
  assert.equal(
    reportNavigationLabel("month", "2026-07-31", "2026-07-27"),
    "이번 달 · 2026년 7월",
  );
  assert.equal(
    reportNavigationLabel("month", "2026-08-15", "2026-07-27"),
    "다음 달 · 2026년 8월",
  );
  assert.equal(
    reportNavigationLabel("week", "2026-12-28", "2026-07-27"),
    "2026년 12월 28일–2027년 1월 3일",
  );
});
