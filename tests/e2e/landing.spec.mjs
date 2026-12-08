import { readFile } from "node:fs/promises";

import AxeBuilder from "@axe-core/playwright";

import { expect, openView, test } from "./support/fixtures.mjs";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const SHARE_IMAGE = "https://www.molip.app/og-seo.png";
// Features that are not public stay off the landing in every language.
const UNRELEASED_NAMES = /ChatGPT|GPT|Codex|MCP|OpenAI/i;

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

/** Text a person can see or hear: rendered text and naming attributes, plus
 * the head's metadata and structured data that search results and link
 * previews show. */
function pageWording(page) {
  return page.evaluate(() => {
    const attributes = ["aria-label", "alt", "title", "placeholder"];
    const named = [...document.querySelectorAll(
      attributes.map((name) => `[${name}]`).join(", "),
    )].flatMap((element) =>
      attributes.map((name) => element.getAttribute(name) ?? "")
    );
    const metadata = [...document.head.querySelectorAll("meta[content]")]
      .map((meta) => meta.getAttribute("content"));
    const structured = [...document.querySelectorAll(
      'script[type="application/ld+json"]',
    )].map((script) => script.textContent);
    return [
      document.title,
      document.body.innerText,
      ...named,
      ...metadata,
      ...structured,
    ].join("\n");
  });
}

/** The Content-Security-Policy that vercel.json sends with every page. */
async function deployedPolicy() {
  const vercel = JSON.parse(
    await readFile(new URL("../../vercel.json", import.meta.url), "utf8"),
  );
  const policy = vercel.headers
    .flatMap((rule) => rule.headers)
    .find((header) => header.key === "Content-Security-Policy")?.value;
  if (!policy) throw new Error("vercel.json sends no Content-Security-Policy.");
  return policy;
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
    const navigation = footer.getByRole("navigation", { name: "서비스 정보" });
    await expectServiceLinks(navigation);

    // Korean privacy guidance: the privacy policy link on a first screen is
    // set apart from the links beside it, here by weight and colour.
    const styles = await navigation.getByRole("link").evaluateAll((links) =>
      links.map((link) => {
        const style = getComputedStyle(link);
        return { weight: Number(style.fontWeight), color: style.color };
      })
    );
    const [privacy, ...others] = styles;
    for (const other of others) {
      expect(privacy.weight).toBeGreaterThan(other.weight);
      expect(privacy.color).not.toBe(other.color);
    }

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

  test("the manifest and its icons load under the deployed CSP", async ({ page, baseURL }) => {
    // vite preview sends no headers, so the document gets the deployed policy.
    const policy = await deployedPolicy();
    await page.route(`${new URL(baseURL).origin}/`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), "content-security-policy": policy },
      });
    });
    const violations = [];
    page.on("console", (message) => {
      if (message.type() === "error" && /Content Security Policy/i.test(message.text())) {
        violations.push(message.text());
      }
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    const manifestUrl = new URL(
      await page.locator('link[rel="manifest"]').getAttribute("href"),
      page.url(),
    );
    const manifestResponse = await page.request.get(manifestUrl.href);
    expect(manifestResponse.status()).toBe(200);
    expect(manifestResponse.headers()["content-type"]).toMatch(/json/);
    const manifest = await manifestResponse.json();

    // Chrome reads the manifest as an install would, under the page's CSP.
    const devtools = await page.context().newCDPSession(page);
    const installInfo = await devtools.send("Page.getAppManifest");
    expect(installInfo.url).toBe(manifestUrl.href);
    expect(installInfo.errors).toEqual([]);
    expect(JSON.parse(installInfo.data)).toEqual(manifest);

    const touchIcon = await page.locator('link[rel="apple-touch-icon"]')
      .getAttribute("href");
    const icons = [
      ...manifest.icons.map((icon) => [new URL(icon.src, manifestUrl).href, icon.sizes]),
      [new URL(touchIcon, page.url()).href, "180x180"],
    ];
    expect(icons).toHaveLength(4);
    for (const [url] of icons) {
      const response = await page.request.get(url);
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toBe("image/png");
    }
    // Drawing them in the page also goes through the policy's img-src.
    const drawn = await page.evaluate((urls) => Promise.all(urls.map((url) =>
      new Promise((resolve) => {
        const image = new Image();
        image.onload = () => resolve(`${image.naturalWidth}x${image.naturalHeight}`);
        image.onerror = () => resolve("failed");
        image.src = url;
      })
    )), icons.map(([url]) => url));
    expect(drawn).toEqual(icons.map(([, sizes]) => sizes));

    const workers = await page.evaluate(async () =>
      (await navigator.serviceWorker.getRegistrations())
        .map((registration) => registration.scope)
    );
    expect(workers).toEqual([]);
    expect(violations).toEqual([]);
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

test("settings shows Molip Roadmap GPT / MCP as coming soon and keeps its disconnect", async ({ page }) => {
  await openView(page, "/settings");
  const connection = page.getByRole("region", { name: "GPT 연결", exact: true });
  await connection.scrollIntoViewIfNeeded();
  await expect(
    connection.getByText("Molip Roadmap GPT / MCP", { exact: true }),
  ).toBeVisible();
  await expect(connection.getByText("준비 중", { exact: true })).toBeVisible();
  // The privacy policy names this button as the way to revoke a connection.
  const disconnect = connection.getByRole("button", {
    name: "GPT 연결 해제",
    exact: true,
  });
  await expect(disconnect).toBeEnabled();
  await expect(disconnect).toHaveAccessibleDescription(
    "이미 연결했다면 GPT가 이 계정에 로드맵을 저장하는 권한을 해제할 수 있습니다.",
  );

  // Neither the name nor the badge is cut off or runs into the button; on a
  // phone the badge wraps under the name instead.
  const layout = await connection.locator(".settings-row-copy").evaluate((copy) => {
    const box = copy.getBoundingClientRect();
    const title = copy.querySelector(".settings-row-title");
    const name = title.querySelector("strong");
    return {
      outside: [...title.children]
        .filter((child) => {
          const inner = child.getBoundingClientRect();
          return inner.left < box.left - 0.5
            || inner.right > box.right + 0.5
            || inner.top < box.top - 0.5
            || inner.bottom > box.bottom + 0.5;
        })
        .map((child) => child.className || child.tagName),
      nameClipped: name.scrollWidth > name.clientWidth,
    };
  });
  expect(layout).toEqual({ outside: [], nameClipped: false });
});
