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
    assert.equal(resolveLegalPage("/support"), "support");
    assert.equal(resolveLegalPage("/support/"), "support");
    assert.equal(resolveLegalPage("/"), null);
    assert.equal(resolveLegalPage("/unknown"), null);
    assert.equal(resolveLegalPage("/Privacy"), null);
  } finally {
    await vite.close();
  }
});

test("Vercel sends direct legal-page requests through the SPA entry", async () => {
  const config = JSON.parse(
    await readFile(new URL("../vercel.json", import.meta.url), "utf8"),
  );

  assert.equal(config.$schema, "https://openapi.vercel.sh/vercel.json");
  assert.deepEqual(config.rewrites, [
    {
      source: "/(.*)",
      destination: "/index.html",
    },
  ]);
  assert.equal(config.cleanUrls, undefined);
});

test("privacy, terms, and support pages render complete documents in all supported languages", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { default: LegalPage, getLegalPageMeta } = await vite.ssrLoadModule(
      "/src/LegalPage.tsx",
    );

    const cases = [
      {
        locale: "ko",
        privacyTitle: "개인정보 처리방침",
        privacyRetention: "보유 및 파기 기간",
        termsTitle: "서비스 이용약관",
        termsTimer: "타이머와 알림 설정의 한계",
        supportTitle: "고객지원",
        pluginHeading: "Molip Roadmap 플러그인",
        languageLabel: "문서 언어 선택",
        metaTitle: "개인정보 처리방침 · 몰입",
        fingerprint: "일방향 요청 지문\\(해시\\)",
        contentRemoved: "프로젝트 이름·색상 또는 할 일 내용은 즉시 제거",
        replayMarker: "내용 없는 재실행 표식",
        googleSignIn: "Google",
        obsoleteAuthCopy:
          /선택적 Google|Google 로그인은 선택|이메일 로그인을 대신|이메일·비밀번호/,
      },
      {
        locale: "en",
        privacyTitle: "Privacy Policy",
        privacyRetention: "Retention and deletion",
        termsTitle: "Terms of Service",
        termsTimer: "Timer and reminder-setting limitations",
        supportTitle: "Support",
        pluginHeading: "Molip Roadmap plugin",
        languageLabel: "Select document language",
        metaTitle: "Privacy Policy · Molip",
        fingerprint: "one-way request fingerprint \\(hash\\)",
        contentRemoved:
          "project name and color or task content is removed immediately",
        replayMarker: "content-free replay marker",
        googleSignIn: "Google",
        obsoleteAuthCopy:
          /optional Google|Google sign-in is optional|email sign-in is available instead|Email and password/i,
      },
      {
        locale: "ja",
        privacyTitle: "プライバシーポリシー",
        privacyRetention: "保存・削除期間",
        termsTitle: "サービス利用規約",
        termsTimer: "タイマーと通知設定の制限",
        supportTitle: "サポート",
        pluginHeading: "Molip Roadmapプラグイン",
        languageLabel: "文書の言語を選択",
        metaTitle: "プライバシーポリシー · Molip",
        fingerprint: "一方向のリクエストフィンガープリント（ハッシュ）",
        contentRemoved:
          "プロジェクト名・色またはタスク内容は直ちに削除",
        replayMarker: "内容を含まないリプレイマーカー",
        googleSignIn: "Google",
        obsoleteAuthCopy:
          /任意のGoogle|Googleログインは任意|代わりにメールログイン|メール・パスワード/,
      },
      {
        locale: "zh-CN",
        privacyTitle: "隐私政策",
        privacyRetention: "保存与删除期限",
        termsTitle: "服务条款",
        termsTimer: "计时器与提醒设置的限制",
        supportTitle: "支持",
        pluginHeading: "Molip Roadmap插件",
        languageLabel: "选择文件语言",
        metaTitle: "隐私政策 · Molip",
        fingerprint: "单向请求指纹（哈希）",
        contentRemoved: "项目名称和颜色或待办内容会立即移除",
        replayMarker: "不含内容的重放标记",
        googleSignIn: "Google",
        obsoleteAuthCopy:
          /可选Google|Google登录为可选|也可改用邮箱登录|邮箱和密码/,
      },
    ];

    for (const item of cases) {
      const privacy = renderToStaticMarkup(
        React.createElement(LegalPage, {
          kind: "privacy",
          locale: item.locale,
        }),
      );
      const terms = renderToStaticMarkup(
        React.createElement(LegalPage, {
          kind: "terms",
          locale: item.locale,
        }),
      );
      const support = renderToStaticMarkup(
        React.createElement(LegalPage, {
          kind: "support",
          locale: item.locale,
        }),
      );
      const privacyMeta = getLegalPageMeta("privacy", item.locale);
      const termsMeta = getLegalPageMeta("terms", item.locale);
      const supportMeta = getLegalPageMeta("support", item.locale);

      assert.match(
        privacy,
        new RegExp(`<h1 id="privacy-title">${item.privacyTitle}</h1>`),
      );
      assert.match(privacy, new RegExp(item.privacyRetention));
      assert.match(privacy, new RegExp(item.fingerprint));
      assert.match(privacy, new RegExp(item.contentRemoved));
      assert.match(privacy, new RegExp(item.replayMarker));
      assert.match(
        terms,
        new RegExp(`<h1 id="terms-title">${item.termsTitle}</h1>`),
      );
      assert.match(terms, new RegExp(item.termsTimer));
      assert.match(privacy, new RegExp(item.pluginHeading));
      assert.match(terms, new RegExp(item.pluginHeading));
      assert.match(
        support,
        new RegExp(`<h1 id="support-title">${item.supportTitle}</h1>`),
      );
      const legalCopy = `${privacy}\n${terms}`;
      assert.match(legalCopy, new RegExp(item.googleSignIn, "i"));
      assert.doesNotMatch(legalCopy, item.obsoleteAuthCopy);

      for (const markup of [privacy, terms, support]) {
        assert.match(markup, /<main class="legal-page" id="main-content"/);
        assert.match(
          markup,
          new RegExp(`aria-label="${item.languageLabel}"`),
        );
        assert.match(
          markup,
          /<option value="ko" lang="ko"(?: selected="")?>한국어<\/option>/,
        );
        assert.match(
          markup,
          /<option value="en" lang="en"(?: selected="")?>English<\/option>/,
        );
        assert.match(
          markup,
          /<option value="ja" lang="ja"(?: selected="")?>日本語<\/option>/,
        );
        assert.match(
          markup,
          /<option value="zh-CN" lang="zh-CN"(?: selected="")?>简体中文<\/option>/,
        );
        assert.match(markup, /href="\/"/);
        assert.doesNotMatch(markup, /계정을 확인하는 중입니다/);
        assert.doesNotMatch(markup, /VITE_SUPABASE/);
        if (item.locale !== "ko") {
          const withoutKoreanOption = markup.replace(
            /<option value="ko" lang="ko"(?: selected="")?>한국어<\/option>/g,
            "",
          ).replaceAll("이동현", "");
          assert.doesNotMatch(withoutKoreanOption, /[가-힣]/);
        }
      }

      assert.match(privacy, /href="\/terms"/);
      assert.match(terms, /href="\/privacy"/);
      assert.match(support, /href="\/privacy"/);
      assert.match(support, /href="\/terms"/);
      assert.equal(
        privacy.match(
          /class="legal-table-wrap" role="region" aria-labelledby="privacy-(?:data|retention|processors)" tabindex="0"/g,
        )?.length,
        3,
      );
      assert.equal(privacyMeta.title, item.metaTitle);
      assert.ok(privacyMeta.description.length > 20);
      assert.ok(termsMeta.title.length > 10);
      assert.ok(termsMeta.description.length > 20);
      assert.ok(supportMeta.title.length > 8);
      assert.ok(supportMeta.description.length > 20);
    }
  } finally {
    await vite.close();
  }
});

