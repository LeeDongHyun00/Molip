import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

function memoryStorage() {
  const values = new Map();
  return {
    values,
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: (key) => values.delete(key),
    },
  };
}

async function withVite(run) {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  try {
    return await run(vite);
  } finally {
    await vite.close();
  }
}

/** Runs `run(assigned)` with a window whose location.assign only records. */
async function withRecordedNavigation(run) {
  const assigned = [];
  const hadWindow = Object.hasOwn(globalThis, "window");
  const previousWindow = globalThis.window;
  globalThis.window = {
    location: { assign: (url) => assigned.push(url) },
  };
  try {
    return await run(assigned);
  } finally {
    if (hadWindow) {
      globalThis.window = previousWindow;
    } else {
      delete globalThis.window;
    }
  }
}

/** React's text escaping, so expected copy can be found in static markup. */
function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");
}

// [redirect, host shown on the consent screen, loopback]
const ACCEPTED_REDIRECTS = [
  ["http://localhost:53682/callback", "localhost:53682", true],
  ["http://localhost/callback", "localhost", true],
  ["http://127.0.0.1:1/callback", "127.0.0.1:1", true],
  ["http://[::1]:65535/callback", "[::1]:65535", true],
  ["http://127.0.0.1:8080/callback?x=1", "127.0.0.1:8080", true],
  ["http://localhost?state=x", "localhost", true],
  // Accepted, and the browser still lands on localhost.
  ["http://localhost?@evil.example/", "localhost", true],
  ["http://localhost/\\evil.example", "localhost", true],
  ["https://chatgpt.com/connector_platform_oauth_redirect", "chatgpt.com", false],
  ["https://chat.openai.com/aip/callback", "chat.openai.com", false],
  ["https://connector.example:8443/oauth/callback?state=x", "connector.example:8443", false],
  // HTTPS keeps today's rule for every host; the loopback flag is only for
  // display and follows the parsed name, so look-alikes still get the warning.
  ["https://localhost:8443/cb", "localhost:8443", true],
  ["https://LOCALHOST/cb", "localhost", true],
  ["https://127.1/cb", "127.0.0.1", true],
];

const INVALID_REDIRECT = "OAuth 클라이언트의 돌아갈 주소가 올바르지 않습니다.";
const BLOCKED_REDIRECT = "안전하지 않은 OAuth 돌아갈 주소를 차단했습니다.";

