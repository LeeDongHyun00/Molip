import {
  TODAY,
  failRequests,
  shiftDate,
  task,
  taskId,
} from "./support/backend.mjs";
import { expect, isPhone, openView, test } from "./support/fixtures.mjs";

// Criteria 9 to 13 of #37 (phase 2): unfinished tasks move to today with one
// plan-date PATCH each, from yesterday's notice or from a selection.

const YESTERDAY = shiftDate(TODAY, -1);

// Every plan shape a move must keep. The titles share a word so the search
// view can list them together.
const DATE_ONLY = task({
  id: taskId(31),
  title: "미룬 회의록 정리",
  scheduled_date: YESTERDAY,
  estimate_minutes: 45,
  due_at: "2026-12-09T09:00:00.000Z",
});
const TIME_RANGE = task({
  id: taskId(32),
  title: "미룬 발표 연습",
  scheduled_date: YESTERDAY,
  start_time: "14:00",
  end_time: "15:30",
  duration_minutes: 90,
  estimate_minutes: 90,
});
const DURATION = task({
  id: taskId(33),
  title: "미룬 독서 30쪽",
  scheduled_date: YESTERDAY,
  schedule_input_mode: "duration",
  start_time: "16:00",
  end_time: "16:25",
  duration_minutes: 25,
  estimate_minutes: 25,
});
// Due yesterday evening in Asia/Seoul, without a plan date.
const DUE_ONLY = task({
  id: taskId(34),
  title: "미룬 서류 제출",
  scheduled_date: null,
  due_at: "2026-12-06T09:00:00.000Z",
  estimate_minutes: 20,
});
const RECURRING = task({
  id: taskId(35),
  title: "미룬 아침 운동",
  scheduled_date: YESTERDAY,
  repeat_frequency: "daily",
  recurrence_series_id: "77777777-7777-4777-8777-777777777777",
  recurrence_anchor_date: YESTERDAY,
});
// Last night's plan reaches into today, so today's list already shows it.
const OVERNIGHT = task({
  id: taskId(36),
  title: "미룬 야간 백업 점검",
  scheduled_date: YESTERDAY,
  start_time: "23:30",
  end_time: "00:30",
  end_day_offset: 1,
  duration_minutes: 60,
  estimate_minutes: 60,
});
// Yesterday's windows whose clock had already ended on today's date at 10:00,
// and one that is running then (item 2 of #51).
const ENDED_WINDOW = task({
  id: taskId(37),
  title: "미룬 아침 메일 정리",
  scheduled_date: YESTERDAY,
  start_time: "09:00",
  end_time: "09:30",
  duration_minutes: 30,
  estimate_minutes: 30,
});
const ENDED_DURATION = task({
  id: taskId(38),
  title: "미룬 아침 스트레칭",
  scheduled_date: YESTERDAY,
  schedule_input_mode: "duration",
  start_time: "08:00",
  end_time: "08:45",
  duration_minutes: 45,
  estimate_minutes: 45,
});
const ENDED_REMINDER = task({
  id: taskId(39),
  title: "미룬 출근 전 확인",
  scheduled_date: YESTERDAY,
  start_time: "08:00",
  end_time: "08:20",
  duration_minutes: 20,
  estimate_minutes: 20,
  reminder_enabled: true,
  reminder_offset_minutes: 10,
});
const RUNNING_WINDOW = task({
  id: taskId(40),
  title: "미룬 오전 회의 준비",
  scheduled_date: YESTERDAY,
  start_time: "09:30",
  end_time: "10:30",
  duration_minutes: 60,
  estimate_minutes: 60,
});
// Finished yesterday; the default world has it.
const DONE_YESTERDAY_ID = taskId(7);

const PLAN_FIELDS = [
  "start_time",
  "end_time",
  "end_day_offset",
  "schedule_input_mode",
  "duration_minutes",
  "estimate_minutes",
  "due_at",
];

function seed(world, ...entries) {
  world.tasks.push(...entries.map((entry) => ({ ...entry })));
}

function stored(world, entry) {
  return world.tasks.find((candidate) => candidate.id === entry.id);
}

function planOf(entry) {
  return Object.fromEntries(PLAN_FIELDS.map((key) => [key, entry[key]]));
}

/** Every write the page sent, as "METHOD path", in a stable order. */
function writeLines(world) {
  return world.writes.map((write) => `${write.method} ${write.path}`).sort();
}

