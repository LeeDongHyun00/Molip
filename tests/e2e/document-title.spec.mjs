import { TASKS } from "./support/backend.mjs";
import {
  expect,
  focusStartButton,
  isPhone,
  openView,
  test,
} from "./support/fixtures.mjs";

// Criterion 10 of #37: each workspace view names the tab, and a timer's own
// title takes over only while its state lasts.

const COUNTDOWN = /^\d{2}:\d{2}$/;

test("each view names the tab after itself", async ({ page }) => {
  for (const [path, title] of [
    ["/today", "오늘 · 몰입"],
    ["/find", "검색 · 몰입"],
    ["/roadmap", "로드맵 · 몰입"],
    ["/calendar", "기록 · 몰입"],
    ["/focus", "집중 · 몰입"],
    ["/settings", "설정 · 몰입"],
  ]) {
    await openView(page, path);
    await expect(page, path).toHaveTitle(title);
  }
});

test("a language change keeps the view's title", async ({ page }) => {
  await openView(page, "/settings");
  await expect(page).toHaveTitle("설정 · 몰입");
  await page.getByRole("radio", { name: /English/ }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveTitle("Settings · Molip");
});

/** Starts the date-only task from today's list on either layout. */
async function startFocusFromToday(page, testInfo) {
  await openView(page, "/today");
  await expect(page).toHaveTitle("오늘 · 몰입");
  await page.getByRole("button", {
    name: `${TASKS.dateOnly.title} 집중 시작`,
    exact: true,
  }).click();
  // A phone row opens the focus screen; its dock starts the session.
  if (isPhone(testInfo)) await focusStartButton(page).click();
  await expect(page).toHaveTitle(COUNTDOWN);
}

async function stopFocus(page, world) {
  await page.getByRole("button", { name: "종료", exact: true }).first().click();
  await expect.poll(() =>
    world.writes.filter((write) => write.path === "/timers/stop").length
  ).toBe(1);
}

test("a timer stopped outside the focus view shows its end for five seconds", async ({ page, world }, testInfo) => {
  await startFocusFromToday(page, testInfo);
  // Back on the today view, the running countdown still wins.
  await page.goBack();
  await expect(page).toHaveURL(/\/today$/);
  await expect(page).toHaveTitle(COUNTDOWN);

  // The fixture's clock keeps running in real time. Pausing it before the
  // stop counts the five-second end signal in page time only, however slow
  // the runner is; the stop itself is a request, not a page timer.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await stopFocus(page, world);
  await expect(page).toHaveTitle("종료");
  await page.clock.runFor(4_900);
  await expect(page).toHaveTitle("종료");
  await page.clock.runFor(200);
  await expect(page).toHaveTitle("오늘 · 몰입");
});

test("a timer stopped in the focus view keeps its end until the view is left", async ({ page, world }, testInfo) => {
  await startFocusFromToday(page, testInfo);
  await stopFocus(page, world);
  await expect(page).toHaveTitle("종료");
  await page.clock.fastForward(10_000);
  await expect(page).toHaveTitle("종료");

  await page.goBack();
  await expect(page).toHaveURL(/\/today$/);
  await expect(page).toHaveTitle("오늘 · 몰입");
});