// [redirect, the error redirectToClient throws for it]
const REJECTED_REDIRECTS = [
  ["http://localhost.example.com/cb", BLOCKED_REDIRECT],
  ["http://user@localhost:8080/cb", BLOCKED_REDIRECT],
  ["http://user:pw@127.0.0.1/cb", BLOCKED_REDIRECT],
  ["http://localhost:8080@evil.example/cb", BLOCKED_REDIRECT],
  // Look-alikes of the loopback hosts. The URL parser folds most of them into
  // the canonical name, so only the exact spelling may use plain http.
  ["http://LOCALHOST:8080/cb", BLOCKED_REDIRECT],
  ["http://Localhost/cb", BLOCKED_REDIRECT],
  ["http://localhost./cb", BLOCKED_REDIRECT],
  ["http://127.0.0.1./cb", BLOCKED_REDIRECT],
  ["http://127.1:8080/cb", BLOCKED_REDIRECT],
  ["http://0x7f.0.0.1/cb", BLOCKED_REDIRECT],
  ["http://2130706433/cb", BLOCKED_REDIRECT],
  ["http://[0:0:0:0:0:0:0:1]/cb", BLOCKED_REDIRECT],
  ["http://[::ffff:127.0.0.1]/cb", BLOCKED_REDIRECT],
  ["http://%6Cocalhost/cb", BLOCKED_REDIRECT],
  ["http://localhost\\@evil.example/cb", BLOCKED_REDIRECT],
  ["http://local\thost/cb", BLOCKED_REDIRECT],
  ["http://localhost\n:8080/cb", BLOCKED_REDIRECT],
  [" http://localhost/cb", BLOCKED_REDIRECT],
  ["http:/localhost/cb", BLOCKED_REDIRECT],
  ["http://localhost:/cb", BLOCKED_REDIRECT],
  ["http://localhost:0/cb", BLOCKED_REDIRECT],
  ["http://localhost:080/cb", BLOCKED_REDIRECT],
  ["http://localhost:00080/cb", BLOCKED_REDIRECT],
  ["http://localhost:00000/cb", BLOCKED_REDIRECT],
  ["http:////localhost/", BLOCKED_REDIRECT],
  ["http:\\\\localhost/", BLOCKED_REDIRECT],
  ["\u0000http://localhost/", BLOCKED_REDIRECT],
  ["http://ｌｏｃａｌｈｏｓｔ/", BLOCKED_REDIRECT],
  ["http://localhost%2e/", BLOCKED_REDIRECT],
  ["http://0.0.0.0/", BLOCKED_REDIRECT],
  ["http://[::]/", BLOCKED_REDIRECT],
  ["http://[::ffff:7f00:1]/", BLOCKED_REDIRECT],
  ["http://127.0.0.2/cb", BLOCKED_REDIRECT],
  ["http://evil.example/cb", BLOCKED_REDIRECT],
  ["http://localhost:8080/cb#frag", BLOCKED_REDIRECT],
  ["HTTP://localhost/cb", BLOCKED_REDIRECT],
  ["https://user@chatgpt.com/cb", BLOCKED_REDIRECT],
  ["https://user:pw@chatgpt.com/cb", BLOCKED_REDIRECT],
  ["https://chatgpt.com/cb#frag", BLOCKED_REDIRECT],
  // An empty fragment leaves url.hash empty, so the raw text decides.
  ["http://localhost/cb#", BLOCKED_REDIRECT],
  ["https://chatgpt.com/cb#", BLOCKED_REDIRECT],
  [`https://connector.example/${"a".repeat(2_048)}`, BLOCKED_REDIRECT],
  ["ftp://localhost/cb", BLOCKED_REDIRECT],
  ["ws://localhost/cb", BLOCKED_REDIRECT],
  ["javascript:alert(1)", BLOCKED_REDIRECT],
  ["data:text/html,x", BLOCKED_REDIRECT],
  ["file:///etc/passwd", BLOCKED_REDIRECT],
  ["http://localhost:99999/cb", INVALID_REDIRECT],
  ["", INVALID_REDIRECT],
  ["not a url", INVALID_REDIRECT],
];

test("OAuth client redirects allow HTTPS anywhere and plain http only for exact loopback hosts", async () => {
  await withVite(async (vite) => {
    const { parseOAuthClientRedirect } = await vite.ssrLoadModule(
      "/src/oauthConsent.ts",
    );

    for (const [value, host, loopback] of ACCEPTED_REDIRECTS) {
      const redirect = parseOAuthClientRedirect(value);
      assert.ok(redirect, `accepts ${JSON.stringify(value)}`);
      assert.equal(redirect.url.href, new URL(value).href, value);
      assert.equal(redirect.host, host, value);
      assert.equal(redirect.loopback, loopback, value);
    }
    for (const [value] of REJECTED_REDIRECTS) {
      assert.equal(
        parseOAuthClientRedirect(value),
        null,
        `rejects ${JSON.stringify(value)}`,
      );
    }
    for (const value of [undefined, null, 42, {}]) {
      assert.equal(parseOAuthClientRedirect(value), null);
    }

    // The same length ceiling as the API decoder.
    const base = "https://connector.example/";
    assert.ok(parseOAuthClientRedirect(base + "a".repeat(2_048 - base.length)));
    assert.equal(
      parseOAuthClientRedirect(base + "a".repeat(2_049 - base.length)),
      null,
    );
  });
});

