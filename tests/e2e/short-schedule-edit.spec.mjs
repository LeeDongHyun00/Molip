import { TODAY, task, taskId } from "./support/backend.mjs";
import { expect, isPhone, openView, test } from "./support/fixtures.mjs";

// Mismatch 1 of #66: the server stores a time range of 1 to 1439 minutes,
// while the web asks for at least 5 minutes only when a person enters a new
// time. A shorter plan stored through the API, the GPT or the MCP must stay
// editable in the quick edit: changing only its title saves, the PATCH
// carries only the title, and focus still starts on it.

const SHORT_RANGE = task({
  id: taskId(61),
  title: "3분 스트레칭",
  scheduled_date: TODAY,
  start_time: "09:00",
  end_time: "09:03",
  duration_minutes: 3,
  estimate_minutes: 3,
});
const SHORT_DURATION = task({
  id: taskId(62),
  title: "3분 호흡 정리",
  scheduled_date: TODAY,
  schedule_input_mode: "duration",
  start_time: "11:00",
  end_time: "11:03",
  duration_minutes: 3,
  estimate_minutes: 3,
});
const TIME_FIELDS = [
  "start_time",
  "end_time",
  "end_day_offset",
  "schedule_input_mode",
  "duration_minutes",
  "estimate_minutes",
];

// Each test seeds the one task it edits, so it is the day's only task.
test.use({ worldOptions: { tasks: [] } });

function seed(world, ...entries) {
  world.tasks.push(...entries.map((entry) => ({ ...entry })));
}

function stored(world, entry) {
  return world.tasks.find((candidate) => candidate.id === entry.id);
}

function timeOf(entry) {
  return Object.fromEntries(TIME_FIELDS.map((key) => [key, entry[key]]));
}

function writesTo(world, method, path) {
  return world.writes.filter((write) =>
    write.method === method && write.path === path
  );
}

function row(page, entry) {
  return page.locator(`.quiet-task-row[data-task-id="${entry.id}"]`);
}

/**
 * Opens the day's only task in the quick edit. A wide screen selects the
 * first open task on load, which opens it in the side panel; a phone opens
 * the sheet from the row's swipe action, which the arrow key reveals without
 * a drag.
 */
async function openQuickEdit(page, entry, testInfo) {
  const main = row(page, entry).locator(".task-row-main");
  if (isPhone(testInfo)) {
    await main.focus();
    await main.press("ArrowLeft");
    await page.getByRole("button", { name: `${entry.title} 편집`, exact: true })
      .click();
  } else {
    await expect(main).toHaveAttribute("aria-pressed", "true");
  }
  const title = page.locator(`#quick-${entry.id}-title`);
  await expect(title).toHaveValue(entry.title);
  return title;
}

for (const entry of [SHORT_RANGE, SHORT_DURATION]) {
  test(`a stored 3-minute plan (${entry.schedule_input_mode}) saves a title-only edit`, async ({ page, world }, testInfo) => {
    seed(world, entry);
    await openView(page, "/today");
    const title = await openQuickEdit(page, entry, testInfo);
    const form = page.locator(".quick-edit-form");
    // The stored length is valid data, so the editor does not ask to fix it
    // and summarizes the range as usual. Soft, so a failure also shows
    // whether the save below goes through.
    await expect.soft(form.getByText(/소요 시간은/)).toHaveCount(0);
    await expect.soft(
      page.locator(`#quick-${entry.id}-schedule-timing-summary`),
    ).toHaveText(`${entry.start_time}–${entry.end_time} · 3분`);

    const renamed = `${entry.title} 다시 보기`;
    await title.fill(renamed);
    const save = form.getByRole("button", { name: "변경 저장", exact: true });
    await expect(save).toBeEnabled();
    await save.click();

    await expect(form.getByRole("button", { name: "저장됨", exact: true }))
      .toBeVisible();
    const path = `/tasks/${entry.id}`;
    expect(writesTo(world, "PATCH", path).map((write) => write.body))
      .toStrictEqual([{ title: renamed, base_version: entry.version }]);
    expect(world.writes).toHaveLength(1);
    expect(stored(world, entry).title).toBe(renamed);
    expect(timeOf(stored(world, entry))).toStrictEqual(timeOf(entry));
    await expect(title).toHaveValue(renamed);
    await expect(row(page, entry).locator(".task-title-line strong"))
      .toHaveText(renamed);
    await expect(page.locator(".global-error")).toHaveCount(0);
  });
}

test("a stored 3-minute range moved to 4 minutes is new input and keeps the 5-minute rule", async ({ page, world }, testInfo) => {
  seed(world, SHORT_RANGE);
  await openView(page, "/today");
  await openQuickEdit(page, SHORT_RANGE, testInfo);
  const form = page.locator(".quick-edit-form");

  await page.locator(`#quick-${SHORT_RANGE.id}-end-time`).fill("09:04");

  await expect(
    form.getByText("소요 시간은 5분 이상 1439분 이하여야 합니다.").first(),
  ).toBeVisible();
  await expect(form.getByRole("button", { name: "변경 저장", exact: true }))
    .toBeDisabled();
  expect(world.writes).toHaveLength(0);
});

