import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { readStyles } from "./read-styles.mjs";

// Criteria 5 to 7 of #37 (phase 2): the getting-started guide's visibility
// rule and where it renders. The browser spec covers the screens; the timer
// branch is checked here because the browser suite cannot hold a timer
// without the account also holding the timer's task.

const YESTERDAY = "2026-12-06";
const TODAY = "2026-12-07";
const TOMORROW = "2026-12-08";

let vite;
let firstRunGuideVisible;
let dayPlansLoaded;
let TaskList;
let FirstRunGuide;

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  ({ firstRunGuideVisible, dayPlansLoaded } = await vite.ssrLoadModule(
    "/src/firstRun.ts",
  ));
  ({ TaskList, FirstRunGuide } = await vite.ssrLoadModule(
    "/src/components/TaskSurfaces.tsx",
  ));
});

test.after(async () => {
  await vite?.close();
});

/** An account with nothing in it, on today's view with all three days read. */
function emptyToday(overrides = {}) {
  return {
    view: "today",
    dayOffset: 0,
    dates: [YESTERDAY, TODAY, TOMORROW],
    dayPlans: { [YESTERDAY]: [], [TODAY]: [], [TOMORROW]: [] },
    knownTasks: {},
    projectCount: 0,
    hasTimer: false,
    ...overrides,
  };
}

test("the guide shows only while every condition of an empty account holds", () => {
  assert.equal(firstRunGuideVisible(emptyToday()), true);

  const broken = {
    "another view": { view: "calendar" },
    "yesterday's plan": { dayOffset: -1 },
    "tomorrow's plan": { dayOffset: 1 },
    "a day still loading": {
      dayPlans: { [YESTERDAY]: [], [TODAY]: [] },
    },
    "a task known from any view": {
      knownTasks: { "00000000-0000-4000-8000-000000000001": { id: "x" } },
    },
    "a project": { projectCount: 1 },
    "a timer": { hasTimer: true },
  };
  for (const [name, overrides] of Object.entries(broken)) {
    assert.equal(
      firstRunGuideVisible(emptyToday(overrides)),
      false,
      `hidden with ${name}`,
    );
  }
});

test("a day counts as loaded once its list is held, even when it is empty", () => {
  assert.equal(dayPlansLoaded({ [TODAY]: [] }, [TODAY]), true);
  assert.equal(dayPlansLoaded({}, [TODAY]), false);
  // Inherited keys are not loaded days.
  assert.equal(dayPlansLoaded(Object.create({ [TODAY]: [] }), [TODAY]), false);
});

function renderList(extra = {}) {
  return renderToStaticMarkup(React.createElement(TaskList, {
    tasks: [],
    projects: [],
    timezone: "Asia/Seoul",
    compact: false,
    currentTimer: null,
    selectedTaskIds: new Set(),
    busy: false,
    pendingTaskIds: new Set(),
    onSelect() {},
    onEdit() {},
    async onDelete() {},
    async onDeleteSelected() {},
    async onComplete() {},
    async onStart() {},
    ...extra,
  }));
}

test("an empty list renders the guide in place of the no-tasks message", () => {
  const guide = React.createElement(FirstRunGuide, {
    onAddTask() {},
    onOpenActivity() {},
  });
  const markup = renderList({ emptyContent: guide });

  assert.doesNotMatch(markup, /할 일이 없습니다/);
  assert.match(markup, /aria-labelledby="first-run-guide-title"/);
  assert.match(markup, /<h3 id="first-run-guide-title">이렇게 시작해 보세요<\/h3>/);
  // Three steps in order, with the two actions as buttons and no close.
  const steps = [...markup.matchAll(/<li>(.*?)<\/li>/g)].map((match) => match[1]);
  assert.equal(steps.length, 3);
  assert.match(steps[0], /<strong>할 일 적기<\/strong>/);
  assert.match(steps[0], /<button type="button" class="first-run-guide-add">할 일 추가<\/button>/);
  assert.match(steps[1], /<strong>집중 시작<\/strong>/);
  assert.doesNotMatch(steps[1], /<button/);
  assert.match(steps[2], /<button type="button" class="first-run-guide-link">기록 보기<\/button>/);
  assert.equal([...markup.matchAll(/<button/g)].length, 2);
  assert.doesNotMatch(markup, /닫기/);

  // Without it, every other empty list keeps the existing message.
  assert.match(renderList(), /<h3>할 일이 없습니다<\/h3>/);
  assert.doesNotMatch(renderList(), /first-run-guide/);
});

test("the idle timer dock is set aside while the guide is shown", async () => {
  // The dock floats over the bottom of a wide screen, where the steps can
  // sit. The guide never shows with a timer, so only the idle dock goes.
  const css = await readStyles();
  assert.match(
    css,
    /\.molip-app:has\(\.first-run-guide\) \.timer-dock \{\s*display: none;\s*\}/,
  );
  const markup = renderToStaticMarkup(React.createElement(FirstRunGuide, {
    onAddTask() {},
    onOpenActivity() {},
  }));
  assert.match(markup, /^<section class="first-run-guide"/);
});
