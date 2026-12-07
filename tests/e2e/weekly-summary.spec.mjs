import {
  EMPTY_ACCOUNT,
  TODAY,
  ZERO_WEEK,
  failRequests,
} from "./support/backend.mjs";
import { expect, isPhone, openView, test } from "./support/fixtures.mjs";

// Criteria 18 and 19 of #37 (phase 2): today's list ends with this week's
// focus time and completions, read once and shared with the activity view,
// and the summary stays out of the way when there is nothing to show.

// The fixtures' today is a Monday, so it starts its own week.
const WEEK_READ = `GET /reports/weekly?week_start=${TODAY}`;
const WEEK_ACTIVITY_READ = `GET /reports/tasks?period=week&anchor=${TODAY}`;

function summary(page) {
  return page.getByRole("region", { name: "이번 주 요약" });
}

function reads(world, line) {
  return world.requests.filter((request) => request === line).length;
}

function errorArea(page) {
  return page.locator(".global-error");
}

async function showDay(page, name) {
  await page.getByRole("button", { name: new RegExp(`^${name} 계획 보기`) })
    .click();
  await expect(
    page.getByRole("heading", { name: `${name}의 할 일`, exact: true }),
  ).toBeVisible();
}

/**
 * Lets whatever the last step set off run to the end: timers the app queued
 * in the next seconds, then one page round trip, which reaches the test only
 * after the browser has reported any request issued before it.
 */
async function settle(page) {
  await page.clock.runFor(2_000);
  await page.evaluate(() =>
    new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
  );
}

async function expectNoSidewaysScroll(page) {
  const widths = await page.evaluate(() => {
    const main = document.getElementById("main-content");
    return {
      viewport: document.documentElement.clientWidth,
      page: document.documentElement.scrollWidth,
      mainOverflow: main.scrollWidth - main.clientWidth,
    };
  });
  expect(widths.page).toBeLessThanOrEqual(widths.viewport);
  expect(widths.mainOverflow).toBeLessThanOrEqual(0);
}

test("today's list ends with the week, and the activity view reuses it", async ({ page, world }, testInfo) => {
  await openView(page, "/today");

  await expect(summary(page)).toBeVisible();
  await expect(summary(page).getByRole("heading", { name: "이번 주", exact: true }))
    .toBeVisible();
  // 15,300 seconds in the activity view's format, and six completions.
  await expect(summary(page)).toContainText("집중 04:15:00");
  await expect(summary(page)).toContainText("완료 6개");
  // Below today's list.
  const below = await page.evaluate(() => {
    const list = document.querySelector(".day-planner").getBoundingClientRect();
    const card = document.querySelector(".weekly-summary").getBoundingClientRect();
    return card.top >= list.bottom;
  });
  expect(below).toBe(true);
  if (isPhone(testInfo)) {
    await summary(page).scrollIntoViewIfNeeded();
    await expect(summary(page)).toBeInViewport({ ratio: 1 });
    await expectNoSidewaysScroll(page);
  }
  expect(reads(world, WEEK_READ)).toBe(1);

  // Only on today's date.
  await showDay(page, "어제");
  await expect(summary(page)).toHaveCount(0);
  await showDay(page, "오늘");
  await showDay(page, "내일");
  await expect(summary(page)).toHaveCount(0);
  await showDay(page, "오늘");
  await expect(summary(page)).toBeVisible();

  await summary(page).getByRole("button", { name: "기록 보기", exact: true })
    .click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(
    page.getByRole("group", { name: "기록 기간 선택" })
      .getByRole("button", { name: "주", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".focus-report-total strong")).toHaveText("04:15:00");
  await settle(page);

  // The activity view showed the bundle the summary read: the same week was
  // asked for once in all (its neighbours are prefetched separately).
  expect(reads(world, WEEK_READ)).toBe(1);
  expect(reads(world, WEEK_ACTIVITY_READ)).toBe(1);
  await expect(errorArea(page)).toHaveCount(0);
});

test.describe("a week without focus or completions", () => {
  test.use({ worldOptions: { weeklyReport: ZERO_WEEK } });

  test("has no summary and no message", async ({ page, world }) => {
    await openView(page, "/today");
    await expect.poll(() => reads(world, WEEK_READ)).toBe(1);
    await settle(page);
    await expect(summary(page)).toHaveCount(0);
    await expect(errorArea(page)).toHaveCount(0);
  });
});

test.describe("a malformed weekly report", () => {
  // A count the server would never send as text.
  test.use({ worldOptions: { weeklyReport: { total_seconds: "15300" } } });

  test("has no summary and no message", async ({ page, world }) => {
    await openView(page, "/today");
    await expect.poll(() => reads(world, WEEK_READ)).toBe(1);
    await settle(page);
    await expect(summary(page)).toHaveCount(0);
    await expect(errorArea(page)).toHaveCount(0);
  });
});

test("a failed weekly report leaves no summary and no message", async ({ page, world }) => {
  failRequests(world, "GET", "/reports/weekly", 500);
  await openView(page, "/today");
  await expect.poll(() => reads(world, WEEK_READ)).toBeGreaterThan(0);
  await settle(page);
  await expect(summary(page)).toHaveCount(0);
  await expect(errorArea(page)).toHaveCount(0);
  // Today's list itself is unaffected.
  await expect(page.locator(".quiet-task-row").first()).toBeVisible();
});

test.describe("an account with nothing in it", () => {
  test.use({ worldOptions: EMPTY_ACCOUNT });

  test("shows the getting-started steps without a summary or a report read", async ({ page, world }) => {
    await openView(page, "/today");
    const guide = page.getByRole("region", { name: "이렇게 시작해 보세요" });
    await expect(guide).toBeVisible();
    await settle(page);
    await expect(summary(page)).toHaveCount(0);
    expect(world.requests.filter((line) => line.startsWith("GET /reports/")))
      .toStrictEqual([]);

    // Once the account holds a task, the steps leave and the week is read.
    await guide.getByRole("button", { name: "할 일 추가", exact: true }).click();
    await page.locator("#new-task-title").fill("첫 번째 할 일");
    await page.getByRole("dialog", { name: /^새 할 일/ })
      .getByRole("button", { name: "할 일 추가", exact: true })
      .click();
    await expect(guide).toHaveCount(0);
    await expect(summary(page)).toBeVisible();
    expect(reads(world, WEEK_READ)).toBe(1);
  });
});
