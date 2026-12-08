import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// REL-2 of #35: a page built for another legal version than the server
// requires must not post a consent the server refuses with 422. It reloads
// once when the server is newer, explains otherwise, and never loops.

process.env.VITE_SUPABASE_URL = "https://molip-test.supabase.co";
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";

const RELOAD_KEY = "molip:legal-version-reload";
const API_PREFIX = "/functions/v1/api/api/v1";
const NOT_CURRENT = "document_version is not current";
const GENERIC_422 = "입력한 내용을 확인해 주세요.";

let vite;
let versions;
let auth;
let apiModule;
let runtime;
let messages;
let client;
let current;
let later;
let earlier;

function shiftDate(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  versions = await vite.ssrLoadModule("/src/consentVersion.ts");
  auth = await vite.ssrLoadModule("/src/components/AuthSurfaces.tsx");
  apiModule = await vite.ssrLoadModule("/src/api.ts");
  runtime = await vite.ssrLoadModule("/src/i18nRuntime.js");
  ({ messages } = await vite.ssrLoadModule("/src/locales/index.ts"));
  await (await vite.ssrLoadModule("/src/i18n.tsx")).loadTranslations();
  client = (await vite.ssrLoadModule("/src/supabase.ts")).getSupabaseClient();
  ({ currentLegalVersion: current } = await vite.ssrLoadModule("/src/legal.ts"));
  // Relative to the bundle's version, so the tests outlive the next release.
  later = shiftDate(current, 30);
  earlier = shiftDate(current, -30);
});

test.after(async () => {
  runtime?.setI18nRuntimeLocale("ko");
  await vite?.close();
});

/**
 * A window whose session storage outlives `reloadPage`, like a tab's. Every
 * reload of every page of the tab lands in `reloads`.
 */
function withTab(run) {
  const previous = globalThis.window;
  const values = new Map();
  const reloads = [];
  const openPage = () => {
    globalThis.window = {
      sessionStorage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
      },
      location: { reload: () => reloads.push(Date.now()) },
      navigator: { onLine: true },
    };
  };
  openPage();
  try {
    return run({ values, reloads, reloadPage: openPage });
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
}

test("one judgement compares the server's legal version with the bundle's", () => {
  const { compareLegalVersion, canPostConsent } = versions;
  assert.equal(compareLegalVersion(current), "same");
  assert.equal(compareLegalVersion(later), "server-newer");
  assert.equal(compareLegalVersion(earlier), "bundle-newer");
  // Explicit pairs leave the bundle's version out: real revision dates, then
  // a year boundary.
  assert.equal(compareLegalVersion("2027-01-18", "2026-08-02"), "server-newer");
  assert.equal(compareLegalVersion("2026-08-02", "2027-01-18"), "bundle-newer");
  assert.equal(compareLegalVersion("2026-12-31", "2027-01-01"), "bundle-newer");

  // Whatever the server names that is not a real YYYY-MM-DD date keeps the
  // gate as it was before the check.
  for (const unreadable of [
    undefined,
    null,
    "",
    "test",
    "2026-8-2",
    "2026-02-30",
    "2026-13-01",
    " 2026-08-02",
    "2026-08-02T00:00:00Z",
    20260802,
    ["2026-08-02"],
  ]) {
    assert.equal(compareLegalVersion(unreadable), "unknown", String(unreadable));
    assert.equal(canPostConsent(unreadable), true, String(unreadable));
  }
  assert.equal(compareLegalVersion(current, "test"), "unknown");

  assert.equal(canPostConsent(current), true);
  assert.equal(canPostConsent(later), false);
  assert.equal(canPostConsent(earlier), false);
});

