import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("legal route resolver accepts canonical and trailing-slash paths", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { resolveLegalPage } = await vite.ssrLoadModule(
      "/src/LegalPage.tsx",
    );

    assert.equal(resolveLegalPage("/privacy"), "privacy");
    assert.equal(resolveLegalPage("/privacy/"), "privacy");
    assert.equal(resolveLegalPage("/terms"), "terms");
    assert.equal(resolveLegalPage("/terms///"), "terms");
    assert.equal(resolveLegalPage("/"), null);
    assert.equal(resolveLegalPage("/unknown"), null);
    assert.equal(resolveLegalPage("/Privacy"), null);
  } finally {
    await vite.close();
  }
});

test("privacy and terms pages render as public Korean documents", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { default: LegalPage } = await vite.ssrLoadModule(
      "/src/LegalPage.tsx",
    );
    const privacy = renderToStaticMarkup(
      React.createElement(LegalPage, { kind: "privacy" }),
    );
    const terms = renderToStaticMarkup(
      React.createElement(LegalPage, { kind: "terms" }),
    );

    assert.match(
      privacy,
      /<h1 id="privacy-title">개인정보 처리방침<\/h1>/,
    );
    assert.match(privacy, /처리 및 보유 기간/);
    assert.match(privacy, /처리위탁 및 국외 이전/);
    assert.match(privacy, /브라우저 저장 정보와 자동 수집 장치/);
    assert.match(privacy, /현재 즉시 물리 삭제가 아니라/);
    assert.match(privacy, /href="\/terms"/);

    assert.match(terms, /서비스 이용약관/);
    assert.match(terms, /제공하는 서비스/);
    assert.match(terms, /이용 종료와 계정 삭제/);
    assert.match(terms, /고의 또는 중대한 과실/);
    assert.match(terms, /href="\/privacy"/);

    for (const markup of [privacy, terms]) {
      assert.match(markup, /<main class="legal-page" id="main-content"/);
      assert.match(markup, /공개 전 확인 필요/);
      assert.match(markup, /href="\/"/);
      assert.doesNotMatch(markup, /계정을 확인하는 중입니다/);
      assert.doesNotMatch(markup, /VITE_SUPABASE/);
    }
  } finally {
    await vite.close();
  }
});

test("the application entry selects legal pages before mounting the app", async () => {
  const [entry, authSurfaces] = await Promise.all([
    readFile(new URL("../src/main.tsx", import.meta.url), "utf8"),
    readFile(
      new URL("../src/components/AuthSurfaces.tsx", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(
    entry,
    /const legalPage = resolveLegalPage\(window\.location\.pathname\)/,
  );
  assert.match(
    entry,
    /legalPage \? <LegalPage kind=\{legalPage\} \/> : <App \/>/,
  );
  assert.match(authSurfaces, /href="\/terms"/);
  assert.match(authSurfaces, /href="\/privacy"/);
});

test("OpenAI Sites metadata is preserved by the SPA build", async () => {
  const [hostingSource, packageSource, copyScript, viteConfig] =
    await Promise.all([
      readFile(new URL("../.openai/hosting.json", import.meta.url), "utf8"),
      readFile(new URL("../package.json", import.meta.url), "utf8"),
      readFile(
        new URL("../scripts/copy-hosting.mjs", import.meta.url),
        "utf8",
      ),
      readFile(new URL("../vite.config.ts", import.meta.url), "utf8"),
    ]);
  const hosting = JSON.parse(hostingSource);
  const packageJson = JSON.parse(packageSource);

  assert.match(hosting.project_id, /^appgprj_[a-f0-9]+$/);
  assert.equal(hosting.d1, null);
  assert.equal(hosting.r2, null);
  assert.match(packageJson.scripts.build, /\bvite build\b/);
  assert.match(
    packageJson.scripts.build,
    /\bnode scripts\/copy-hosting\.mjs\b/,
  );
  assert.match(copyScript, /mkdir\("dist\/\.openai"/);
  assert.match(
    copyScript,
    /cp\("\.openai\/hosting\.json", "dist\/\.openai\/hosting\.json"\)/,
  );
  assert.match(viteConfig, /build: \{ outDir: "dist" \}/);
  assert.doesNotMatch(viteConfig, /appType:\s*["']mpa["']/);
});
