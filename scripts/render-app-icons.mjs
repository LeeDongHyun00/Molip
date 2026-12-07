// Renders the install icons from public/favicon.svg with the Chromium that the
// @playwright/test dev dependency already provides. Run it by hand when the
// favicon changes and commit the PNGs; the build does not run it.
//
//   PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chromium \
//     node scripts/render-app-icons.mjs
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

const BRAND_YELLOW = "#FEE500";
const outputDirectory = new URL("../public/icons/", import.meta.url);
const favicon = await readFile(
  new URL("../public/favicon.svg", import.meta.url),
  "utf8",
);

const icons = [
  // Shown as they are, so the favicon keeps its transparent rounded corners.
  { file: "icon-192.png", size: 192, fill: false, faviconScale: 1 },
  { file: "icon-512.png", size: 512, fill: false, faviconScale: 1 },
  // Launchers crop maskable icons to their own shape. The colour fills the
  // square and the mark must stay inside the central 60 %.
  {
    file: "icon-maskable-512.png",
    size: 512,
    fill: true,
    faviconScale: 0.8,
    markArea: 0.6,
  },
  // iOS rounds the corners itself and would show transparency as black.
  { file: "apple-touch-icon.png", size: 180, fill: true, faviconScale: 1 },
];

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
});

try {
  await mkdir(outputDirectory, { recursive: true });
  for (const icon of icons) {
    const page = await browser.newPage({
      viewport: { width: icon.size, height: icon.size },
      deviceScaleFactor: 1,
    });
    const faviconSize = Math.round(icon.size * icon.faviconScale);
    await page.setContent(`<!doctype html>
<style>
  html, body { width: 100%; height: 100%; margin: 0; }
  body {
    display: grid;
    place-items: center;
    background: ${icon.fill ? BRAND_YELLOW : "transparent"};
  }
  svg { display: block; width: ${faviconSize}px; height: ${faviconSize}px; }
</style>
${favicon}`);

    if (icon.markArea) {
      // Stop rather than commit an icon whose mark a launcher would crop.
      const mark = await page.evaluate(() => {
        const boxes = [...document.querySelectorAll("svg path")]
          .map((path) => path.getBoundingClientRect());
        return {
          left: Math.min(...boxes.map((box) => box.left)),
          top: Math.min(...boxes.map((box) => box.top)),
          right: Math.max(...boxes.map((box) => box.right)),
          bottom: Math.max(...boxes.map((box) => box.bottom)),
        };
      });
      const margin = (icon.size * (1 - icon.markArea)) / 2;
      if (
        mark.left < margin
        || mark.top < margin
        || mark.right > icon.size - margin
        || mark.bottom > icon.size - margin
      ) {
        throw new Error(`${icon.file}: the mark leaves the central area.`);
      }
    }

    await page.screenshot({
      path: fileURLToPath(new URL(icon.file, outputDirectory)),
      omitBackground: !icon.fill,
    });
    await page.close();
    console.log(`public/icons/${icon.file} ${icon.size}x${icon.size}`);
  }
} finally {
  await browser.close();
}
