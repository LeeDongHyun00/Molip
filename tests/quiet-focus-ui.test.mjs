import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { readStyles } from "./read-styles.mjs";

async function readApplicationUi() {
  const sources = await Promise.all([
    "../src/App.tsx",
    "../src/components/AppChrome.tsx",
    "../src/components/TaskSurfaces.tsx",
  ].map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  return sources.join("\n");
}

test("Quiet Focus UI keeps the Figma shell, local assets, and product views", async () => {
  const [app, authSurfaces, timerSurfaces, css, assetNames] = await Promise.all([
    readApplicationUi(),
    readFile(
      new URL("../src/components/AuthSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../src/components/TimerSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readStyles(),
    readdir(new URL("../public/assets/figma/", import.meta.url)),
  ]);

  assert.match(app, /className="app-sidebar"/);
  assert.match(app, /quick-panel/);
  assert.match(timerSurfaces, /timer-dock/);
  assert.match(timerSurfaces, /className="focus-screen"/);
  assert.match(authSurfaces, /Google로 계속하기/);
  assert.doesNotMatch(timerSurfaces, /웹 펫|Document Picture-in-Picture/);
  assert.match(app, /본문으로 건너뛰기/);
  assert.doesNotMatch(
    `${app}\n${authSurfaces}\n${timerSurfaces}`,
    /https:\/\/www\.figma\.com\/api\/mcp\/asset/,
  );

  for (const name of [
    "brand-mark.svg",
    "nav-today.svg",
    "nav-search.svg",
    "nav-calendar.svg",
    "nav-focus.svg",
    "nav-settings.svg",
    "icon-add-white.svg",
    "icon-focus-blue.svg",
    "icon-play-white.svg",
    "focus-halo.svg",
  ]) {
    assert.ok(assetNames.includes(name), `missing local Figma asset: ${name}`);
  }

  assert.match(css, /--accent:\s*#fee500/i);
  assert.match(css, /--focus:\s*#2f6bff/i);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.doesNotMatch(css, /tailwind/i);
  assert.doesNotMatch(css, /fonts\.(?:googleapis|gstatic)\.com/i);
});

test("task composer heading and title field use distinct IDs", async () => {
  const app = await readApplicationUi();

  assert.match(app, /aria-labelledby="new-task-heading"/);
  assert.match(app, /id="new-task-heading"/);
  assert.match(app, /idPrefix="new-task"/);
});

test("editorial layout declares alignment and overflow safeguards", async () => {
  const css = await readStyles();

  assert.match(css, /--sidebar-width:\s*248px/);
  assert.doesNotMatch(css, /\*::\-webkit-scrollbar\s*\{[\s\S]*?display:\s*none/);
  assert.match(css, /@media \(forced-colors: active\)/);
  assert.match(css, /overflow-x:\s*clip/);
  assert.match(css, /\.page-header\s*\{[\s\S]*?margin-inline:\s*auto/);
  assert.match(css, /\.workspace-main\s*\{[\s\S]*?margin-inline:\s*auto/);
  assert.match(css, /--detail-column-width:\s*388px/);
  assert.match(css, /--task-workspace-gap:\s*clamp\(/);
  assert.match(
    css,
    /left:\s*calc\([\s\S]*?50%\s*\+\s*var\(--sidebar-width\)\s*\/\s*2[\s\S]*?-\s*var\(--detail-column-width\)\s*\/\s*2[\s\S]*?-\s*var\(--task-workspace-gap\)\s*\/\s*2[\s\S]*?\)/,
  );
  assert.match(css, /@media \(max-width: 960px\)/);
  assert.match(css, /@media \(hover: none\), \(pointer: coarse\)/);
});

test("day navigation, fixed quick actions, priority badges, and activity calendar are wired", async () => {
  const [app, reportSurfaces, css] = await Promise.all([
    readApplicationUi(),
    readFile(
      new URL("../src/components/ReportSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readStyles(),
  ]);

  assert.match(app, /function DayPlanner/);
  assert.match(app, /function DaySwitchButton/);
  assert.match(app, /className="day-switcher"/);
  assert.match(app, /aria-label="날짜 계획 이동"/);
  assert.match(app, /onPointerMove=/);
  assert.match(app, /relativeDayName\(dayOffset\)/);
  assert.doesNotMatch(app, /className=\{`day-peek/);
  assert.match(app, /className="quick-edit-scroll"/);
  assert.match(app, /className="quick-edit-actions"/);
  assert.match(app, /task-priority priority-/);
  assert.match(reportSurfaces, /function TaskActivityCalendar/);
  assert.match(
    app,
    /api\.taskActivity\(\s*period,\s*canonicalAnchor,\s*\{\s*signal:/,
  );
  assert.match(app, /reportPrefetchPlan\(period, anchor, 1\)/);
  assert.match(app, /activityCache\.current\.get\(visibleReportKey\)/);
  assert.match(
    reportSurfaces,
    /reportNavigationLabel\(period, anchor, today\)/,
  );
  assert.match(reportSurfaces, /<ActivitySkeleton period=\{period\}/);
  assert.match(app, /calendar: \{ title: "기록" \}/);
  assert.doesNotMatch(app, /calendar: \{ title: "업무 기록" \}/);
  assert.match(reportSurfaces, /className="focus-report-summary"/);
  assert.match(reportSurfaces, /할 일별 누적/);
  assert.doesNotMatch(reportSurfaces, /집중의 양보다 흐름을 봅니다/);

  assert.match(css, /\.day-planner\s*\{/);
  assert.match(css, /\.day-switcher\s*\{/);
  assert.match(css, /\.day-switch-button\s*\{/);
  assert.match(css, /\.list-progress-track\s*\{/);
  assert.match(css, /\.quiet-task-row \+ \.quiet-task-row\s*\{/);
  assert.match(
    css,
    /\.quiet-task-row\.is-selected\s*\{[\s\S]*?transform:\s*translateY\(-3px\)/,
  );
  assert.match(
    css,
    /\.quiet-task-row\s*\{[\s\S]*?transform 190ms var\(--ease-out\)/,
  );
  assert.match(
    css,
    /\.active-task-indicator\s*\{[\s\S]*?background:\s*var\(--accent\)/,
  );
  assert.match(
    css,
    /\.quiet-task-row\.is-timed::after\s*\{[\s\S]*?background:\s*#d4bf00/,
  );
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.quiet-task-row\.is-selected\s*\{[\s\S]*?transform:\s*none/,
  );
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.active-task-indicator i\s*\{[\s\S]*?animation:\s*none/,
  );
  assert.match(css, /\.task-focus-icon\s*\{/);
  assert.doesNotMatch(css, /\.day-peek/);
  assert.match(css, /touch-action:\s*pan-y/);
  assert.match(css, /@media \(max-width: 1320px\)/);
  assert.match(css, /@media \(max-width: 480px\)/);
  assert.match(css, /\.task-workspace\s*\{\s*row-gap:\s*24px/);
  assert.match(css, /\.quick-edit-scroll\s*\{[\s\S]*?overflow:\s*auto/);
  assert.match(css, /\.quick-edit-actions\s*\{/);
  assert.match(css, /\.task-priority\.priority-4/);
  assert.match(css, /\.month-calendar\s*\{/);
  assert.match(css, /\.activity-skeleton\s*\{[\s\S]*?position:\s*static/);
  assert.match(css, /\.activity-summary-icon\s*\{/);
  assert.match(css, /\.activity-summary > div::after\s*\{[\s\S]*?display:\s*none/);
});

test("timer mutations update optimistically and reconcile unknown outcomes", async () => {
  const app = await readApplicationUi();

  assert.match(app, /from "\.\/timerState"/);
  assert.match(app, /function isUnknownTimerMutationError/);
  assert.match(app, /setTimer\(optimisticSnapshot\)/);
  assert.match(app, /timerActionPending\.current = true/);
  assert.match(app, /const elapsedAtIntent = elapsedFromServerObservation/);
  assert.match(app, /api\.timerAction\(action, task\?\.id, idempotencyKey\)/);
  assert.match(app, /const response = await api\.timer\(\)/);
  assert.match(app, /setTimer\(previousTimer\)/);
  assert.match(app, /refreshTrackedTask\(previousTimer\.task_id\)/);
});

test("task conflicts and atomic completion reconcile targeted server state", async () => {
  const [app, draftSync] = await Promise.all([
    readApplicationUi(),
    readFile(new URL("../src/useTaskDraftSync.ts", import.meta.url), "utf8"),
  ]);

  assert.match(app, /loadLatestTaskOnConflict: refreshTrackedTask/);
  const refreshLatest = draftSync.indexOf(
    "await loadLatestTaskOnConflictRef.current(taskId)",
  );
  const classifyRebasedConflict = draftSync.indexOf(
    'if (rebased?.status !== "conflict")',
  );
  assert.ok(refreshLatest >= 0);
  assert.ok(
    classifyRebasedConflict > refreshLatest,
    "latest server state must load before a field conflict is classified",
  );
  assert.match(
    app,
    /startTaskAfterDraftSave[\s\S]*?flushTaskFully\(task\.id\)[\s\S]*?startTimer\(saved\)/,
  );
  assert.match(
    app,
    /startBlocked=\{busy \|\| selectedDraftStartBlocked\}[\s\S]*?onStart=\{startTaskAfterDraftSave\}/,
  );
  assert.match(
    app,
    /draftSync\.removeDraft\(task\.id\)[\s\S]*?const deleted = await onDelete\(task\)[\s\S]*?if \(!deleted\)[\s\S]*?draftSync\.updateDraft\(task\.id, editing\)/,
  );

  assert.match(app, /const completesActiveTimer = completed && timer\?\.task_id === task\.id/);
  assert.match(app, /replaceTaskEverywhere\(optimisticTask\)/);
  assert.match(
    app,
    /api\.complete\(task\.id, completed, completionOptions\)[\s\S]*?api\.complete\(task\.id, completed, completionOptions\)/,
  );
  assert.match(
    app,
    /const canonical = await api\.task\(task\.id\)[\s\S]*?stateMatches/,
  );
  assert.match(app, /if \(!updated\) \{[\s\S]*?replaceTaskEverywhere\(task\)/);
  assert.match(
    app,
    /if \(completesActiveTimer && updated\.completed_at\)[\s\S]*?setTimer\(null\)/,
  );
  assert.match(app, /checked=\{Boolean\(task\.completed_at\)\}\s*disabled=\{taskBusy\}/);
  assert.doesNotMatch(app, /집중을 종료한 뒤 할 일을 완료해 주세요/);

  assert.match(
    app,
    /if \(updated\.next_occurrence_id\)[\s\S]*?api\.task\(updated\.next_occurrence_id\)[\s\S]*?insertTaskEverywhere\(nextOccurrence\)/,
  );
  assert.equal(
    app.match(/api\.task\(updated\.next_occurrence_id\)/g)?.length,
    1,
  );
});

test("small muted metadata keeps AA text contrast on the warm background", async () => {
  const css = await readStyles();
  const muted = css.match(/--muted-soft:\s*(#[0-9a-f]{6})/i)?.[1];
  const background = css.match(/--background:\s*(#[0-9a-f]{6})/i)?.[1];
  assert.ok(muted && background);

  const luminance = (hex) => {
    const channels = hex
      .slice(1)
      .match(/../g)
      .map((channel) => Number.parseInt(channel, 16) / 255)
      .map((channel) =>
        channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4
      );
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const foregroundLuminance = luminance(muted);
  const backgroundLuminance = luminance(background);
  const ratio =
    (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
    (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);

  assert.ok(ratio >= 4.5, `contrast ratio ${ratio.toFixed(2)} is below 4.5`);
});

test("quick edit sends mutable task fields only across Today and Inbox", async () => {
  const [app, timerSurfaces] = await Promise.all([
    readApplicationUi(),
    readFile(
      new URL("../src/components/TimerSurfaces.tsx", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(app, /function taskToInput\(task: Task\): TaskInput/);
  for (const field of [
    "project_id",
    "title",
    "notes",
    "estimate_minutes",
    "priority",
    "due_at",
    "scheduled_date",
    "start_time",
    "end_time",
    "schedule_input_mode",
    "duration_minutes",
    "reminder_enabled",
    "reminder_offset_minutes",
    "repeat_frequency",
    "repeat_interval",
    "repeat_end_type",
    "repeat_end_date",
    "repeat_end_count",
  ]) {
    assert.match(app, new RegExp(`${field}: task\\.${field}`));
  }
  assert.doesNotMatch(
    app,
    /scheduled_date: task\.scheduled_date \?\? todayInTimeZone/,
  );
  assert.doesNotMatch(app, /start_time: task\.start_time \?\? ["']09:00["']/);
  assert.doesNotMatch(app, /task \? \{ \.\.\.task \} : null/);
  assert.doesNotMatch(timerSurfaces, /openPet|PetPanel|petOpen/);
  assert.equal(app.match(/<QuickEditPanel/g)?.length, 2);
  assert.match(app, /className="find-results"/);
  assert.match(app, /className="task-workspace inbox-task-workspace"/);
  assert.match(app, /저장 후 집중 시작/);
  assert.match(app, /const updated = await saveEditing\(\)/);
  assert.match(app, /is-mobile-sheet/);
  assert.match(app, /role=\{compact \? "dialog" : undefined\}/);
  assert.doesNotMatch(app, /aria-modal=/);
  assert.match(app, /flushTaskFully/);
  assert.match(app, /restoreFocusRef/);
});

test("task planning, countdown ring, tab title, and important Top 4 are wired", async () => {
  const [app, timerSurfaces, scheduleFields, css] = await Promise.all([
    readApplicationUi(),
    readFile(
      new URL("../src/components/TimerSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/ScheduleFields.tsx", import.meta.url), "utf8"),
    readStyles(),
  ]);

  assert.doesNotMatch(app, /예상 시간 \(분\)|오늘\/예정 날짜|마감 시각/);
  assert.match(app, /<ScheduleDateControl/);
  assert.match(app, /<TimeRangeField/);
  assert.match(app, /plannedMinutesBetween/);
  assert.match(
    app,
    /await onCreate\(\{\s*\.\.\.scheduleValidation\.value,\s*title:/,
  );
  assert.match(scheduleFields, /role="spinbutton"/);
  assert.match(scheduleFields, /event\.key === "ArrowUp"/);
  assert.match(timerSurfaces, /className="focus-countdown"/);
  assert.match(timerSurfaces, /role="progressbar"/);
  assert.match(timerSurfaces, /className="focus-primary-actions"/);
  assert.doesNotMatch(timerSurfaces, /className="focus-status-card"/);
  assert.match(timerSurfaces, /timerDocumentTitle/);
  assert.match(app, /importantTasksTop4/);
  assert.match(app, /중요 업무 Top 4/);
  assert.match(app, /label: "찾기", icon: "nav-search\.svg"/);
  assert.match(css, /\.focus-countdown-value/);
  assert.match(css, /\.workspace-progress/);
  assert.match(css, /\.app-loading/);
});