test("a server that requires newer documents reloads the tab once and then only explains", () => {
  withTab(({ values, reloads, reloadPage }) => {
    const { consentVersionStep } = versions;

    assert.equal(consentVersionStep(later), "reloading");
    assert.equal(reloads.length, 1);
    assert.equal(values.get(RELOAD_KEY), `${current}>${later}`);

    // The reloaded page got the same build: the notice, however often the
    // gate judges again.
    reloadPage();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      assert.equal(consentVersionStep(later), "reload");
    }
    assert.equal(reloads.length, 1, "no second reload for the same versions");

    // Only a version published later may reload the tab once more.
    const evenLater = shiftDate(later, 30);
    assert.equal(consentVersionStep(evenLater), "reloading");
    assert.equal(reloads.length, 2);
    reloadPage();
    assert.equal(consentVersionStep(evenLater), "reload");
    assert.equal(reloads.length, 2);
  });
});

test("the same version, an unreadable one and a page ahead of the server never reload", () => {
  withTab(({ values, reloads }) => {
    const { consentVersionStep } = versions;
    assert.equal(consentVersionStep(current), "form");
    assert.equal(consentVersionStep("test"), "form");
    assert.equal(consentVersionStep(undefined), "form");
    assert.equal(consentVersionStep(earlier), "update");
    assert.equal(reloads.length, 0);
    assert.equal(values.size, 0);
  });
});

test("a reload that cannot be recorded, or an offline tab, shows the notice instead", () => {
  withTab(({ values, reloads, reloadPage }) => {
    const { consentVersionStep } = versions;

    window.navigator.onLine = false;
    assert.equal(consentVersionStep(later), "reload");
    assert.equal(reloads.length, 0);
    assert.equal(values.size, 0, "the reload stays available once back online");

    reloadPage();
    window.sessionStorage.setItem = () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
    assert.equal(consentVersionStep(later), "reload");
    assert.equal(reloads.length, 0);

    reloadPage();
    Object.defineProperty(window, "sessionStorage", {
      get() {
        throw new DOMException("Access is denied.", "SecurityError");
      },
    });
    assert.equal(consentVersionStep(later), "reload");
    assert.equal(reloads.length, 0);
  });
});

function consentProps(extra = {}) {
  return {
    email: "owner@example.com",
    onAccept: async () => undefined,
    onDeleteAccount: async () => undefined,
    onLogout: async () => undefined,
    ...extra,
  };
}

function renderConsent(extra) {
  return renderToStaticMarkup(
    React.createElement(auth.ConsentScreen, consentProps(extra)),
  );
}

test("the consent gate shows the form, the loading screen or the notice for each version", () => {
  const readRequiredVersion = async () => later;

  // Same or unreadable: the form exactly as before the check.
  const before = renderConsent({});
  assert.equal(renderConsent({ requiredVersion: current }), before);
  assert.equal(renderConsent({ requiredVersion: "test" }), before);
  assert.equal(before.match(/type="checkbox"/g)?.length, 3);
  assert.doesNotMatch(before, /consent-version-notice|aria-busy="true"/);

  // A newer server: the reload is decided after the render, so the first
  // render is the loading screen, not the form or the notice.
  for (const props of [
    { requiredVersion: later, readRequiredVersion },
    // A profile that may be stale is read again first.
    { readRequiredVersion },
  ]) {
    const markup = renderConsent(props);
    assert.match(markup, /<main class="app-loading" aria-busy="true">/);
    assert.match(markup, /role="status">앱 불러오는 중/);
    assert.doesNotMatch(markup, /type="checkbox"|consent-version-notice/);
  }

  // A page ahead of the server explains at once; leaving stays possible.
  const ahead = renderConsent({ requiredVersion: earlier, readRequiredVersion });
  assert.match(ahead, /<div class="consent-version-notice" role="alert"><h2>서비스를 업데이트하고 있습니다<\/h2>/);
  assert.match(ahead, /잠시 후 다시 시도해 주세요/);
  assert.match(ahead, />다시 시도</);
  assert.match(ahead, />로그아웃</);
  assert.match(ahead, /class="consent-delete-trigger"[^>]*>동의하지 않고 계정 삭제</);
  assert.doesNotMatch(ahead, /type="checkbox"|동의하고 계속|legal-revision/);
  assert.match(ahead, /id="consent-title">서비스 이용 확인/);
});

