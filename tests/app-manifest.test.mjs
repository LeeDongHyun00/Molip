import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const publicDirectory = new URL("../public/", import.meta.url);
const APPLE_TOUCH_ICON = {
  src: "/icons/apple-touch-icon.png",
  sizes: "180x180",
  type: "image/png",
};

async function readManifest() {
  return JSON.parse(
    await readFile(new URL("manifest.webmanifest", publicDirectory), "utf8"),
  );
}

/** Width, height and colour type from the PNG signature and IHDR chunk. */
function pngHeader(buffer, name) {
  assert.deepEqual(
    [...buffer.subarray(0, 8)],
    [137, 80, 78, 71, 13, 10, 26, 10],
    `${name} is not a PNG`,
  );
  assert.equal(buffer.toString("ascii", 12, 16), "IHDR", name);
  return {
    sizes: `${buffer.readUInt32BE(16)}x${buffer.readUInt32BE(20)}`,
    hasAlpha: buffer[25] === 4 || buffer[25] === 6,
  };
}

test("the web app manifest describes the installed app", async () => {
  assert.deepEqual(await readManifest(), {
    id: "/",
    name: "몰입 Molip",
    short_name: "몰입",
    description:
      "생각을 실제로 만드는 웹 앱. 할 일과 로드맵을 계획하고, 집중 시간을 기록하며, 오늘의 실행을 끝까지 이어가세요.",
    lang: "ko",
    dir: "ltr",
    start_url: "/today",
    scope: "/",
    display: "standalone",
    background_color: "#f3f2ed",
    theme_color: "#f3f2ed",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  });
});

test("the launch colours follow the app's background", async () => {
  const [manifest, foundations, html] = await Promise.all([
    readManifest(),
    readFile(new URL("../src/styles/foundations.css", import.meta.url), "utf8"),
    readFile(new URL("../index.html", import.meta.url), "utf8"),
  ]);
  const background = foundations.match(/--background:\s*(#[0-9a-f]{6});/i)?.[1];
  // The browser paints the document's own theme colour around the page, so a
  // meta tag that drifts from the manifest shows a seam next to the app.
  const meta = html.match(
    /<meta name="theme-color" content="(#[0-9a-f]{6})" \/>/i,
  )?.[1];

  assert.ok(background, "the app background token moved");
  assert.equal(manifest.background_color, background.toLowerCase());
  assert.equal(manifest.theme_color, background.toLowerCase());
  assert.equal(meta?.toLowerCase(), manifest.theme_color);
});

test("every install icon is a PNG of its declared size", async () => {
  const manifest = await readManifest();
  const icons = [...manifest.icons, APPLE_TOUCH_ICON];

  for (const icon of icons) {
    const png = await readFile(new URL(`.${icon.src}`, publicDirectory));
    const header = pngHeader(png, icon.src);
    assert.equal(header.sizes, icon.sizes, icon.src);
    assert.equal(icon.type, "image/png", icon.src);
    // Launchers mask maskable icons and iOS turns transparency black, so
    // only the plain icons may keep the favicon's transparent corners.
    const filled = icon.purpose === "maskable" || icon === APPLE_TOUCH_ICON;
    assert.equal(header.hasAlpha, !filled, `${icon.src} transparency`);
  }

  const shipped = (await readdir(new URL("icons/", publicDirectory))).sort();
  assert.deepEqual(
    shipped,
    icons.map((icon) => path.posix.basename(icon.src)).sort(),
  );
});

test("index.html links the manifest and the Apple touch icon", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest" \/>/);
  assert.match(
    html,
    /<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png" \/>/,
  );
});

test("the deployed CSP lets the page read its manifest and icons", async () => {
  const vercel = JSON.parse(
    await readFile(new URL("../vercel.json", import.meta.url), "utf8"),
  );
  const policies = vercel.headers
    .flatMap((rule) => rule.headers)
    .filter((header) => header.key === "Content-Security-Policy")
    .map((header) => header.value);
  assert.equal(policies.length, 1);
  const directives = new Map(
    policies[0].split(";")
      .map((directive) => directive.trim().split(/\s+/))
      .map(([name, ...sources]) => [name, sources]),
  );

  assert.ok(directives.get("manifest-src")?.includes("'self'"));
  assert.ok(directives.get("img-src")?.includes("'self'"));
});

test("only the reminder opt-in registers a service worker or asks for permission", async () => {
  const sourceDirectory = new URL("../src/", import.meta.url);
  const files = (await readdir(sourceDirectory, { recursive: true }))
    .filter((name) => /\.(?:js|ts|tsx)$/.test(name));

  const registering = [];
  const prompting = [];
  const enabling = [];
  for (const name of files) {
    const source = await readFile(new URL(name, sourceDirectory), "utf8");
    if (/serviceWorker\s*\.\s*register\b/.test(source)) registering.push(name);
    if (/\.requestPermission\s*\(/.test(source)) prompting.push(name);
    if (/\benablePush\s*\(/.test(source)) enabling.push(name);
  }
  // Settings' "알림 켜기" click is the only way in; nothing runs on load.
  assert.deepEqual(registering, ["push.ts"]);
  assert.deepEqual(prompting, ["push.ts"]);
  assert.deepEqual(enabling.sort(), ["components/PushSettings.tsx", "push.ts"]);

  const push = await readFile(new URL("push.ts", sourceDirectory), "utf8");
  const enable = push.slice(
    push.indexOf("export async function enablePush"),
    push.indexOf("export async function disablePush"),
  );
  assert.equal(push.match(/serviceWorker\s*\.\s*register\b/g)?.length, 1);
  assert.match(
    enable,
    /\.requestPermission\(\)[\s\S]*serviceWorker\.register\(SERVICE_WORKER_PATH/,
  );
  const settings = await readFile(
    new URL("components/PushSettings.tsx", sourceDirectory),
    "utf8",
  );
  assert.match(settings, /function enable\(\) \{[\s\S]*?enablePush\(/);
  assert.match(settings, /onClick=\{enable\}/);
});