test("redirectToClient navigates only to redirects the shared rule accepts", async () => {
  await withVite(async (vite) => {
    const { redirectToClient } = await vite.ssrLoadModule(
      "/src/OAuthConsentPage.tsx",
    );
    await withRecordedNavigation(async (assigned) => {
      for (const [value, host] of ACCEPTED_REDIRECTS) {
        assigned.length = 0;
        redirectToClient(value, value);
        assert.deepEqual(assigned, [new URL(value).href], value);
        assert.equal(new URL(assigned[0]).host, host, `${value} lands on ${host}`);
      }
      assigned.length = 0;
      for (const [value, message] of REJECTED_REDIRECTS) {
        assert.throws(
          () => redirectToClient(value, value),
          { message },
          JSON.stringify(value),
        );
      }
      assert.deepEqual(assigned, [], "a rejected redirect must never navigate");
    });
  });
});

test("redirectToClient sends a decision only to the redirect the screen showed", async () => {
  await withVite(async (vite) => {
    const { redirectToClient } = await vite.ssrLoadModule(
      "/src/OAuthConsentPage.tsx",
    );
    const shownHttps = "https://connector.example/oauth/callback";
    const shownLoopback = "http://127.0.0.1:53682/callback";
    await withRecordedNavigation(async (assigned) => {
      // [returned by the broker, shown on the screen]
      for (const [returned, shown] of [
        ["http://127.0.0.1:53682/callback?code=c1&state=s1", shownHttps],
        ["http://127.0.0.1:53683/callback?code=c1&state=s1", shownLoopback],
        ["http://localhost:53682/callback?code=c1&state=s1", shownLoopback],
        ["http://127.0.0.1:53682/other?code=c1&state=s1", shownLoopback],
        ["https://connector.example/other?code=c1&state=s1", shownHttps],
        ["https://evil.example/oauth/callback?code=c1&state=s1", shownHttps],
        [`${shownHttps}?code=c1&state=s1`, "http://LOCALHOST/cb"],
        [`${shownHttps}?code=c1&state=s1`, "not a url"],
        // Only the scheme differs.
        ["https://127.0.0.1:53682/callback?code=c1", shownLoopback],
        ["https://localhost/callback?code=c1", "http://localhost/callback"],
        ["http://localhost/callback?code=c1", "https://localhost/callback"],
        // A longer path on the same origin.
        ["https://connector.example/oauth/callbackx?code=c1", shownHttps],
        ["https://connector.example/oauth/callback/?code=c1", shownHttps],
        // A path-less redirect is not a prefix of another host.
        ["https://connector.example.evil.example/?code=c1", "https://connector.example"],
        // A shown redirect the rule rejects allows nothing.
        ["http://localhost/callback?code=c1", "http://LOCALHOST/callback"],
      ]) {
        assert.throws(
          () => redirectToClient(returned, shown),
          { message: BLOCKED_REDIRECT },
          `${returned} after showing ${shown}`,
        );
      }
      assert.throws(
        () => redirectToClient("not a url", shownHttps),
        { message: INVALID_REDIRECT },
      );
      assert.deepEqual(assigned, [], "a mismatched redirect must never navigate");

      // The broker adds code and state (or an error) to the query only.
      for (const [returned, shown] of [
        [`${shownHttps}?code=c1&state=s1`, shownHttps],
        [`${shownHttps}?error=access_denied&state=s1`, shownHttps],
        [`${shownLoopback}?code=c1&state=s1`, shownLoopback],
        ["http://[::1]:8080/cb?code=c1", "http://[::1]:8080/cb"],
      ]) {
        assigned.length = 0;
        redirectToClient(returned, shown);
        assert.deepEqual(assigned, [returned], returned);
      }
    });
  });
});

