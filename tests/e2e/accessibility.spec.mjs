import AxeBuilder from "@axe-core/playwright";

import {
  BUILD_LEGAL_VERSION,
  EMPTY_ACCOUNT,
  owingConsentTo,
  PLAN_GENERATION,
  PUSH_REMINDERS,
  PUSH_REMINDERS_WITH_DEVICE,
  TASKS,
  TODAY,
  shiftDate,
  task,
  taskId,
} from "./support/backend.mjs";
import { expect, isPhone, openView, test } from "./support/fixtures.mjs";
import {
  IPHONE_SAFARI,
  installFakePush,
  leaveWorkerFromEarlierVisit,
} from "./support/push.mjs";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Entry animations fade content in; a scan in the middle misreads contrast. */
async function settle(page) {
  await page.evaluate(() =>
    Promise.all(
      document.getAnimations()
        .filter((animation) =>
          animation.effect?.getComputedTiming().iterations !== Infinity
        )
        .map((animation) => animation.finished.catch(() => undefined)),
    )
  );
}

async function seriousViolations(page) {
  await settle(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .analyze();
  return violations
    .filter((violation) => ["serious", "critical"].includes(violation.impact))
    .flatMap((violation) =>
      violation.nodes.map((node) =>
        `${violation.id}: ${node.target.join(" ")} — ${
          (node.failureSummary ?? "").split("\n").slice(1).join(" ").trim()
        }`
      )
    );
}

test.describe("signed-out screens", () => {
  test.use({ signedIn: false });

  test("the landing page has no serious accessibility violations", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });

  test("the sign-in page has no serious accessibility violations", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});

for (const [name, path, ready] of [
  ["today", "/today", (page) => page.locator(".quiet-task-row").first()],
  ["search", "/find", (page) => page.locator(".quiet-task-row").first()],
  ["roadmap", "/roadmap", (page) => page.getByText("기출 유형 파악").first()],
  ["activity", "/calendar", (page) => page.locator(".calendar-day").first()],
  ["focus", "/focus", (page) => page.locator("#focus-task-title")],
  ["settings", "/settings", (page) => page.getByRole("heading").first()],
]) {
  test(`the ${name} view has no serious accessibility violations`, async ({ page }) => {
    await openView(page, path);
    await expect(ready(page)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
}

// The states phase 2 of #37 added (criterion 26). Each one is reached the way
// its own spec reaches it and scanned with the page around it, because a
// contrast or naming problem often comes from where a control sits. The
// landing's flow section and footer are scanned in landing.spec.mjs.

const YESTERDAY = shiftDate(TODAY, -1);
// Two of yesterday's unfinished tasks: they raise yesterday's notice, and the
// wide today panel offers the move only for a selection of two or more.
const UNFINISHED = [
  task({
    id: taskId(31),
    title: "미룬 회의록 정리",
    scheduled_date: YESTERDAY,
    estimate_minutes: 45,
  }),
  task({
    id: taskId(32),
    title: "미룬 발표 연습",
    scheduled_date: YESTERDAY,
    start_time: "14:00",
    end_time: "15:30",
    duration_minutes: 90,
    estimate_minutes: 90,
  }),
];
const MOVE_SELECTION = "선택한 할 일 2개를 오늘로 옮기기";

function seedUnfinished(world) {
  world.tasks.push(...UNFINISHED.map((entry) => ({ ...entry })));
}

function row(page, entry) {
  return page.locator(`.quiet-task-row[data-task-id="${entry.id}"]`);
}

async function showYesterday(page) {
  await page.getByRole("button", { name: /^어제 계획 보기/ }).click();
  await expect(
    page.getByRole("heading", { name: "어제의 할 일", exact: true }),
  ).toBeVisible();
}

async function selectUnfinished(page) {
  for (const entry of UNFINISHED) {
    const button = row(page, entry).locator(".task-row-main");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
}

test.describe("an account with nothing in it", () => {
  test.use({ worldOptions: EMPTY_ACCOUNT });

  test("today's getting-started steps have no serious accessibility violations", async ({ page }) => {
    await openView(page, "/today");
    await expect(
      page.getByRole("region", { name: "이렇게 시작해 보세요" }),
    ).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test("yesterday's notice on today's view has no serious accessibility violations", async ({ page, world }) => {
  seedUnfinished(world);
  await openView(page, "/today");
  const notice = page.getByRole("region", { name: /^어제 끝내지 못한 할 일/ });
  await expect(
    notice.getByRole("button", { name: "오늘로 옮기기", exact: true }),
  ).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test("the search selection bar's move has no serious accessibility violations", async ({ page, world }, testInfo) => {
  test.skip(isPhone(testInfo), "the selection bar is the wide search layout");
  seedUnfinished(world);
  await openView(page, "/find");
  await page.getByPlaceholder("제목이나 메모로 검색").fill("미룬");
  await page.getByRole("form", { name: "할 일 검색 및 필터" })
    .getByRole("button", { name: "검색", exact: true })
    .click();
  await expect(row(page, UNFINISHED[1])).toBeVisible();
  await selectUnfinished(page);
  await expect(
    page.getByRole("region", { name: "선택한 할 일 2개 작업" })
      .getByRole("button", { name: MOVE_SELECTION, exact: true }),
  ).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test("the wide today panel's move has no serious accessibility violations", async ({ page, world }, testInfo) => {
  test.skip(isPhone(testInfo), "the side panel is the wide today layout");
  seedUnfinished(world);
  await openView(page, "/today");
  await showYesterday(page);
  await selectUnfinished(page);
  await expect(
    page.locator(".quick-panel")
      .getByRole("button", { name: MOVE_SELECTION, exact: true }),
  ).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test("the phone list header's move has no serious accessibility violations", async ({ page, world }, testInfo) => {
  test.skip(!isPhone(testInfo), "the header actions are the phone layout");
  seedUnfinished(world);
  await openView(page, "/today");
  await showYesterday(page);
  await selectUnfinished(page);
  const actions = page.locator(".list-heading-action");
  await actions.scrollIntoViewIfNeeded();
  await expect(
    actions.getByRole("button", { name: MOVE_SELECTION, exact: true }),
  ).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test("ten more minutes on the focus screen have no serious accessibility violations", async ({ page }) => {
  await openView(page, "/focus");
  await page.locator("#focus-task-select").selectOption(TASKS.budgetUsed.id);
  await expect(page.locator("#focus-task-title"))
    .toHaveText(TASKS.budgetUsed.title);
  await expect(
    page.getByRole("button", { name: "+10분", exact: true }),
  ).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test("this week's summary under today's list has no serious accessibility violations", async ({ page }) => {
  await openView(page, "/today");
  await expect(
    page.getByRole("region", { name: "이번 주 요약" })
      .getByRole("button", { name: "기록 보기", exact: true }),
  ).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

test.describe("the import page's first screen", () => {
  test("without the server AI has no serious accessibility violations", async ({ page }) => {
    await page.goto("/import");
    await expect(page.getByRole("heading", { level: 1 }))
      .toHaveText("목표를 적으면 계획이 됩니다");
    // The save warning shows until the server's import capability is read.
    await expect(page.locator(".pi-save-note")).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
  });

  test.describe("with the server AI", () => {
    test.use({ worldOptions: { planGeneration: PLAN_GENERATION } });

    test("has no serious accessibility violations", async ({ page }) => {
      await page.goto("/import");
      // The quota shows once the account and the AI status are both read.
      await expect(page.getByText("오늘 5회 남음")).toBeVisible();
      await expect(page.locator(".pi-save-note")).toHaveCount(0);
      expect(await seriousViolations(page)).toEqual([]);
    });
  });
});

// The states phase 3 of #37 added (criterion 31): the reminder section of
// Settings in each device state, the empty roadmap's AI entry and the consent
// withdrawal on /import. Both projects scan them, at 1440x900 and 390x844.
test.describe("task reminders in Settings", () => {
  test.use({ worldOptions: { push: PUSH_REMINDERS } });

  function reminders(page) {
    return page.getByRole("region", { name: "할 일 알림" });
  }

  for (const [state, browser, shown] of [
    ["off", {}, "이 기기에서는 알림이 꺼져 있어요"],
    [
      "blocked",
      { permission: "denied", prompt: "denied" },
      "브라우저에서 이 사이트의 알림이 차단되어 있어요. 브라우저 설정에서 허용한 뒤 다시 눌러 주세요.",
    ],
    ["unsupported", { pushManager: false }, "이 브라우저는 웹 알림을 지원하지 않아요"],
  ]) {
    test(`the ${state} state has no serious accessibility violations`, async ({ page }) => {
      await installFakePush(page, browser);
      await openView(page, "/settings");
      await expect(reminders(page).getByText(shown)).toBeVisible();
      await expect(
        reminders(page).getByRole("switch", { name: "알림에 할 일 제목 표시" }),
      ).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });
  }

  test.describe("for a device the server already holds", () => {
    // The start-up refresh renews only a row this account holds.
    test.use({ worldOptions: { push: PUSH_REMINDERS_WITH_DEVICE } });

    test("the receiving state has no serious accessibility violations", async ({ page }) => {
      await installFakePush(page, { permission: "granted", subscribed: true });
      await leaveWorkerFromEarlierVisit(page);
      await openView(page, "/settings");
      await expect(reminders(page).getByRole("button", { name: "이 기기에서 알림 끄기" }))
        .toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });
  });

  test.describe("on an iPhone outside the Home Screen", () => {
    test.use({ userAgent: IPHONE_SAFARI });

    test("the install guidance has no serious accessibility violations", async ({ page }) => {
      await installFakePush(page, { pushManager: false });
      await openView(page, "/settings");
      await expect(reminders(page).getByText(/홈 화면에 추가/)).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });
  });
});

test.describe("an empty roadmap with the server AI", () => {
  test.use({ worldOptions: { ...EMPTY_ACCOUNT, planGeneration: PLAN_GENERATION } });

  test("its AI entry has no serious accessibility violations", async ({ page }) => {
    await openView(page, "/roadmap");
    await expect(page.getByRole("link", { name: "AI로 계획 만들기" })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test.describe("/import after server AI consent", () => {
  test.use({
    worldOptions: {
      planGeneration: {
        ...PLAN_GENERATION,
        consent: { ...PLAN_GENERATION.consent, accepted: true },
      },
    },
  });

  test("the withdrawal button has no serious accessibility violations", async ({ page }) => {
    await page.goto("/import");
    await expect(page.getByRole("button", { name: "서버 AI 동의 철회" })).toBeVisible();
    await expect(page.locator(".pi-save-note")).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
  });
});

// REL-2 of #35: the consent gate's form, and the notices that replace it when
// the server requires another legal version than the build's
// (consent-version.spec.mjs reaches each state the same way).
for (const [state, required, ready] of [
  ["form", BUILD_LEGAL_VERSION, (page) => page.getByRole("button", { name: "동의하고 계속" })],
  [
    "reload notice",
    shiftDate(BUILD_LEGAL_VERSION, 169),
    (page) => page.getByRole("heading", { name: "새 버전의 화면을 불러와야 합니다" }),
  ],
  [
    "update notice",
    shiftDate(BUILD_LEGAL_VERSION, -30),
    (page) => page.getByRole("heading", { name: "서비스를 업데이트하고 있습니다" }),
  ],
]) {
  test.describe(`the consent gate's ${state}`, () => {
    test.use({ worldOptions: owingConsentTo(required) });

    test("has no serious accessibility violations", async ({ page }) => {
      // The reload notice comes after the tab's one reload.
      await page.goto("/today", { waitUntil: "commit" });
      await expect(ready(page)).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });
  });
}