test("the version notice asks for a reload or a retry in four languages", () => {
  const notice = (kind) =>
    renderToStaticMarkup(
      React.createElement(auth.ConsentVersionNotice, {
        kind,
        busy: false,
        disabled: false,
        onReload: () => undefined,
        onRetry: () => undefined,
        onLogout: () => undefined,
      }),
    );
  const keys = {
    reloadTitle: "새 버전의 화면을 불러와야 합니다",
    reloadBody:
      "몰입이 업데이트되어 이 화면에서는 계속할 수 없습니다. 새로고침해 주세요. 새로고침한 뒤에도 이 안내가 보이면 잠시 후 다시 시도해 주세요.",
    updateTitle: "서비스를 업데이트하고 있습니다",
    updateBody: "업데이트가 끝나면 계속할 수 있습니다. 잠시 후 다시 시도해 주세요.",
  };
  // React escapes these in text; the copy uses typographic apostrophes.
  const escape = (text) =>
    text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  try {
    for (const locale of ["ko", "en", "ja", "zh-CN"]) {
      runtime.setI18nRuntimeLocale(locale);
      const say = (key) => escape(locale === "ko" ? key : messages[locale][key]);
      const reload = notice("reload");
      assert.match(reload, /class="consent-version-notice" role="alert"/);
      assert.ok(reload.includes(say(keys.reloadTitle)), `${locale}: ${reload}`);
      assert.ok(reload.includes(say(keys.reloadBody)), `${locale}: ${reload}`);
      assert.ok(reload.includes(`>${say("새로고침")}<`), `${locale}: ${reload}`);
      assert.ok(reload.includes(`>${say("로그아웃")}<`), `${locale}: ${reload}`);
      const update = notice("update");
      assert.ok(update.includes(say(keys.updateTitle)), `${locale}: ${update}`);
      assert.ok(update.includes(say(keys.updateBody)), `${locale}: ${update}`);
      assert.ok(update.includes(`>${say("다시 시도")}<`), `${locale}: ${update}`);
    }
  } finally {
    runtime.setI18nRuntimeLocale("ko");
  }
});

test("the new copy exists in every catalog and only says what to do", () => {
  const keys = [
    "새 버전의 화면을 불러와야 합니다",
    "새 버전의 화면을 불러와야 합니다. 새로고침한 뒤 다시 시도해 주세요.",
    "몰입이 업데이트되어 이 화면에서는 계속할 수 없습니다. 새로고침해 주세요. 새로고침한 뒤에도 이 안내가 보이면 잠시 후 다시 시도해 주세요.",
    "서비스를 업데이트하고 있습니다",
    "업데이트가 끝나면 계속할 수 있습니다. 잠시 후 다시 시도해 주세요.",
  ];
  const legalWords = /약관|개인정보|방침|terms|privacy|policy|規約|プライバシー|条款|隐私/i;
  for (const key of keys) {
    assert.doesNotMatch(key, legalWords);
    for (const locale of ["en", "ja", "zh-CN"]) {
      const text = messages[locale][key];
      assert.equal(typeof text, "string", `${locale}: ${key}`);
      assert.doesNotMatch(text, legalWords, `${locale}: ${key}`);
    }
  }
});

function profileUser(overrides = {}) {
  return {
    id: "user-a",
    email: "me@example.com",
    timezone: "Asia/Seoul",
    locale: "ko",
    preferences_initialized: true,
    consent_required: true,
    consent_version: null,
    required_consent_version: current,
    consent_accepted_at: null,
    ...overrides,
  };
}

/**
 * Answers the API from `routes` ("METHOD /path" → [status, body] or a list
 * of them, one per call) and records each call.
 */