function patchBodies(world) {
  return Object.fromEntries(
    world.writes
      .filter((write) => write.method === "PATCH")
      .map((write) => [write.path, write.body]),
  );
}

function moveBody(entry, version = entry.version) {
  return { scheduled_date: TODAY, base_version: version };
}

/**
 * A move that drops a time that has already ended. The server refuses an
 * enabled reminder without a start, so the reminder goes off with it.
 */
function timeClearedBody(entry) {
  return {
    scheduled_date: TODAY,
    start_time: null,
    ...entry.reminder_enabled ? { reminder_enabled: false } : {},
    base_version: entry.version,
  };
}

function notice(page) {
  return page.getByRole("region", { name: /^어제 끝내지 못한 할 일/ });
}

function statusMessage(page) {
  return page.locator("p.visually-hidden[role='status']");
}

function row(page, entry) {
  return page.locator(`.quiet-task-row[data-task-id="${entry.id}"]`);
}

async function showDay(page, name) {
  await page.getByRole("button", { name: new RegExp(`^${name} 계획 보기`) })
    .click();
  await expect(
    page.getByRole("heading", { name: `${name}의 할 일`, exact: true }),
  ).toBeVisible();
}

async function select(page, ...entries) {
  for (const entry of entries) {
    const button = row(page, entry).locator(".task-row-main");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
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
  expect(widths.viewport).toBe(390);
  expect(widths.page).toBeLessThanOrEqual(widths.viewport);
  expect(widths.mainOverflow).toBeLessThanOrEqual(0);
}

test("yesterday's notice moves each unfinished task once and keeps its plan", async ({ page, world }, testInfo) => {
  seed(world, DATE_ONLY, TIME_RANGE, DURATION, DUE_ONLY, RECURRING, OVERNIGHT);
  const plansBefore = Object.fromEntries(
    [DATE_ONLY, TIME_RANGE, DURATION, DUE_ONLY].map((entry) =>
      [entry.id, planOf(stored(world, entry))]
    ),
  );
  await openView(page, "/today");

  // The repeating occurrence, last night's overnight plan (already in today's
  // list) and yesterday's finished task are not counted.
  await expect(notice(page)).toBeVisible();
  await expect(notice(page).locator("p")).toHaveText(
    "어제 끝내지 못한 할 일 4개",
  );
  await expect(row(page, OVERNIGHT)).toBeVisible();
  if (isPhone(testInfo)) {
    await notice(page).scrollIntoViewIfNeeded();
    await expect(notice(page)).toBeInViewport({ ratio: 1 });
    await expectNoSidewaysScroll(page);
  }

  await notice(page).getByRole("button", { name: "오늘로 옮기기", exact: true })
    .click();
  await expect(notice(page)).toHaveCount(0);
  await expect(statusMessage(page)).toHaveText("4개를 오늘로 옮겼습니다.");
  await expect(page.locator(".global-error")).toHaveCount(0);
  // The pressed button went away with the notice; focus stays in the page.
  await expect.poll(() =>
    page.evaluate(() => document.activeElement !== document.body)
  ).toBe(true);

  // One plan-date PATCH per eligible task and no other write.
  expect(writeLines(world)).toStrictEqual(
    [DATE_ONLY, TIME_RANGE, DURATION, DUE_ONLY]
      .map((entry) => `PATCH /tasks/${entry.id}`)
      .sort(),
  );
  const bodies = patchBodies(world);
  for (const entry of [DATE_ONLY, TIME_RANGE, DURATION, DUE_ONLY]) {
    expect(bodies[`/tasks/${entry.id}`]).toStrictEqual(moveBody(entry));
    // Times, duration, estimate and deadline stay as they were.
    expect(stored(world, entry).scheduled_date).toBe(TODAY);
    expect(planOf(stored(world, entry))).toStrictEqual(plansBefore[entry.id]);
    await expect(row(page, entry)).toBeVisible();
  }
  await expect(row(page, TIME_RANGE).locator(".task-schedule-time"))
    .toHaveText("14:00–15:30");
  await expect(row(page, DURATION).locator(".task-schedule-time"))
    .toHaveText("16:00–16:25");
  expect(stored(world, RECURRING).scheduled_date).toBe(YESTERDAY);
  expect(stored(world, OVERNIGHT).version).toBe(OVERNIGHT.version);
  expect(
    world.tasks.find((entry) => entry.id === DONE_YESTERDAY_ID).version,
  ).toBe(1);

  // Yesterday's list keeps only what was not moved.
  await showDay(page, "어제");
  for (const entry of [DATE_ONLY, TIME_RANGE, DURATION, DUE_ONLY]) {
    await expect(row(page, entry)).toHaveCount(0);
  }
  await expect(row(page, RECURRING)).toBeVisible();
});

test("a refused move stays in yesterday's list with its latest state and the notice counts what is left", async ({ page, world }) => {
  seed(world, DATE_ONLY, TIME_RANGE, DURATION, DUE_ONLY);
  await openView(page, "/today");
  await expect(notice(page).locator("p")).toHaveText(
    "어제 끝내지 못한 할 일 4개",
  );
  // Another device renames the task after this page read it, so the move
  // carries a stale version and the server answers 409.
  const latestTitle = "미룬 발표 연습 (다른 기기)";
  Object.assign(stored(world, TIME_RANGE), {
    title: latestTitle,
    version: TIME_RANGE.version + 1,
  });

  await notice(page).getByRole("button", { name: "오늘로 옮기기", exact: true })
    .click();
  await expect(page.locator(".global-error")).toHaveText(
    "3개를 오늘로 옮겼습니다. 1개는 옮기지 못했습니다.",
  );
  await expect(statusMessage(page)).toHaveText(
    "3개를 오늘로 옮겼습니다. 1개는 옮기지 못했습니다.",
  );
  await expect(notice(page).locator("p")).toHaveText(
    "어제 끝내지 못한 할 일 1개",
  );
  expect(
    world.requests.filter((line) => line === `GET /tasks/${TIME_RANGE.id}`),
  ).toHaveLength(1);
  expect(stored(world, TIME_RANGE).scheduled_date).toBe(YESTERDAY);

  await showDay(page, "어제");
  await expect(row(page, TIME_RANGE)).toContainText(latestTitle);
  await showDay(page, "오늘");

  // The next press sends the version it read back and succeeds.
  await notice(page).getByRole("button", { name: "오늘로 옮기기", exact: true })
    .click();
  await expect(notice(page)).toHaveCount(0);
  await expect(page.locator(".global-error")).toHaveCount(0);
  expect(
    world.writes
      .filter((write) => write.path === `/tasks/${TIME_RANGE.id}`)
      .map((write) => write.body),
  ).toStrictEqual([
    moveBody(TIME_RANGE),
    moveBody(TIME_RANGE, TIME_RANGE.version + 1),
  ]);
  await expect(row(page, TIME_RANGE)).toContainText(latestTitle);
});

test("when every move is refused only the failure sentence is shown", async ({ page, world }) => {
  seed(world, DATE_ONLY, TIME_RANGE);
  // A roadmap stage that does not cover today is refused like this.
  failRequests(world, "PATCH", `/tasks/${DATE_ONLY.id}`, 422, { times: 1 });
  failRequests(world, "PATCH", `/tasks/${TIME_RANGE.id}`, 409, { times: 1 });
  await openView(page, "/today");

  await notice(page).getByRole("button", { name: "오늘로 옮기기", exact: true })
    .click();
  await expect(page.locator(".global-error")).toHaveText(
    "2개는 옮기지 못했습니다.",
  );
  await expect(notice(page).locator("p")).toHaveText(
    "어제 끝내지 못한 할 일 2개",
  );
  expect(writeLines(world)).toStrictEqual(
    [DATE_ONLY, TIME_RANGE].map((entry) => `PATCH /tasks/${entry.id}`).sort(),
  );
  for (const entry of [DATE_ONLY, TIME_RANGE]) {
    expect(stored(world, entry).scheduled_date).toBe(YESTERDAY);
    expect(
      world.requests.filter((line) => line === `GET /tasks/${entry.id}`),
    ).toHaveLength(1);
  }
  await expect(row(page, DATE_ONLY)).toHaveCount(0);
});

test("closing yesterday's notice lasts until reload and stores nothing", async ({ page, world }, testInfo) => {
  seed(world, DATE_ONLY);
  await openView(page, "/today");
  await expect(notice(page)).toBeVisible();
  const storageKeys = () => page.evaluate(() => ({
    local: Object.keys(localStorage).sort(),
    session: Object.keys(sessionStorage).sort(),
  }));
  const keysBefore = await storageKeys();

  await page.getByRole("button", { name: "어제 할 일 안내 닫기", exact: true })
    .click();
  await expect(notice(page)).toHaveCount(0);
  await showDay(page, "어제");
  await showDay(page, "오늘");
  await expect(notice(page)).toHaveCount(0);
  expect(await storageKeys()).toStrictEqual(keysBefore);
  expect(world.writes).toStrictEqual([]);
  if (isPhone(testInfo)) await expectNoSidewaysScroll(page);

  await page.reload();
  await expect(notice(page)).toBeVisible();
  await expect(notice(page).locator("p")).toHaveText(
    "어제 끝내지 못한 할 일 1개",
  );
});

test("the search selection bar moves what it can and keeps failures selected", async ({ page, world }, testInfo) => {
  test.skip(isPhone(testInfo), "the selection bar is the wide search layout");
  seed(world, DATE_ONLY, TIME_RANGE, RECURRING, OVERNIGHT);
  failRequests(world, "PATCH", `/tasks/${TIME_RANGE.id}`, 409, { times: 1 });
  await openView(page, "/find");
  await page.getByPlaceholder("제목이나 메모로 검색").fill("미룬");
  await page.getByRole("form", { name: "할 일 검색 및 필터" })
    .getByRole("button", { name: "검색", exact: true })
    .click();
  await expect(row(page, OVERNIGHT)).toBeVisible();
  await select(page, DATE_ONLY, TIME_RANGE, RECURRING, OVERNIGHT);

  const bar = page.getByRole("region", { name: "선택한 할 일 4개 작업" });
  // Only the two plain tasks count: the repeating one and the overnight one
  // that already reaches today are left out.
  await expect(bar.getByRole("button")).toHaveText(
    ["닫기", "오늘로 옮기기", "삭제"],
  );
  const move = bar.getByRole("button", {
    name: "선택한 할 일 2개를 오늘로 옮기기",
    exact: true,
  });
  await move.click();

  const message = "1개를 오늘로 옮겼습니다. "
    + "1개는 옮기지 못해 선택 상태로 남겼습니다. "
    + "반복 일정 1개는 옮기지 않았습니다.";
  await expect(page.locator(".global-error")).toHaveText(message);
  await expect(statusMessage(page)).toHaveText(message);
  expect(writeLines(world)).toStrictEqual(
    [DATE_ONLY, TIME_RANGE].map((entry) => `PATCH /tasks/${entry.id}`).sort(),
  );
  expect(patchBodies(world)).toStrictEqual({
    [`/tasks/${DATE_ONLY.id}`]: moveBody(DATE_ONLY),
    [`/tasks/${TIME_RANGE.id}`]: moveBody(TIME_RANGE),
  });
  expect(stored(world, DATE_ONLY).scheduled_date).toBe(TODAY);

  // The moved task leaves the selection; the failure and the skipped ones
  // stay selected.
  await expect(row(page, DATE_ONLY).locator(".task-row-main"))
    .toHaveAttribute("aria-pressed", "false");
  for (const entry of [TIME_RANGE, RECURRING, OVERNIGHT]) {
    await expect(row(page, entry).locator(".task-row-main"))
      .toHaveAttribute("aria-pressed", "true");
  }
  await expect(
    page.getByRole("region", { name: "선택한 할 일 3개 작업" })
      .getByRole("button", {
        name: "선택한 할 일 1개를 오늘로 옮기기",
        exact: true,
      }),
  ).toBeVisible();

  // Nothing left in the selection can move, so the bar has no move button.
  await row(page, TIME_RANGE).locator(".task-row-main").click();
  await expect(
    page.getByRole("region", { name: "선택한 할 일 2개 작업" })
      .getByRole("button"),
  ).toHaveText(["닫기", "삭제"]);
  expect(writeLines(world)).toHaveLength(2);
});

test("the wide today panel offers the move for two or more selected tasks only", async ({ page, world }, testInfo) => {
  test.skip(isPhone(testInfo), "the side panel is the wide today layout");
  seed(world, DATE_ONLY, TIME_RANGE, RECURRING);
  await openView(page, "/today");
  await showDay(page, "어제");
  const panel = page.locator(".quick-panel");
  const move = panel.getByRole("button", { name: /오늘로 옮기기$/ });

  // One selected task opens the editor, where a move could overwrite an
  // unsaved draft.
  await select(page, DATE_ONLY);
  await expect(panel.locator(`#quick-${DATE_ONLY.id}-title`))
    .toHaveValue(DATE_ONLY.title);
  await expect(move).toHaveCount(0);

  await select(page, TIME_RANGE, RECURRING);
  await expect(move).toHaveAccessibleName("선택한 할 일 2개를 오늘로 옮기기");
  await move.click();

  await expect(statusMessage(page)).toHaveText(
    "2개를 오늘로 옮겼습니다. 반복 일정 1개는 옮기지 않았습니다.",
  );
  await expect(page.locator(".global-error")).toHaveCount(0);
  expect(patchBodies(world)).toStrictEqual({
    [`/tasks/${DATE_ONLY.id}`]: moveBody(DATE_ONLY),
    [`/tasks/${TIME_RANGE.id}`]: moveBody(TIME_RANGE),
  });
  await expect(row(page, DATE_ONLY)).toHaveCount(0);
  await expect(row(page, TIME_RANGE)).toHaveCount(0);
  await expect(row(page, RECURRING).locator(".task-row-main"))
    .toHaveAttribute("aria-pressed", "true");
  await expect(move).toHaveCount(0);
});

test("the phone list header offers the move next to delete without sideways scrolling", async ({ page, world }, testInfo) => {
  test.skip(!isPhone(testInfo), "the header actions are the phone layout");
  seed(world, DATE_ONLY, TIME_RANGE, RECURRING);
  await openView(page, "/today");
  await showDay(page, "어제");
  await select(page, DATE_ONLY, TIME_RANGE, RECURRING);

  const actions = page.locator(".list-heading-action");
  // "To today" with its count comes before "Delete" with its count.
  await expect(actions.getByRole("button")).toHaveText(["오늘로", "삭제"]);
  // Selecting the last row scrolled the list; bring its heading back.
  await actions.scrollIntoViewIfNeeded();
  const move = actions.getByRole("button", {
    name: "선택한 할 일 2개를 오늘로 옮기기",
    exact: true,
  });
  const remove = actions.getByRole("button", {
    name: "선택한 할 일 3개 삭제",
    exact: true,
  });
  await expect(move).toHaveAttribute("data-count", "2");
  await expect(remove).toHaveAttribute("data-count", "3");
  await expect(move).toBeInViewport({ ratio: 1 });
  await expect(remove).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#tasks-title")).toBeInViewport({ ratio: 1 });
  await expectNoSidewaysScroll(page);

  await move.click();
  await expect(statusMessage(page)).toHaveText(
    "2개를 오늘로 옮겼습니다. 반복 일정 1개는 옮기지 않았습니다.",
  );
  expect(patchBodies(world)).toStrictEqual({
    [`/tasks/${DATE_ONLY.id}`]: moveBody(DATE_ONLY),
    [`/tasks/${TIME_RANGE.id}`]: moveBody(TIME_RANGE),
  });
  // Only the repeating task is left selected, and it cannot move.
  await expect(actions.getByRole("button")).toHaveAccessibleName(
    "선택한 할 일 1개 삭제",
  );
  await expectNoSidewaysScroll(page);
});

test("the selection controls stay off until the move has read the refused task", async ({ page, world }, testInfo) => {
  seed(world, DATE_ONLY, TIME_RANGE, RECURRING);
  // The refused move reads the task again after the PATCH has answered, so
  // the batch outlives its writes.
  failRequests(world, "PATCH", `/tasks/${TIME_RANGE.id}`, 409, { times: 1 });
  let release = () => {};
  const held = new Promise((resolve) => {
    release = resolve;
  });
  // The held read never reaches the fake, so it is counted here.
  let rereads = 0;
  await page.route(`**/tasks/${TIME_RANGE.id}`, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    rereads += 1;
    await held;
    return route.fallback();
  });
  await openView(page, "/today");
  await showDay(page, "어제");
  await select(page, DATE_ONLY, TIME_RANGE, RECURRING);

  const phone = isPhone(testInfo);
  const move = page.locator(
    phone ? ".list-selection-move" : ".quick-panel-move-button",
  );
  const remove = page.locator(
    phone ? ".list-selection-delete" : ".quick-delete-button",
  );
  await move.scrollIntoViewIfNeeded();
  await move.click();

  // One task moved, the other was refused and is being read again.
  await expect.poll(() => rereads).toBe(1);
  await expect(move).toBeDisabled();
  await expect(remove).toBeDisabled();
  // Nothing else was sent while the controls were off.
  expect(writeLines(world)).toStrictEqual(
    [DATE_ONLY, TIME_RANGE].map((entry) => `PATCH /tasks/${entry.id}`).sort(),
  );

  release();
  await expect(statusMessage(page)).toContainText(
    "1개는 옮기지 못해 선택 상태로 남겼습니다.",
  );
  await expect(remove).toBeEnabled();
  await expect(move).toBeEnabled();
});

