import { EMPTY_ACCOUNT, PLAN_GENERATION } from "./support/backend.mjs";
import { expect, test } from "./support/fixtures.mjs";

// What a translated screen must not show: Hangul in rendered text or in the
// attributes that name things. The language picker writes "한국어" in Korean
// on purpose; everything else on these screens is copy or typed in English.
const COPY = [
  {
    locale: "en",
    browserLocale: "en-US",
    goalHeading: "Write a goal, get a plan",
    otherWays: "Start another way",
    pasteRow: "Paste a plan you already made",
    pasteHeading: "Import a plan you already made",
    deviceRow: "Create on this device only",
    basicRow: "Start with a basic draft, no AI",
    unsupported: "This browser cannot use the GPU. You can still import using the format and copy the plan prompt.",
    source: "Original plan",
    organize: "Organize into the format",
    unreadable: "This text can’t be read as the format directly. Organize it with the browser AI or use the ‘# project / ## stage / - task’ format.",
    quota: "5 left today",
    endonym: "English",
    gptHeading: "GPT connection",
    comingSoon: "Coming soon",
    disconnect: "Disconnect GPT",
  },
  {
    locale: "ja",
    browserLocale: "ja-JP",
    goalHeading: "目標を書けば計画になります",
    otherWays: "ほかの方法で始める",
    pasteRow: "作成済みの計画を貼り付ける",
    pasteHeading: "作成済みの計画を取り込む",
    deviceRow: "この端末だけで作成",
    basicRow: "AIなしで基本の下書きから始める",
    unsupported: "このブラウザではGPUを使えません。形式に沿った取り込みと計画用プロンプトのコピーは使えます。",
    source: "元の計画",
    organize: "形式に整理",
    unreadable: "この文章はそのままでは形式として読み取れません。ブラウザAIで整理するか、「# プロジェクト / ## ステージ / - タスク」の形式を使ってください。",
    quota: "今日はあと5回",
    endonym: "日本語",
    gptHeading: "GPT連携",
    comingSoon: "準備中",
    disconnect: "GPT連携を解除",
  },
  {
    locale: "zh-CN",
    browserLocale: "zh-CN",
    goalHeading: "写下目标，就能变成计划",
    otherWays: "用其他方式开始",
    pasteRow: "粘贴已有计划",
    pasteHeading: "导入已有计划",
    deviceRow: "仅在本设备上生成",
    basicRow: "不用AI，从基础草稿开始",
    unsupported: "此浏览器无法使用GPU。仍可按格式导入和复制计划提示词。",
    source: "原始计划",
    organize: "按格式整理",
    unreadable: "这段内容无法直接按格式读取。请用浏览器AI整理，或使用“# 项目 / ## 阶段 / - 任务”格式。",
    quota: "今天还剩5次",
    endonym: "简体中文",
    gptHeading: "GPT连接",
    comingSoon: "即将推出",
    disconnect: "解除GPT连接",
  },
];

/** Lines of visible text and naming attributes that contain Hangul. */
function hangulLines(page) {
  return page.evaluate(() => {
    const hangul = /[ᄀ-ᇿ㄰-㆏가-힣]/;
    let text = document.body.innerText;
    for (const name of document.querySelectorAll('.language-option strong[lang="ko"]')) {
      text = text.replace(name.textContent, "");
    }
    const attributes = ["aria-label", "title", "placeholder", "alt"];
    const named = [...document.querySelectorAll(
      attributes.map((attribute) => `[${attribute}]`).join(", "),
    )].flatMap((element) =>
      attributes
        .filter((attribute) => element.hasAttribute(attribute))
        .map((attribute) => `${attribute}="${element.getAttribute(attribute)}"`)
    );
    return [document.title, ...text.split("\n"), ...named]
      .filter((line) => hangul.test(line));
  });
}

/** Closed <details> hide their labels from innerText; open them for the scan. */
async function openDetails(page) {
  await page.evaluate(() => {
    for (const details of document.querySelectorAll("details")) details.open = true;
  });
}