async function withServer(routes, run) {
  const originalFetch = globalThis.fetch;
  const originalGetSession = client.auth.getSession;
  const calls = [];
  client.auth.getSession = async () => ({
    data: {
      session: {
        access_token: "access-token",
        refresh_token: "refresh-user-a",
        user: { id: "user-a" },
      },
    },
    error: null,
  });
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(String(url)).pathname.replace(API_PREFIX, "");
    const route = `${init.method ?? "GET"} ${path}`;
    calls.push({ route, body: init.body ? JSON.parse(init.body) : undefined });
    const answers = routes[route];
    const [status, body] = Array.isArray(answers?.[0])
      ? answers.shift()
      : answers ?? [404, { error: { code: "not_found", message: "No route" } }];
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    await run(calls);
  } finally {
    globalThis.fetch = originalFetch;
    client.auth.getSession = originalGetSession;
  }
}

const notCurrent = [422, { error: { code: "validation_error", message: NOT_CURRENT } }];

test("the consent given at sign-in is posted only for the version the server requires", async () => {
  const { api } = apiModule;
  const options = { expectedOwnerId: "user-a" };

  // A mismatch either way: nothing is posted and the profile goes to the gate.
  for (const required of [later, earlier]) {
    await withServer({}, async (calls) => {
      const signedIn = { user: profileUser({ required_consent_version: required }) };
      const response = await api.acceptConsentFromSignIn(signedIn, "ko", options);
      assert.equal(response, signedIn);
      assert.deepEqual(calls, [], `${required}: no request at all`);
    });
  }

  // A profile that needs no consent is left alone.
  await withServer({}, async (calls) => {
    const signedIn = { user: profileUser({ consent_required: false }) };
    assert.equal(await api.acceptConsentFromSignIn(signedIn, "ko", options), signedIn);
    assert.deepEqual(calls, []);
  });

  // The same version, or one the page cannot read, posts as before.
  for (const required of [current, "test"]) {
    const accepted = profileUser({
      consent_required: false,
      consent_version: current,
      consent_accepted_at: "2026-12-07T01:00:00.000Z",
    });
    await withServer(
      { "POST /auth/me/consent": [200, { user: accepted }] },
      async (calls) => {
        const signedIn = { user: profileUser({ required_consent_version: required }) };
        const response = await api.acceptConsentFromSignIn(signedIn, "ja", options);
        assert.equal(response.user.consent_required, false);
        assert.deepEqual(calls, [{
          route: "POST /auth/me/consent",
          body: {
            document_version: current,
            locale: "ja",
            age_confirmed_14_plus: true,
            terms_accepted: true,
            privacy_acknowledged: true,
          },
        }]);
      },
    );
  }
});

test("a consent refused for its version comes back as a fresh profile for the gate", async () => {
  const { api } = apiModule;
  const fresh = profileUser({ required_consent_version: later });
  await withServer({
    "POST /auth/me/consent": notCurrent,
    "GET /auth/me": [200, { user: fresh }],
  }, async (calls) => {
    const response = await api.acceptConsentFromSignIn(
      { user: profileUser() },
      "ko",
      { expectedOwnerId: "user-a" },
    );
    assert.deepEqual(calls.map((call) => call.route), [
      "POST /auth/me/consent",
      "GET /auth/me",
    ]);
    assert.equal(response.user.consent_required, true);
    assert.equal(response.user.required_consent_version, later);
  });

  // Any other refusal still fails as before.
  await withServer({
    "POST /auth/me/consent": [422, {
      error: { code: "validation_error", message: "locale is not supported" },
    }],
  }, async (calls) => {
    await assert.rejects(
      api.acceptConsentFromSignIn({ user: profileUser() }, "ko"),
      (error) => error.message === GENERIC_422,
    );
    assert.equal(calls.length, 1);
  });
});

