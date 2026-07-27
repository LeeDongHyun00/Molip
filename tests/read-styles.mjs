import { readFile } from "node:fs/promises";

const stylesUrl = new URL("../src/styles.css", import.meta.url);

export async function readStyles() {
  const manifest = await readFile(stylesUrl, "utf8");
  const partialUrls = [...manifest.matchAll(/@import\s+["']([^"']+)["']\s*;/g)]
    .map((match) => new URL(match[1], stylesUrl));
  const partials = await Promise.all(
    partialUrls.map((partialUrl) => readFile(partialUrl, "utf8")),
  );

  return [manifest, ...partials].join("\n");
}
