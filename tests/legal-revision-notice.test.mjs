import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

let vite;
let notice;
let banner;
let auth;
let runtime;

const announced = { status: "announced", effectiveDate: "2027-01-15" };
const effective = { status: "effective", effectiveDate: "2027-01-15" };
const email = "owner@example.com";

function consentProps(extra = {}) {
  return {
    email,
    onAccept: async () => undefined,
    onDeleteAccount: async () => undefined,
    onLogout: async () => undefined,
    ...extra,
  };
}

function loginProps(extra = {}) {
  return {
    initialError: "",
    onBack: () => undefined,
    onGoogleCredential: async () => undefined,
    onGoogle: async () => undefined,
    ...extra,
  };
}

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  notice = await vite.ssrLoadModule("/src/legalRevisionNotice.ts");
  banner = await vite.ssrLoadModule("/src/components/LegalRevisionNotice.tsx");
  auth = await vite.ssrLoadModule("/src/components/AuthSurfaces.tsx");
  runtime = await vite.ssrLoadModule("/src/i18nRuntime.js");
  await (await vite.ssrLoadModule("/src/i18n.tsx")).loadTranslations();
});

test.after(async () => {
  runtime?.setI18nRuntimeLocale("ko");
  await vite?.close();
});

test("a revision is announced until the Korean effective date, effective once the version matches, otherwise off", () => {
  const { legalRevisionNoticeState: state } = notice;
  const at = (iso) => Date.parse(iso);

  assert.deepEqual(
    state("2027-01-15", "2026-08-02", at("2026-12-07T03:00:00.000Z")),
    announced,
  );
  // 23:59:59.999 on 01-14 in Seoul is still before the effective date.
  assert.deepEqual(
    state("2027-01-15", "2026-08-02", at("2027-01-14T14:59:59.999Z")),
    announced,
  );
  // 00:00 on 01-15 in Seoul ends the notice although UTC is still on 01-14.
  assert.deepEqual(
    state("2027-01-15", "2026-08-02", at("2027-01-14T15:00:00.000Z")),
    { status: "off" },
  );
  assert.deepEqual(
    state("2027-01-15", "2026-08-02", at("2027-03-01T00:00:00.000Z")),
    { status: "off" },
  );

  for (const iso of [
    "2027-01-10T00:00:00.000Z",
    "2027-01-14T15:00:00.000Z",
    "2027-06-01T00:00:00.000Z",
  ]) {
    assert.deepEqual(state("2027-01-15", "2027-01-15", at(iso)), effective);
  }

  assert.deepEqual(
    state(null, "2026-08-02", at("2026-12-07T00:00:00.000Z")),
    { status: "off" },
  );
  for (const malformed of ["2027-02-30", "2027-1-15", "20270115", ""]) {
    assert.deepEqual(
      state(malformed, "2026-08-02", at("2026-12-07T00:00:00.000Z")),
      { status: "off" },
      malformed,
    );
  }
});

test("the configured revision date is null or a real calendar date", () => {
  const { scheduledLegalRevision, isLegalRevisionDate } = notice;
  assert.ok(
    scheduledLegalRevision === null
      || isLegalRevisionDate(scheduledLegalRevision),
    "scheduledLegalRevision must be null or YYYY-MM-DD",
  );
});

test("without a scheduled revision the sign-in and consent screens show no notice", (t) => {
  if (notice.scheduledLegalRevision !== null) {
    t.skip("a revision is scheduled");
    return;
  }
  assert.deepEqual(notice.currentLegalRevisionNotice(), { status: "off" });
  const markup = [
    renderToStaticMarkup(React.createElement(auth.AuthScreen, loginProps())),
    renderToStaticMarkup(
      React.createElement(auth.ConsentScreen, consentProps()),
    ),
    renderToStaticMarkup(React.createElement(banner.LegalRevisionBanner)),
    renderToStaticMarkup(React.createElement(banner.LegalRevisionSummary)),
  ].join("\n");
  assert.doesNotMatch(markup, /legal-revision/);
});

