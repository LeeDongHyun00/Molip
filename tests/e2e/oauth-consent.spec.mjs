import { SUPABASE_URL } from "./support/backend.mjs";
import { expect, test } from "./support/fixtures.mjs";

// The consent screen as the registered production client reaches it: an
// HTTPS redirect and a client name the server sends. A loopback redirect
// cannot get past the API decoder in src/api.ts yet, so its warning is covered
// by tests/oauth-consent-routing.test.mjs and the tests/browser/oauth-consent
// harness instead. Nothing here approves or denies: a decision sends the
// browser to the client, and the fake backend aborts every request that
// leaves the app.

const AUTHORIZATION_ID = "6f1c2a9e-3b7d-4c55-9a10-2f8e4d6b7c31";
const AUTHORIZATION_PATH = `/oauth/authorization/${AUTHORIZATION_ID}`;
// Near the decoder's 120-character limit, with one token too long for a line.
const CLIENT_NAME =
  "Example Assistant Workspace Averyverylongunbrokenclientnamewithoutanyspacestocheckwrapping Preview Build 2026";
const REDIRECT_HOST =
  "callback-receiver-for-the-example-assistant-workspace.region-identifier-label.connector-platform.example";

const COPY = [
  {
    locale: "ko",
    browserLocale: "ko-KR",
    title: "Molip 연결 승인",
    notice: "허용하면 {client}에서 사용자가 확인한 로드맵의 프로젝트·단계·할 일을 이 Molip 계정에 저장할 수 있습니다. Google 비밀번호는 공유되지 않습니다.",
    destination: "승인 후 돌아갈 곳",
  },
  {
    locale: "en",
    browserLocale: "en-US",
    title: "Authorize Molip connection",
    notice: "If allowed, {client} can save the roadmap projects, stages, and tasks you confirmed to this Molip account. Your Google password is never shared.",
    destination: "Return destination",
  },
  {
    locale: "ja",
    browserLocale: "ja-JP",
    title: "Molipとの接続を承認",
    notice: "許可すると、{client}は、あなたが確認したロードマップのプロジェクト・ステージ・タスクをこのMolipアカウントに保存できます。Googleパスワードは共有されません。",
    destination: "承認後の戻り先",
  },
  {
    locale: "zh-CN",
    browserLocale: "zh-CN",
    title: "授权连接Molip",
    notice: "允许后，{client}可将您确认的路线图项目、阶段和待办保存到此Molip账户。不会共享您的Google密码。",
    destination: "授权后返回位置",
  },
];

/** The broker's answer, shaped as decodeOAuthAuthorizationDetails expects. */
function authorizationDetails(world) {
  return {
    authorization_id: AUTHORIZATION_ID,
    client: {
      id: "synthetic-client",
      name: CLIENT_NAME,
      uri: "https://connector.example/",
      logo_uri: null,
    },
    user: { id: world.profile.id, email: world.profile.email },
    scope: "roadmap.write",
    redirect_uri: `https://${REDIRECT_HOST}/oauth/callback`,
  };
}

/** Answers the consent request; the fixture's backend still answers the rest. */
async function serveAuthorization(page, world) {
  const origin = new URL(SUPABASE_URL).origin;
  await page.route(
    (url) =>
      url.origin === origin
      && url.pathname === `/functions/v1/api/api/v1${AUTHORIZATION_PATH}`,
    (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      world.requests.push(`GET ${AUTHORIZATION_PATH}`);
      return route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-expose-headers": "*",
          "content-type": "application/json",
        },
        body: JSON.stringify(authorizationDetails(world)),
      });
    },
  );
}

/**
 * Lines of visible text and naming attributes that contain Hangul.
 * document.title is left out: this page keeps index.html's title in every
 * locale.
 */
function hangulLines(page) {
  return page.evaluate(() => {
    const hangul = /[ᄀ-ᇿ㄰-㆏가-힣]/;
    const attributes = ["aria-label", "title", "placeholder", "alt"];
    const named = [...document.querySelectorAll(
      attributes.map((attribute) => `[${attribute}]`).join(", "),
    )].flatMap((element) =>
      attributes
        .filter((attribute) => element.hasAttribute(attribute))
        .map((attribute) => `${attribute}="${element.getAttribute(attribute)}"`)
    );
    return [...document.body.innerText.split("\n"), ...named]
      .filter((line) => hangul.test(line));
  });
}

/**
 * Horizontal overflow of the page and the panel, and the server-provided
 * text that reaches past the panel's content box.
 */
function overflow(page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const panel = document.querySelector(".oauth-consent-panel");
    const style = getComputedStyle(panel);
    const start = panel.getBoundingClientRect().left + panel.clientLeft;
    const left = start + parseFloat(style.paddingLeft);
    const right = start + panel.clientWidth - parseFloat(style.paddingRight);
    const spills = [...panel.querySelectorAll(
      ".eyebrow, .oauth-client-summary strong, .oauth-consent-details dd, .oauth-consent-notice",
    )].filter((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const text = range.getBoundingClientRect();
      return text.left < left - 1 || text.right > right + 1;
    }).map((element) => element.className || element.tagName.toLowerCase());
    return {
      page: root.scrollWidth - root.clientWidth,
      panel: panel.scrollWidth - panel.clientWidth,
      spills,
    };
  });
}

for (const copy of COPY) {
  test.describe(`${copy.locale} OAuth consent`, () => {
    test.use({
      locale: copy.browserLocale,
      worldOptions: { profile: { locale: copy.locale } },
    });

    test(`a long client name and return host fit the screen in ${copy.locale}`, async ({ page, world }) => {
      await serveAuthorization(page, world);
      await page.goto(`/oauth/consent?authorization_id=${AUTHORIZATION_ID}`);

      const panel = page.locator(".oauth-consent-panel");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(copy.title);
      await expect(page.locator("html")).toHaveAttribute("lang", copy.locale);
      await expect(panel.locator(".eyebrow")).toHaveText(`${CLIENT_NAME} · Molip`);
      await expect(panel.locator(".oauth-client-summary strong")).toHaveText(CLIENT_NAME);
      await expect(panel.locator(".oauth-consent-notice")).toHaveText(
        copy.notice.replace("{client}", CLIENT_NAME),
      );
      const destination = panel.locator(".oauth-consent-details > div").filter({
        has: page.getByText(copy.destination, { exact: true }),
      });
      await expect(destination.locator("dd")).toHaveText(REDIRECT_HOST);
      await expect(destination.locator("dd")).not.toHaveAttribute("aria-describedby");
      await expect(panel.locator(".oauth-consent-actions .primary-button"))
        .not.toHaveAttribute("aria-describedby");
      await expect(panel.locator(".oauth-consent-loopback")).toHaveCount(0);
      await expect(panel.getByText("ChatGPT · Molip")).toHaveCount(0);

      expect(await overflow(page)).toEqual({ page: 0, panel: 0, spills: [] });
      if (copy.locale !== "ko") expect(await hangulLines(page)).toEqual([]);
      expect(world.requests).toContain(`GET ${AUTHORIZATION_PATH}`);
      expect(world.blocked).toEqual([]);
      expect(world.unhandled).toEqual([]);
    });
  });
}
