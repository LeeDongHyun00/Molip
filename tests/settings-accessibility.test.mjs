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
