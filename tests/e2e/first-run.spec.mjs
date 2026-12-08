import {
  EMPTY_ACCOUNT,
  TODAY,
  shiftDate,
  task,
  taskId,
} from "./support/backend.mjs";
import { expect, isPhone, openView, test } from "./support/fixtures.mjs";

// Criteria 5 to 7 of #37 (phase 2): today's empty list in an account with
// nothing in it shows three getting-started steps, stores nothing and asks the
// server for nothing more. The timer branch of the rule is covered in
// tests/first-run.test.mjs: a timer always comes with its task, so the suite
// cannot hold one in an account that knows no task. Item 1 of #51: nothing
// floats over the steps, on a wide screen or a phone.

function guide(page) {
  return page.getByRole("region", { name: "이렇게 시작해 보세요" });
}

/**
 * What a press at the element's centre would reach: "inside" for the element
 * itself, otherwise the covering element (with the section around it), so a
 * failure names what is in the way.
 */
function elementAtCentre(locator) {
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    if (hit && element.contains(hit)) return "inside";
    if (!hit) return "nothing";
    const name = (node) =>
      [node.tagName.toLowerCase(), ...node.classList].join(".");
    const section = hit.closest("section");
    return section && section !== hit
      ? `${name(section)} > ${name(hit)}`
      : name(hit);
  });
}

function centreInViewport(locator) {
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const y = box.top + box.height / 2;
    return y >= 0 && y < window.innerHeight;
  });
}

/** Scrolls without the page's smooth scrolling, so boxes are final. */
function scrollPage(page, target) {
  return page.evaluate((top) => window.scrollTo({
    top,
    behavior: "instant",
  }), target);
}

