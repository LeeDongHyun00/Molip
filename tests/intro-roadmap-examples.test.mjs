import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { readStyles } from "./read-styles.mjs";

function cssBlock(source, marker) {
  const markerIndex = source.indexOf(marker);
  if (markerIndex < 0) throw new Error(`Missing CSS block: ${marker}`);
  const openingBrace = source.indexOf("{", markerIndex + marker.length);
  if (openingBrace < 0) throw new Error(`Missing opening brace: ${marker}`);
  let depth = 0;
  for (let index = openingBrace; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(openingBrace + 1, index);
  }
  throw new Error(`Missing closing brace: ${marker}`);
}

function visibleCopy(markup) {
  return markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

test("roadmap story progress stays continuous and monotonic between scene centers", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { introStoryProgressFromCenters } = await vite.ssrLoadModule(
      "/src/components/IntroRoadmapExamples.tsx",
    );
    const centers = [100, 300, 500, 700];
    assert.equal(introStoryProgressFromCenters(0, centers), 0);
    assert.equal(introStoryProgressFromCenters(100, centers), 0);
    assert.equal(introStoryProgressFromCenters(200, centers), 0.5);
    assert.equal(introStoryProgressFromCenters(300, centers), 1);
    assert.equal(introStoryProgressFromCenters(600, centers), 2.5);
    assert.equal(introStoryProgressFromCenters(800, centers), 3);

    const samples = [100, 180, 260, 340, 420, 500, 580, 660, 740]
      .map((position) => introStoryProgressFromCenters(position, centers));
    assert.deepEqual(samples, samples.toSorted((a, b) => a - b));
    assert.ok(samples.every((progress) => progress >= 0 && progress <= 3));
  } finally {
    await vite.close();
  }
});

test("roadmap examples render both realistic plans in the initial HTML", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { IntroRoadmapExamples } = await vite.ssrLoadModule(
      "/src/components/IntroRoadmapExamples.tsx",
    );
    const markup = renderToStaticMarkup(
      React.createElement(IntroRoadmapExamples, {
        onContinue: () => undefined,
      }),
    );
    const copy = visibleCopy(markup);

    assert.match(markup, /id="roadmap-examples"/);
    assert.match(copy, /1주일|일주일/);
    assert.match(copy, /3주 뒤 XX 자격증 시험/);
    assert.match(copy, /ChatGPT/);
    assert.match(copy, /(?:미리보기|준비 중|연결 예정)/);
    assert.match(copy, /Molip에서 열기/);
    assert.ok(
      markup.indexOf("intro-chatgpt-scene") < markup.indexOf("intro-product-scene"),
      "the ChatGPT conversation must appear before the in-app example",
    );
    assert.match(markup, /\/assets\/brand\/openai-mark\.svg/);
    assert.match(markup, /intro-moving-path/);
    assert.match(markup, /intro-exam-board/);
    assert.match(markup, /큰 가구 치수 확인/);
    assert.match(markup, /취약 영역 진단 20문제/);
    assert.ok(
      (markup.match(/role="progressbar"/g)?.length ?? 0) >= 2,
      "both examples expose task-based completion",
    );
    assert.doesNotMatch(copy, /자동(?:으로)? 적용|합격 보장|완벽 보장/);
    assert.doesNotMatch(
      copy,
      /GPT 연결 미리보기|GPT 계획 초안|GPT에 요청|이사 ·|시험 ·|\b0[1-6]\b/,
    );
  } finally {
    await vite.close();
  }
});

test("scroll storytelling is native, responsive, overlap-free, and motion-safe", async () => {
  const [css, exampleCss, source, introSource] = await Promise.all([
    readStyles(),
    readFile(
      new URL("../src/styles/intro-examples.css", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../src/components/IntroRoadmapExamples.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../src/components/IntroSurface.tsx", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(css, /\.intro-shell\s*\{[\s\S]*?overflow-x:\s*clip/);
  assert.match(css, /\.intro-example-stage-rail\s*\{[\s\S]*?position:\s*sticky/);
  assert.match(css, /@media \(max-width: 560px\)[\s\S]*?\.intro-example-stage/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?position:\s*relative/);

  const compactLayout = [...exampleCss.matchAll(/@media \(max-width: (\d+)px\)/g)]
    .map((match) => ({
      breakpoint: Number(match[1]),
      marker: match[0],
      css: cssBlock(exampleCss, match[0]),
    }))
    .find(({ breakpoint }) => breakpoint === 900);
  assert.ok(compactLayout, "compact layouts must define the mobile story");
  const mobileCss = compactLayout.css;
  const mobileScroll = cssBlock(mobileCss, ".intro-examples-scroll");
  assert.match(mobileScroll, /display:\s*block/);
  const mobileRail = cssBlock(mobileCss, ".intro-example-stage-rail");
  const mobileSteps = cssBlock(mobileCss, ".intro-example-steps");
  const mobileLayer = cssBlock(mobileCss, ".intro-example-stage-layer,");
  assert.match(mobileRail, /position:\s*relative/);
  assert.match(mobileRail, /top:\s*auto/);
  assert.match(mobileSteps, /display:\s*none/);
  assert.match(mobileLayer, /opacity:\s*0/);
  assert.match(mobileLayer, /transform:\s*translate3d/);
  assert.match(mobileLayer, /transition:[^;]*opacity[^;]*transform/);
  assert.match(mobileCss, /\.intro-example-stage-layer\.is-revealed\s*\{/);

  assert.doesNotMatch(
    exampleCss,
    /\.intro-example-step(?:\.is-active)? button::after/,
  );
  const stepCopyCss = [
    cssBlock(exampleCss, ".intro-example-step button"),
    cssBlock(exampleCss, ".intro-example-step.is-active button"),
  ].join("\n");
  assert.doesNotMatch(stepCopyCss, /box-shadow|background-color|border-color|filter\s*:/);
  assert.match(stepCopyCss, /transition:[^;]*opacity[^;]*transform/);

  assert.match(source, /new window\.IntersectionObserver/);
  assert.match(source, /matchMedia\("\(min-width: 901px\)"\)/);
  assert.match(source, /window\.addEventListener\("scroll", requestRender, \{ passive: true \}\)/);
  assert.match(source, /window\.requestAnimationFrame\(renderDesktopStory\)/);
  assert.match(source, /window\.cancelAnimationFrame\(frame\)/);
  assert.match(source, /new window\.ResizeObserver/);
  assert.match(source, /classList\.add\("is-revealed"\)/);
  assert.match(source, /locale-\$\{locale\}/);
  assert.match(source, /trackObserver\.disconnect\(\)/);
  assert.match(source, /revealObserver\.disconnect\(\)/);
  assert.doesNotMatch(source, /useState|setActiveBeat/);
  assert.doesNotMatch(source, /wheel|preventDefault\(\)/);
  assert.match(exampleCss, /\.intro-examples\.locale-ja/);
  assert.match(exampleCss, /\.intro-examples\.locale-zh-CN/);
  assert.match(exampleCss, /word-break:\s*normal/);
  assert.match(exampleCss, /line-break:\s*strict/);
  assert.match(exampleCss, /line-break:\s*auto/);
  assert.match(introSource, /heroVisible/);
  assert.match(introSource, /requestAnimationFrame/);
});
