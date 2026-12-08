import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// Features that are not public stay off the landing in every language.
const UNRELEASED_NAMES = /ChatGPT|GPT|Codex|MCP|OpenAI/i;

async function withVite(run) {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  try {
    return await run(vite);
  } finally {
    await vite.close();
  }
}

async function renderLanding(vite) {
  const { IntroScreen } = await vite.ssrLoadModule(
    "/src/components/IntroSurface.tsx",
  );
  return renderToStaticMarkup(
    React.createElement(IntroScreen, { onContinue: () => undefined }),
  );
}

function between(markup, start, end) {
  const from = markup.indexOf(start);
  assert.ok(from >= 0, `missing ${start}`);
  const to = markup.indexOf(end, from);
  assert.ok(to > from, `missing ${end} after ${start}`);
  return markup.slice(from, to + end.length);
}

function links(markup) {
  return [...markup.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)]
    .map(([, href, label]) => [href, label.replace(/<[^>]+>/g, "").replace("›", "")]);
}

test("the landing's second section walks from today's tasks to activity", async () => {
  await withVite(async (vite) => {
    const markup = await renderLanding(vite);
    const section = between(markup, '<section id="intro-flow"', "</section>");

    assert.ok(
      markup.indexOf('class="intro-hero"') < markup.indexOf('id="intro-flow"'),
      "the flow follows the hero",
    );
    assert.ok(markup.indexOf('id="intro-flow"') < markup.indexOf("</main>"));
    assert.match(section, /aria-labelledby="intro-flow-title"/);
    assert.match(
      section,
      /<h2 id="intro-flow-title">오늘 할 일에서 기록까지<\/h2>/,
    );
    assert.deepEqual(
      [...section.matchAll(/<h3>([^<]+)<\/h3>/g)].map((match) => match[1]),
      ["오늘 할 일", "집중", "기록"],
    );
    assert.equal(between(section, "<ol", "</ol>").match(/<li\b/g)?.length, 3);
    assert.match(
      section,
      /<button class="intro-flow-start" type="button">시작하기<span aria-hidden="true">↗<\/span><\/button>/,
    );
    assert.match(
      markup,
      /<a class="intro-scroll-cue" href="#intro-flow">[\s\S]*?사용 흐름 보기/,
    );
    assert.doesNotMatch(markup, UNRELEASED_NAMES);
    assert.doesNotMatch(markup, /roadmap-examples|openai-mark/);
  });
});

test("the landing footer links the service pages after main", async () => {
  await withVite(async (vite) => {
    const markup = await renderLanding(vite);
    const footer = between(markup, "<footer", "</footer>");

    assert.ok(
      markup.indexOf("</main>") < markup.indexOf("<footer"),
      "a footer outside main is the page's contentinfo landmark",
    );
    assert.match(footer, /<nav aria-label="서비스 정보">/);
    assert.deepEqual(links(footer), [
      ["/privacy", "개인정보 처리방침"],
      ["/terms", "이용약관"],
      ["/support", "고객지원"],
    ]);
  });
});

test("landing copy names no unreleased feature in any locale", async () => {
  await withVite(async (vite) => {
    const { messages } = await vite.ssrLoadModule("/src/locales/index.ts");
    const sources = await Promise.all(
      ["IntroSurface.tsx", "IntroFlowSection.tsx"].map((name) =>
        readFile(new URL(`../src/components/${name}`, import.meta.url), "utf8")
      ),
    );
    const keys = sources.flatMap((source) =>
      [...source.matchAll(/\bt\(\s*"([^"]+)"/g)].map((match) => match[1])
    );
    // App.tsx writes these into the head's title and description meta on
    // every screen. CI runs no browser specs, so they are checked here; the
    // rest of App.tsx names the GPT connection on purpose and is not scanned.
    keys.push(
      "몰입 Molip",
      "생각을 실제로 만드는 웹 앱. 할 일과 로드맵을 계획하고, 집중 시간을 기록하며, 오늘의 실행을 끝까지 이어가세요.",
    );

    assert.ok(keys.includes("오늘 할 일에서 기록까지"));
    for (const source of sources) {
      assert.doesNotMatch(source, UNRELEASED_NAMES);
    }
    for (const key of keys) {
      assert.doesNotMatch(key, UNRELEASED_NAMES);
      for (const locale of ["en", "ja", "zh-CN"]) {
        assert.equal(typeof messages[locale][key], "string", `${locale}: ${key}`);
        assert.doesNotMatch(messages[locale][key], UNRELEASED_NAMES, `${locale}: ${key}`);
      }
    }
  });
});

test("settings lists support after the two existing service links", async () => {
  await withVite(async (vite) => {
    const { AccountSettings } = await vite.ssrLoadModule(
      "/src/components/SettingsSurfaces.tsx",
    );
    const markup = renderToStaticMarkup(
      React.createElement(AccountSettings, {
        user: {
          id: "00000000-0000-4000-8000-000000000001",
          email: "person@example.test",
          timezone: "Asia/Seoul",
          locale: "ko",
          preferences_initialized: true,
          consent_required: false,
          consent_version: "test",
          required_consent_version: "test",
          consent_accepted_at: "2026-12-01T00:00:00Z",
        },
        busy: false,
        onUpdate: async () => undefined,
        onLocaleChange: async () => "saved",
        onDeleteAccount: async () => false,
        onDisconnectGpt: async () => undefined,
        onLogout: () => undefined,
        logoutDisabled: false,
      }),
    );
    const info = between(markup, 'aria-label="서비스 정보"', "</nav>");

    assert.deepEqual(links(info), [
      ["/privacy", "개인정보 처리방침"],
      ["/terms", "이용약관"],
      ["/support", "고객지원"],
    ]);
    // Existing users keep a way to revoke the connection until it is removed.
    assert.match(markup, /<h2 id="settings-gpt-connection-title">GPT 연결<\/h2>/);
    assert.match(markup, /GPT 연결 해제/);
  });
});

test("the flow stacks on narrow screens and its motion stops when reduced", async () => {
  const css = await readFile(
    new URL("../src/styles/intro-examples.css", import.meta.url),
    "utf8",
  );
  const narrow = css.slice(css.indexOf("@media (max-width: 900px)"));
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));

  assert.match(css, /\.intro-flow-steps \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(narrow, /\.intro-flow-steps \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(narrow, /\.intro-scroll-cue \{\s*display: none;/);
  assert.match(css, /\.intro-flow-step \+ \.intro-flow-step::before \{[^}]*content: "";/);
  assert.match(reduced, /\.intro-flow-start \{\s*transition: none;/);
  assert.doesNotMatch(css, /intro-chatgpt|intro-example-/);
});
