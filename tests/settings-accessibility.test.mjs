import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("account deletion uses an isolated, keyboard-contained confirmation dialog", async () => {
  const [source, styles] = await Promise.all([
    readFile(
      new URL("../src/components/SettingsSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../src/styles/settings-reports.css", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(source, /<dialog[\s\S]*?className="settings-confirm-dialog"/);
  assert.match(source, /dialog\.showModal\(\)/);
  assert.match(source, /aria-labelledby=\{DELETE_ACCOUNT_TITLE_ID\}/);
  assert.match(source, /aria-describedby=\{DELETE_ACCOUNT_DESCRIPTION_ID\}/);
  assert.match(source, /계정 삭제는 로그인 후 10분 안에만 가능합니다/);
  assert.match(source, /로그아웃하고 다시 로그인해 주세요/);
  assert.match(source, /ref=\{deleteCancelRef\}[\s\S]*?autoFocus/);
  assert.match(source, /deleteCancelRef\.current\?\.focus/);
  assert.match(source, /event\.key !== "Tab"/);
  assert.match(source, /event\.shiftKey/);
  assert.match(source, /onCancel=\{\(event\) => \{[\s\S]*?event\.preventDefault\(\)/);
  assert.match(source, /deleteTriggerRef\.current\?\.focus/);
  assert.match(styles, /\.settings-confirm-dialog::backdrop/);
});

test("settings exposes an accessible, account-bound GPT disconnect action", async () => {
  const [surface, app, styles, localeMessages] = await Promise.all([
    readFile(
      new URL("../src/components/SettingsSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
    readFile(
      new URL("../src/styles/settings-reports.css", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/locales/core.ts", import.meta.url), "utf8"),
  ]);

  assert.match(surface, /onDisconnectGpt\(\): Promise<void>/);
  assert.match(surface, /aria-labelledby="settings-gpt-connection-title"/);
  assert.match(surface, /Molip Roadmap GPT/);
  assert.match(surface, /aria-describedby="settings-gpt-connection-description"/);
  assert.match(surface, /disabled=\{busy \|\| disconnectingGpt\}/);
  assert.match(surface, /role="status"[\s\S]*?aria-live="polite"/);
  assert.match(surface, /settings-connection-error" role="alert"/);
  assert.match(surface, /gptDisconnectRequestRef\.current !== requestNumber/);
  assert.ok(
    surface.indexOf("settings-gpt-connection-title")
      < surface.indexOf("settings-danger-title"),
    "GPT disconnect must remain separate from account deletion",
  );

  assert.match(
    app,
    /runForCurrentAccount\(\(ownerId\) =>[\s\S]*?api\.revokeAllOAuthActionGrants\(\{ expectedOwnerId: ownerId \}\)/,
  );
  assert.match(app, /onDisconnectGpt=\{revokeAllOAuthActionGrants\}/);
  assert.match(styles, /\.settings-connection-status/);
  assert.match(styles, /\.settings-connection-error/);
  // The coming-soon badge wraps under the name on narrow screens instead of
  // being cut off by the name's ellipsis.
  assert.match(styles, /\.settings-row-title \{[^}]*flex-wrap: wrap/);
  assert.match(styles, /\.settings-row-badge \{[^}]*white-space: nowrap/);

  assert.match(localeMessages, /"GPT 연결 해제": "Disconnect GPT"/);
  assert.match(localeMessages, /"GPT 연결 해제": "GPT連携を解除"/);
  assert.match(localeMessages, /"GPT 연결 해제": "解除GPT连接"/);
  // The sentence that described only revoking is replaced, not kept beside
  // the new one.
  assert.equal(
    localeMessages.includes(
      "연결된 GPT가 이 계정에 로드맵을 저장할 수 있는 권한을 해제합니다.",
    ),
    false,
  );
});

test("project names are counted like the server when created or renamed", async () => {
  const [settings, chrome] = await Promise.all([
    readFile(
      new URL("../src/components/SettingsSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/components/AppChrome.tsx", import.meta.url), "utf8"),
  ]);
  const rename = settings.slice(settings.indexOf("function ProjectRow("));
  const composer = chrome.slice(
    chrome.indexOf("export function ProjectComposerDialog("),
  );

  for (const source of [rename, composer]) {
    // Trimmed and counted in code points, as stringValue on the server.
    assert.match(source, /const nameLength = characterCount\(name\.trim\(\)\);/);
    assert.match(
      source,
      /const nameTooLong = nameLength > TEXT_LIMITS\.projectName;/,
    );
    assert.match(source, /aria-invalid=\{nameTooLong\}/);
    assert.match(
      source,
      /t\("\{count\}자, 최대 \{maximum\}자", \{\s*count: nameLength,\s*maximum: TEXT_LIMITS\.projectName,\s*\}\)/,
    );
    assert.match(source, /\{nameLength\}\/\{TEXT_LIMITS\.projectName\}/);
  }

  // The rename field names its count, so a person hears why save is off.
  const input = rename.match(
    /<input\s+id=\{`project-\$\{project\.id\}`\}[\s\S]*?\/>/,
  )?.[0];
  assert.ok(input);
  assert.doesNotMatch(input, /maxLength=/);
  assert.match(input, /aria-describedby=\{nameCountId\}/);
  assert.match(rename, /id=\{nameCountId\}/);
  assert.match(rename, /\|\| nameTooLong\s*\|\| name\.trim\(\) === project\.name/);
  // Enter or a script submits past a disabled button: the handler refuses too.
  assert.match(
    rename,
    /if \(nextName && !nameTooLong && nextName !== project\.name\)/,
  );

  assert.doesNotMatch(
    composer.slice(0, composer.indexOf("</form>")),
    /maxLength=/,
  );
  assert.match(composer, /disabled=\{busy \|\| !name\.trim\(\) \|\| nameTooLong\}/);
  assert.match(composer, /if \(!trimmed \|\| nameTooLong \|\| busy\) return;/);
});
