import { TASKS, task, taskId } from "./support/backend.mjs";
import {
  expect,
  focusStartButton,
  isPhone,
  openView,
  test,
} from "./support/fixtures.mjs";

// Criteria 15 to 17 of #37 (phase 2): a plan without time left gets ten more
// minutes from the focus screen, and only from there.

const USED_UP =
  "계획한 시간을 모두 사용했습니다. 시간을 늘린 뒤 다시 시작해 주세요.";
const CONFLICT =
  "다른 변경과 충돌했습니다. 최신 상태를 확인한 뒤 다시 시도해 주세요.";

function extendButton(page) {
  return page.getByRole("button", { name: "+10분", exact: true });
}

function taskPatches(world, entry) {
  return world.writes.filter((write) =>
    write.method === "PATCH" && write.path === `/tasks/${entry.id}`
  );
}

async function openOnFocus(page, entry) {
  await openView(page, "/focus");
  await page.locator("#focus-task-select").selectOption(entry.id);
  await expect(page.locator("#focus-task-title")).toHaveText(entry.title);
}

test("ten more minutes restart a used-up date-only plan and focus the start control", async ({ page, world }, testInfo) => {
  await openOnFocus(page, TASKS.budgetUsed);
  const reason = page.locator("#focus-start-blocked");
  const extend = extendButton(page);
  await expect(reason).toHaveText(USED_UP);
  await expect(extend).toBeVisible();
  await expect(focusStartButton(page)).toBeDisabled();
  // The start control keeps the reason as its description next to the new
  // button.
  await expect(focusStartButton(page)).toHaveAccessibleDescription(USED_UP);
  if (!isPhone(testInfo)) {
    await expect(focusStartButton(page)).toHaveAttribute(
      "aria-describedby",
      "focus-start-blocked",
    );
  }
  const [text, button] = await Promise.all([
    reason.boundingBox(),
    extend.boundingBox(),
  ]);
  expect(button.y).toBeGreaterThanOrEqual(text.y + text.height);

  await extend.click();
  await expect.poll(() => taskPatches(world, TASKS.budgetUsed).length).toBe(1);
  // 30 planned minutes are used up, so the plan becomes 30 + 10.
  expect(taskPatches(world, TASKS.budgetUsed)[0].body).toStrictEqual({
    estimate_minutes: 40,
    base_version: TASKS.budgetUsed.version,
  });
  await expect(page.locator(".focus-time")).toHaveText("00:10:00");
  await expect(reason).toHaveCount(0);
  await expect(extend).toHaveCount(0);
  await expect(focusStartButton(page)).toBeEnabled();
  await expect(focusStartButton(page)).toBeFocused();
  await expect(page.locator(".global-error")).toHaveCount(0);
  expect(taskPatches(world, TASKS.budgetUsed)).toHaveLength(1);
});

test("a plan without any estimate gets ten minutes", async ({ page, world }) => {
  await openOnFocus(page, TASKS.noBudget);
  await expect(page.locator("#focus-start-blocked")).toHaveText(
    "예상 시간을 정한 뒤 시작해 주세요.",
  );

  await extendButton(page).click();
  await expect.poll(() => taskPatches(world, TASKS.noBudget).length).toBe(1);
  expect(taskPatches(world, TASKS.noBudget)[0].body).toStrictEqual({
    estimate_minutes: 10,
    base_version: TASKS.noBudget.version,
  });
  await expect(page.locator(".focus-time")).toHaveText("00:10:00");
  await expect(focusStartButton(page)).toBeFocused();
});

test("a conflicting save shows the conflict and the next press extends the latest plan", async ({ page, world }) => {
  await openOnFocus(page, TASKS.budgetUsed);
  // Another device saves the task after this page has read it.
  const index = world.tasks.findIndex((entry) => entry.id === TASKS.budgetUsed.id);
  world.tasks[index] = {
    ...world.tasks[index],
    notes: "다른 기기에서 고친 메모",
    version: TASKS.budgetUsed.version + 1,
  };

  const taskReads = () =>
    world.requests.filter((line) =>
      line === `GET /tasks/${TASKS.budgetUsed.id}`
    ).length;
  const readsBefore = taskReads();

  await extendButton(page).click();
  await expect(page.locator(".global-error")).toContainText(CONFLICT);
  // The conflict is followed by a read of the task's latest state.
  await expect.poll(taskReads).toBe(readsBefore + 1);
  await expect(page.locator(".focus-time")).toHaveText("00:00:00");

  await extendButton(page).click();
  await expect.poll(() => taskPatches(world, TASKS.budgetUsed).length).toBe(2);
  expect(taskPatches(world, TASKS.budgetUsed).map((write) => write.body))
    .toStrictEqual([
      { estimate_minutes: 40, base_version: TASKS.budgetUsed.version },
      { estimate_minutes: 40, base_version: TASKS.budgetUsed.version + 1 },
    ]);
  await expect(page.locator(".focus-time")).toHaveText("00:10:00");
  await expect(page.locator(".global-error")).toHaveCount(0);
  await expect(focusStartButton(page)).toBeFocused();
});

test("an incomplete clock window is not offered an extension", async ({ page, world }) => {
  const halfWindow = task({
    id: taskId(20),
    title: "발표 자료 검토",
    start_time: "15:00",
    end_time: null,
  });
  world.tasks.push(halfWindow);
  await openOnFocus(page, halfWindow);
  await expect(page.locator("#focus-start-blocked")).toHaveText(
    "시작 시각과 종료 시각을 확인한 뒤 시작해 주세요.",
  );
  await expect(extendButton(page)).toHaveCount(0);
  expect(world.writes.filter((write) => write.method === "PATCH")).toEqual([]);
});

test("a session in progress is not offered an extension", async ({ page, world }) => {
  await openOnFocus(page, TASKS.dateOnly);
  await focusStartButton(page).click();
  // Once the session runs, its controls replace the start button and the
  // screen has no blocked start to resolve.
  await expect(
    page.getByRole("button", { name: "종료", exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator("#focus-start-blocked")).toHaveCount(0);
  await expect(extendButton(page)).toHaveCount(0);
  expect(world.writes.filter((write) => write.method === "PATCH")).toEqual([]);
});

test("the day list and the dock never offer an extension", async ({ page, world }, testInfo) => {
  await openView(page, "/today");
  await expect(
    page.locator(".quiet-task-row", { hasText: TASKS.budgetUsed.title }),
  ).toBeVisible();
  await expect(extendButton(page)).toHaveCount(0);

  await page.getByRole("button", {
    name: `${TASKS.budgetUsed.title} 집중 시작`,
    exact: true,
  }).click();
  if (isPhone(testInfo)) {
    // A blocked phone row opens the focus screen: the button is there, not in
    // the dock below it.
    await expect(page.locator("#focus-start-blocked")).toHaveText(USED_UP);
    await expect(extendButton(page)).toBeVisible();
    await expect(
      page.locator(".timer-dock").getByRole("button", { name: "+10분" }),
    ).toHaveCount(0);
  } else {
    // A wide row reports the reason in the error area and stays on the list.
    await expect(page.locator(".global-error")).toContainText(USED_UP);
    await expect(extendButton(page)).toHaveCount(0);
  }
  expect(world.writes.filter((write) => write.method === "PATCH")).toEqual([]);
});
