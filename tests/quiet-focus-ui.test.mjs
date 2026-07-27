import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

test("Quiet Focus UI keeps the Figma shell, local assets, and product views", async () => {
  const [app, css, assetNames] = await Promise.all([
    readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readdir(new URL("../public/assets/figma/", import.meta.url)),
  ]);

  assert.match(app, /className="app-sidebar"/);
  assert.match(app, /className="quick-panel"/);
  assert.match(app, /timer-dock/);
  assert.match(app, /className="focus-screen"/);
  assert.match(app, /Google로 계속하기/);
  assert.match(app, /웹 펫 \(실험\)/);
  assert.match(app, /본문으로 건너뛰기/);
  assert.doesNotMatch(app, /https:\/\/www\.figma\.com\/api\/mcp\/asset/);

  for (const name of [
    "brand-mark.svg",
    "nav-today.svg",
    "nav-inbox.svg",
    "nav-calendar.svg",
    "nav-focus.svg",
    "nav-settings.svg",
    "icon-add-white.svg",
    "icon-focus-blue.svg",
    "icon-play-white.svg",
    "focus-halo.svg",
  ]) {
    assert.ok(assetNames.includes(name), `missing local Figma asset: ${name}`);
  }

  assert.match(css, /--accent:\s*#fee500/i);
  assert.match(css, /--focus:\s*#2f6bff/i);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.doesNotMatch(css, /tailwind/i);
});

test("task composer heading and title field use distinct IDs", async () => {
  const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");

  assert.match(app, /aria-labelledby="new-task-heading"/);
  assert.match(app, /id="new-task-heading"/);
  assert.match(app, /idPrefix="new-task"/);
});

test("editorial layout declares alignment and overflow safeguards", async () => {
  const css = await readFile(
    new URL("../src/styles.css", import.meta.url),
    "utf8",
  );

  assert.match(css, /--sidebar-width:\s*248px/);
  assert.match(css, /scrollbar-gutter:\s*stable/);
  assert.match(css, /overflow-x:\s*clip/);
  assert.match(css, /\.page-header\s*\{[\s\S]*?margin-inline:\s*auto/);
  assert.match(css, /\.workspace-main\s*\{[\s\S]*?margin-inline:\s*auto/);
  assert.match(
    css,
    /left:\s*calc\(50%\s*\+\s*var\(--sidebar-width\)\s*\/\s*2\)/,
  );
  assert.match(css, /@media \(max-width: 1080px\)/);
  assert.match(css, /@media \(hover: none\), \(pointer: coarse\)/);
});

test("small muted metadata keeps AA text contrast on the warm background", async () => {
  const css = await readFile(
    new URL("../src/styles.css", import.meta.url),
    "utf8",
  );
  const muted = css.match(/--muted-soft:\s*(#[0-9a-f]{6})/i)?.[1];
  const background = css.match(/--background:\s*(#[0-9a-f]{6})/i)?.[1];
  assert.ok(muted && background);

  const luminance = (hex) => {
    const channels = hex
      .slice(1)
      .match(/../g)
      .map((channel) => Number.parseInt(channel, 16) / 255)
      .map((channel) =>
        channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4
      );
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const foregroundLuminance = luminance(muted);
  const backgroundLuminance = luminance(background);
  const ratio =
    (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
    (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);

  assert.ok(ratio >= 4.5, `contrast ratio ${ratio.toFixed(2)} is below 4.5`);
});

test("quick edit sends mutable task fields only and PiP survives view changes", async () => {
  const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");

  assert.match(app, /function taskToInput\(task: Task\): TaskInput/);
  for (const field of [
    "project_id",
    "title",
    "notes",
    "estimate_minutes",
    "priority",
    "due_at",
    "scheduled_date",
  ]) {
    assert.match(app, new RegExp(`${field}: task\\.${field}`));
  }
  assert.doesNotMatch(app, /task \? \{ \.\.\.task \} : null/);
  assert.match(app, /return \(\) => \{\s*mounted\.current = false;\s*\};/);
  assert.match(app, /open=\{petOpen\}/);
  assert.match(app, /onOpenChange=\{setPetOpen\}/);
});