// The consent copy as each locale must show it. `{client}` is the client name
// and `{host}` the redirect host, both server values.
const CONSENT_COPY = {
  ko: {
    title: "Molip 연결 승인",
    notice: "허용하면 {client}에서 사용자가 확인한 로드맵의 프로젝트·단계·할 일을 이 Molip 계정에 저장할 수 있습니다. Google 비밀번호는 공유되지 않습니다.",
    thisComputer: "이 컴퓨터({host})",
    warning: "허용하면 이 컴퓨터에서 실행 중인 앱이 승인 결과를 받습니다. 직접 시작한 연결이 아니면 허용하지 마세요.",
  },
  en: {
    title: "Authorize Molip connection",
    notice: "If allowed, {client} can save the roadmap projects, stages, and tasks you confirmed to this Molip account. Your Google password is never shared.",
    thisComputer: "This computer ({host})",
    warning: "If you allow this, an app running on this computer receives the authorization result. Don’t allow it unless you started this connection yourself.",
  },
  ja: {
    title: "Molipとの接続を承認",
    notice: "許可すると、{client}は、あなたが確認したロードマップのプロジェクト・ステージ・タスクをこのMolipアカウントに保存できます。Googleパスワードは共有されません。",
    thisComputer: "このコンピューター（{host}）",
    warning: "許可すると、このコンピューターで実行中のアプリが承認結果を受け取ります。ご自身で始めた接続でない場合は許可しないでください。",
  },
  "zh-CN": {
    title: "授权连接Molip",
    notice: "允许后，{client}可将您确认的路线图项目、阶段和待办保存到此Molip账户。不会共享您的Google密码。",
    thisComputer: "这台电脑（{host}）",
    warning: "允许后，这台电脑上正在运行的应用会收到授权结果。如果这不是您自己发起的连接，请不要允许。",
  },
};

test("OAuth consent panel names the requesting client and warns before a loopback return in every locale", async () => {
  await withVite(async (vite) => {
    const { messages } = await vite.ssrLoadModule("/src/locales/index.ts");
    const { configureI18nRuntime } = await vite.ssrLoadModule(
      "/src/i18nRuntime.js",
    );
    const { OAuthAuthorizationPanel } = await vite.ssrLoadModule(
      "/src/OAuthConsentPage.tsx",
    );
    const render = (name, redirectUri) =>
      renderToStaticMarkup(
        React.createElement(OAuthAuthorizationPanel, {
          busy: false,
          details: {
            authorization_id: "request-1",
            redirect_uri: redirectUri,
            client: {
              id: "registered-client",
              name,
              uri: "https://connector.example/",
              logo_uri: null,
            },
            user: { id: "user-1", email: "owner@example.com" },
            scope: "roadmap.write",
          },
          error: "",
          onApprove: () => undefined,
          onDeny: () => undefined,
          onOtherAccount: () => undefined,
        }),
      );
    const warningId = 'id="oauth-consent-loopback-warning"';
    const describedByWarning = 'aria-describedby="oauth-consent-loopback-warning"';

    try {
      for (const [locale, copy] of Object.entries(CONSENT_COPY)) {
        configureI18nRuntime(messages, locale);
        const notice = (client) =>
          escapeHtml(copy.notice.replace("{client}", client));

        const hosted = render(
          "Example Assistant",
          "https://connector.example/oauth/callback",
        );
        assert.ok(hosted.includes(escapeHtml(copy.title)), locale);
        assert.ok(
          hosted.includes('<p class="eyebrow">Example Assistant · Molip</p>'),
          `${locale}: the eyebrow names the client`,
        );
        assert.ok(hosted.includes("<dd>connector.example</dd>"), locale);
        assert.ok(hosted.includes(notice("Example Assistant")), locale);
        assert.ok(!hosted.includes("ChatGPT · Molip"), locale);
        assert.ok(!hosted.includes(warningId), locale);
        assert.ok(!hosted.includes(describedByWarning), locale);
        assert.ok(!hosted.includes(escapeHtml(copy.warning)), locale);
        assert.ok(
          !hosted.includes(escapeHtml(copy.thisComputer.split("{host}")[0])),
          locale,
        );
        if (locale !== "ko") {
          assert.doesNotMatch(hosted, /[ᄀ-ᇿ㄰-㆏가-힣]/u, locale);
        }

        for (const [redirectUri, host] of [
          ["http://127.0.0.1:53682/callback", "127.0.0.1:53682"],
          ["http://[::1]:8080/cb", "[::1]:8080"],
          ["http://localhost:3000/cb", "localhost:3000"],
        ]) {
          const local = render("Example CLI", redirectUri);
          const label = escapeHtml(copy.thisComputer.replace("{host}", host));
          assert.ok(
            local.includes('<p class="eyebrow">Example CLI · Molip</p>'),
            `${locale}: ${redirectUri}`,
          );
          assert.ok(
            local.includes(`<dd ${describedByWarning}>${label}</dd>`),
            `${locale}: ${redirectUri} is shown as this computer`,
          );
          assert.ok(
            local.includes(
              `<p class="oauth-consent-loopback" ${warningId}>`
                + `${escapeHtml(copy.warning)}</p>`,
            ),
            `${locale}: ${redirectUri} shows the warning`,
          );
          assert.ok(
            local.includes(
              `<button class="primary-button" type="button" ${describedByWarning}>`,
            ),
            `${locale}: approving is described by the warning`,
          );
          assert.ok(
            local.indexOf(warningId) > local.indexOf("</dl>")
              && local.indexOf(warningId) < local.indexOf("oauth-consent-notice"),
            `${locale}: the warning follows the details`,
          );
          assert.ok(local.includes(notice("Example CLI")), locale);
          if (locale !== "ko") {
            assert.doesNotMatch(local, /[ᄀ-ᇿ㄰-㆏가-힣]/u, locale);
          }
        }

        // Server values are text, never markup.
        const hostile = render(
          "<img src=x onerror=alert(1)>",
          "https://connector.example/cb",
        );
        assert.doesNotMatch(hostile, /<img src=x/);
        assert.equal(
          hostile.split("&lt;img src=x onerror=alert(1)&gt;").length - 1,
          3,
          `${locale}: eyebrow, client summary and notice escape the name`,
        );
      }
    } finally {
      configureI18nRuntime(messages, "ko");
    }
  });
});