test("legal metadata keeps Open Graph fields in sync with the document locale", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { applyLegalPageMeta } = await vite.ssrLoadModule(
      "/src/LegalPage.tsx",
    );
    const elements = new Map([
      ['meta[name="description"]', { content: "old description" }],
      ['meta[property="og:title"]', { content: "old title" }],
      ['meta[property="og:description"]', { content: "old OG description" }],
      ['meta[property="og:site_name"]', { content: "old site" }],
      ['meta[property="og:url"]', { content: "https://old.example/page" }],
      ['meta[name="twitter:title"]', { content: "old social title" }],
      ['meta[name="twitter:description"]', { content: "old social description" }],
      ['link[rel="canonical"]', { href: "https://old.example/page" }],
    ]);
    const targetDocument = {
      title: "old document title",
      querySelector(selector) {
        return elements.get(selector) ?? null;
      },
    };

    const restore = applyLegalPageMeta(
      "privacy",
      "ja",
      targetDocument,
    );

    assert.equal(targetDocument.title, "プライバシーポリシー · Molip");
    assert.equal(
      elements.get('meta[property="og:title"]').content,
      "プライバシーポリシー · Molip",
    );
    assert.match(
      elements.get('meta[property="og:description"]').content,
      /Molip/,
    );
    assert.equal(
      elements.get('meta[property="og:site_name"]').content,
      "Molip",
    );
    assert.equal(
      elements.get('meta[property="og:url"]').content,
      "https://www.molip.app/privacy",
    );
    assert.equal(
      elements.get('link[rel="canonical"]').href,
      "https://www.molip.app/privacy",
    );
    assert.equal(
      elements.get('meta[name="twitter:title"]').content,
      "プライバシーポリシー · Molip",
    );

    restore();
    assert.equal(targetDocument.title, "old document title");
    assert.equal(
      elements.get('meta[property="og:title"]').content,
      "old title",
    );
    assert.equal(
      elements.get('meta[property="og:site_name"]').content,
      "old site",
    );
    assert.equal(
      elements.get('link[rel="canonical"]').href,
      "https://old.example/page",
    );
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
  assert.match(authSurfaces, /target="_blank"/);
  assert.match(authSurfaces, /rel="noopener noreferrer"/);
  assert.match(
    authSurfaces,
    /aria-label=\{t\("\{label\}, 새 탭에서 열림", \{ label \}\)\}/,
  );
  assert.equal(authSurfaces.match(/<AuthLegalLink/g)?.length, 4);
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
