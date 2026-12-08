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
      "목표와 쓸 수 있는 시간을 적으면 AI가 단계와 할 일, 날짜를 나눈 초안을 만들어요",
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
    // The server also deleted the drafts it kept (C6 of #37 stage 3).
    await expect(page.getByRole("status").filter({
      hasText: "서버 AI 동의를 철회하고 남아 있던 초안을 지웠어요",
    })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: CONSENT_BOX })).not.toBeChecked();
    await expect(withdraw).toHaveCount(0);
    expect(writes(world, "DELETE /plans/generation/consent")).toHaveLength(1);
    expect(statusReads()).toBe(readsBefore + 1);
    expect(world.planGeneration.consent.accepted).toBe(false);
  });

  test("agreeing again after a withdrawal generates under a new key", async ({ page, world }) => {
    // Both generations fail, so the first key would be retried as it was.
    failRequests(world, "POST", "/plans/generate", 500);
    const keys = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/plans/generate")) {
        keys.push(request.headers()["idempotency-key"]);
      }
    });
    await page.goto("/import");
    await page.getByRole("textbox", { name: "이루고 싶은 것" }).fill("영어 회화 늘리기");
    await page.getByRole("button", { name: "계획 만들기", exact: true }).click();
    await page.getByRole("button", { name: "이대로 만들기" }).click();
    await expect.poll(() => keys.length).toBe(1);

    await page.getByRole("button", { name: WITHDRAW }).click();
    const consent = page.getByRole("checkbox", { name: CONSENT_BOX });
    await consent.check();
    await page.getByRole("button", { name: "계획 만들기", exact: true }).click();
    await expect.poll(() => keys.length).toBe(2);

    expect(writes(world, "POST /plans/generation/consent")).toHaveLength(1);
    // The withdrawal deleted the first request's draft on the server; its key
    // would only find that gap.
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).not.toBe(keys[0]);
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
