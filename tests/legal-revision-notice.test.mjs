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

  // "2026-08-02" stands for the version in force before the revision. It is
  // passed explicitly, so the bundle's currentLegalVersion plays no part.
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

test("the scheduled revision is a real date that does not predate the legal version in force", async () => {
  const { scheduledLegalRevision, isLegalRevisionDate } = notice;
  if (scheduledLegalRevision === null) return;
  assert.ok(
    isLegalRevisionDate(scheduledLegalRevision),
    "scheduledLegalRevision must be null or YYYY-MM-DD",
  );
  // Versions are effective dates, so an earlier date can only be a typo.
  const { currentLegalVersion } = await vite.ssrLoadModule("/src/legal.ts");
  assert.ok(
    scheduledLegalRevision >= currentLegalVersion,
    `${scheduledLegalRevision} predates legal version ${currentLegalVersion}`,
  );
});

test("the configured notice follows the scheduled date and the legal version", async () => {
  const { currentLegalVersion } = await vite.ssrLoadModule("/src/legal.ts");
  const nowMs = Date.parse("2026-12-07T03:00:00.000Z");
  assert.deepEqual(
    notice.currentLegalRevisionNotice(nowMs),
    notice.legalRevisionNoticeState(
      notice.scheduledLegalRevision,
      currentLegalVersion,
      nowMs,
    ),
  );
});

test("an off notice renders nothing on the sign-in and consent screens", () => {
  const off = { status: "off" };
  const markup = [
    renderToStaticMarkup(
      React.createElement(
        auth.AuthScreen,
        loginProps({ legalRevisionNotice: off }),
      ),
    ),
    renderToStaticMarkup(
      React.createElement(
        auth.ConsentScreen,
        consentProps({ legalRevisionNotice: off }),
      ),
    ),
    renderToStaticMarkup(
      React.createElement(banner.LegalRevisionBanner, { notice: off }),
    ),
    renderToStaticMarkup(
      React.createElement(banner.LegalRevisionSummary, { notice: off }),
    ),
  ].join("\n");
  assert.doesNotMatch(markup, /legal-revision/);
});

test("the announced banner renders in four languages with the date, the reason, both recipients and three links", () => {
  const copy = {
    ko: {
      title: "이용약관과 개인정보 처리방침이 2027-01-15부터 바뀝니다",
      reason: "데이터 손실과 오류에 대비해",
      github: "GitHub(미국 등)",
      sentry: "Sentry(미국)",
    },
    en: {
      title: "Our Terms of Service and Privacy Policy change on 2027-01-15",
      reason: "to guard against data loss and errors",
      github: "GitHub (United States and other regions)",
      sentry: "Sentry (United States)",
    },
    ja: {
      title: "2027-01-15から利用規約とプライバシーポリシーが変わります",
      reason: "データの消失やエラーに備え",
      github: "GitHub（米国など）",
      sentry: "Sentry（米国）",
    },
    "zh-CN": {
      title: "服务条款和隐私政策将于2027-01-15起变更",
      reason: "防范数据丢失和错误",
      github: "GitHub（美国等地区）",
      sentry: "Sentry（美国）",
    },
  };
  try {
    for (const [locale, expected] of Object.entries(copy)) {
      runtime.setI18nRuntimeLocale(locale);
      const markup = renderToStaticMarkup(
        React.createElement(banner.LegalRevisionBanner, { notice: announced }),
      );
      assert.match(markup, /<section class="legal-revision-notice"/);
      for (const [name, text] of Object.entries(expected)) {
        assert.ok(markup.includes(text), `${locale} ${name}: ${markup}`);
      }
      // The reason stays visible; only the list of changes is collapsed.
      assert.ok(
        markup.indexOf(expected.reason) < markup.indexOf("<details>"),
        `${locale}: the reason must come before the collapsed list`,
      );
      for (const href of ["/privacy", "/terms", "/support"]) {
        assert.ok(markup.includes(`href="${href}"`), `${locale}: ${href}`);
      }
      assert.match(markup, /<details><summary>/);
      assert.equal(markup.match(/<li>/g)?.length, 4);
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
  assert.match(markup, /데이터 손실과 오류에 대비해/);
  assert.match(markup, /GitHub\(미국 등\)/);
  assert.match(markup, /Sentry\(미국\)/);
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
