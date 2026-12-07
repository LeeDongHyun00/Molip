import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import test from "node:test";

const distEntry = new URL("../dist/index.html", import.meta.url);
const distAvailable = await access(distEntry).then(
  () => true,
  () => false,
);

test(
  "the built legal routes contain complete crawlable HTML",
  { skip: distAvailable ? false : "run npm run build to produce dist" },
  async () => {
    const cases = [
      { kind: "privacy", titleId: "privacy-title" },
      { kind: "terms", titleId: "terms-title" },
      { kind: "support", titleId: "support-title" },
    ];

    for (const { kind, titleId } of cases) {
      const html = await readFile(
        new URL(`../dist/${kind}/index.html`, import.meta.url),
        "utf8",
      );

      assert.ok(html.length > 2_000, `${kind} should contain a full document`);
      assert.match(html, /<html lang="ko">/i);
      assert.match(
        html,
        new RegExp(`<link rel="canonical" href="https://www\\.molip\\.app/${kind}"`),
      );
      // Prerendering keeps the template's share image on every legal route.
      assert.match(
        html,
        /<meta property="og:image" content="https:\/\/www\.molip\.app\/og-seo\.png"/,
      );
      assert.match(
        html,
        /<meta name="twitter:image" content="https:\/\/www\.molip\.app\/og-seo\.png"/,
      );
      // An install can start from a legal page as well.
      assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/);
      assert.match(
        html,
        /<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png"/,
      );
      assert.match(html, new RegExp(`<h1 id="${titleId}">[^<]+</h1>`));
      assert.match(html, /<main class="legal-page" id="main-content"/);
      assert.ok(
        (html.match(/<section\b/g) ?? []).length >= 3,
        `${kind} should expose substantive sections without JavaScript`,
      );
      assert.match(html, /<script type="module"[^>]+src="\/assets\/[^".]+-[^"]+\.js"/);
      assert.doesNotMatch(html, /<div id="root"><\/div>/);
    }
  },
);

test(
  "the build ships the web app manifest and every icon it names",
  { skip: distAvailable ? false : "run npm run build to produce dist" },
  async () => {
    const manifest = JSON.parse(
      await readFile(new URL("../dist/manifest.webmanifest", import.meta.url), "utf8"),
    );
    const sources = [
      ...manifest.icons.map((icon) => icon.src),
      "/icons/apple-touch-icon.png",
    ];
    for (const source of sources) {
      await access(new URL(`../dist${source}`, import.meta.url));
    }
  },
);

test(
  "the production bundle contains no legal review-draft copy",
  { skip: distAvailable ? false : "run npm run build to produce dist" },
  async () => {
    const assetsDirectory = new URL("../dist/assets/", import.meta.url);
    const javascriptAssets = (await readdir(assetsDirectory)).filter((name) =>
      name.endsWith(".js")
    );
    const bundle = (
      await Promise.all(
        javascriptAssets.map((name) =>
          readFile(new URL(name, assetsDirectory), "utf8")
        ),
      )
    ).join("\n");

    assert.doesNotMatch(
      bundle,
      /공개 전 확인 필요|운영 정보를 채운 뒤|이 검토본에는|최종 게시본|현재 소개 화면의 미리보기|Required before publication|Complete the operator details|This review draft still|final published version|preview on the introduction screen|公開前に確認が必要|運営者情報を入力|この確認用文書には|最終公開版|紹介画面上のプレビュー|发布前需确认|补充运营者信息|本审核稿仍需确认|最终发布版本|介绍页面中的预览/,
    );
  },
);

test(
  "the built Sites worker serves prerendered legal pages and denies framing",
  { skip: distAvailable ? false : "run npm run build to produce dist" },
  async () => {
    const [privacyHtml, spaHtml, workerModule] = await Promise.all([
      readFile(new URL("../dist/privacy/index.html", import.meta.url), "utf8"),
      readFile(distEntry, "utf8"),
      import(new URL(`../dist/server/index.js?test=${Date.now()}`, import.meta.url)),
    ]);
    const requests = [];
    const env = {
      ASSETS: {
        async fetch(input) {
          const url = new URL(input.url);
          requests.push(url.pathname);
          if (url.pathname === "/privacy/index.html") {
            return new Response(privacyHtml, {
              headers: { "content-type": "text/html; charset=utf-8" },
            });
          }
          if (url.pathname === "/index.html") {
            return new Response(spaHtml, {
              headers: { "content-type": "text/html; charset=utf-8" },
            });
          }
          return new Response("Not found", { status: 404 });
        },
      },
    };

    const legalResponse = await workerModule.default.fetch(
      new Request("https://www.molip.app/privacy", {
        headers: { accept: "text/html" },
      }),
      env,
    );
    assert.equal(requests[0], "/privacy/index.html");
    assert.match(await legalResponse.text(), /<h1 id="privacy-title">/);
    assert.equal(
      legalResponse.headers.get("content-security-policy"),
      "frame-ancestors 'none'",
    );
    assert.equal(legalResponse.headers.get("x-frame-options"), "DENY");

    const fallbackResponse = await workerModule.default.fetch(
      new Request("https://www.molip.app/oauth/consent", {
        headers: { accept: "text/html" },
      }),
      env,
    );
    assert.deepEqual(requests.slice(-2), ["/oauth/consent", "/index.html"]);
    assert.equal(
      fallbackResponse.headers.get("content-security-policy"),
      "frame-ancestors 'none'",
    );
    assert.equal(fallbackResponse.headers.get("x-frame-options"), "DENY");
  },
);
