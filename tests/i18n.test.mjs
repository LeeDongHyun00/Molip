import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import ts from "typescript";
import { createServer } from "vite";

const projectRoot = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
);

function placeholders(value) {
  return [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
    .map((match) => match[1])
    .sort();
}

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "locales") files.push(...await sourceFiles(target));
    } else if (/\.(?:js|ts|tsx)$/.test(entry.name)) {
      files.push(target);
    }
  }
  return files;
}

function translatedKoreanLiterals(source, fileName) {
  const scriptKind = fileName.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : fileName.endsWith(".ts")
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS;
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const literals = [];

  function visit(node) {
    if (
      ts.isCallExpression(node)
      && ts.isIdentifier(node.expression)
      && ["t", "translate", "translateMessage"].includes(node.expression.text)
      && node.arguments.length > 0
      && (
        ts.isStringLiteral(node.arguments[0])
        || ts.isNoSubstitutionTemplateLiteral(node.arguments[0])
      )
      && /[가-힣]/.test(node.arguments[0].text)
    ) {
      literals.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return literals;
}

test("all locale catalogs have identical keys and placeholders", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { messages } = await vite.ssrLoadModule("/src/locales/index.ts");
    const locales = ["en", "ja", "zh-CN"];
    const expectedKeys = Object.keys(messages.en).sort();
    assert.ok(expectedKeys.length > 500);

    for (const locale of locales) {
      assert.deepEqual(Object.keys(messages[locale]).sort(), expectedKeys);
      for (const key of expectedKeys) {
        assert.equal(typeof messages[locale][key], "string");
        assert.notEqual(messages[locale][key].trim(), "");
        assert.deepEqual(
          placeholders(messages[locale][key]),
          placeholders(key),
          `${locale} placeholders differ for: ${key}`,
        );
      }
    }
  } finally {
    await vite.close();
  }
});

test("the /import catalog stays whole and separate from the shared one", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { messages } = await vite.ssrLoadModule("/src/locales/index.ts");
    const { planImportMessages } = await vite.ssrLoadModule(
      "/src/locales/planImport.ts",
    );
    const expectedKeys = Object.keys(planImportMessages.en).sort();
    assert.ok(expectedKeys.length > 200);

    for (const locale of ["en", "ja", "zh-CN"]) {
      assert.deepEqual(
        Object.keys(planImportMessages[locale]).sort(),
        expectedKeys,
      );
      for (const key of expectedKeys) {
        assert.equal(typeof planImportMessages[locale][key], "string");
        assert.notEqual(planImportMessages[locale][key].trim(), "");
        assert.deepEqual(
          placeholders(planImportMessages[locale][key]),
          placeholders(key),
          `${locale} placeholders differ for: ${key}`,
        );
      }
      // Route copy must not also travel in the catalog every visitor downloads.
      assert.deepEqual(
        expectedKeys.filter((key) => key in messages[locale]),
        [],
        `${locale} keys are in both catalogs`,
      );
    }
  } finally {
    await vite.close();
  }
});

test("introduction locale keys stay aligned and displayed copy has no terminal punctuation", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { messages } = await vite.ssrLoadModule("/src/locales/index.ts");
    const { introExampleMessages } = await vite.ssrLoadModule(
      "/src/locales/introExamples.ts",
    );
    const localeKeys = Object.keys(introExampleMessages.en).sort();

    assert.deepEqual(Object.keys(introExampleMessages.ja).sort(), localeKeys);
    assert.deepEqual(
      Object.keys(introExampleMessages["zh-CN"]).sort(),
      localeKeys,
    );

    const introFiles = [
      path.join(projectRoot, "src/components/IntroSurface.tsx"),
      path.join(projectRoot, "src/components/IntroFlowSection.tsx"),
    ];
    const introKeys = new Set();
    for (const file of introFiles) {
      const source = await readFile(file, "utf8");
      for (const key of translatedKoreanLiterals(source, file)) {
        introKeys.add(key);
      }
    }

    assert.ok(introKeys.size > 20, "expected substantial localized intro copy");
    for (const key of introKeys) {
      const localized = [
        ["ko", key],
        ["en", messages.en[key]],
        ["ja", messages.ja[key]],
        ["zh-CN", messages["zh-CN"][key]],
      ];
      for (const [locale, value] of localized) {
        assert.equal(typeof value, "string", `${locale} is missing: ${key}`);
        assert.doesNotMatch(
          value.trim(),
          /[.,，。]$/u,
          `${locale} intro copy ends in punctuation: ${key}`,
        );
      }
    }
  } finally {
    await vite.close();
  }
});

