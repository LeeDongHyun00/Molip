import { SUPABASE_URL } from "./support/backend.mjs";
import { expect, test } from "./support/fixtures.mjs";

// The consent screen as a client reaches it, with the broker's answer stubbed
// here: a long client name with an HTTPS redirect, and the same name with a
// loopback redirect. The server (Edge and database) hands out loopback
// redirects only once the broker accepts loopback clients. The decision
// cases stub approve and deny too and only record where the browser would
// go, because the fake backend aborts every request that leaves the app.

const API_PREFIX = "/functions/v1/api/api/v1";
const AUTHORIZATION_ID = "6f1c2a9e-3b7d-4c55-9a10-2f8e4d6b7c31";
const AUTHORIZATION_PATH = `/oauth/authorization/${AUTHORIZATION_ID}`;
// Near the decoder's 120-character limit, with one token too long for a line.
const CLIENT_NAME =
  "Example Assistant Workspace Averyverylongunbrokenclientnamewithoutanyspacestocheckwrapping Preview Build 2026";
const REDIRECT_HOST =
  "callback-receiver-for-the-example-assistant-workspace.region-identifier-label.connector-platform.example";
const LOOPBACK_HOST = "127.0.0.1:53682";
const WARNING_ID = "oauth-consent-loopback-warning";

const COPY = [
  {
    locale: "ko",
    browserLocale: "ko-KR",
    title: "Molip 연결 승인",
    notice: "허용하면 {client}에서 사용자가 확인한 로드맵의 프로젝트·단계·할 일을 이 Molip 계정에 저장할 수 있습니다. Google 비밀번호는 공유되지 않습니다.",
    destination: "승인 후 돌아갈 곳",
    thisComputer: "이 컴퓨터({host})",
    warning: "허용하면 이 컴퓨터에서 실행 중인 앱이 승인 결과를 받습니다. 직접 시작한 연결이 아니면 허용하지 마세요.",
  },
  {
    locale: "en",
    browserLocale: "en-US",
    title: "Authorize Molip connection",
    notice: "If allowed, {client} can save the roadmap projects, stages, and tasks you confirmed to this Molip account. Your Google password is never shared.",
    destination: "Return destination",
    thisComputer: "This computer ({host})",
    warning: "If you allow this, an app running on this computer receives the authorization result. Don’t allow it unless you started this connection yourself.",
  },
  {
    locale: "ja",
    browserLocale: "ja-JP",
    title: "Molipとの接続を承認",
    notice: "許可すると、{client}は、あなたが確認したロードマップのプロジェクト・ステージ・タスクをこのMolipアカウントに保存できます。Googleパスワードは共有されません。",
    destination: "承認後の戻り先",
    thisComputer: "このコンピューター（{host}）",
    warning: "許可すると、このコンピューターで実行中のアプリが承認結果を受け取ります。ご自身で始めた接続でない場合は許可しないでください。",
  },
  {
    locale: "zh-CN",
    browserLocale: "zh-CN",
    title: "授权连接Molip",
    notice: "允许后，{client}可将您确认的路线图项目、阶段和待办保存到此Molip账户。不会共享您的Google密码。",
    destination: "授权后返回位置",
    thisComputer: "这台电脑（{host}）",
    warning: "允许后，这台电脑上正在运行的应用会收到授权结果。如果这不是您自己发起的连接，请不要允许。",
  },
];

/** The broker's answer, shaped as decodeOAuthAuthorizationDetails expects. */
function authorizationDetails(world, redirectUri) {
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
    redirect_uri: redirectUri,
  };
}

/**
 * Answers the consent request and, for each decision `decisions` names, its
 * POST with that redirect_url; the fixture's backend still answers the rest.
 */
async function serveAuthorization(page, world, redirectUri, decisions = {}) {
  const origin = new URL(SUPABASE_URL).origin;
  const answers = new Map([
    [`GET ${AUTHORIZATION_PATH}`, authorizationDetails(world, redirectUri)],
    ...Object.entries(decisions).map(([decision, redirectUrl]) => [
      `POST ${AUTHORIZATION_PATH}/${decision}`,
      { redirect_url: redirectUrl },
    ]),
  ]);
  await page.route(
    (url) =>
      url.origin === origin
      && url.pathname.startsWith(`${API_PREFIX}${AUTHORIZATION_PATH}`),
    (route) => {
      const request = route.request();
      const call = `${request.method()} ${
        new URL(request.url()).pathname.slice(API_PREFIX.length)
      }`;
      if (!answers.has(call)) return route.fallback();
      world.requests.push(call);
      return route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-expose-headers": "*",
          "content-type": "application/json",
        },
        body: JSON.stringify(answers.get(call)),
      });
    },
  );
}

/**
 * Full URLs of the navigations that leave the app, in order. The fixture
 * aborts them and keeps only their origin and path in world.blocked.
 */
