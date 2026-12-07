import {
  EMPTY_ACCOUNT,
  SESSION_STORAGE_KEY,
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

function mainMenu(page, name) {
  return page.getByRole("navigation", { name: "주요 메뉴" })
    .getByRole("button", { name });
}

/**
 * Signs the account out of this tab and straight back in, the way the app
 * meets a sign-out from another tab while this account is still stored here:
 * it drops everything it held for the account, then loads it again. Supabase
 * sends such news on a channel named after the session's storage key.
 */
async function signOutAndBackIn(page) {
  await page.evaluate((key) => {
    new BroadcastChannel(key).postMessage({ event: "SIGNED_OUT", session: null });
  }, SESSION_STORAGE_KEY);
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

const BURST_TITLES = ["오답 노트 정리", "주간 회고 쓰기", "영어 단어 30개 암기"];

/** The round control of a row; the checkbox under it is a 1px hidden input. */
function completeControl(page, title) {
  return page.locator(".quiet-task-row", { hasText: title })
    .locator(".task-check");
}

function completedBox(page, title) {
  return page.getByRole("checkbox", { name: `${title} 완료 취소`, exact: true });
}

/** A promise the test resolves, plus the route body that waits for it. */
function gate() {
  let release = () => {};
  const held = new Promise((resolve) => {
    release = resolve;
  });
  return { held, release: () => release() };
}

/**
 * Stops the page clock, so page time moves only when the test says. The
 * clock cannot stop in its own past, hence a short jump ahead, which fires
 * whatever falls due in it as `settle` does.
 */
async function pauseClock(page) {
  const pageNow = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(pageNow + 2_000);
}

/**
 * Lets the page finish the work it has already queued, such as the effects
 * of the render the test just saw. React queues that work as messages, so
 * one more message comes after it, and no timer is needed while the clock
 * stands still.
 */
async function drainQueuedWork(page) {
  await page.evaluate(() => new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  }));
}

test("a burst of changes reads the week once more, and only the summary", async ({ page, world }) => {
  await openView(page, "/today");
  await expect(summary(page)).toContainText("집중 04:15:00");
  expect(reads(world, WEEK_READ)).toBe(1);
  expect(reads(world, WEEK_ACTIVITY_READ)).toBe(1);

  // Each completion waits until the test lets its answer through.
  const answers = new Map();
  await page.route("**/tasks/*/completion", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const id = new URL(route.request().url()).pathname.split("/").at(-2);
    await new Promise((resolve) => answers.set(id, resolve));
    return route.fallback();
  });
  // What the refresh will find, so the new value is told apart from the old.
  Object.assign(world.weeklyReport, {
    total_seconds: 18_000,
    completed_tasks: 9,
  });

  for (const title of BURST_TITLES) {
    await completeControl(page, title).scrollIntoViewIfNeeded();
    await completeControl(page, title).click();
  }
  await expect.poll(() => answers.size).toBe(BURST_TITLES.length);

  // The answers then land 300 ms of page time apart, inside the summary's
  // one-second wait, with the clock stopped in between: a burst of changes
  // however slowly this machine runs, and a separate read for each change if
  // the summary stopped waiting.
  await pauseClock(page);
  for (const title of BURST_TITLES) {
    answers.get(world.tasks.find((entry) => entry.title === title).id)();
    // The checkbox takes input again once its answer is in.
    await expect(completedBox(page, title)).toBeEnabled();
    await drainQueuedWork(page);
    await page.clock.runFor(300);
  }
  // The card is never empty while the changes arrive, and nothing has been
  // read yet.
  await expect(summary(page)).toBeVisible();
  expect(reads(world, WEEK_READ)).toBe(1);

  await page.clock.resume();
  await expect.poll(() => reads(world, WEEK_READ)).toBe(2);
  // And nothing more, however long the page is then left alone.
  await settle(page);
  expect(reads(world, WEEK_READ)).toBe(2);
  // The activity report belongs to the activity view, which reads the week
  // itself when it opens.
  expect(reads(world, WEEK_ACTIVITY_READ)).toBe(1);
  await expect(summary(page)).toContainText("집중 05:00:00");
  await expect(summary(page)).toContainText("완료 9개");
  await expect(errorArea(page)).toHaveCount(0);

  // That value is the week as it now stands, so bringing the card back asks
  // for nothing: from yesterday's list, then from another view. The counts
  // are compared together so a failure shows both.
  await showDay(page, "어제");
  await showDay(page, "오늘");
  await expect(summary(page)).toContainText("집중 05:00:00");
  await settle(page);
  const afterYesterday = reads(world, WEEK_READ);
  await mainMenu(page, /^검색/).click();
  await expect(summary(page)).toHaveCount(0);
  await settle(page);
  await mainMenu(page, /^오늘/).click();
  await expect(summary(page)).toContainText("집중 05:00:00");
  await settle(page);
  expect([afterYesterday, reads(world, WEEK_READ)]).toStrictEqual([2, 2]);
  await expect(summary(page)).toContainText("완료 9개");
});

