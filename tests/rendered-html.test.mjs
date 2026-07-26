import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Vite entry mounts the Korean Molip application", async () => {
  const [html, entry, app, css] = await Promise.all([
    readFile(new URL("../index.html", import.meta.url), "utf8"),
    readFile(new URL("../src/main.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);

  assert.match(html, /<html lang="ko">/i);
  assert.match(html, /<title>몰입 · Quiet Focus<\/title>/i);
  assert.match(html, /id="root"/);
  assert.match(entry, /createRoot/);
  assert.match(app, /오늘 할 일과 집중 시간/);
  assert.match(app, /웹 펫 \(실험\)/);
  assert.match(app, /Document Picture-in-Picture/);
  assert.match(css, /background:\s*#f7f7f7|--background/);
  assert.doesNotMatch(css, /background:\s*#000(?:000)?\b/i);
});

test("the static build keeps Sites metadata without using D1 or R2", async () => {
  const hosting = JSON.parse(
    await readFile(new URL("../.openai/hosting.json", import.meta.url), "utf8"),
  );
  assert.equal(typeof hosting.project_id, "string");
  assert.equal(hosting.d1, null);
  assert.equal(hosting.r2, null);
});
