import { mkdir, readFile, rm, writeFile } from "node:fs/promises";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const legalPageKinds = ["privacy", "terms", "support"];
const serviceOrigin = "https://www.molip.app";

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceRequired(source, pattern, replacement, label) {
  if (!pattern.test(source)) {
    throw new Error(`Could not find ${label} in the Vite HTML entry.`);
  }
  return source.replace(pattern, replacement);
}

function replaceTagAttribute(
  source,
  tagName,
  selectorAttribute,
  selectorValue,
  targetAttribute,
  targetValue,
) {
  const selector = new RegExp(
    `<${tagName}\\b[^>]*\\b${selectorAttribute}="${escapeRegExp(selectorValue)}"[^>]*>`,
    "i",
  );
  const match = source.match(selector);
  if (!match) {
    throw new Error(
      `Could not find ${tagName}[${selectorAttribute}="${selectorValue}"] in the Vite HTML entry.`,
    );
  }

  const target = new RegExp(`\\b${targetAttribute}="[^"]*"`, "i");
  if (!target.test(match[0])) {
    throw new Error(
      `Could not find ${targetAttribute} on ${tagName}[${selectorAttribute}="${selectorValue}"].`,
    );
  }

  const updatedTag = match[0].replace(
    target,
    `${targetAttribute}="${escapeHtml(targetValue)}"`,
  );
  return source.replace(selector, updatedTag);
}

function createLegalDocument(template, kind, markup, meta) {
  const canonicalUrl = `${serviceOrigin}/${kind}`;
  let html = replaceRequired(
    template,
    /<title>[\s\S]*?<\/title>/i,
    `<title>${escapeHtml(meta.title)}</title>`,
    "document title",
  );
  html = replaceRequired(
    html,
    /<div id="root"><\/div>/i,
    `<div id="root">${markup}</div>`,
    "application root",
  );
  html = replaceTagAttribute(
    html,
    "link",
    "rel",
    "canonical",
    "href",
    canonicalUrl,
  );

  for (const [selectorAttribute, selectorValue, content] of [
    ["name", "description", meta.description],
    ["property", "og:title", meta.title],
    ["property", "og:description", meta.description],
    ["property", "og:url", canonicalUrl],
    ["name", "twitter:title", meta.title],
    ["name", "twitter:description", meta.description],
  ]) {
    html = replaceTagAttribute(
      html,
      "meta",
      selectorAttribute,
      selectorValue,
      "content",
      content,
    );
  }

  return html;
}

// Legal pages never load the workspace, so drop its preload hints. Their
// stylesheet lives in the lazy LegalPage chunk, so link it explicitly or the
// prerendered HTML would paint unstyled until the script loads.
const manifestPath = "dist/.vite/manifest.json";
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const legalCss = manifest["src/LegalPage.tsx"]?.css ?? [];
if (legalCss.length === 0) {
  throw new Error("The LegalPage chunk has no stylesheet in the Vite manifest.");
}
const legalStylesheets = legalCss
  .map((file) => `<link rel="stylesheet" crossorigin href="/${file}">`)
  .join("\n    ");
const template = replaceRequired(
  (await readFile("dist/index.html", "utf8")).replace(
    /\s*<link\b[^>]*\bdata-molip-app-preload\b[^>]*>/g,
    "",
  ),
  /<\/head>/,
  `  ${legalStylesheets}\n  </head>`,
  "the closing head tag",
);
const vite = await createServer({
  appType: "custom",
  logLevel: "silent",
  server: { middlewareMode: true },
});

try {
  const { default: LegalPage, getLegalPageMeta } = await vite.ssrLoadModule(
    "/src/LegalPage.tsx",
  );

  for (const kind of legalPageKinds) {
    const markup = renderToStaticMarkup(
      React.createElement(LegalPage, { kind, locale: "ko" }),
    );
    const html = createLegalDocument(
      template,
      kind,
      markup,
      getLegalPageMeta(kind, "ko"),
    );
    const outputDirectory = `dist/${kind}`;
    await mkdir(outputDirectory, { recursive: true });
    await writeFile(`${outputDirectory}/index.html`, html, "utf8");
  }
} finally {
  await vite.close();
}
// The manifest is a build-time input only; do not publish it.
await rm("dist/.vite", { recursive: true, force: true });
