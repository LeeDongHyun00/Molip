import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

import { readStyles } from "./read-styles.mjs";

// Features that are not public stay out of what search results, link previews
// and installs read.
const UNRELEASED_NAMES = /ChatGPT|GPT|Codex|MCP|OpenAI/i;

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
  assert.match(html, /<title>몰입 Molip<\/title>/i);
  assert.match(
    html,
    /<link rel="canonical" href="https:\/\/www\.molip\.app\/" \/>/i,
  );
  assert.match(html, /"@type": "WebSite"/);
  assert.match(html, /"name": "몰입 Molip"/);
  assert.match(html, /생각을 실제로 만드는 웹 앱/);
  // The share image shows only what the app does today.
  assert.match(
    html,
    /<meta property="og:image" content="https:\/\/www\.molip\.app\/og-seo\.png" \/>/,
  );
  assert.match(
    html,
    /<meta name="twitter:image" content="https:\/\/www\.molip\.app\/og-seo\.png" \/>/,
  );
  assert.doesNotMatch(html, /og-gpt-roadmap-preview/);
  assert.match(html, /id="root"/);
  assert.match(entry, /createRoot/);
  assert.match(app, /<IntroScreen/);
  assert.match(app, /<AuthScreen/);
  assert.match(app, /<TimerDock/);
  assert.doesNotMatch(authSurfaces, /오늘의 집중|48:12/);
  assert.doesNotMatch(timerSurfaces, /웹 펫|Document Picture-in-Picture/);
  assert.match(timerSurfaces, /"focus-countdown"/);
  assert.match(css, /background:\s*#f7f7f7|--background/);
  assert.doesNotMatch(css, /background:\s*#000(?:000)?\b/i);
  assert.doesNotMatch(`${html}\n${css}`, /fonts\.(?:googleapis|gstatic)\.com/i);
});

test("the entry page and manifest name no unreleased feature and the GPT share assets are gone", async () => {
  const [html, manifest] = await Promise.all([
    readFile(new URL("../index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(html, UNRELEASED_NAMES);
  assert.doesNotMatch(manifest, UNRELEASED_NAMES);
  // Anything in public/ is served as is, so an unused GPT image stays
  // reachable until the file itself is gone.
  for (const asset of [
    "../public/og-gpt-roadmap-preview.png",
    "../public/assets/brand/openai-mark.svg",
  ]) {
    await assert.rejects(
      access(new URL(asset, import.meta.url)),
      { code: "ENOENT" },
      asset,
    );
  }
});

test("the static build keeps Sites metadata without using D1 or R2", async () => {
  const hosting = JSON.parse(
    await readFile(new URL("../.openai/hosting.json", import.meta.url), "utf8"),
  );
  assert.equal(typeof hosting.project_id, "string");
  assert.equal(hosting.d1, null);
  assert.equal(hosting.r2, null);
});

test("crawler files expose only canonical public URLs", async () => {
  const [robots, sitemap] = await Promise.all([
    readFile(new URL("../public/robots.txt", import.meta.url), "utf8"),
    readFile(new URL("../public/sitemap.xml", import.meta.url), "utf8"),
  ]);

  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.match(
    robots,
    /^Sitemap: https:\/\/www\.molip\.app\/sitemap\.xml$/m,
  );
  assert.match(sitemap, /<loc>https:\/\/www\.molip\.app\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/www\.molip\.app\/privacy<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/www\.molip\.app\/terms<\/loc>/);
  assert.doesNotMatch(sitemap, /https:\/\/molip\.app\//);
});
