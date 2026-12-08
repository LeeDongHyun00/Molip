import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

let vite;
let retention;
let runtime;
let messages;
let currentLegalVersion;

// The last legal version whose privacy policy and terms say the operator makes
// no backups (LAST_LEGAL_VERSION_WITHOUT_BACKUPS in
// src/components/AccountDeletionRetention.tsx). Those published texts fix this
// date, so it stays when currentLegalVersion moves to a later revision.
const LAST_VERSION_WITHOUT_BACKUPS = "2026-08-02";

// The two sentences of the deletion dialogs that describe what happens to
// stored data, in the order they are shown.
const sentences = {
  ko: [
    "운영 데이터베이스의 계정 데이터는 즉시 삭제되어 되돌릴 수 없습니다.",
    "암호화된 백업 사본에는 최대 7일 동안 남아 있다가 자동으로 삭제됩니다.",
  ],
  en: [
    "Account data in the live database is deleted immediately and cannot be recovered.",
    "Encrypted backup copies keep it for up to 7 days before they are deleted automatically.",
  ],
  ja: [
    "本番データベースのアカウントデータは直ちに削除され、元に戻せません。",
    "暗号化されたバックアップには最長7日間残り、その後自動的に削除されます。",
  ],
  "zh-CN": [
    "生产数据库中的账户数据会立即删除且无法恢复。",
    "加密备份副本中最多保留7天，之后自动删除。",
  ],
};

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  retention = await vite.ssrLoadModule(
    "/src/components/AccountDeletionRetention.tsx",
  );
  runtime = await vite.ssrLoadModule("/src/i18nRuntime.js");
  ({ messages } = await vite.ssrLoadModule("/src/locales/index.ts"));
  ({ currentLegalVersion } = await vite.ssrLoadModule("/src/legal.ts"));
  await (await vite.ssrLoadModule("/src/i18n.tsx")).loadTranslations();
});

test.after(async () => {
  runtime?.setI18nRuntimeLocale("ko");
  await vite?.close();
});

test("deletion dialogs mention backups only for legal versions after 2026-08-02", () => {
  const { accountDeletionMentionsBackups: mentionsBackups } = retention;
  // The policy in force at 2026-08-02 says the operator makes no backups.
  assert.equal(mentionsBackups(LAST_VERSION_WITHOUT_BACKUPS), false);
  assert.equal(mentionsBackups("2025-12-01"), false);
  // Any later version is the revision that introduces them.
  assert.equal(mentionsBackups("2026-08-03"), true);
  assert.equal(mentionsBackups("2027-01-18"), true);
  // Without an argument the legal version the app ships decides.
  assert.equal(mentionsBackups(), mentionsBackups(currentLegalVersion));
});

test("the retention text adds the backup sentence only after 2026-08-02, in every language", () => {
  const render = (legalVersion) =>
    renderToStaticMarkup(
      React.createElement(retention.AccountDeletionRetention, { legalVersion }),
    );
  try {
    for (const [locale, [immediate, backups]] of Object.entries(sentences)) {
      runtime.setI18nRuntimeLocale(locale);
      assert.equal(render(LAST_VERSION_WITHOUT_BACKUPS), immediate, locale);
      // Same space as between the other sentences of the description.
      assert.equal(render("2027-01-18"), `${immediate} ${backups}`, locale);
      assert.equal(render(undefined), render(currentLegalVersion), locale);
    }
  } finally {
    runtime.setI18nRuntimeLocale("ko");
  }
});

test("each deletion sentence has its own translation and the combined one is gone", () => {
  const [immediate, backups] = sentences.ko;
  for (const locale of ["en", "ja", "zh-CN"]) {
    assert.equal(messages[locale][immediate], sentences[locale][0], locale);
    assert.equal(messages[locale][backups], sentences[locale][1], locale);
    assert.equal(`${immediate} ${backups}` in messages[locale], false, locale);
  }
});

test("both deletion dialogs describe retention only through the shared text", async () => {
  const surfaces = [
    {
      path: "../src/components/SettingsSurfaces.tsx",
      describedBy: /aria-describedby=\{DELETE_ACCOUNT_DESCRIPTION_ID\}/,
      description:
        /<p id=\{DELETE_ACCOUNT_DESCRIPTION_ID\}>\s*\{t\(\s*"보안을 위해 계정 삭제는 로그인 후 10분 안에만 가능합니다\.[^"]*",\s*\)\}\{" "\}\s*<AccountDeletionRetention \/>\s*<\/p>/,
    },
    {
      path: "../src/components/AuthSurfaces.tsx",
      describedBy: /aria-describedby=\{CONSENT_DELETE_DESCRIPTION_ID\}/,
      description:
        /<p id=\{CONSENT_DELETE_DESCRIPTION_ID\}>\s*\{t\(\s*"보안을 위해 계정 삭제는 로그인 후 10분 안에만 가능합니다\.[^"]*",\s*\)\}\{" "\}\s*<AccountDeletionRetention \/>\s*<\/p>/,
    },
  ];
  for (const { path, describedBy, description } of surfaces) {
    const source = await readFile(new URL(path, import.meta.url), "utf8");
    assert.match(
      source,
      /^import \{ AccountDeletionRetention \} from "\.\/AccountDeletionRetention";$/m,
      path,
    );
    // The element aria-describedby names holds the re-login sentence, the
    // usual space and the shared retention text.
    assert.match(source, describedBy, path);
    assert.match(source, description, path);
    // Neither screen states retention or decides about backups by itself.
    // The date is LAST_VERSION_WITHOUT_BACKUPS: only the shared component
    // may compare versions with it.
    assert.doesNotMatch(
      source,
      /백업|운영 데이터베이스|currentLegalVersion|2026-08-02/,
      path,
    );
  }
});
