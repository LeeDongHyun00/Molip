import assert from "node:assert/strict";
import { access, readFile, stat } from "node:fs/promises";
import test from "node:test";

const projectRoot = new URL("../", import.meta.url);

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the complete Molip dashboard", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html lang="ko">/i);
  assert.match(html, /<title>몰입 — 할 일부터 차단까지, 한 번에<\/title>/i);
  assert.match(html, /좋은 오후예요, 동현님/);
  assert.match(html, /오늘은 3시간 30분이면 충분해요/);
  assert.match(html, /프로젝트 집중 작업/);
  assert.match(html, /FOCUS LIVE/);
  assert.match(html, /42:18/);
  assert.match(html, /방해 차단/);
  assert.match(html, /YouTube/);
  assert.match(html, /웹에서는 차단 목록을 미리 설정/);
  assert.match(html, /role="status"/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/i);
});

test("keeps the interactive product and social metadata wired", async () => {
  const [page, layout, css, packageJson, ogStat, ogBytes] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    stat(new URL("../public/og.png", import.meta.url)),
    readFile(new URL("../public/og.png", import.meta.url)),
  ]);

  assert.match(page, /^"use client";/);
  assert.match(page, /window\.localStorage/);
  assert.match(page, /window\.setInterval/);
  assert.match(page, /parseTaskInput/);
  assert.match(page, /aria-pressed/);
  assert.match(page, /prefers-reduced-motion/);
  assert.match(page, /role="dialog"/);
  assert.match(layout, /await headers\(\)/);
  assert.match(layout, /new URL\("\/og\.png", metadataBase\)/);
  assert.match(layout, /summary_large_image/);
  assert.match(css, /@media \(max-width: 680px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);

  assert.ok(ogStat.size > 100_000, "social preview should be a real image asset");
  assert.deepEqual([...ogBytes.subarray(1, 4)], [0x50, 0x4e, 0x47]);

  await assert.rejects(access(new URL("../app/_sites-preview", import.meta.url)));
  await assert.rejects(access(new URL("public/_sites-preview", projectRoot)));
});
