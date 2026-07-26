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