test("catalog merging rejects divergent duplicates instead of silently overwriting", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { mergeMessageSegments, messages } =
      await vite.ssrLoadModule("/src/locales/index.ts");
    const first = {
      name: "first",
      messages: {
        en: { shared: "Same" },
        ja: { shared: "同じ" },
        "zh-CN": { shared: "相同" },
      },
    };
    const identical = {
      name: "identical",
      messages: {
        en: { shared: "Same" },
        ja: { shared: "同じ" },
        "zh-CN": { shared: "相同" },
      },
    };
    assert.deepEqual(mergeMessageSegments([first, identical]), {
      en: { shared: "Same" },
      ja: { shared: "同じ" },
      "zh-CN": { shared: "相同" },
    });
    assert.throws(
      () => mergeMessageSegments([
        first,
        {
          name: "conflicting",
          messages: {
            en: { shared: "Different" },
            ja: { shared: "同じ" },
            "zh-CN": { shared: "相同" },
          },
        },
      ]),
      /Conflicting en translation.*shared.*first and conflicting/,
    );

    assert.equal(messages.en["전체"], "All");
    assert.equal(messages.en["전체 합계"], "total");
    const reportSource = await readFile(
      path.join(projectRoot, "src/components/ReportSurfaces.tsx"),
      "utf8",
    );
    const taskSource = await readFile(
      path.join(projectRoot, "src/components/TaskSurfaces.tsx"),
      "utf8",
    );
    assert.match(reportSource, /t\("전체 합계"\)/);
    assert.match(taskSource, /t\("전체"\)/);
  } finally {
    await vite.close();
  }
});

test("every static Korean translation call is present in every catalog", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { messages } = await vite.ssrLoadModule("/src/locales/index.ts");
    const { legalMessages } = await vite.ssrLoadModule("/src/locales/legal.ts");
    const { planImportMessages } = await vite.ssrLoadModule(
      "/src/locales/planImport.ts",
    );
    // LegalPage and the /import route resolve their own catalog first, then
    // the shared one.
    const legalPageFile = path.join(projectRoot, "src", "LegalPage.tsx");
    const importRoute = `${path.join(projectRoot, "src", "plan-import")}${path.sep}`;
    const files = await sourceFiles(path.join(projectRoot, "src"));
    const missing = [];
    for (const file of files) {
      const source = await readFile(file, "utf8");
      for (const key of translatedKoreanLiterals(source, file)) {
        for (const locale of ["en", "ja", "zh-CN"]) {
          const inOwnCatalog = (
            file === legalPageFile && key in legalMessages[locale]
          ) || (
            file.startsWith(importRoute) && key in planImportMessages[locale]
          );
          if (!(key in messages[locale]) && !inOwnCatalog) {
            missing.push(`${locale}: ${path.relative(projectRoot, file)}: ${key}`);
          }
        }
      }
    }
    assert.deepEqual(missing, []);
  } finally {
    await vite.close();
  }
});

test("view tab titles keep the brand after the view name in every locale", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { messages } = await vite.ssrLoadModule("/src/locales/index.ts");
    const { configureI18nRuntime, translate } = await vite.ssrLoadModule(
      "/src/i18nRuntime.js",
    );
    const { viewDocumentTitle } = await vite.ssrLoadModule("/src/focus.js");
    for (const locale of ["en", "ja", "zh-CN"]) {
      assert.equal(messages[locale]["{view} · 몰입"], "{view} · Molip");
    }

    const expected = {
      ko: ["내일 · 몰입", "검색 · 몰입", "설정 · 몰입"],
      en: ["Tomorrow · Molip", "Search · Molip", "Settings · Molip"],
      ja: ["明日 · Molip", "検索 · Molip", "設定 · Molip"],
      "zh-CN": ["明天 · Molip", "搜索 · Molip", "设置 · Molip"],
    };
    for (const [locale, titles] of Object.entries(expected)) {
      configureI18nRuntime(messages, locale);
      // App passes the today view's day name already translated.
      const dayName = translate("내일");
      assert.deepEqual(
        ["today", "inbox", "settings"].map((view) =>
          viewDocumentTitle(view, dayName)
        ),
        titles,
        locale,
      );
    }
  } finally {
    await vite.close();
  }
});