test("signing out forgets the week, so signing back in reads it with the activity view", async ({ page, world }) => {
  await openView(page, "/today");
  await expect(summary(page)).toContainText("집중 04:15:00");
  expect(reads(world, WEEK_READ)).toBe(1);
  expect(reads(world, WEEK_ACTIVITY_READ)).toBe(1);

  // What the account holds when it comes back, and its week's next read held
  // so the card can be seen before that read lands.
  Object.assign(world.weeklyReport, {
    total_seconds: 18_000,
    completed_tasks: 9,
  });
  const { held, release } = gate();
  let weekReads = 0;
  await page.route("**/reports/weekly**", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    weekReads += 1;
    await held;
    return route.fallback();
  });

  await signOutAndBackIn(page);
  await expect.poll(() => weekReads).toBe(1);
  await expect(page.locator(".quiet-task-row").first()).toBeVisible();
  // Nothing of the earlier session is shown while the week is read again.
  await expect(summary(page)).toHaveCount(0);

  release();
  await expect(summary(page)).toContainText("집중 05:00:00");
  await expect(summary(page)).toContainText("완료 9개");
  // The first read after signing in is the bundle the activity view shares.
  expect(reads(world, WEEK_READ)).toBe(2);
  expect(reads(world, WEEK_ACTIVITY_READ)).toBe(2);
  await expect(errorArea(page)).toHaveCount(0);
});

test("the card keeps its value while the week is being read again", async ({ page, world }) => {
  const { held, release } = gate();
  let started = 0;
  await page.route("**/reports/weekly**", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    started += 1;
    // Hold the refresh, not the first read.
    if (started > 1) await held;
    return route.fallback();
  });

  await openView(page, "/today");
  await expect(summary(page)).toContainText("집중 04:15:00");
  Object.assign(world.weeklyReport, {
    total_seconds: 18_000,
    completed_tasks: 9,
  });

  await completeControl(page, BURST_TITLES[0]).click();
  await expect(completedBox(page, BURST_TITLES[0])).toBeChecked();
  await page.clock.runFor(2_000);
  await expect.poll(() => started).toBe(2);
  await expect(summary(page)).toBeVisible();
  await expect(summary(page)).toContainText("집중 04:15:00");

  release();
  await expect(summary(page)).toContainText("집중 05:00:00");
  await expect(errorArea(page)).toHaveCount(0);
});

test("a failed refresh leaves the last summary in place and says nothing", async ({ page, world }) => {
  await openView(page, "/today");
  await expect(summary(page)).toContainText("집중 04:15:00");
  failRequests(world, "GET", "/reports/weekly", 500);

  await completeControl(page, BURST_TITLES[0]).click();
  await expect(completedBox(page, BURST_TITLES[0])).toBeChecked();
  await settle(page);

  await expect.poll(() => reads(world, WEEK_READ)).toBe(2);
  await expect(summary(page)).toContainText("집중 04:15:00");
  await expect(summary(page)).toContainText("완료 6개");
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
