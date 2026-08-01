import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { readStyles } from "./read-styles.mjs";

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

    assert.match(markup, /id="roadmap-examples"/);
    assert.match(markup, /1주일 뒤에 이사를 가는데/);
    assert.match(markup, /3주 뒤 XX 자격증 시험이 있어/);
    assert.match(markup, /intro-moving-path/);
    assert.match(markup, /intro-exam-board/);
    assert.match(markup, /큰 가구 치수 확인/);
    assert.match(markup, /취약 영역 진단 20문제/);
    assert.equal(markup.match(/data-story-index=/g)?.length, 6);
    assert.equal(markup.match(/role="progressbar"/g)?.length, 2);
    assert.equal(markup.match(/class="intro-exam-board"/g)?.length, 1);
  } finally {
    await vite.close();
  }
});

test("scroll storytelling is native, responsive, and motion-safe", async () => {
  const [css, source, introSource] = await Promise.all([
    readStyles(),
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
  assert.match(css, /@media \(max-width: 820px\)[\s\S]*?"stage"[\s\S]*?"steps"/);
  assert.match(css, /@media \(max-width: 560px\)[\s\S]*?\.intro-example-stage/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?position:\s*relative/);
  assert.match(source, /new window\.IntersectionObserver/);
  assert.match(source, /observer\.disconnect\(\)/);
  assert.doesNotMatch(source, /wheel|preventDefault\(\)/);
  assert.match(introSource, /heroVisible/);
  assert.match(introSource, /requestAnimationFrame/);
});