test.describe("tasks whose time already ended today", () => {
  // Without the default world's tasks, today's list holds only what moved,
  // so an overdue group or label could only come from the move.
  test.use({ worldOptions: { tasks: [] } });

  test("a task whose time already ended today moves without its time and is not listed as overdue", async ({ page, world }) => {
    const ended = [ENDED_WINDOW, ENDED_DURATION, ENDED_REMINDER];
    const kept = [RUNNING_WINDOW, TIME_RANGE, DATE_ONLY];
    seed(world, ...ended, ...kept);
    await openView(page, "/today");
    await expect(notice(page).locator("p")).toHaveText(
      "어제 끝내지 못한 할 일 6개",
    );

    await notice(page).getByRole("button", { name: "오늘로 옮기기", exact: true })
      .click();
    await expect(notice(page)).toHaveCount(0);
    for (const entry of [...ended, ...kept]) {
      await expect(row(page, entry)).toBeVisible();
    }
    // The roadmap group keeps its own heading; the overdue one must not
    // appear.
    const list = page.locator(".today-list");
    await expect(
      list.locator(".task-list-group-heading", { hasText: "지난 할 일" }),
    ).toHaveCount(0);
    await expect(list.locator(".is-overdue")).toHaveCount(0);
    await expect(list).not.toContainText("지난 할 일");
    await expect(list).not.toContainText("종료 시간 지남");
    await expect(statusMessage(page)).toHaveText(
      "6개를 오늘로 옮겼습니다. 그중 3개는 시간이 이미 지나 날짜만 남겼습니다.",
    );
    await expect(page.locator(".global-error")).toHaveCount(0);

    // A bare start_time: null; the server drops the end, duration and offset
    // itself and keeps the estimate and the input mode.
    expect(writeLines(world)).toStrictEqual(
      [...ended, ...kept].map((entry) => `PATCH /tasks/${entry.id}`).sort(),
    );
    expect(patchBodies(world)).toStrictEqual(Object.fromEntries([
      ...ended.map((entry) => [`/tasks/${entry.id}`, timeClearedBody(entry)]),
      ...kept.map((entry) => [`/tasks/${entry.id}`, moveBody(entry)]),
    ]));
    for (const [entry, length] of [
      [ENDED_WINDOW, "30분"],
      [ENDED_DURATION, "45분"],
      [ENDED_REMINDER, "20분"],
    ]) {
      expect(stored(world, entry)).toMatchObject({
        scheduled_date: TODAY,
        start_time: null,
        end_time: null,
        duration_minutes: null,
        estimate_minutes: entry.estimate_minutes,
        schedule_input_mode: entry.schedule_input_mode,
      });
      await expect(row(page, entry).locator(".task-schedule-time"))
        .toHaveCount(0);
      await expect(row(page, entry).locator(".task-duration"))
        .toHaveText(length);
      await expect(
        row(page, entry).getByRole("button", {
          name: `${entry.title} 집중 시작`,
          exact: true,
        }),
      ).toBeEnabled();
    }
    expect(stored(world, ENDED_REMINDER).reminder_enabled).toBe(false);
    await expect(row(page, RUNNING_WINDOW).locator(".task-schedule-time"))
      .toHaveText("09:30–10:30");
    await expect(row(page, TIME_RANGE).locator(".task-schedule-time"))
      .toHaveText("14:00–15:30");
  });
});

test("a selected task whose time already ended moves without its time", async ({ page, world }, testInfo) => {
  seed(world, ENDED_REMINDER, TIME_RANGE);
  await openView(page, "/today");
  await showDay(page, "어제");
  await select(page, ENDED_REMINDER, TIME_RANGE);
  // The phone list header and the wide today panel run the same move.
  const move = page.locator(
    isPhone(testInfo) ? ".list-selection-move" : ".quick-panel-move-button",
  );
  await move.scrollIntoViewIfNeeded();
  await move.click();

  await expect(statusMessage(page)).toHaveText(
    "2개를 오늘로 옮겼습니다. 그중 1개는 시간이 이미 지나 날짜만 남겼습니다.",
  );
  await expect(page.locator(".global-error")).toHaveCount(0);
  expect(patchBodies(world)).toStrictEqual({
    [`/tasks/${ENDED_REMINDER.id}`]: timeClearedBody(ENDED_REMINDER),
    [`/tasks/${TIME_RANGE.id}`]: moveBody(TIME_RANGE),
  });
});
