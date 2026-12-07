import {
  EMPTY_ACCOUNT,
  PLAN_GENERATION,
  failRequests,
} from "./support/backend.mjs";
import { expect, openView, test } from "./support/fixtures.mjs";

const CONSENTED = {
  ...PLAN_GENERATION,
  consent: { ...PLAN_GENERATION.consent, accepted: true },
};
const WITHDRAW = "서버 AI 동의 철회";
const CONSENT_BOX = /적은 목표를 미국 Anthropic의 Claude로 보내/;

function writes(world, line) {
  return world.writes.filter((write) => `${write.method} ${write.path}` === line);
}

function emptyRoadmap(page) {
  return page.locator(".roadmap-empty");
}

test.describe("an empty roadmap with plan generation off", () => {
  test.use({ worldOptions: EMPTY_ACCOUNT });

  test("keeps the single import link", async ({ page }) => {
    await openView(page, "/roadmap");
    const empty = emptyRoadmap(page);
    await expect(empty.getByRole("heading", { name: "첫 로드맵을 시작해 보세요." }))
      .toBeVisible();
    await expect(empty.getByRole("link")).toHaveCount(1);
    await expect(empty.getByRole("link", { name: "계획 가져오기" }))
      .toHaveAttribute("href", "/import");
  });
});

test.describe("an empty roadmap with plan generation on", () => {
  test.use({ worldOptions: { ...EMPTY_ACCOUNT, planGeneration: PLAN_GENERATION } });

  test("leads with the server AI and keeps the paste import", async ({ page }) => {
    await openView(page, "/roadmap");
    const empty = emptyRoadmap(page);
    const create = empty.getByRole("link", { name: "AI로 계획 만들기" });
    await expect(create).toHaveAttribute("href", "/import");
    await expect(empty.getByRole("link", { name: "만든 계획 가져오기" }))
      .toHaveAttribute("href", "/import#paste");
    await expect(empty.getByRole("link", { name: "계획 가져오기", exact: true }))
      .toHaveCount(0);
    await expect(empty.getByText(
      "목표와 쓸 수 있는 시간을 적으면 AI가 단계와 할 일을 나누고 날짜를 배치해요",
    )).toBeVisible();

    await create.click();
    await expect(page).toHaveURL(/\/import$/);
    await expect(page.getByRole("heading", { level: 1 }))
      .toHaveText("목표를 적으면 계획이 됩니다");
  });
});

test.describe("/import after server AI consent", () => {
  test.use({ worldOptions: { planGeneration: CONSENTED } });

  test("withdrawing deletes the consent once, reads the status again and shows the box", async ({ page, world }) => {
    await page.goto("/import");
    const withdraw = page.getByRole("button", { name: WITHDRAW });
    await expect(withdraw).toBeVisible();
    await expect(page.getByRole("checkbox", { name: CONSENT_BOX })).toHaveCount(0);
    const statusReads = () =>
      world.requests.filter((line) => line === "GET /plans/generation").length;
    const readsBefore = statusReads();

    await withdraw.click();
    await expect(page.getByRole("status").filter({ hasText: "서버 AI 동의를 철회했어요" }))
      .toBeVisible();
    await expect(page.getByRole("checkbox", { name: CONSENT_BOX })).not.toBeChecked();
    await expect(withdraw).toHaveCount(0);
    expect(writes(world, "DELETE /plans/generation/consent")).toHaveLength(1);
    expect(statusReads()).toBe(readsBefore + 1);
    expect(world.planGeneration.consent.accepted).toBe(false);
  });

  test("a failed withdrawal says so and keeps the button", async ({ page, world }) => {
    failRequests(world, "DELETE", "/plans/generation/consent", 500);
    await page.goto("/import");
    const withdraw = page.getByRole("button", { name: WITHDRAW });
    await withdraw.click();
    await expect(page.getByRole("alert").filter({ hasText: "동의를 철회하지 못했습니다" }))
      .toBeVisible();
    await expect(withdraw).toBeEnabled();
    expect(world.planGeneration.consent.accepted).toBe(true);
  });
});