test("a 422 for the legal version reads as its own message in four languages", () => {
  const { ApiError, isConsentVersionError } = apiModule;
  const key = "새 버전의 화면을 불러와야 합니다. 새로고침한 뒤 다시 시도해 주세요.";
  const versionError = () =>
    new ApiError(422, { error: { code: "validation_error", message: NOT_CURRENT } });
  try {
    for (const locale of ["ko", "en", "ja", "zh-CN"]) {
      runtime.setI18nRuntimeLocale(locale);
      const error = versionError();
      assert.equal(error.message, locale === "ko" ? key : messages[locale][key]);
      assert.notEqual(error.message, NOT_CURRENT);
      assert.equal(isConsentVersionError(error), true);
    }
  } finally {
    runtime.setI18nRuntimeLocale("ko");
  }
  assert.equal(versionError().status, 422);
  assert.equal(versionError().code, "validation_error");

  for (const other of [
    new ApiError(422, { error: { code: "validation_error", message: "title is required" } }),
    new ApiError(422, { error: { code: "validation_error" } }),
    new ApiError(400, { error: { code: "invalid_json", message: NOT_CURRENT } }),
  ]) {
    assert.equal(isConsentVersionError(other), false);
  }
  assert.equal(
    new ApiError(422, { error: { code: "validation_error", message: "title is required" } }).message,
    GENERIC_422,
  );
  assert.equal(isConsentVersionError(new Error(NOT_CURRENT)), false);
});

test("every consent path goes through the judgement", async () => {
  const [app, oauth] = await Promise.all([
    readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/OAuthConsentPage.tsx", import.meta.url), "utf8"),
  ]);

  // Sign-in and the redirect's bootstrap post through the version check.
  const signIn = app.slice(
    app.indexOf("async function authenticateGoogle"),
    app.indexOf("async function logout"),
  );
  assert.match(signIn, /api\.acceptConsentFromSignIn\(response, locale,/);
  assert.doesNotMatch(signIn, /acceptCurrentConsent/);
  const bootstrap = app.slice(
    app.indexOf("async function bootstrapOwner"),
    app.indexOf("function openProject"),
  );
  assert.doesNotMatch(bootstrap, /acceptCurrentConsent/);
  // Only the gate itself posts directly, after it judged the version.
  assert.equal(app.match(/api\.acceptCurrentConsent\(/g)?.length, 1);
  assert.match(
    app,
    /<ConsentScreen\s+email=\{user\.email\}\s+requiredVersion=\{\s*consentGatedByRequest\.has\(user\)\s*\?\s*undefined\s*:\s*user\.required_consent_version\s*\}\s+readRequiredVersion=\{[\s\S]*?api\.me\(\{ expectedOwnerId: ownerId \}\)[\s\S]*?onAccept=\{async \(\) => \{\s+const response = await runForCurrentAccount\(\(ownerId\) =>\s+api\.acceptCurrentConsent\(locale/,
  );
  // A gate opened by a refused request reads the server's version again.
  assert.match(
    app,
    /onConsentRequired\(\(ownerId\) => \{[\s\S]*?consentGatedByRequest\.add\(gated\);\s+return gated;/,
  );

  assert.equal(oauth.match(/api\.acceptConsentFromSignIn\(response, /g)?.length, 2);
  assert.equal(oauth.match(/api\.acceptCurrentConsent\(/g)?.length, 1);
  assert.match(
    oauth,
    /<ConsentScreen\s+requiredVersion=\{user\.required_consent_version\}\s+readRequiredVersion=\{[\s\S]*?api\.me\(\{ expectedOwnerId: user\.id \}\)[\s\S]*?onAccept=\{acceptLegalConsent\}/,
  );
  // A sign-in whose consent was not posted opens the gate, not the approval.
  assert.match(
    oauth,
    /acceptConsentFromSignIn\(response, locale,[\s\S]*?setUser\(response\.user\);\s+[^\n]*\n\s+if \(response\.user\.consent_required\) \{\s+setPhase\("legal-consent"\);\s+return;\s+\}\s+await loadAuthorization/,
  );
});
