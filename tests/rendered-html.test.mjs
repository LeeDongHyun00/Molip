import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { readStyles } from "./read-styles.mjs";

test("Vite entry mounts the Korean Molip application", async () => {
  const [html, entry, app, authSurfaces, timerSurfaces, css] =
    await Promise.all([
    readFile(new URL("../index.html", import.meta.url), "utf8"),
    readFile(new URL("../src/main.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
    readFile(
      new URL("../src/components/AuthSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../src/components/TimerSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readStyles(),
  ]);

  assert.match(html, /<html lang="ko">/i);
  assert.match(html, /<title>몰입 · Quiet Focus<\/title>/i);
  assert.match(html, /id="root"/);
  assert.match(entry, /createRoot/);
  assert.match(app, /<AuthScreen/);
  assert.match(app, /<TimerDock/);
  assert.match(authSurfaces, /해야 할 일은 선명하게/);
  assert.doesNotMatch(timerSurfaces, /웹 펫|Document Picture-in-Picture/);
  assert.match(timerSurfaces, /className="focus-countdown"/);
  assert.match(css, /background:\s*#f7f7f7|--background/);
  assert.doesNotMatch(css, /background:\s*#000(?:000)?\b/i);
  assert.doesNotMatch(`${html}\n${css}`, /fonts\.(?:googleapis|gstatic)\.com/i);
});

test("the static build keeps Sites metadata without using D1 or R2", async () => {
  const hosting = JSON.parse(
    await readFile(new URL("../.openai/hosting.json", import.meta.url), "utf8"),
  );
  assert.equal(typeof hosting.project_id, "string");
  assert.equal(hosting.d1, null);
  assert.equal(hosting.r2, null);
});