function noTasks(page) {
  return page.getByRole("heading", { name: "할 일이 없습니다", exact: true });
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

function storageKeys(page) {
  return page.evaluate(() => ({
    local: Object.keys(localStorage).sort(),
    session: Object.keys(sessionStorage).sort(),
  }));
}

test.describe("an account with nothing in it", () => {
  test.use({ worldOptions: EMPTY_ACCOUNT });

  test("today's empty list shows the steps and their actions", async ({ page }) => {
    await openView(page, "/today");

    await expect(guide(page)).toBeVisible();
    await expect(noTasks(page)).toHaveCount(0);
    const steps = guide(page).getByRole("listitem");
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(0)).toContainText("할 일 적기");
    await expect(steps.nth(1)).toContainText("집중 시작");
    await expect(steps.nth(2)).toContainText("기록 보기");
    // Nothing to dismiss: the guide leaves by itself.
    await expect(guide(page).getByRole("button")).toHaveCount(2);

    // Yesterday's and tomorrow's lists keep the existing empty state.
    await showDay(page, "어제");
    await expect(guide(page)).toHaveCount(0);
    await expect(noTasks(page)).toBeVisible();
    await showDay(page, "오늘");
    await showDay(page, "내일");
    await expect(guide(page)).toHaveCount(0);
    await expect(noTasks(page)).toBeVisible();
    await showDay(page, "오늘");
    await expect(guide(page)).toBeVisible();

    // "Add task" opens the existing composer, ready for a title.
    await guide(page).getByRole("button", { name: "할 일 추가", exact: true })
      .click();
    const composer = page.getByRole("dialog", { name: /^새 할 일/ });
    await expect(composer).toBeVisible();
    await expect(page.locator("#new-task-title")).toBeFocused();
    await composer.getByRole("button", { name: "할 일 추가 창 닫기" }).click();
    await expect(composer).toBeHidden();
    await expect(guide(page)).toBeVisible();

    // "View activity" goes to the activity view.
    await guide(page).getByRole("button", { name: "기록 보기", exact: true })
      .click();
    await expect(page).toHaveURL(/\/calendar$/);
    await expect(page.locator("#activity-title")).toBeVisible();
    await expect(guide(page)).toHaveCount(0);
  });

  test("on a wide screen the idle timer dock leaves the steps uncovered", async ({ page }, testInfo) => {
    test.skip(isPhone(testInfo), "a phone shows the dock only with a timer");
    const dock = page.locator(".timer-dock");
    const steps = guide(page).getByRole("listitem");
    const add = guide(page).getByRole("button", {
      name: "할 일 추가",
      exact: true,
    });
    const activity = guide(page).getByRole("button", {
      name: "기록 보기",
      exact: true,
    });
    await openView(page, "/today");
    await expect(steps).toHaveCount(3);

    // The legal notice band can push the steps down to where the idle dock
    // floats, so every step in view at the top of the page is pressed at
    // its centre.
    for (const size of [
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(size);
      await scrollPage(page, 0);
      await expect(guide(page)).toBeVisible();
      const label = `${size.width}x${size.height}`;
      let stepsInView = 0;
      for (const step of await steps.all()) {
        if (!await centreInViewport(step)) continue;
        stepsInView += 1;
        expect(await elementAtCentre(step), `${label} step ${stepsInView}`)
          .toBe("inside");
      }
      expect(stepsInView, label).toBeGreaterThanOrEqual(2);
      expect(await elementAtCentre(add), `${label} add`).toBe("inside");
      if (await centreInViewport(activity)) {
        expect(await elementAtCentre(activity), `${label} activity`)
          .toBe("inside");
      }
      await expect(dock).toBeHidden();
    }

    // Below the fold on the smaller screen, the last step scrolls into
    // view whole and uncovered.
    await steps.nth(2).evaluate((element) => element.scrollIntoView({
      block: "end",
      behavior: "instant",
    }));
    await expect(steps.nth(2)).toBeInViewport({ ratio: 1 });
    expect(await elementAtCentre(steps.nth(2))).toBe("inside");
    expect(await elementAtCentre(activity)).toBe("inside");
  });

  test("every step can be scrolled whole above the bottom bar on a phone", async ({ page }, testInfo) => {
    test.skip(!isPhone(testInfo), "the bottom bar is the phone layout");
    // The phone keeps the dock away until a timer runs, so only the bottom
    // bar can sit over the steps; each one scrolls clear of it.
    await openView(page, "/today");
    const steps = guide(page).getByRole("listitem");
    await expect(steps).toHaveCount(3);
    const bar = page.locator(".app-sidebar");
    await expect(bar).toBeVisible();

    for (const [index, step] of (await steps.all()).entries()) {
      await step.evaluate((element) => element.scrollIntoView({
        block: "center",
        behavior: "instant",
      }));
      const [box, barBox] = await Promise.all([
        step.boundingBox(),
        bar.boundingBox(),
      ]);
      expect(box.y, `step ${index + 1} top`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `step ${index + 1} bottom`)
        .toBeLessThanOrEqual(barBox.y);
      expect(await elementAtCentre(step), `step ${index + 1}`).toBe("inside");
    }
  });

  test("adding one task replaces the steps with the list", async ({ page, world }, testInfo) => {
    // A wide screen sets the idle dock aside only while the steps show; a
    // phone has no dock without a timer either way.
    const dock = page.locator(".timer-dock");
    const wide = !isPhone(testInfo);
    await openView(page, "/today");
    await expect(guide(page)).toBeVisible();
    await expect(dock).toBeHidden();

    await guide(page).getByRole("button", { name: "할 일 추가", exact: true })
      .click();
    const composer = page.getByRole("dialog", { name: /^새 할 일/ });
    await page.locator("#new-task-title").fill("첫 번째 할 일");
    await composer.getByRole("button", { name: "할 일 추가", exact: true })
      .click();

    await expect(composer).toBeHidden();
    await expect(guide(page)).toHaveCount(0);
    await expect(noTasks(page)).toHaveCount(0);
    const row = page.locator(".quiet-task-row", { hasText: "첫 번째 할 일" });
    await expect(row).toBeVisible();
    expect(world.writes.map((write) => `${write.method} ${write.path}`))
      .toStrictEqual(["POST /tasks"]);
    expect(world.tasks.map((entry) => entry.scheduled_date))
      .toStrictEqual([TODAY]);
    // The pressed button went away with the guide; focus moves to the new
    // row instead of falling back to the page.
    await expect(row.locator(".task-row-main")).toBeFocused();
    if (wide) await expect(dock).toBeVisible();
    else await expect(dock).toBeHidden();
  });

  test("showing the steps changes no storage and sends no request", async ({ page, world }) => {
    // Start elsewhere so the steps appear for the first time below.
    await openView(page, "/settings");
    await settle(page);
    const keysBefore = await storageKeys(page);
    const requestsBefore = [...world.requests];

    await page.getByRole("navigation", { name: "주요 메뉴" })
      .getByRole("button", { name: /^오늘/ })
      .click();
    await expect(guide(page)).toBeVisible();
    await settle(page);

    expect(await storageKeys(page)).toStrictEqual(keysBefore);
    expect(world.requests).toStrictEqual(requestsBefore);
    expect(world.writes).toStrictEqual([]);
    expect(world.unhandled).toStrictEqual([]);
  });
});

test.describe("an account with a task tomorrow only", () => {
  test.use({
    worldOptions: {
      projects: [],
      tasks: [task({
        id: taskId(41),
        title: "내일 장보기",
        scheduled_date: shiftDate(TODAY, 1),
      })],
    },
  });

  test("today keeps the existing empty state", async ({ page }) => {
    await openView(page, "/today");
    await expect(noTasks(page)).toBeVisible();
    await expect(guide(page)).toHaveCount(0);
  });
});

test.describe("an account with a project only", () => {
  test.use({
    worldOptions: {
      projects: [{
        id: "33333333-3333-4333-8333-333333333334",
        name: "집안일",
        color: null,
      }],
      tasks: [],
    },
  });

  test("today keeps the existing empty state", async ({ page }) => {
    await openView(page, "/today");
    await expect(noTasks(page)).toBeVisible();
    await expect(guide(page)).toHaveCount(0);
  });
});