function expectLocalOnly(world) {
  expect(world.blocked).toEqual([]);
  expect(world.unhandled).toEqual([]);
}

for (const copy of COPY) {
  test.describe(`${copy.locale} screens`, () => {
    test.use({
      locale: copy.browserLocale,
      worldOptions: { ...EMPTY_ACCOUNT, profile: { locale: copy.locale } },
    });

    test.beforeEach(async ({ page }) => {
      // A browser without WebGPU: the on-device model reports it cannot run.
      await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, "gpu", {
          configurable: true,
          get: () => undefined,
        });
      });
    });

    test(`/import paste path, unsupported model and errors show no Korean in ${copy.locale}`, async ({ page, world }) => {
      await page.goto("/import");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(copy.goalHeading);
      await expect(page.locator("html")).toHaveAttribute("lang", copy.locale);
      expect(await hangulLines(page)).toEqual([]);

      const otherWays = page.getByRole("region", { name: copy.otherWays });
      await otherWays.getByRole("button", { name: copy.deviceRow }).click();
      await expect(page.getByText(copy.unsupported)).toBeVisible();
      expect(await hangulLines(page)).toEqual([]);

      await otherWays.getByRole("button", { name: copy.pasteRow }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(copy.pasteHeading);
      await openDetails(page);
      expect(await hangulLines(page)).toEqual([]);

      const source = page.getByRole("textbox", { name: copy.source });
      await source.fill("# Launch plan\n- Draft the post\nThis line is a loose sentence.");
      await page.getByRole("button", { name: copy.organize }).click();
      await expect(page.getByRole("alert")).toHaveText(copy.unreadable);
      expect(await hangulLines(page)).toEqual([]);

      await source.fill(
        "# Launch plan\n## Prepare\n- Draft the post\n  Keep it short\n- Pick a date",
      );
      await page.getByRole("button", { name: copy.organize }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Launch plan");
      await openDetails(page);
      expect(await hangulLines(page)).toEqual([]);
      expectLocalOnly(world);
    });

    test.describe("with the server AI", () => {
      test.use({
        worldOptions: {
          ...EMPTY_ACCOUNT,
          profile: { locale: copy.locale },
          planGeneration: PLAN_GENERATION,
        },
      });

      test(`/import first screen and its panels show no Korean in ${copy.locale}`, async ({ page, world }) => {
        await page.goto("/import");
        await expect(page.getByText(copy.quota)).toBeVisible();
        await openDetails(page);
        expect(await hangulLines(page)).toEqual([]);

        const otherWays = page.getByRole("region", { name: copy.otherWays });
        await otherWays.getByRole("button", { name: copy.basicRow }).click();
        await expect(otherWays.getByRole("heading", { name: copy.basicRow })).toBeVisible();
        expect(await hangulLines(page)).toEqual([]);

        await otherWays.getByRole("button", { name: copy.deviceRow }).click();
        await expect(page.getByText(copy.unsupported)).toBeVisible();
        expect(await hangulLines(page)).toEqual([]);
        expectLocalOnly(world);
      });
    });

    test(`/settings shows no Korean except the language name in ${copy.locale}`, async ({ page, world }) => {
      await page.goto("/settings");
      await expect(page.locator("#main-content")).toBeVisible();
      await expect(
        page.locator('.language-option[aria-checked="true"] strong'),
      ).toHaveText(copy.endonym);
      await expect(page.locator('.language-option strong[lang="ko"]')).toHaveText("한국어");
      const connection = page.getByRole("region", { name: copy.gptHeading, exact: true });
      await expect(connection.getByText(copy.comingSoon, { exact: true })).toBeVisible();
      await expect(
        connection.getByRole("button", { name: copy.disconnect, exact: true }),
      ).toBeEnabled();
      expect(await hangulLines(page)).toEqual([]);
      expectLocalOnly(world);
    });
  });
}
