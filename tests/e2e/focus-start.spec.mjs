import { TASKS } from "./support/backend.mjs";
import {
  expect,
  focusStartButton,
  isPhone,
  openView,
  test,
} from "./support/fixtures.mjs";

// Criteria 6 and 7 of #37: a task with a date but no clock window starts
// focus on its estimate, and a blocked start says why. On a wide screen the
// focus screen's start button is disabled with the reason under it, and the
// list's focus action answers with the same sentence instead of starting.
// Item 3 of #51: a phone row's focus action starts in one tap too; only a
// blocked start opens the focus screen, where the reason is printed and
// describes the dock's disabled start button.

const USED_UP =
  "계획한 시간을 모두 사용했습니다. 시간을 늘린 뒤 다시 시작해 주세요.";

function timerStarts(world) {
  return world.writes.filter((write) =>
    write.method === "POST" && write.path === "/timers/start"
  );
}

/** The start control of one list row, named after the task it starts. */
function rowStartButton(page, task) {
  return page.getByRole("button", {
    name: `${task.title} 집중 시작`,
    exact: true,
  });
}

test("a date-only task starts focus from its row without an error", async ({ page, world }, testInfo) => {
  await openView(page, "/today");
  const start = rowStartButton(page, TASKS.dateOnly);
  if (isPhone(testInfo)) await start.tap();
  else await start.click();

  await expect.poll(() => timerStarts(world).length).toBe(1);
  expect(timerStarts(world)[0].body.task_id).toBe(TASKS.dateOnly.id);
  // The stop control appears once the session runs.
  await expect(
    page.getByRole("button", { name: "종료", exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator(".global-error")).toHaveCount(0);
  expect(timerStarts(world)).toHaveLength(1);
});

test("one tap on a phone row starts focus and keeps the button's name and size", async ({ page, world }, testInfo) => {
  test.skip(!isPhone(testInfo), "the row's one-tap start is the phone layout");
  await openView(page, "/today");
  // Found by its full name, so the name stays "<title> 집중 시작".
  const start = rowStartButton(page, TASKS.dateOnly);
  await expect(start).toBeEnabled();
  const box = await start.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);

  await start.tap();
  await expect(page).toHaveURL(/\/focus$/);
  await expect.poll(() => timerStarts(world).length).toBe(1);
  await expect(
    page.getByRole("button", { name: "종료", exact: true }).first(),
  ).toBeVisible();
  expect(timerStarts(world).map((write) => write.body.task_id))
    .toStrictEqual([TASKS.dateOnly.id]);
  await expect(page.locator(".global-error")).toHaveCount(0);
});

test("the focus screen offers a date-only task its estimated time", async ({ page, world }) => {
  await openView(page, "/focus");
  await page.locator("#focus-task-select").selectOption(TASKS.dateOnly.id);
  await expect(page.locator("#focus-task-title")).toHaveText(
    TASKS.dateOnly.title,
  );
  await expect(page.locator(".focus-time")).toHaveText("00:30:00");
  await expect(page.locator("#focus-start-blocked")).toHaveCount(0);

  const start = focusStartButton(page);
  await expect(start).toBeEnabled();
  await start.click();
  await expect.poll(() => timerStarts(world).length).toBe(1);
  expect(timerStarts(world)[0].body.task_id).toBe(TASKS.dateOnly.id);
});

test("a used-up budget disables the start button and says why", async ({ page, world }, testInfo) => {
  await openView(page, "/focus");
  await page.locator("#focus-task-select").selectOption(TASKS.budgetUsed.id);

  const start = focusStartButton(page);
  const reason = page.locator("#focus-start-blocked");
  await expect(start).toBeDisabled();
  await expect(reason).toBeVisible();
  await expect(reason).toHaveText(USED_UP);
  await expect(start).toHaveAccessibleDescription(USED_UP);
  if (!isPhone(testInfo)) {
    // On a wide screen the sentence sits under the focus screen's button.
    await expect(start).toHaveAttribute("aria-describedby", "focus-start-blocked");
    const [button, text] = await Promise.all([
      start.boundingBox(),
      reason.boundingBox(),
    ]);
    expect(text.y).toBeGreaterThanOrEqual(button.y + button.height);
  }
  expect(timerStarts(world)).toHaveLength(0);
});

test("starting a used-up task from the list gives the same reason", async ({ page, world }, testInfo) => {
  await openView(page, "/today");
  await rowStartButton(page, TASKS.budgetUsed).click();
  if (isPhone(testInfo)) {
    // A blocked phone row opens the task's focus screen instead of starting;
    // the reason is printed there and describes the dock's disabled button.
    await expect(page.locator("#focus-task-title")).toHaveText(
      TASKS.budgetUsed.title,
    );
    await expect(page.locator("#focus-start-blocked")).toHaveText(USED_UP);
    const dockStart = page
      .getByRole("region", { name: "집중 타이머" })
      .getByRole("button", { name: /집중 시작$/ });
    await expect(dockStart).toBeDisabled();
    await expect(dockStart).toHaveAccessibleDescription(USED_UP);
  } else {
    await expect(page.locator(".global-error")).toContainText(USED_UP);
  }
  expect(timerStarts(world)).toHaveLength(0);
});
