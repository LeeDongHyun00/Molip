import AxeBuilder from "@axe-core/playwright";

import { expect, openView, test } from "./support/fixtures.mjs";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const SHARE_IMAGE = "https://www.molip.app/og-seo.png";
// Features that are not public stay off the landing in every language.
const UNRELEASED_NAMES = /ChatGPT|GPT|Codex/i;

const LANDING_COPY = [
  {
    locale: "ko",
    steps: ["오늘 할 일", "집중", "기록"],
    start: "시작하기",
  },
  {
    locale: "en",
    steps: ["Today's tasks", "Focus", "Activity"],
    start: "Get started",
  },
  {
    locale: "ja",
    steps: ["今日のタスク", "集中", "履歴"],
    start: "はじめる",
  },
  {
    locale: "zh-CN",
    steps: ["今天的任务", "专注", "记录"],
    start: "开始使用",
  },
];

const SERVICE_LINKS = [
  ["개인정보 처리방침", "/privacy"],
  ["이용약관", "/terms"],
  ["고객지원", "/support"],
];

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

async function seriousViolations(page, selector) {
  await settle(page);
  const { violations } = await new AxeBuilder({ page })
    .include(selector)
    .withTags(WCAG_TAGS)
    .analyze();
  return violations
    .filter((violation) => ["serious", "critical"].includes(violation.impact))
    .flatMap((violation) =>
      violation.nodes.map((node) => `${violation.id}: ${node.target.join(" ")}`)
    );
}

/** Text a person can see or hear: rendered text and naming attributes. */
function pageWording(page) {
  return page.evaluate(() => {
    const attributes = ["aria-label", "alt", "title", "placeholder"];
    const named = [...document.querySelectorAll(
      attributes.map((name) => `[${name}]`).join(", "),
    )].flatMap((element) =>
      attributes.map((name) => element.getAttribute(name) ?? "")
    );
    return [document.title, document.body.innerText, ...named].join("\n");
  });
}

async function expectServiceLinks(navigation) {
  const links = navigation.getByRole("link");
  await expect(links).toHaveCount(SERVICE_LINKS.length);
  for (const [index, [name, href]] of SERVICE_LINKS.entries()) {
    await expect(links.nth(index)).toHaveAccessibleName(name);
    await expect(links.nth(index)).toHaveAttribute("href", href);
  }
}

test.describe("signed-out landing", () => {
  test.use({ signedIn: false });

  for (const copy of LANDING_COPY) {
    test(`the second section shows the working flow in ${copy.locale}`, async ({ page }) => {
      await page.addInitScript((locale) => {
        localStorage.setItem("molip.locale", locale);
      }, copy.locale);
      await page.goto("/");
      const flow = page.locator("#intro-flow");
      await flow.scrollIntoViewIfNeeded();

      await expect(
        flow.getByRole("listitem").getByRole("heading", { level: 3 }),
      ).toHaveText(copy.steps);
      const start = flow.getByRole("button", { name: copy.start });
      await expect(start).toBeVisible();
      expect(await pageWording(page)).not.toMatch(UNRELEASED_NAMES);

      await start.click();
      await expect(page).toHaveURL(/\/login$/);
    });
  }

  test("the footer links the privacy, terms and support pages", async ({ page }) => {
    await page.goto("/");
    const footer = page.getByRole("contentinfo");
    await footer.scrollIntoViewIfNeeded();
    await expectServiceLinks(
      footer.getByRole("navigation", { name: "서비스 정보" }),
    );

    await footer.getByRole("link", { name: "고객지원" }).click();
    await expect(page).toHaveURL(/\/support$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("the flow and the footer fit the screen and pass axe", async ({ page }) => {
    await page.goto("/");
    for (const selector of ["#intro-flow", ".intro-footer"]) {
      await page.locator(selector).scrollIntoViewIfNeeded();
      const outside = await page.locator(selector).evaluate((root) =>
        [root, ...root.querySelectorAll("*")]
          .filter((element) => {
            const box = element.getBoundingClientRect();
            return box.width > 0
              && (box.left < -0.5 || box.right > window.innerWidth + 0.5);
          })
          .map((element) => element.className || element.tagName)
      );
      expect(outside).toEqual([]);
      expect(await seriousViolations(page, selector)).toEqual([]);
    }
  });

  test("every public route shares the image without the GPT preview", async ({ page }) => {
    for (const path of ["/", "/privacy", "/terms", "/support"]) {
      await page.goto(path);
      await expect(page.locator('meta[property="og:image"]'))
        .toHaveAttribute("content", SHARE_IMAGE);
      await expect(page.locator('meta[name="twitter:image"]'))
        .toHaveAttribute("content", SHARE_IMAGE);
    }
  });
});

test("settings lists support after privacy and terms", async ({ page }) => {
  await openView(page, "/settings");
  await expectServiceLinks(
    page.getByRole("navigation", { name: "서비스 정보" }),
  );
  // The GPT connection stays until the feature is removed.
  await expect(page.getByRole("heading", { name: "GPT 연결" })).toBeVisible();
});