function leavingNavigations(page, baseURL) {
  const appOrigin = new URL(baseURL).origin;
  const targets = [];
  page.on("request", (request) => {
    if (
      request.isNavigationRequest()
      && new URL(request.url()).origin !== appOrigin
    ) {
      targets.push(request.url());
    }
  });
  return targets;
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
 * Horizontal overflow of the page and the panel, and the text that names the
 * client or the destination reaching past the panel's content box.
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
      ".eyebrow, .oauth-client-summary strong, .oauth-consent-details dd, "
        + ".oauth-consent-loopback, .oauth-consent-notice",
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

/** Opens the consent page for `redirectUri` and checks the copy both share. */
async function openConsent(page, world, copy, redirectUri, decisions = {}) {
  await serveAuthorization(page, world, redirectUri, decisions);
  await page.goto(`/oauth/consent?authorization_id=${AUTHORIZATION_ID}`);

  const panel = page.locator(".oauth-consent-panel");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(copy.title);
  await expect(page.locator("html")).toHaveAttribute("lang", copy.locale);
  await expect(panel.locator(".eyebrow")).toHaveText(`${CLIENT_NAME} · Molip`);
  await expect(panel.locator(".oauth-client-summary strong")).toHaveText(CLIENT_NAME);
  await expect(panel.locator(".oauth-consent-notice")).toHaveText(
    copy.notice.replace("{client}", CLIENT_NAME),
  );
  await expect(panel.getByText("ChatGPT · Molip")).toHaveCount(0);
  return {
    panel,
    destination: panel.locator(".oauth-consent-details > div").filter({
      has: page.getByText(copy.destination, { exact: true }),
    }).locator("dd"),
    approve: panel.locator(".oauth-consent-actions .primary-button"),
    deny: panel.locator(".oauth-consent-actions .secondary-button"),
  };
}

/** Nothing overflows, no Korean shows in a translation, no request leaks. */
async function expectFittedAndLocal(page, world, copy) {
  expect(await overflow(page)).toEqual({ page: 0, panel: 0, spills: [] });
  if (copy.locale !== "ko") expect(await hangulLines(page)).toEqual([]);
  expect(world.requests).toContain(`GET ${AUTHORIZATION_PATH}`);
  expect(world.blocked).toEqual([]);
  expect(world.unhandled).toEqual([]);
}

for (const copy of COPY) {
  test.describe(`${copy.locale} OAuth consent`, () => {
    test.use({
      locale: copy.browserLocale,
      worldOptions: { profile: { locale: copy.locale } },
    });

    test(`a long client name and return host fit the screen in ${copy.locale}`, async ({ page, world }) => {
      const { panel, destination, approve } = await openConsent(
        page,
        world,
        copy,
        `https://${REDIRECT_HOST}/oauth/callback`,
      );
      await expect(destination).toHaveText(REDIRECT_HOST);
      await expect(destination).not.toHaveAttribute("aria-describedby");
      await expect(approve).not.toHaveAttribute("aria-describedby");
      await expect(panel.locator(".oauth-consent-loopback")).toHaveCount(0);
      await expectFittedAndLocal(page, world, copy);
    });

    test(`a loopback return names this computer and warns in ${copy.locale}`, async ({ page, world }) => {
      const { panel, destination, approve } = await openConsent(
        page,
        world,
        copy,
        `http://${LOOPBACK_HOST}/callback`,
      );
      await expect(destination).toHaveText(
        copy.thisComputer.replace("{host}", LOOPBACK_HOST),
      );
      const warning = panel.locator(`#${WARNING_ID}`);
      await expect(warning).toBeVisible();
      await expect(warning).toHaveText(copy.warning);
      await expect(destination).toHaveAttribute("aria-describedby", WARNING_ID);
      await expect(approve).toHaveAttribute("aria-describedby", WARNING_ID);
      // Between the details and the notice, so it is read before deciding.
      await expect(panel.locator(
        ".oauth-consent-details + .oauth-consent-loopback + .oauth-consent-notice",
      )).toHaveCount(1);
      await expectFittedAndLocal(page, world, copy);
    });
  });
}

test.describe("ko OAuth consent decisions", () => {
  const [ko] = COPY;
  const httpsShown = `https://${REDIRECT_HOST}/oauth/callback`;
  const loopbackShown = `http://${LOOPBACK_HOST}/callback`;
  test.use({
    locale: ko.browserLocale,
    worldOptions: { profile: { locale: ko.locale } },
  });

  for (const [name, shown, decision, returned] of [
    [
      "approving sends the code to the HTTPS redirect",
      httpsShown,
      "approve",
      `${httpsShown}?code=approved-code&state=state-1`,
    ],
    [
      "approving a loopback request sends the code to this computer",
      loopbackShown,
      "approve",
      `${loopbackShown}?code=approved-code&state=state-1`,
    ],
    [
      "denying sends access_denied to the redirect",
      httpsShown,
      "deny",
      `${httpsShown}?error=access_denied&state=state-1`,
    ],
  ]) {
    test(name, async ({ page, world, baseURL }) => {
      const targets = leavingNavigations(page, baseURL);
      const buttons = await openConsent(page, world, ko, shown, {
        [decision]: returned,
      });
      await buttons[decision].click();

      const { origin, pathname } = new URL(shown);
      await expect.poll(() => world.blocked).toEqual([`GET ${origin}${pathname}`]);
      expect(targets).toEqual([returned]);
      expect(world.requests).toContain(`POST ${AUTHORIZATION_PATH}/${decision}`);
      expect(world.unhandled).toEqual([]);
    });
  }

  test("a decision redirect other than the shown one is blocked for good", async ({ page, world, baseURL }) => {
    const targets = leavingNavigations(page, baseURL);
    const { approve } = await openConsent(page, world, ko, httpsShown, {
      approve: `${loopbackShown}?code=x&state=y`,
    });
    await approve.click();

    await expect(page.getByRole("alert")).toHaveText(
      "안전하지 않은 OAuth 돌아갈 주소를 차단했습니다.",
    );
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "연결 요청을 확인할 수 없습니다",
    );
    await expect(page.getByRole("button", { name: "허용하고 연결" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "허용하지 않음" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "다시 시도" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Molip 홈으로 이동" })).toBeVisible();
    await expect(page).toHaveURL(
      new URL(`/oauth/consent?authorization_id=${AUTHORIZATION_ID}`, baseURL).href,
    );
    expect(targets).toEqual([]);
    expect(world.blocked).toEqual([]);
    expect(world.requests).toContain(`POST ${AUTHORIZATION_PATH}/approve`);
    expect(world.unhandled).toEqual([]);
  });
});