// A task the create form makes has no stored time, so every time in it is new
// input and keeps the 5-minute rule: the form passes persisted: null to the
// schedule check, which otherwise applies the storage minimum of 1 minute.
const NEW_INPUT_ERROR = "소요 시간은 5분 이상 1439분 이하여야 합니다.";
const NEW_SHORT_PLANS = [
  {
    mode: "end_time",
    async enter(page) {
      await page.locator("#new-task-schedule-start").fill("09:00");
      await page.locator("#new-task-schedule-end").fill("09:03");
    },
    async lengthen(page) {
      await page.locator("#new-task-schedule-end").fill("09:05");
    },
    sent: { start_time: "09:00", end_time: "09:05" },
  },
  {
    mode: "duration",
    async enter(page, dialog) {
      await dialog.locator("label.schedule-options-radio", { hasText: "소요 시간" })
        .click();
      await expect(dialog.getByRole("radio", { name: "소요 시간" })).toBeChecked();
      await dialog.locator('input[id$="-duration-hours"]').fill("0");
      await dialog.locator('input[id$="-duration-minutes"]').fill("3");
    },
    async lengthen(page, dialog) {
      await dialog.locator('input[id$="-duration-minutes"]').fill("5");
    },
    sent: { schedule_input_mode: "duration", duration_minutes: 5 },
  },
];

for (const plan of NEW_SHORT_PLANS) {
  test(`the create form refuses a new 3-minute plan (${plan.mode}) until it lasts 5 minutes`, async ({ page, world }) => {
    await openView(page, "/today");
    await page.locator(".add-task-button").first().click();
    const dialog = page.getByRole("dialog", { name: /^새 할 일/ });
    await expect(dialog).toBeVisible();
    const title = page.locator("#new-task-title");
    await title.fill("짧은 새 일정");
    const add = dialog.getByRole("button", { name: "할 일 추가", exact: true });

    await plan.enter(page, dialog);
    await expect(dialog.getByText(NEW_INPUT_ERROR).first()).toBeVisible();
    await expect(add).toBeDisabled();
    // Enter in the title is the keyboard's way to submit the form.
    await title.press("Enter");

    await plan.lengthen(page, dialog);
    await expect(dialog.getByText(NEW_INPUT_ERROR)).toHaveCount(0);
    await expect(add).toBeEnabled();
    await add.click();
    // The 5-minute plan is the only create: the Enter above sent nothing.
    await expect.poll(() => writesTo(world, "POST", "/tasks").length).toBe(1);
    expect(writesTo(world, "POST", "/tasks")[0].body)
      .toMatchObject({ title: "짧은 새 일정", ...plan.sent });
  });
}

test("focus starts on a stored 3-minute plan the quick edit has opened", async ({ page, world }, testInfo) => {
  seed(world, SHORT_RANGE);
  await openView(page, "/today");
  await openQuickEdit(page, SHORT_RANGE, testInfo);
  if (isPhone(testInfo)) {
    // The phone sheet covers the list; its draft stays after it closes.
    await page.getByRole("dialog", { name: "빠른 편집" })
      .getByRole("button", { name: "빠른 편집 닫기", exact: true })
      .click();
    await expect(page.locator(`#quick-${SHORT_RANGE.id}-title`))
      .toHaveCount(0);
  }

  const startName = { name: `${SHORT_RANGE.title} 집중 시작`, exact: true };
  if (!isPhone(testInfo)) {
    // The dock offers the selected task, whose draft the quick edit holds.
    await expect(
      page.getByRole("region", { name: "집중 타이머" }).getByRole("button", startName),
    ).toBeEnabled();
  }
  const start = page.getByRole("region", { name: "오늘 계획" })
    .getByRole("button", startName);
  if (isPhone(testInfo)) await start.tap();
  else await start.click();

  await expect.poll(() => writesTo(world, "POST", "/timers/start").length)
    .toBe(1);
  expect(writesTo(world, "POST", "/timers/start")[0].body.task_id)
    .toBe(SHORT_RANGE.id);
  await expect(page.locator(".global-error")).toHaveCount(0);
});

// #71: a save refused with a 409 reads the task back, rebases the quick
// edit's draft on the other device's copy and sends it again in the same
// save. The gate checks the rebased draft against that copy: a range the
// merge cut below 5 minutes is new input, so nothing more is sent and the
// editor asks for a longer range, while a stored short range the edit left
// alone is sent again.
const MEETING = task({
  id: taskId(63),
  title: "회의 자료 검토",
  scheduled_date: TODAY,
  start_time: "09:00",
  end_time: "10:00",
  duration_minutes: 60,
  estimate_minutes: 60,
});
const CONFLICT_MESSAGE =
  "다른 변경과 충돌했습니다. 최신 상태를 확인한 뒤 다시 시도해 주세요.";

