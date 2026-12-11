import { PLAN_GENERATION } from "./support/backend.mjs";
import { expect, test } from "./support/fixtures.mjs";

const API_PATH = "/functions/v1/api/api/v1";
const SAVE_WARNING =
  "현재 연결된 서버는 저장 기능 업데이트 전이거나 연결을 확인하지 못했습니다 계획 정리·수정·JSON 내려받기를 먼저 검증할 수 있습니다";

/** Counts the page's GET /health and GET /auth/me requests as they are sent. */
function countReads(page) {
  const reads = { health: 0, me: 0 };
  page.on("request", (request) => {
    if (request.method() !== "GET") return;
    const { pathname } = new URL(request.url());
    if (pathname === `${API_PATH}/health`) reads.health += 1;
    if (pathname === `${API_PATH}/auth/me`) reads.me += 1;
  });
  return reads;
}

// /import asks /health whether it can save and whether the server AI is on,
// when it opens and again whenever the window gets focus. In this world the
// server AI is on, so a decoded reading shows its quota.
test.describe("/import with the server AI on", () => {
  test.use({ worldOptions: { planGeneration: PLAN_GENERATION } });

  test("/import reads /health once and refocusing within a minute reads none", async ({ page }) => {
    const reads = countReads(page);
    // A focus reads the account again; /import asks /health before that, so
    // once the account read is sent, any /health read has been counted.
    async function refocus() {
      const before = reads.me;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect.poll(() => reads.me).toBeGreaterThan(before);
    }

    await page.goto("/import");
    // The quota shows once the account and the AI status are both read, and
    // the save warning goes once the import capability is.
    await expect(page.getByText("오늘 5회 남음")).toBeVisible();
    await expect(page.locator(".pi-save-note")).toHaveCount(0);
    expect(reads.health).toBe(1);

    await refocus();
    expect(reads.health).toBe(1);

    await page.clock.fastForward(61_000);
    await refocus();
    await expect.poll(() => reads.health).toBe(2);
  });

  test("a /health body the decoder refuses keeps saving off", async ({ page, world }) => {
    let healthReads = 0;
    await page.route(`**${API_PATH}/health`, (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      healthReads += 1;
      return route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": "*",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          status: "degraded",
          capabilities: {
            roadmap: true,
            browser_roadmap_import: true,
            plan_generation: true,
          },
        }),
      });
    });

    await page.goto("/import");
    await expect(page.getByRole("heading", { level: 1 }))
      .toHaveText("목표를 적으면 계획이 됩니다");
    await page.getByRole("region", { name: "다른 방법으로 시작하기" })
      .getByRole("button", { name: "이미 만든 계획 붙여넣기" })
      .click();
    await page.getByRole("textbox", { name: "원본 계획" })
      .fill("# 이사 준비\n## 짐 정리\n- 옷 정리하기\n- 책 상자 싸기");
    await page.getByRole("button", { name: "양식으로 정리" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("이사 준비");
    // The save bar names the account once /auth/me is read, and /import asks
    // /health before it asks for the account, so the refused body is in.
    await expect(page.getByText("저장할 계정", { exact: true })).toBeVisible();
    expect(healthReads).toBeGreaterThan(0);

    const warning = page.getByRole("status").filter({ hasText: SAVE_WARNING });
    await expect(warning).toBeVisible();
    await expect(warning.getByRole("button", { name: "저장 연결 다시 확인" }))
      .toBeVisible();
    await page.getByRole("checkbox", { name: "내용을 확인했고 새 로드맵으로 가져옵니다" })
      .check();
    await expect(page.getByRole("button", { name: "새 로드맵으로 저장" }))
      .toBeDisabled();

    // Nor is the server AI offered: the footer speaks of this device only, and
    // its status, which the AI entry shows, was never asked for.
    await expect(page.getByText("정리와 초안은 이 기기에서 처리해요")).toBeVisible();
    expect(
      world.requests.filter((line) => line.startsWith("GET /plans/generation")),
    ).toEqual([]);
  });
});