test("OAuth consent routing accepts its canonical path and a safe ID", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const consent = await vite.ssrLoadModule("/src/oauthConsent.ts");
    const id = "29a6ca14-d383-4ac8-a2fb_token.v1~safe";
    const target = `https://www.molip.app/oauth/consent?authorization_id=${id}`;

    assert.equal(consent.isOAuthConsentPath("/oauth/consent"), true);
    assert.equal(consent.isOAuthConsentPath("/oauth/consent/"), true);
    assert.equal(consent.isOAuthConsentPath("/OAuth/consent"), false);
    assert.equal(consent.isSafeOAuthAuthorizationId(id), true);
    assert.equal(consent.isSafeOAuthAuthorizationId("unsafe/value"), false);
    assert.equal(consent.isSafeOAuthAuthorizationId("x".repeat(513)), false);
    assert.equal(
      consent.canonicalOAuthConsentReturnTarget(
        target,
        "https://www.molip.app",
      ),
      consent.oauthConsentReturnTarget("https://www.molip.app", id),
    );
    assert.equal(
      consent.canonicalOAuthConsentReturnTarget(
        "https://evil.example/oauth/consent?authorization_id=safe",
        "https://www.molip.app",
      ),
      null,
    );
    assert.equal(
      consent.canonicalOAuthConsentReturnTarget(
        `${target}&next=https%3A%2F%2Fevil.example`,
        "https://www.molip.app",
      ),
      null,
    );
    assert.equal(
      consent.canonicalOAuthConsentReturnTarget(
        `${target}&authorization_id=second`,
        "https://www.molip.app",
      ),
      null,
    );
  } finally {
    await vite.close();
  }
});

test("OAuth consent request survives a Google redirect for ten minutes only", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const consent = await vite.ssrLoadModule("/src/oauthConsent.ts");
    const { storage, values } = memoryStorage();
    const now = 1_800_000_000_000;
    const location = {
      origin: "https://www.molip.app",
      pathname: "/oauth/consent",
      search: "?authorization_id=auth-request_1",
    };

    assert.deepEqual(
      consent.resolveOAuthConsentRequest(location, storage, now),
      { authorizationId: "auth-request_1", source: "query" },
    );
    assert.deepEqual(
      consent.resolveOAuthConsentRequest(
        { ...location, search: "?code=supabase-pkce-code" },
        storage,
        now + consent.OAUTH_CONSENT_RETURN_TTL_MS - 1,
      ),
      { authorizationId: "auth-request_1", source: "storage" },
    );
    assert.deepEqual(
      consent.resolveOAuthConsentRequest(
        { ...location, search: "" },
        storage,
        now + consent.OAUTH_CONSENT_RETURN_TTL_MS + 1,
      ),
      { authorizationId: null, reason: "missing" },
    );
    assert.equal(values.size, 0);

    consent.rememberOAuthConsentAuthorization("old-request", storage, now);
    assert.deepEqual(
      consent.resolveOAuthConsentRequest(
        { ...location, search: "?authorization_id=bad/value" },
        storage,
        now + 1,
      ),
      { authorizationId: null, reason: "invalid" },
    );
    assert.equal(values.size, 0, "an invalid explicit request must clear stale state");
  } finally {
    await vite.close();
  }
});

