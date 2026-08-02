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

test("roadmap examples select the clearest visible story without edge flicker", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { introStoryIndexFromRatios } = await vite.ssrLoadModule(
      "/src/components/IntroRoadmapExamples.tsx",
    );

    assert.equal(introStoryIndexFromRatios(0, [0.1, 0.7, 0, 0, 0, 0]), 1);
    assert.equal(introStoryIndexFromRatios(0, [0.44, 0.5, 0, 0, 0, 0]), 0);
    assert.equal(introStoryIndexFromRatios(2, [0, 0.54, 0.2, 0, 0, 0]), 1);
    assert.equal(introStoryIndexFromRatios(4, [0, 0, 0, 0, 0, 0]), 4);

    let active = 0;
    for (const ratios of [
      [0.46, 0.51],
      [0.43, 0.5],
      [0.48, 0.52],
      [0.45, 0.49],
    ]) {
      active = introStoryIndexFromRatios(active, ratios);
      assert.equal(active, 0, "near-equal intersections must not oscillate");
    }
    active = introStoryIndexFromRatios(active, [0.26, 0.56]);
    assert.equal(active, 1, "a clearly dominant story should become active");
    for (const ratios of [[0.52, 0.55], [0.49, 0.53], [0.5, 0.54]]) {
      active = introStoryIndexFromRatios(active, ratios);
      assert.equal(active, 1, "the new story must remain stable at its edge");
    }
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
    assert.match(copy, /GPT/);
    assert.match(copy, /(?:미리보기|준비 중|연결 예정)/);
    assert.match(copy, /(?:계획 초안|로드맵 제안)/);
    assert.match(
      copy,
      /(?:검토|확인)[^.!?。！？]{0,24}(?:적용|반영)|직접 수정 가능/,
    );
    assert.match(markup, /intro-moving-path/);
    assert.match(markup, /intro-exam-board/);
    assert.match(markup, /큰 가구 치수 확인/);
    assert.match(markup, /취약 영역 진단 20문제/);
    assert.ok(
      (markup.match(/role="progressbar"/g)?.length ?? 0) >= 2,
      "both examples expose task-based completion",
    );
    assert.doesNotMatch(copy, /자동(?:으로)? 적용|합격 보장|완벽 보장/);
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
    .find(({ css: mediaCss }) => {
      if (!mediaCss.includes(".intro-examples-scroll")) return false;
      return /display:\s*none/.test(
        cssBlock(mediaCss, ".intro-examples-scroll"),
      );
    });
  assert.ok(compactLayout, "compact layouts must replace the sticky story");
  const mobileCss = compactLayout.css;
  const mobileScroll = cssBlock(mobileCss, ".intro-examples-scroll");
  if (/display:\s*none/.test(mobileScroll)) {
    const mobileCases = cssBlock(mobileCss, ".intro-example-mobile-cases");
    assert.match(mobileCases, /display:\s*(?:block|flex|grid)/);
  } else {
    const mobileRail = cssBlock(mobileCss, ".intro-example-stage-rail");
    const mobileSteps = cssBlock(mobileCss, ".intro-example-steps");
    const mobileStep = cssBlock(mobileCss, ".intro-example-step");
    assert.match(mobileRail, /position:\s*(?:relative|static)/);
    assert.match(mobileRail, /top:\s*auto/);
    assert.doesNotMatch(mobileSteps, /margin\s*:\s*-/);
    assert.match(mobileStep, /min-height:\s*auto/);
  }

  assert.doesNotMatch(
    exampleCss,
    /\.intro-example-step(?:\.is-active)? button::after/,
  );
  const stepCardCss = [
    cssBlock(exampleCss, ".intro-example-step button"),
    cssBlock(exampleCss, ".intro-example-step.is-active button"),
  ].join("\n");
  assert.match(stepCardCss, /box-shadow\s*:/);

  assert.match(source, /new window\.IntersectionObserver/);
  assert.match(
    source,
    new RegExp(
      `matchMedia\\("\\(min-width: ${compactLayout.breakpoint + 1}px\\)"\\)`
        + "[\\s\\S]*?const connectObserver"
        + "[\\s\\S]*?if \\(!desktopMedia\\.matches\\) \\{"
        + "[\\s\\S]*?setActiveBeat\\(0\\)"
        + "[\\s\\S]*?return;"
        + "[\\s\\S]*?desktopMedia\\.addEventListener\\(\"change\", connectObserver\\)"
        + "[\\s\\S]*?desktopMedia\\.removeEventListener\\(\"change\", connectObserver\\)",
    ),
  );
  assert.match(source, /className="intro-example-mobile-cases"/);
  assert.match(source, /observer\?\.disconnect\(\)/);
  assert.doesNotMatch(source, /wheel|preventDefault\(\)/);
  assert.match(introSource, /heroVisible/);
  assert.match(introSource, /requestAnimationFrame/);
});
