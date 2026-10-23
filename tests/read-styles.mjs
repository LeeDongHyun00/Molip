import { readFile } from "node:fs/promises";

const stylesUrl = new URL("../src/styles.css", import.meta.url);
// Route stylesheets ship with lazily loaded screens instead of the shell.
const routeModuleUrls = [
  new URL("../src/components/IntroSurface.tsx", import.meta.url),
  new URL("../src/LegalPage.tsx", import.meta.url),
];

async function routeStylesheetUrls() {
  const urls = [];
  for (const moduleUrl of routeModuleUrls) {
    const source = await readFile(moduleUrl, "utf8");
    for (const match of source.matchAll(/^import\s+["']([^"']+\.css)["'];/gm)) {
      urls.push(new URL(match[1], moduleUrl));
    }
  }
  return urls;
}

export async function readStyles() {
  const manifest = await readFile(stylesUrl, "utf8");
  const partialUrls = [...manifest.matchAll(/@import\s+["']([^"']+)["']\s*;/g)]
    .map((match) => new URL(match[1], stylesUrl));
  const partials = await Promise.all(
    [...partialUrls, ...await routeStylesheetUrls()]
      .map((partialUrl) => readFile(partialUrl, "utf8")),
  );

  return [manifest, ...partials].join("\n");
}
