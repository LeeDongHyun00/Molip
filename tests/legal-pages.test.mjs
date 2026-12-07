import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { createServer } from "vite";

test("legal locale catalogs contain exactly the published document copy", async () => {
  const source = await readFile(
    new URL("../src/LegalPage.tsx", import.meta.url),
    "utf8",
  );
  const sourceFile = ts.createSourceFile(
    "LegalPage.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const publishedKeys = new Set();

  function visit(node) {
    if (
      ts.isCallExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === "translate"
      && node.arguments[0]
      && ts.isStringLiteralLike(node.arguments[0])
    ) {
      publishedKeys.add(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);

  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  try {
    const { legalMessages } = await vite.ssrLoadModule(
      "/src/locales/legal.ts",
    );
    const expected = [...publishedKeys].sort();
    for (const locale of ["en", "ja", "zh-CN"]) {
      assert.deepEqual(Object.keys(legalMessages[locale]).sort(), expected);
    }
  } finally {
    await vite.close();
  }
});

// Latest definition of every public function, keyed by name and argument
// list, so later migrations override earlier ones as they do in Postgres.
async function latestFunctionDefinitions() {
  const directory = new URL("../supabase/migrations/", import.meta.url);
  const files = (await readdir(directory))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const latest = new Map();
  const header = /create\s+(?:or\s+replace\s+)?function\s+(public\.[a-z0-9_]+)\s*\(([^)]*)\)/gi;
  for (const file of files) {
    const sql = await readFile(new URL(file, directory), "utf8");
    for (const match of sql.matchAll(header)) {
      const quote = /\$[a-z_]*\$/i.exec(sql.slice(match.index));
      const bodyStart = match.index + quote.index + quote[0].length;
      const bodyEnd = sql.indexOf(quote[0], bodyStart);
      const argumentTypes = match[2]
        .split(",")
        .map((part) => part.trim().split(/\s+/).slice(1).join(" "))
        .join(",");
      latest.set(`${match[1]}(${argumentTypes})`, {
        file,
        body: sql.slice(bodyStart, bodyEnd),
      });
    }
  }
  return latest;
}

test("the database requires the legal version the web app shows", async () => {
  const legalSource = await readFile(
    new URL("../src/legal.ts", import.meta.url),
    "utf8",
  );
  const webVersion = legalSource.match(
    /export const currentLegalVersion = "(\d{4}-\d{2}-\d{2})";/,
  )?.[1];
  assert.ok(webVersion, "src/legal.ts must export currentLegalVersion");

  const latest = await latestFunctionDefinitions();
  const helper = latest.get("public._molip_current_legal_version()");
  assert.ok(helper, "a migration must define _molip_current_legal_version()");
  assert.equal(
    helper.body.match(/select '(\d{4}-\d{2}-\d{2})'::text/)?.[1],
    webVersion,
  );

  // A copied literal would keep an old version alive after the next bump.
  const hardcoded = [...latest]
    .filter(([, definition]) =>
      /(?:terms|privacy|document)_version\s+(?:=|is distinct from)\s+'\d{4}-\d{2}-\d{2}'/i
        .test(definition.body)
    )
    .map(([name, definition]) => `${name} in ${definition.file}`);
  assert.deepEqual(hardcoded, []);
});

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

test("Vercel serves prerendered legal pages before the SPA fallback", async () => {
  const config = JSON.parse(
    await readFile(new URL("../vercel.json", import.meta.url), "utf8"),
  );

  assert.equal(config.$schema, "https://openapi.vercel.sh/vercel.json");
  assert.deepEqual(config.rewrites, [
    ...[
      ["/mcp", "/mcp"],
      ["/.well-known/oauth-protected-resource/mcp", "/mcp/resource-metadata"],
      ["/.well-known/oauth-authorization-server", "/mcp/authorization-metadata"],
      ["/api/v1/mcp/oauth/authorize", "/mcp/oauth/authorize"],
      ["/api/v1/mcp/oauth/token", "/mcp/oauth/token"],
    ].map(([source, path]) => ({
      source,
      destination: `https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1${path}`,
    })),
    {
      source: "/api/v1/oauth/authorize",
      destination:
        "https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/oauth/authorize",
    },
    {
      source: "/api/v1/oauth/token",
      destination:
        "https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/oauth/token",
    },
    {
      source: "/api/v1/gpt/roadmaps",
      destination:
        "https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/gpt/roadmaps",
    },
    {
      source: "/privacy",
      destination: "/privacy/index.html",
    },
    {
      source: "/terms",
      destination: "/terms/index.html",
    },
    {
      source: "/support",
      destination: "/support/index.html",
    },
    {
      source: "/((?!assets/|models/).*)",
      destination: "/index.html",
    },
  ]);
  // Hashed build assets are immutable, so a return visit must not revalidate
  // them. Everything else, including the SPA shell, stays revalidated. Vite
  // writes hashed files directly under /assets, while files copied from
  // public/assets keep stable names in subfolders, so only the top level may be
  // immutable or an edited icon would stay cached for a year.
  assert.deepEqual(config.headers[0], {
    source: "/assets/:file([^/]+)",
    headers: [
      {
        key: "Cache-Control",
        value: "public, max-age=31536000, immutable",
      },
    ],
  });

  const publicAssets = await readdir(
    new URL("../public/assets/", import.meta.url),
    { withFileTypes: true },
  );
  assert.deepEqual(
    publicAssets.filter((entry) => !entry.isDirectory()).map((entry) => entry.name),
    [],
    "unhashed public files must not sit where the immutable rule applies",
  );

  const siteHeaders = config.headers.at(-1);
  assert.equal(siteHeaders.source, "/(.*)");
  const headerValue = (key) =>
    siteHeaders.headers.find((header) => header.key === key)?.value;
  assert.equal(headerValue("X-Frame-Options"), "DENY");
  assert.equal(headerValue("X-Content-Type-Options"), "nosniff");
  assert.equal(headerValue("Referrer-Policy"), "no-referrer");
  assert.match(headerValue("Permissions-Policy"), /geolocation=\(\)/);
  assert.match(headerValue("Strict-Transport-Security"), /^max-age=\d{8,}/);

  // The full policy is enforced. It must allow exactly the origins the app
  // talks to: Supabase, Google sign-in, error reporting, and the pinned
  // on-device model weights (huggingface.co redirects shards to *.hf.co).
  // WebLLM compiles its runtime with WebAssembly, which needs only
  // 'wasm-unsafe-eval', never the broader 'unsafe-eval'.
  assert.equal(headerValue("Content-Security-Policy-Report-Only"), undefined);
  const policy = headerValue("Content-Security-Policy");
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /default-src 'self'/);
  assert.match(
    policy,
    /script-src 'self' https:\/\/accounts\.google\.com 'wasm-unsafe-eval'(;|$)/,
  );
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /base-uri 'self'/);
  assert.match(
    policy,
    /connect-src[^;]*https:\/\/ttxlbrejhfgiqqdgmfpp\.supabase\.co/,
  );
  assert.match(
    policy,
    /connect-src[^;]*wss:\/\/ttxlbrejhfgiqqdgmfpp\.supabase\.co/,
  );
  assert.match(policy, /connect-src[^;]*https:\/\/huggingface\.co/);
  assert.match(policy, /connect-src[^;]*https:\/\/\*\.hf\.co/);
  assert.match(policy, /worker-src 'self' blob:/);
  assert.doesNotMatch(policy, /'unsafe-eval'/);
  assert.doesNotMatch(policy, /script-src[^;]*'unsafe-inline'/);
  assert.equal(config.cleanUrls, undefined);
});