test("OAuth consent panel exposes the account, scopes, callback host, and decisions", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { OAuthAuthorizationPanel } = await vite.ssrLoadModule(
      "/src/OAuthConsentPage.tsx",
    );
    const markup = renderToStaticMarkup(
      React.createElement(OAuthAuthorizationPanel, {
        busy: false,
        details: {
          authorization_id: "request-1",
          redirect_uri: "https://chat.openai.com/aip/callback",
          client: {
            id: "registered-client",
            name: "Molip Roadmap GPT",
            uri: "https://chatgpt.com/",
            logo_uri: "https://www.molip.app/icon.svg",
          },
          user: { id: "user-1", email: "owner@example.com" },
          scope: "roadmap.write",
        },
        error: "",
        onApprove: () => undefined,
        onDeny: () => undefined,
        onOtherAccount: () => undefined,
      }),
    );

    assert.match(markup, /id="oauth-consent-title"/);
    assert.match(markup, /Molip Roadmap GPT/);
    assert.match(markup, /owner@example\.com/);
    assert.match(markup, /roadmap\.write/);
    assert.match(markup, /chat\.openai\.com/);
    assert.match(markup, /허용하고 연결/);
    assert.match(markup, /허용하지 않음/);
    assert.match(markup, /다른 Molip 계정으로 연결/);
    assert.match(markup, /href="\/privacy"/);
    assert.match(markup, /href="\/terms"/);
  } finally {
    await vite.close();
  }
});

test("OAuth consent uses the Molip session broker and manual redirects", async () => {
  const [main, page, api, config, html] = await Promise.all([
    readFile(new URL("../src/main.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/OAuthConsentPage.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/api.ts", import.meta.url), "utf8"),
    readFile(new URL("../supabase/config.toml", import.meta.url), "utf8"),
    readFile(new URL("../index.html", import.meta.url), "utf8"),
  ]);

  assert.ok(
    main.indexOf("{oauthConsentPage")
      < main.indexOf(": legalPage ? <LegalPage"),
    "OAuth consent must render before legal and app surfaces",
  );
  assert.match(page, /api\.oauthAuthorization\(authorizationId/);
  assert.match(page, /api\.approveOAuthAuthorization\(authorizationId/);
  assert.match(page, /api\.denyOAuthAuthorization\(authorizationId/);
  assert.doesNotMatch(page, /auth\.oauth|VITE_MOLIP_GPT_OAUTH_CLIENT_ID/);
  assert.match(page, /window\.location\.assign\(target\.toString\(\)\)/);
  assert.match(
    page,
    /\|\| !parseOAuthClientRedirect\(details\.redirect_uri\)/,
    "the loaded request must pass the same redirect rule as the final redirect",
  );
  assert.match(
    page,
    /redirectToClient\(response\.redirect_url, details\.redirect_uri\);\s*setPhase\("redirecting"\);/,
    "a decision navigates before it shows the redirecting state",
  );
  assert.match(api, /loginWithGoogle\([\s\S]*?optionalReturnTarget\?: string/);
  assert.match(api, /canonicalOAuthConsentReturnTarget/);
  assert.match(api, /`\/oauth\/authorization\/\$\{encodeURIComponent\(authorizationId\)\}`/);
  assert.match(api, /body: JSON\.stringify\(\{\}\)/);
  assert.doesNotMatch(config, /\[auth\.oauth_server\]/);
  assert.match(
    html,
    /<meta name="referrer" content="no-referrer" \/>/,
    "the opaque authorization id must never be sent in a Referer header",
  );
});