function taskReads(world, entry) {
  return world.requests.filter((line) => line === `GET /tasks/${entry.id}`);
}

test("a range merged with another device's start after a 409 is not sent again and keeps the 5-minute rule", async ({ page, world }, testInfo) => {
  seed(world, MEETING);
  await openView(page, "/today");
  await openQuickEdit(page, MEETING, testInfo);
  const form = page.locator(".quick-edit-form");
  const start = page.locator(`#quick-${MEETING.id}-start-time`);
  const end = page.locator(`#quick-${MEETING.id}-end-time`);
  const save = form.getByRole("button", { name: "변경 저장", exact: true });

  await end.fill("09:32");
  // Another device moves the start after this page read the task; the
  // server keeps the end and stores the new length, so the lengths agree
  // and the end is the only field left to merge.
  Object.assign(stored(world, MEETING), {
    start_time: "09:28",
    duration_minutes: 32,
    estimate_minutes: 32,
    version: 2,
  });
  await save.click();

  // The refused save read the task back and merged it into 09:28–09:32.
  await expect.poll(() => taskReads(world, MEETING).length).toBe(1);
  await expect(start).toHaveValue("09:28");
  await expect(end).toHaveValue("09:32");
  await expect(form.getByText(NEW_INPUT_ERROR).first()).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(page.locator(".global-error")).toHaveText(CONFLICT_MESSAGE);
  const path = `/tasks/${MEETING.id}`;
  const refused = {
    end_time: "09:32",
    duration_minutes: 32,
    estimate_minutes: 32,
    base_version: 1,
  };
  expect(writesTo(world, "PATCH", path).map((write) => write.body))
    .toStrictEqual([refused]);
  expect(world.writes).toHaveLength(1);
  expect(timeOf(stored(world, MEETING))).toStrictEqual({
    start_time: "09:28",
    end_time: "10:00",
    end_day_offset: 0,
    schedule_input_mode: "end_time",
    duration_minutes: 32,
    estimate_minutes: 32,
  });
  expect(stored(world, MEETING).version).toBe(2);

  // Twelve minutes from the merged start is long enough and saves on the
  // version the 409 read back.
  await end.fill("09:40");
  await expect(form.getByText(NEW_INPUT_ERROR)).toHaveCount(0);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(form.getByRole("button", { name: "저장됨", exact: true }))
    .toBeVisible();
  expect(world.writes).toHaveLength(2);
  // A PATCH with a length stores duration mode, so the mode is left out.
  expect(stored(world, MEETING)).toMatchObject({
    start_time: "09:28",
    end_time: "09:40",
    duration_minutes: 12,
    estimate_minutes: 12,
    version: 3,
  });
  await expect(page.locator(".global-error")).toHaveCount(0);
  expect(writesTo(world, "PATCH", path).map((write) => write.body))
    .toStrictEqual([
      refused,
      {
        end_time: "09:40",
        duration_minutes: 12,
        estimate_minutes: 12,
        base_version: 2,
      },
    ]);
});

test("a title-only edit of a stored 3-minute plan is sent again after another device's 409", async ({ page, world }, testInfo) => {
  seed(world, SHORT_RANGE);
  await openView(page, "/today");
  const title = await openQuickEdit(page, SHORT_RANGE, testInfo);
  const form = page.locator(".quick-edit-form");
  const renamed = "3분 스트레칭 다시 보기";
  await title.fill(renamed);

  // Another device leaves a note, a field this edit does not touch.
  const notes = "다른 기기에서 남긴 메모";
  Object.assign(stored(world, SHORT_RANGE), { notes, version: 2 });
  await form.getByRole("button", { name: "변경 저장", exact: true }).click();

  await expect(form.getByRole("button", { name: "저장됨", exact: true }))
    .toBeVisible();
  const path = `/tasks/${SHORT_RANGE.id}`;
  expect(writesTo(world, "PATCH", path).map((write) => write.body))
    .toStrictEqual([
      { title: renamed, base_version: 1 },
      { title: renamed, base_version: 2 },
    ]);
  expect(world.writes).toHaveLength(2);
  expect(taskReads(world, SHORT_RANGE)).toHaveLength(1);
  const saved = stored(world, SHORT_RANGE);
  expect(saved.title).toBe(renamed);
  expect(saved.notes).toBe(notes);
  expect(timeOf(saved)).toStrictEqual(timeOf(SHORT_RANGE));
  expect(saved.version).toBe(3);
  await expect(title).toHaveValue(renamed);
  await expect(page.locator(".global-error")).toHaveCount(0);
});