test("Vercel answers missing build assets and model files with 404, not the SPA shell", async () => {
  const config = JSON.parse(
    await readFile(new URL("../vercel.json", import.meta.url), "utf8"),
  );
  // A stale tab that asks for a chunk removed by a deploy must get a 404, a
  // load error the app recovers from by reloading, instead of index.html
  // served as JavaScript. App routes keep the SPA fallback.
  const fallback = config.rewrites.at(-1);
  assert.equal(fallback.destination, "/index.html");
  const pattern = new RegExp(`^${fallback.source}$`);
  for (const path of [
    "/",
    "/today",
    "/settings",
    "/roadmap/11111111-1111-4111-8111-111111111111",
    "/import",
    "/oauth/consent",
    "/assets",
    "/assets-old/App-AbCd1234.js",
  ]) {
    assert.match(path, pattern, `${path} keeps the SPA fallback`);
  }
  for (const path of [
    "/assets/App-AbCd1234.js",
    "/assets/index-AbCd1234.css",
    "/assets/figma/missing.svg",
    "/models/plan-model.wasm",
  ]) {
    assert.doesNotMatch(path, pattern, `${path} must not fall back`);
  }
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
    const { currentLegalVersion } = await vite.ssrLoadModule("/src/legal.ts");
    const currentVersionMarkup = new RegExp(
      `<time dateTime="${currentLegalVersion}">${currentLegalVersion}</time>`,
    );

    const cases = [
      {
        locale: "ko",
        privacyTitle: "개인정보 처리방침",
        privacyRetention: "보유 및 파기 기간",
        termsTitle: "서비스 이용약관",
        termsTimer: "타이머와 알림 설정의 한계",
        supportTitle: "고객지원",
        pluginHeading: "Molip Roadmap Codex 플러그인",
        actionHeading: "Molip Roadmap GPT Store Action",
        actionCredentialScope: "Google 자격 증명과 Action 요청 본문 밖",
        actionPayloadScope: "저장 요청 ID, 프로젝트 이름·색상",
        actionConfirmation: "저장을 명시적으로 승인",
        thirdPartyCost: "ChatGPT 이용 자격·구독료",
        vercelRegion: "Vercel 글로벌 CDN",
        openAiRole: "OpenAI OpCo, LLC는 ChatGPT 및 GPT Action OAuth 클라이언트",
        openAiTokenRetention:
          "OpenAI 측 접근·갱신 토큰은 연결 해제·만료·철회",
        optionalOpenAi: "웹앱 이용에는 필수가 아닙니다",
        disconnect: "ChatGPT의 연결 관리에서도 Molip 연결을 해제",
        brokerRetention: "시간별 제한 배치에서 삭제",
        backupRetention: "각 백업 사본은 생성일로부터 7일 뒤 자동 삭제",
        sentryRole: "오류 모니터링: 이메일·식별자를 제거한 오류 종류와 메시지",
        githubRole: "데이터베이스 백업의 생성·복원 시험·보관",
        aggregateOnly: "개인을 식별할 수 없는 집계 수치만 산출",
        obsoleteBackupCopy:
          /별도 백업을 만들지 않|별도 데이터베이스 백업을 만들지 않|자동 백업과 PITR/,
        draftMarker: /공개 전 확인 필요|운영 정보를 채운 뒤|이 검토본에는/,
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
        pluginHeading: "Molip Roadmap Codex plugin",
        actionHeading: "Molip Roadmap GPT Store Action",
        actionCredentialScope: "does not receive Google credentials",
        actionPayloadScope: "Save request ID; project name and color",
        actionConfirmation: "explicitly authorizes the save",
        thirdPartyCost: "Separate third-party costs",
        vercelRegion: "Vercel global CDN",
        openAiRole:
          "OpenAI OpCo, LLC, as ChatGPT and the GPT Action OAuth client",
        openAiTokenRetention: "Access and refresh tokens",
        optionalOpenAi: "it is not required to use the web app",
        disconnect: "disconnect Molip in ChatGPT",
        brokerRetention: "bounded hourly cleanup batches",
        backupRetention:
          "each backup copy is deleted automatically 7 days after it is created",
        sentryRole:
          "Error monitoring: error type and message with emails and identifiers removed",
        githubRole: "Creating, restore-testing, and storing database backups",
        aggregateOnly: "aggregate figures that cannot identify a person",
        obsoleteBackupCopy:
          /creates no separate (?:database )?backups|neither automatic backups/,
        draftMarker:
          /Required before publication|Complete the operator details|This review draft still/,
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
        pluginHeading: "Molip Roadmap Codexプラグイン",
        actionHeading: "Molip Roadmap GPT Store Action",
        actionCredentialScope: "Google認証情報を受信せず",
        actionPayloadScope: "保存リクエストID、プロジェクト名・色",
        actionConfirmation: "保存を明示的に承認",
        thirdPartyCost: "第三者費用",
        vercelRegion: "VercelのグローバルCDN",
        openAiRole:
          "OpenAI OpCo, LLCは、ChatGPTおよびGPT ActionのOAuthクライアント",
        openAiTokenRetention:
          "OpenAI側のアクセス・リフレッシュトークンは接続解除",
        optionalOpenAi: "Webアプリの利用には必須ではありません",
        disconnect: "ChatGPTの接続管理でもMolipとの接続を解除",
        brokerRetention: "時間単位の限定バッチ処理で削除",
        backupRetention: "各バックアップコピーは作成日から7日後に自動削除",
        sentryRole:
          "エラー監視：メールアドレス・識別子を除去したエラーの種類とメッセージ",
        githubRole: "データベースバックアップの作成・復元テスト・保管",
        aggregateOnly: "個人を識別できない集計値のみを算出",
        obsoleteBackupCopy:
          /別途バックアップを作成せず|別途データベースのバックアップを作成せず|自動バックアップおよび/,
        draftMarker:
          /公開前に確認が必要|運営者情報を入力|この確認用文書には/,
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
        pluginHeading: "Molip Roadmap Codex插件",
        actionHeading: "Molip Roadmap GPT Store Action",
        actionCredentialScope: "不会接收Google密码",
        actionPayloadScope: "保存请求ID、项目名称与颜色",
        actionConfirmation: "明确授权保存",
        thirdPartyCost: "第三方费用",
        vercelRegion: "Vercel全球CDN",
        openAiRole: "OpenAI OpCo, LLC作为ChatGPT及GPT Action的OAuth客户端",
        openAiTokenRetention:
          "OpenAI侧的访问令牌和刷新令牌处理至连接解除",
        optionalOpenAi: "并非使用Web应用的必需条件",
        disconnect: "在ChatGPT的连接管理中解除Molip连接",
        brokerRetention: "每小时执行的有限批次删除",
        backupRetention: "每份备份副本在创建7天后自动删除",
        sentryRole: "错误监控：已移除电子邮件和标识符的错误类型与消息",
        githubRole: "数据库备份的创建、恢复测试与保管",
        aggregateOnly: "无法识别个人的汇总数值",
        obsoleteBackupCopy: /不另行创建(?:数据库)?备份|不包含自动备份/,
        draftMarker: /发布前需确认|补充运营者信息|本审核稿仍需确认/,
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
      assert.match(privacy, new RegExp(item.actionHeading));
      assert.match(terms, new RegExp(item.actionHeading));
      assert.match(privacy, new RegExp(item.actionCredentialScope));
      assert.match(privacy, new RegExp(item.actionPayloadScope));
      assert.match(privacy, new RegExp(item.actionConfirmation));
      assert.match(terms, new RegExp(item.thirdPartyCost));
      assert.match(privacy, /Vercel Inc\./);
      assert.match(privacy, new RegExp(item.vercelRegion));
      assert.match(privacy, new RegExp(item.openAiRole));
      assert.match(privacy, new RegExp(item.openAiTokenRetention));
      assert.match(privacy, new RegExp(item.optionalOpenAi));
      assert.match(privacy, new RegExp(item.disconnect));
      assert.match(privacy, new RegExp(item.brokerRetention));
      assert.match(privacy, new RegExp(item.backupRetention));
      assert.match(privacy, new RegExp(item.sentryRole));
      assert.match(privacy, new RegExp(item.githubRole));
      assert.match(privacy, new RegExp(item.aggregateOnly));
      assert.match(privacy, /Functional Software, Inc\. \(Sentry\)/);
      assert.match(privacy, /GitHub, Inc\./);
      assert.doesNotMatch(`${privacy}\n${terms}`, item.obsoleteBackupCopy);
      assert.doesNotMatch(privacy, item.draftMarker);
      assert.doesNotMatch(privacy, /OpenAI Sites|ChatGPT Sites/);
      assert.match(privacy, currentVersionMarkup);
      assert.match(terms, currentVersionMarkup);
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

  assert.match(entry, /const pathname = window\.location\.pathname;/);
  assert.match(entry, /const legalPage = resolveLegalPage\(pathname\)/);
  assert.match(
    entry,
    /const isAppRoute = !isImportRoute && !oauthConsentPage && !legalPage;/,
  );
  assert.match(
    entry,
    /const appModule = isAppRoute \? import\("\.\/App"\) : null;/,
    "legal routes never prefetch the workspace",
  );
  assert.match(
    entry,
    /legalPage \? <LegalPage kind=\{legalPage\} \/> : <App \/>/,
  );
  assert.match(entry, /lazy\(\(\) => appModule \?\? import\("\.\/App"\)\)/);
  assert.match(entry, /lazy\(\(\) => import\("\.\/LegalPage"\)\)/);
  assert.match(entry, /lazy\(\(\) => import\("\.\/OAuthConsentPage"\)\)/);
  assert.doesNotMatch(entry, /import App from "\.\/App"/);
  assert.doesNotMatch(entry, /import LegalPage[^;]+from "\.\/LegalPage"/);
  assert.doesNotMatch(entry, /import OAuthConsentPage from "\.\/OAuthConsentPage"/);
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

test("portable hosting metadata and legal prerendering are preserved by the SPA build", async () => {
  const [hostingSource, packageSource, copyScript, workerScript, viteConfig] =
    await Promise.all([
      readFile(new URL("../.openai/hosting.json", import.meta.url), "utf8"),
      readFile(new URL("../package.json", import.meta.url), "utf8"),
      readFile(
        new URL("../scripts/copy-hosting.mjs", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("../scripts/create-sites-worker.mjs", import.meta.url),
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
    /\bnode scripts\/prerender-legal\.mjs\b/,
  );
  assert.match(
    packageJson.scripts.build,
    /\bnode scripts\/copy-hosting\.mjs\b/,
  );
  assert.match(copyScript, /mkdir\("dist\/\.openai"/);
  assert.match(
    copyScript,
    /cp\("\.openai\/hosting\.json", "dist\/\.openai\/hosting\.json"\)/,
  );
  assert.match(workerScript, /legalPaths = new Set/);
  assert.match(workerScript, /Content-Security-Policy/);
  assert.match(workerScript, /frame-ancestors 'none'/);
  assert.match(workerScript, /X-Frame-Options/);
  assert.match(workerScript, /DENY/);
  assert.match(viteConfig, /build: \{ outDir: "dist", manifest: true \}/);
  assert.doesNotMatch(viteConfig, /appType:\s*["']mpa["']/);
});