test("the announced banner renders in four languages with the date and three links", () => {
  const titles = {
    ko: "이용약관과 개인정보 처리방침이 2027-01-15부터 바뀝니다",
    en: "Our Terms of Service and Privacy Policy change on 2027-01-15",
    ja: "2027-01-15から利用規約とプライバシーポリシーが変わります",
    "zh-CN": "服务条款和隐私政策将于2027-01-15起变更",
  };
  try {
    for (const [locale, title] of Object.entries(titles)) {
      runtime.setI18nRuntimeLocale(locale);
      const markup = renderToStaticMarkup(
        React.createElement(banner.LegalRevisionBanner, { notice: announced }),
      );
      assert.match(markup, /<section class="legal-revision-notice"/);
      assert.ok(markup.includes(title), `${locale}: ${markup}`);
      for (const href of ["/privacy", "/terms", "/support"]) {
        assert.ok(markup.includes(`href="${href}"`), `${locale}: ${href}`);
      }
      assert.match(markup, /<details><summary>/);
      assert.match(markup, /Sentry/);
      assert.equal(markup.match(/<li>/g)?.length, 4);
      assert.doesNotMatch(markup, /GitHub/);
    }
  } finally {
    runtime.setI18nRuntimeLocale("ko");
  }

  assert.equal(
    renderToStaticMarkup(
      React.createElement(banner.LegalRevisionBanner, { notice: effective }),
    ),
    "",
  );
  const login = renderToStaticMarkup(
    React.createElement(
      auth.AuthScreen,
      loginProps({ legalRevisionNotice: announced }),
    ),
  );
  assert.match(login, /class="legal-revision-notice"/);
  assert.match(login, /시행일 전에 설정에서 계정을 삭제할 수 있습니다/);
  assert.doesNotMatch(login, /type="email"|type="password"/);
});

test("the consent gate summarizes an effective revision", () => {
  const markup = renderToStaticMarkup(
    React.createElement(
      auth.ConsentScreen,
      consentProps({ legalRevisionNotice: effective }),
    ),
  );
  assert.match(markup, /class="legal-revision-summary"/);
  assert.match(markup, /2027-01-15부터 바뀐 내용/);
  assert.match(markup, /Sentry/);
  assert.doesNotMatch(markup, /class="legal-revision-notice"/);
  assert.equal(markup.match(/type="checkbox"/g)?.length, 3);
});

test("the consent gate deletes the account only after confirmation, once", async () => {
  const markup = renderToStaticMarkup(
    React.createElement(auth.ConsentScreen, consentProps()),
  );
  assert.match(
    markup,
    /class="consent-delete-trigger" type="button" aria-expanded="false">동의하지 않고 계정 삭제</,
  );
  assert.doesNotMatch(markup, /type="email"|계정 영구 삭제/);

  const steps = [];
  const flow = auth.createAccountDeletionFlow((step) => steps.push(step));
  let calls = 0;
  let release;
  const deleteAccount = () => {
    calls += 1;
    return new Promise((resolve) => {
      release = resolve;
    });
  };

  assert.equal(await flow.confirm(email, email, deleteAccount), false);
  assert.equal(calls, 0, "no deletion without the confirmation step");
  assert.equal(flow.open(), true);
  assert.equal(
    await flow.confirm("someone@example.com", email, deleteAccount),
    false,
  );
  assert.equal(calls, 0, "the typed email must match the account");

  const first = flow.confirm(" Owner@Example.com ", email, deleteAccount);
  const second = flow.confirm(email, email, deleteAccount);
  assert.equal(flow.cancel(), false, "a running deletion cannot be cancelled");
  assert.equal(await second, false);
  release();
  assert.equal(await first, true);
  assert.equal(calls, 1);
  assert.deepEqual(steps, ["confirming", "deleting"]);

  const failing = auth.createAccountDeletionFlow(() => undefined);
  failing.open();
  await assert.rejects(
    failing.confirm(email, email, async () => {
      throw new Error("reauth_required");
    }),
    /reauth_required/,
  );
  assert.equal(failing.step(), "confirming", "a failure allows retry or cancel");
  assert.equal(failing.cancel(), true);
  assert.equal(failing.step(), "closed");
  assert.equal(auth.accountDeletionEmailMatches("", ""), false);

  const [app, surface] = await Promise.all([
    readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
    readFile(
      new URL("../src/components/AuthSurfaces.tsx", import.meta.url),
      "utf8",
    ),
  ]);
  assert.match(
    app,
    /async function deleteCurrentAccount\(ownerId: string\)[\s\S]*?api\.deleteMe\(\{ expectedOwnerId: currentOwnerId \}\)[\s\S]*?clearAccountBrowserData\(ownerId\);\s*resetAccountState\("anonymous"\);/,
  );
  assert.match(app, /performCreate\(\(\) => deleteCurrentAccount\(ownerId\)\)/);
  assert.match(
    app,
    /<ConsentScreen\s+email=\{user\.email\}[\s\S]*?onDeleteAccount=\{deleteAccountWithoutConsent\}/,
  );
  assert.match(
    surface,
    /deletionFlow\.confirm\(deleteConfirmation, email, onDeleteAccount\)/,
  );
});

test("the notice and the deletion path add no browser storage", async () => {
  const sources = await Promise.all([
    "../src/legalRevisionNotice.ts",
    "../src/components/LegalRevisionNotice.tsx",
    "../src/components/AuthSurfaces.tsx",
  ].map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  for (const source of sources) {
    assert.doesNotMatch(
      source,
      /localStorage|sessionStorage|document\.cookie|indexedDB/,
    );
  }
});