test("translation catalogs stay out of the entry bundle", async () => {
  const [provider, catalog, importPage, importer, importI18n] = await Promise.all([
    readFile(path.join(projectRoot, "src", "i18n.tsx"), "utf8"),
    readFile(path.join(projectRoot, "src", "locales", "index.ts"), "utf8"),
    readFile(
      path.join(projectRoot, "src", "plan-import", "ImportPage.tsx"),
      "utf8",
    ),
    readFile(
      path.join(projectRoot, "src", "plan-import", "PlanImporter.tsx"),
      "utf8",
    ),
    readFile(path.join(projectRoot, "src", "plan-import", "i18n.ts"), "utf8"),
  ]);
  assert.doesNotMatch(
    provider,
    /^import[^;]*from "\.\/locales(?:\/index)?";/m,
    "Korean visitors must not download en/ja/zh-CN messages",
  );
  assert.match(provider, /import\("\.\/locales"\)/);
  assert.doesNotMatch(
    catalog,
    /from "\.\/legal"/,
    "legal copy ships only with the legal page chunk",
  );
  assert.doesNotMatch(
    catalog,
    /from "\.\/planImport"/,
    "/import copy ships only with the import route chunk",
  );
  assert.match(importPage, /registerImportMessages\(planImportMessages\)/);
  // The Chrome extension imports PlanImporter directly, so only the route
  // module may load the catalog; the extension must never bundle it.
  for (const [name, source] of [
    ["PlanImporter.tsx", importer],
    ["plan-import/i18n.ts", importI18n],
  ]) {
    assert.doesNotMatch(
      source,
      /(?:\bfrom|\bimport)\s*\(?\s*["'][^"']*locales\/planImport(?:\.[jt]s)?["']/,
      `${name} must leave registering the /import copy to ImportPage.tsx`,
    );
  }
});

test("intro and legal styles ship with their lazy screens, not the shell", async () => {
  const [shell, entry, intro, legal, app] = await Promise.all([
    readFile(path.join(projectRoot, "src", "styles.css"), "utf8"),
    readFile(path.join(projectRoot, "src", "main.tsx"), "utf8"),
    readFile(path.join(projectRoot, "src", "components", "IntroSurface.tsx"), "utf8"),
    readFile(path.join(projectRoot, "src", "LegalPage.tsx"), "utf8"),
    readFile(path.join(projectRoot, "src", "App.tsx"), "utf8"),
  ]);
  assert.doesNotMatch(shell, /intro(?:-examples)?\.css/);
  assert.doesNotMatch(entry, /legal\.css/);
  assert.match(intro, /import "\.\.\/styles\/intro\.css";/);
  assert.match(legal, /import "\.\/legal\.css";/);
  assert.doesNotMatch(app, /^import \{ IntroScreen \}/m, "the intro must stay a lazy chunk");
});

test("locale normalization supports common English, Japanese, Korean, and Simplified Chinese tags", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { normalizeLocale } = await vite.ssrLoadModule("/src/i18n.tsx");
    assert.equal(normalizeLocale("ko-KR"), "ko");
    assert.equal(normalizeLocale("en_GB"), "en");
    assert.equal(normalizeLocale("ja-JP"), "ja");
    assert.equal(normalizeLocale("zh"), "zh-CN");
    assert.equal(normalizeLocale("zh_Hans_CN"), "zh-CN");
    assert.equal(normalizeLocale("zh-SG"), "zh-CN");
    assert.equal(normalizeLocale("zh-Hant-TW", "en"), "en");
  } finally {
    await vite.close();
  }
});
