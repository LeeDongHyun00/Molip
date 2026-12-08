import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { readStyles } from "./read-styles.mjs";

test("public entry routes keep introduction and login as distinct surfaces", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const {
      anonymousSurfaceForPath,
      anonymousSurfacePath,
    } = await vite.ssrLoadModule("/src/publicEntryRoute.ts");

    assert.equal(anonymousSurfaceForPath("/"), "intro");
    assert.equal(anonymousSurfaceForPath("/login"), "login");
    assert.equal(anonymousSurfaceForPath("/login/"), "login");
    assert.equal(anonymousSurfaceForPath("/roadmap"), "login");
    assert.equal(anonymousSurfaceForPath("/roadmap/11111111-1111-4111-8111-111111111111"), "login");
    assert.equal(anonymousSurfaceForPath("/", true), "login");
    assert.equal(anonymousSurfacePath("intro"), "/");
    assert.equal(anonymousSurfacePath("login"), "/login");
  } finally {
    await vite.close();
  }
});

test("introduction is visual-first, operable, and separate from authentication", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const {
      IntroScreen,
      introStepAfterKey,
      introStepAfterSwipe,
    } = await vite.ssrLoadModule("/src/components/IntroSurface.tsx");
    const markup = renderToStaticMarkup(
      React.createElement(IntroScreen, { onContinue: () => undefined }),
    );

    assert.match(markup, /<main class="intro-shell">/);
    assert.match(markup, /id="intro-title"/);
    assert.match(markup, /intro-scene-task/);
    assert.match(markup, /intro-scene-roadmap/);
    assert.match(markup, /intro-scene-focus/);
    assert.doesNotMatch(markup, /aria-controls="intro-scene-/);
    assert.match(markup, /aria-pressed="true"/);
    assert.match(markup, /id="intro-flow"/);
    assert.doesNotMatch(markup, /class="auth-panel/);

    assert.equal(introStepAfterKey(0, "ArrowRight"), 1);
    assert.equal(introStepAfterKey(0, "ArrowLeft"), 2);
    assert.equal(introStepAfterKey(1, "Home"), 0);
    assert.equal(introStepAfterKey(1, "End"), 2);
    assert.equal(introStepAfterSwipe(0, -60), 1);
    assert.equal(introStepAfterSwipe(0, 60), 2);
    assert.equal(introStepAfterSwipe(1, 20), 1);
    assert.equal(introStepAfterSwipe(0, 70, 80), 0);
    assert.equal(introStepAfterSwipe(0, 70, 40), 2);
  } finally {
    await vite.close();
  }
});

test("login is Google-only while preserving functional and legal text", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { AuthScreen } = await vite.ssrLoadModule(
      "/src/components/AuthSurfaces.tsx",
    );
    const markup = renderToStaticMarkup(
      React.createElement(AuthScreen, {
        initialError: "",
        onBack: () => undefined,
        onGoogleCredential: async () => undefined,
        onGoogle: async () => undefined,
      }),
    );

    assert.match(markup, /auth-shell auth-shell-login/);
    assert.match(markup, /id="auth-title"/);
    assert.match(markup, /Google로 계속하기/);
    assert.match(markup, /auth-google-consent/);
    assert.match(markup, /href="\/terms"/);
    assert.match(markup, /href="\/privacy"/);
    assert.doesNotMatch(markup, /type="email"|type="password"/);
    assert.doesNotMatch(markup, /auth-divider|auth-tabs|또는 이메일로/);
    assert.doesNotMatch(markup, /계정 만들기/);
    assert.doesNotMatch(markup, /auth-story|auth-focus-preview/);
    assert.doesNotMatch(
      markup,
      /해야 할 일은 선명하게|집중은 조용하게|오늘의 집중|48:12/,
    );
  } finally {
    await vite.close();
  }
});

test("introduction styles cover touch, responsive layouts, and reduced motion", async () => {
  const [css, source, app] = await Promise.all([
    readStyles(),
    readFile(
      new URL("../src/components/IntroSurface.tsx", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(css, /\.intro-product-stage\s*\{[\s\S]*?touch-action:\s*pan-y/);
  assert.match(css, /\.intro-step-controls button\s*\{[\s\S]*?width:\s*44px[\s\S]*?height:\s*44px/);
  assert.match(css, /@media \(max-width: 1100px\)[\s\S]*?\.intro-hero/);
  assert.match(css, /@media \(max-width: 680px\)[\s\S]*?\.intro-product-stage/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.intro-spark/);
  assert.match(source, /matchMedia\("\(prefers-reduced-motion: reduce\)"\)/);
  assert.match(source, /onPointerDown=[\s\S]*?onPointerUp=\{finishSwipe\}/);
  assert.match(source, /onKeyDown=\{handleStepKeys\}/);
  assert.match(app, /<IntroScreen[\s\S]*?navigateAnonymousSurface\("login"\)/);
  assert.match(app, /addEventListener\("popstate"/);
  assert.match(
    app,
    /nextSurface === "intro"\) setSessionError\(""\)/,
  );
  assert.match(
    app,
    /onBack=\{\(\) => \{[\s\S]*?setSessionError\(""\);[\s\S]*?navigateAnonymousSurface\("intro", "replace"\)/,
  );
  assert.doesNotMatch(app, /onAuthenticate=/);
  assert.doesNotMatch(app, /async function authenticate\(/);
  const bootstrapSource = app.slice(
    app.indexOf("async function bootstrapOwner"),
    app.indexOf("function openProject"),
  );
  assert.match(
    bootstrapSource,
    /response\.user\.consent_required[\s\S]*?pendingGoogleOAuthConsentLocale\(\)[\s\S]*?acceptConsentFromSignIn\(\s*response,\s*consentLocale[\s\S]*?clearGoogleOAuthConsentIntent\(\)/,
    "redirect OAuth must consume the already accepted legal intent once, and post it only for this page's legal version",
  );
  assert.match(app, /api\.loginWithGoogle\(locale\)/);
});
