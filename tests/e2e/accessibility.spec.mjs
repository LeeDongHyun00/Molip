import AxeBuilder from "@axe-core/playwright";

import { expect, openView, test } from "./support/fixtures.mjs";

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
