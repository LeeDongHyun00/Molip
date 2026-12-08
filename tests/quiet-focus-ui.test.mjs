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

test("Molip UI keeps the product shell, local assets, and product views", async () => {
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

  assert.match(app, /className=\{`app-sidebar/);
  assert.match(app, /quick-panel/);
  assert.match(timerSurfaces, /timer-dock/);
  assert.match(timerSurfaces, /className="focus-screen"/);
  assert.match(authSurfaces, /Google로 계속하기/);
  assert.match(
    authSurfaces,
    /보안을 위해 이전 로그인 세션을 종료했습니다[\s\S]*한 번만 다시 로그인해/,
  );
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

test("authentication surface serializes Google-only operations", async () => {
  const source = await readFile(
    new URL("../src/components/AuthSurfaces.tsx", import.meta.url),
    "utf8",
  );
  const loginSource = source.slice(
    source.indexOf("interface AuthScreenProps"),
    source.indexOf("export function ConsentScreen"),
  );

  assert.match(loginSource, /const authOperationInFlight = useRef\(false\)/);
  assert.match(
    loginSource,
    /const beginAuthOperation[\s\S]*?if \(authOperationInFlight\.current\) return false[\s\S]*?authOperationInFlight\.current = true/,
  );
  assert.match(
    loginSource,
    /renderGoogleIdentityButton[\s\S]*?if \(googleConsentMissing\) return[\s\S]*?if \(!beginAuthOperation\(\)\) return[\s\S]*?setGoogleConsent\(false\)[\s\S]*?onGoogleCredential/,
  );
  assert.match(
    loginSource,
    /const googleConsentMissing = !googleConsent[\s\S]*?className="auth-consent auth-google-consent"[\s\S]*?checked=\{googleConsent\}/,
  );
  assert.match(
    loginSource,
    /const useGoogleIdentity =[\s\S]*?googleConsent[\s\S]*?hasGoogleIdentityClient\(\)[\s\S]*?useEffect\([\s\S]*?renderGoogleIdentityButton/,
    "Google Identity must not load before the user opts into the Google continuation",
  );
  assert.match(
    loginSource,
    /aria-disabled=\{[^}]*googleBusy[^}]*googleConsentMissing[^}]*\}/,
  );
  assert.match(
    loginSource,
    /className="google-button"[\s\S]*?if \(googleConsentMissing\) return[\s\S]*?if \(!beginAuthOperation\(\)\) return[\s\S]*?onGoogle\(\)/,
    "the redirect fallback must share the same consent and in-flight guards",
  );
  assert.doesNotMatch(loginSource, /onAuthenticate|registrationConsent/);
  assert.doesNotMatch(loginSource, /type="email"|type="password"/);
  assert.doesNotMatch(loginSource, /auth-divider|auth-tabs|auth-submit/);
});

test("task composer heading and title field use distinct IDs", async () => {
  const app = await readApplicationUi();

  assert.match(app, /aria-labelledby="new-task-heading"/);
  assert.match(app, /id="new-task-heading"/);
  assert.match(app, /idPrefix="new-task"/);
});

test("new tasks use the click time plus one minute in the account timezone", async () => {
  const app = await readApplicationUi();
  const newTaskForm = app.slice(
    app.indexOf("export function NewTaskForm"),
    app.indexOf("export function TaskFiltersForm"),
  );

  assert.match(app, /setComposerOpenedAtMs\(Date\.now\(\)\)/);
  assert.match(app, /key=\{openedAtMs\}/);
  assert.match(app, /openedAtMs=\{openedAtMs\}/);
  assert.match(app, /timeZone=\{timeZone\}/);
  assert.match(app, /new Date\(openedAtMs \+ 60_000\)\.toISOString\(\)/);
  assert.match(app, /dateTimeLocalValue/);
  assert.match(newTaskForm, /resolveScheduleTiming\(\{/);
  assert.match(newTaskForm, /end_day_offset:\s*endDayOffset/);
  assert.doesNotMatch(newTaskForm, /sameDayMinutesRemaining|needsNextValidDay/);
  assert.doesNotMatch(newTaskForm, /start_time:\s*"09:00"/);
  assert.doesNotMatch(newTaskForm, /end_time:\s*"09:30"/);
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

test("day navigation, compact quick actions, priority signals, and activity calendar are wired", async () => {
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
  assert.match(app, /aria-label=\{t\("날짜 계획 이동"\)\}/);
  assert.match(app, /onPointerMove=/);
  assert.match(app, /relativeDayName\(dayOffset\)/);
  assert.doesNotMatch(app, /className=\{`day-peek/);
  assert.match(app, /className="quick-edit-content"/);
  assert.match(app, /className=\{`quick-property-panel/);
  assert.match(app, /className="quick-edit-actions"/);
  assert.match(app, /task-priority priority-/);
  assert.match(app, /className="task-priority-meter"/);
  assert.match(app, /aria-label=\{t\("중요도 \{priority\}"/);
  // The row is named by its content, so the priority reaches the row's name
  // through the priority element's own label.
  assert.match(
    app,
    /className="task-row-main"[\s\S]*?className=\{`task-priority priority-\$\{task\.priority\}`\}\s*aria-label=\{t\("중요도 \{priority\}"/,
  );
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
  assert.match(app, /calendar: \{ title: t\("기록"\) \}/);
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
    /\.quiet-task-row\.is-selected\s*\{[\s\S]*?transform:\s*none/,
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
  assert.doesNotMatch(css, /\.quick-edit-scroll/);
  assert.match(css, /\.quick-edit-content\s*\{[\s\S]*?overflow:\s*visible/);
  assert.match(css, /\.quick-property-tabs\s*\{/);
  assert.match(css, /\.quick-edit-actions\s*\{/);
  assert.match(css, /\.task-priority\.priority-4/);
  assert.match(css, /\.task-priority-meter i:nth-child\(3\)/);
  assert.match(css, /\.task-priority-meter i:nth-child\(4\)/);
  assert.match(css, /\.month-calendar\s*\{/);
  assert.match(css, /\.activity-skeleton\s*\{[\s\S]*?position:\s*static/);
  assert.match(css, /\.activity-summary-icon\s*\{/);
  assert.match(css, /\.activity-summary > div::after\s*\{[\s\S]*?display:\s*none/);
});

test("overdue, timezone, search, priority, and focus surfaces expose the refined states", async () => {
  const [app, settingsSurfaces, timerSurfaces, css] = await Promise.all([
    readApplicationUi(),
    readFile(
      new URL("../src/components/SettingsSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../src/components/TimerSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readStyles(),
  ]);

  assert.match(app, /isTaskScheduleOverdue/);
  assert.match(app, /overdueTasks\.length \? "has-overdue-tasks"/);
  assert.match(app, /\{props\.roadmapContent\}/);
  assert.match(app, /hasRoadmapContent/);
  assert.match(app, /className="task-list-group-heading"/);
  assert.match(app, /t\("지난 할 일"\)/);
  assert.doesNotMatch(app, /className="task-overdue-label"/);
  assert.match(app, /overdue \? t\("종료 시간 지남"\)/);
  assert.match(css, /\.quiet-task-row\.is-overdue/);
  assert.ok(
    app.indexOf("{otherTasks.map") < app.indexOf("{props.roadmapContent}")
      && app.indexOf("{props.roadmapContent}")
        < app.indexOf("{overdueTasks.length ?"),
    "current tasks, roadmap context, and overdue tasks keep their visual order",
  );
  assert.match(css, /\.task-priority\.priority-1\s*\{/);
  assert.match(css, /\.task-priority\.priority-2\s*\{/);
  assert.match(css, /\.task-priority\.priority-3\s*\{/);
  assert.match(css, /\.task-priority\.priority-4\s*\{/);

  assert.match(app, /className="find-today-toggle"/);
  assert.match(app, /aria-pressed=\{draft\.today\}/);
  assert.match(css, /\.find-today-switch\s*\{/);

  for (const timezone of [
    "Asia/Seoul",
    "Asia/Tokyo",
    "Asia/Shanghai",
    "Asia/Singapore",
    "Europe/London",
    "America/New_York",
    "America/Los_Angeles",
    "Australia/Sydney",
  ]) {
    assert.match(settingsSurfaces, new RegExp(timezone.replace("/", "\\/")));
  }
  assert.match(settingsSurfaces, /className="timezone-city-grid"/);
  assert.match(settingsSurfaces, /type="radio"/);
  assert.match(settingsSurfaces, /name="featured-timezone"/);
  assert.match(
    settingsSurfaces,
    /checked=\{\s*candidateTimezone === featuredTimezone\.value/,
  );
  assert.match(css, /\.timezone-city-button:has\(input:checked\)/);

  assert.match(timerSurfaces, /aria-label=\{t\("집중 할 일"\)\}/);
  assert.match(timerSurfaces, /className="focus-task-picker-label"/);
  assert.doesNotMatch(
    timerSurfaces,
    /다음 작업|집중 도구|next-task-card|focus-controls-heading|focus-shortcuts/,
  );
});

test("timer mutations update optimistically and reconcile unknown outcomes", async () => {
  const [app, timerSurfaces] = await Promise.all([
    readApplicationUi(),
    readFile(
      new URL("../src/components/TimerSurfaces.tsx", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(app, /from "\.\/timerState"/);
  assert.match(app, /durationElapsedSeconds/);
  assert.match(app, /function isUnknownTimerMutationError/);
  assert.match(
    app,
    /queueTimerIntent\([\s\S]*?setTimerEnded\(action === "stop"\);[\s\S]*?renderTimerCommandState\(\)/,
  );
  assert.match(app, /visibleTimerProjectionForCommandState\(commandState\)/);
  assert.match(app, /dequeueTimerCommand\(timerCommandStateRef\.current\)/);
  assert.match(
    timerSurfaces,
    /timerLifecycleLabel\(timer, timerEnded\)[\s\S]*?timerPending \? t\(" · 저장 중"\) : ""/,
  );
  assert.doesNotMatch(
    timerSurfaces,
    /timerPending\s*\?\s*"상태 동기화 중"|timerPending\s*\?\s*"동기화 중"/,
  );
  assert.match(app, /timerActionPending\.current = true/);
  assert.match(
    app,
    /const elapsedAtIntent = action === "start"[\s\S]*?: elapsedFromServerObservation\(/,
  );
  assert.match(
    app,
    /api\.timerAction\(\s*action,\s*command\.taskId,\s*commandOptions/,
  );
  assert.match(
    app,
    /confirmTimerCommand\([\s\S]*?command\.sequence,[\s\S]*?commandResponse/,
  );
  assert.match(
    app,
    /observeTimerCanonicalSnapshot\(\s*timerCommandStateRef\.current,\s*snapshot/,
  );
  assert.match(
    app,
    /const response = await api\.timer\(\{[\s\S]*?expectedOwnerId: mutationOwner/,
  );
  assert.doesNotMatch(
    timerSurfaces,
    /className="timer-primary"\s*disabled=\{timerPending\}/,
  );
  assert.doesNotMatch(
    timerSurfaces,
    /className="timer-stop"\s*disabled=\{timerPending\}/,
  );
  assert.match(
    app,
    /refreshTrackedTask\(previousTimer\.task_id, mutationOwner\)/,
  );
  assert.match(
    app,
    /trackedSecondsAtIntent[\s\S]*?carryTrackedTaskSeconds\([\s\S]*?refreshTrackedTask/,
  );
  assert.match(timerSurfaces, /timerPending:\s*boolean/);
  assert.match(
    app,
    /durationTimerBaseline[\s\S]*?priorTrackedSeconds[\s\S]*?durationSessionBaselineSeconds=\{durationSessionBaselineSeconds\}/,
  );
  assert.match(
    timerSurfaces,
    /sessionBaselineSeconds:\s*activeTimer[\s\S]*?durationSessionBaselineSeconds/,
  );
  assert.match(
    timerSurfaces,
    /taskCountdownState\(task,\s*\{[\s\S]*?elapsedSeconds:\s*accounting\.elapsedSeconds/,
  );
  assert.doesNotMatch(timerSurfaces, /wallClockNowMs|taskEndDeadlineMs/);
  assert.match(
    timerSurfaces,
    /timerPending[\s\S]*?\|\| timer\.status !== "running"[\s\S]*?\|\| !countdown\.available/,
  );
  assert.match(
    timerSurfaces,
    /const scheduleRetry[\s\S]*?elapsedTimerIdRef\.current = null[\s\S]*?setRetryRevision[\s\S]*?void onElapsed\(\)\.then\([\s\S]*?if \(!applied\) scheduleRetry\(\)/,
  );
});

test("a blocked focus start names its reason on every start surface", async () => {
  const [app, timerSurfaces, focus, catalog, css] = await Promise.all([
    readApplicationUi(),
    readFile(
      new URL("../src/components/TimerSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/focus.js", import.meta.url), "utf8"),
    readFile(new URL("../src/locales/app.ts", import.meta.url), "utf8"),
    readStyles(),
  ]);

  // List rows start through App, which reports the reason in the error area.
  assert.match(
    app,
    /if \(countdown\.reason\) \{\s*setError\(countdownBlockMessage\(countdown\.reason\)\);\s*return;/,
  );
  // The focus screen shows the sentence and ties it to its disabled button.
  assert.match(
    timerSurfaces,
    /aria-describedby=\{\s*blockedMessage \? "focus-start-blocked" : undefined\s*\}/,
  );
  assert.match(
    timerSurfaces,
    /className="focus-start-blocked"\s+id="focus-start-blocked"\s+role="status"/,
  );
  // The dock keeps the same sentence as the description of its start button.
  assert.match(
    timerSurfaces,
    /aria-describedby=\{blockedMessage \? blockedMessageId : undefined\}/,
  );
  assert.match(
    timerSurfaces,
    /className="visually-hidden" id=\{blockedMessageId\}/,
  );
  assert.match(css, /\.focus-start-blocked\s*\{/);

  for (const message of [
    "시작 시각과 종료 시각을 확인한 뒤 시작해 주세요.",
    "예상 시간을 정한 뒤 시작해 주세요.",
    "계획한 시간을 모두 사용했습니다. 시간을 늘린 뒤 다시 시작해 주세요.",
  ]) {
    assert.ok(focus.includes(`"${message}"`), `focus.js lost: ${message}`);
    assert.equal(
      catalog.split(`"${message}":`).length - 1,
      3,
      `en, ja and zh-CN each translate: ${message}`,
    );
  }
  // The two messages these replace did not say what to change.
  assert.doesNotMatch(
    `${app}\n${timerSurfaces}\n${catalog}`,
    /종료 시각이 지났거나 시간 설정이 올바르지 않습니다|설정한 소요 시간을 모두 사용했습니다/,
  );
});

test("a task row keeps its planned time on a phone", async () => {
  const [app, css] = await Promise.all([readApplicationUi(), readStyles()]);

  // The date and the time are separate elements, so the day list can drop the
  // date its heading already shows and keep the time.
  assert.match(app, /className="task-schedule-date"/);
  assert.match(app, /className="task-schedule-time"/);
  assert.match(
    css,
    /\.day-current-panel \.task-schedule-date,\s*\.day-current-panel \.task-schedule\.is-date-only\s*\{\s*display: none;/,
  );
  assert.match(css, /\.task-subline > \.task-schedule\s*\{\s*flex: 0 0 auto;/);
  // These phone rules hid every subline item after the project name, which
  // removed the time range with it.
  assert.doesNotMatch(css, /\.task-subline span:nth-child\(n \+ 3\)/);
  assert.doesNotMatch(
    css,
    /\.task-subline > span:not\(\.task-priority\):nth-child\(n \+ 2\)/,
  );
});

test("the row focus action and list small print are readable at rest", async () => {
  const css = await readStyles();
  const focusAction = /\.task-focus-action\s*\{[^}]*\}/.exec(css)?.[0] ?? "";

  assert.match(focusAction, /font-size: 12px;/);
  assert.match(focusAction, /color: var\(--focus-deep\);/);
  // The label used to sit at 58% opacity until the row was hovered.
  assert.doesNotMatch(focusAction, /opacity/);
  assert.doesNotMatch(css, /\.quiet-task-row:hover \.task-focus-action/);
  // Fading a whole row took its 10px print below 4.5:1, so finished and past
  // rows dim their title only.
  assert.doesNotMatch(css, /\.quiet-task-row\.is-completed\s*\{[^}]*opacity/);
  assert.doesNotMatch(
    css,
    /\.quiet-task-row\.is-overdue:not\(\.is-selected\):not\(\.is-timed\)\s*\{[^}]*opacity/,
  );
  assert.match(
    css,
    /\.task-list-group-heading small\s*\{\s*color: var\(--muted-soft\);/,
  );
  assert.match(
    css,
    /\.focus-session-name,\s*\.focus-session-separator\s*\{\s*color: #979aa6;/,
  );
});

test("controls that show text are named by it, not by a separate label", async () => {
  const [app, reports, roadmap, intro, flow] = await Promise.all([
    readApplicationUi(),
    ...[
      "ReportSurfaces.tsx",
      "RoadmapSurfaces.tsx",
      "IntroSurface.tsx",
      "IntroFlowSection.tsx",
    ].map((name) =>
      readFile(new URL(`../src/components/${name}`, import.meta.url), "utf8")
    ),
  ]);

  // A task row is named by its content; only what is not on screen is added.
  assert.doesNotMatch(app, /aria-label=\{\[\s*task\.title,/);
  assert.match(
    app,
    /<span className="visually-hidden">\s*\{\[\s*overdue \? t\("종료 시간 지남"\) : "",\s*isSelected \? t\("선택 해제"\) : t\("선택"\),/,
  );
  // Day switch buttons lose their copy on narrow screens, so the name repeats
  // the day, the date and the count in hidden text.
  assert.doesNotMatch(app, /aria-label=\{t\("\{day\} 계획 보기"/);
  assert.match(
    app,
    /t\("\{day\} 계획 보기", \{ day: name \}\),\s*dateLabel,\s*t\("할 일 \{count\}개", \{ count \}\),/,
  );
  assert.match(app, /className="day-switch-copy" aria-hidden="true"/);
  assert.match(app, /className="day-switch-count" aria-hidden="true"/);
  // A calendar cell keeps its full sentence at every screen size.
  assert.doesNotMatch(reports, /aria-label=\{t\(\s*"\{date\}: 전체/);
  assert.match(
    reports,
    /<span className="visually-hidden">\s*\{t\(\s*"\{date\}: 전체 \{total\}개, 완료 \{completed\}개, 미완료 \{incomplete\}개"/,
  );
  assert.doesNotMatch(roadmap, /\{project\} 로드맵 열기/);
  assert.doesNotMatch(intro, /className="intro-brand" href="\/" aria-label/);
  assert.match(intro, /aria-label=\{`\$\{index \+ 1\}\. \$\{label\}`\}/);
  // The landing's start button and footer links are named by their text.
  assert.doesNotMatch(flow, /<(?:button|a)\b[^>]*aria-label/);
});

test("task conflicts and atomic completion reconcile targeted server state", async () => {
  const [app, draftSync] = await Promise.all([
    readApplicationUi(),
    readFile(new URL("../src/useTaskDraftSync.ts", import.meta.url), "utf8"),
  ]);

  assert.match(app, /loadLatestTaskOnConflict: loadLatestTaskForDraftConflict/);
  assert.match(app, /onLatestTaskLoaded: replaceTaskEverywhere/);
  assert.match(
    app,
    /const owner = user\?\.id \?\? null[\s\S]*?const latest = await api\.task\(taskId, \{ expectedOwnerId: owner \}\)[\s\S]*?draftOwnerRef\.current !== owner/,
  );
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
  assert.match(app, /autoSave:\s*false/);
  assert.match(
    app,
    /startTaskFromSavedState[\s\S]*?pendingTaskIdsRef\.current\.has\(task\.id\)[\s\S]*?taskDraftSync\.hasPendingSave\(task\.id\)[\s\S]*?draft\.dirtyFields\.size > 0[\s\S]*?startTimer\(draft\.persisted\)/,
  );
  assert.match(
    app,
    /startBlocked=\{busy \|\| selectedDraftStartBlocked\}[\s\S]*?onStart=\{startTaskFromSavedState\}/,
  );
  assert.match(
    draftSync,
    /queueGenerationRef[\s\S]*?staleQueue\?\.dispose\(new Error\("Task draft owner changed"\)\)/,
  );
  assert.match(
    app,
    /api\.logout\(\{ expectedOwnerId: ownerId \}\)[\s\S]*?resetAccountState\("anonymous"\)[\s\S]*?draftOwnerRef\.current = null[\s\S]*?detachAllDraftsRef\.current\(\)/,
  );
  assert.match(
    app,
    /const mutationOwner = user\?\.id \?\? null[\s\S]*?draftOwnerRef\.current !== mutationOwner\) return updated/,
  );
  assert.match(
    app,
    /deleteTaskOnServer\(task\)[\s\S]*?if \(deleted\) \{[\s\S]*?taskDraftSync\.removeDraft\(task\.id\)[\s\S]*?taskDraftSync\.mergeServerTask\(canonical \?\? task\)/,
  );
  assert.match(
    app,
    /if \(task\.next_occurrence_id\) \{[\s\S]*?taskDraftSync\.removeDraft\(task\.next_occurrence_id\)[\s\S]*?removeTaskEverywhere\(task\.next_occurrence_id\)/,
  );
  assert.match(
    app,
    /mapWithConcurrency\([\s\S]*?BULK_TASK_MUTATION_CONCURRENCY[\s\S]*?const canonical = await runForCurrentAccount\([\s\S]*?api\.task\(task\.id,[\s\S]*?expectedOwnerId: ownerId/,
  );
  assert.doesNotMatch(app, /taskDraftPatch\(taskDraftSync\.draftsById/);

  assert.match(app, /const completesActiveTimer = completed && timer\?\.task_id === task\.id/);
  assert.match(app, /replaceTaskEverywhere\(optimisticTask\)/);
  assert.match(
    app,
    /api\.complete\(task\.id, completed, completionOptions\)[\s\S]*?api\.complete\(task\.id, completed, completionOptions\)/,
  );
  assert.match(
    app,
    /const canonical = await api\.task\(task\.id, \{[\s\S]*?expectedOwnerId: ownerId[\s\S]*?stateMatches/,
  );
  assert.match(app, /if \(!updated\) \{[\s\S]*?replaceTaskEverywhere\(task\)/);
  assert.match(
    app,
    /if \(completesActiveTimer && updated\.completed_at\)[\s\S]*?setTimer\(null\)/,
  );
  assert.match(
    app,
    /completionFocusRevision[\s\S]*?timerCanonicalRevisionRequiredRef\.current/,
  );
  assert.match(
    app,
    /requiredCanonicalRevision[\s\S]*?focusSessionSync\.reconcile\("completion"\)[\s\S]*?completionCanonical\.revision < requiredCanonicalRevision/,
  );
  assert.match(app, /checked=\{Boolean\(task\.completed_at\)\}\s*disabled=\{taskBusy\}/);
  assert.doesNotMatch(app, /집중을 종료한 뒤 할 일을 완료해 주세요/);

  assert.match(
    app,
    /async function hydrateNextOccurrence[\s\S]*?api\.task\(task\.next_occurrence_id as string,[\s\S]*?insertTaskEverywhere\(nextOccurrence\)/,
  );
  assert.equal(
    app.match(/await hydrateNextOccurrence\(/g)?.length,
    3,
    "create, completion, and recurrence edits hydrate the materialized successor",
  );
  assert.match(
    app,
    /previous\?\.next_occurrence_id[\s\S]*?previous\.next_occurrence_id !== updated\.next_occurrence_id[\s\S]*?removeTaskEverywhere\(previous\.next_occurrence_id\)/,
  );
  assert.match(app, /api\.task\(updated\.next_occurrence_id,/);

  assert.match(app, /const FOCUS_TASK_QUERY = "focus"/);
  assert.match(
    app,
    /const loadFocusTasks = useCallback\(async \(\) => \{[\s\S]*?api\.allTasks\([\s\S]*?completed: false[\s\S]*?setFocusTasks/,
  );
  assert.match(
    app,
    /function openFocusView\(task\?: Task\)[\s\S]*?void performRead\(loadFocusTasks\)/,
  );
  assert.match(
    app,
    /hasFocusTaskQuery[\s\S]*?\? focusQueryTasks[\s\S]*?: Object\.values\(knownTasks\)[\s\S]*?isFocusTaskCandidate/,
  );
  assert.match(
    app,
    /options\.onlyIfLoaded[\s\S]*?hasOwnProperty\.call\([\s\S]*?FOCUS_TASK_QUERY[\s\S]*?return current/,
  );
  assert.equal(
    app.match(/\}, \{ onlyIfLoaded: true \}\);/g)?.length,
    2,
    "ordinary create and update mutations must not mark a partial focus query as loaded",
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

test("quick edit is manual, compact, and absent from Search", async () => {
  const [app, timerSurfaces, scheduleFields, css] = await Promise.all([
    readApplicationUi(),
    readFile(
      new URL("../src/components/TimerSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/ScheduleFields.tsx", import.meta.url), "utf8"),
    readStyles(),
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
    /scheduled_date: task\.scheduled_date \?\? (?:todayInTimeZone|profileToday|workspaceToday)/,
  );
  assert.doesNotMatch(app, /start_time: task\.start_time \?\? ["']09:00["']/);
  assert.doesNotMatch(app, /task \? \{ \.\.\.task \} : null/);
  assert.doesNotMatch(timerSurfaces, /openPet|PetPanel|petOpen/);
  assert.equal(app.match(/<QuickEditPanel/g)?.length, 2);
  assert.match(app, /className=\{`roadmap-edit-layout/);
  assert.match(app, /className="find-results"/);
  assert.doesNotMatch(app, /className="task-workspace inbox-task-workspace"/);
  assert.match(app, /저장 버튼을 눌러야 서버에 반영됩니다/);
  assert.match(
    app,
    /className="quick-edit-fieldset"[\s\S]*?disabled=\{saving\}/,
  );
  assert.match(app, /\|\| !dirty/);
  assert.doesNotMatch(app, /className="focus-start-button"/);
  assert.doesNotMatch(app, /task-selection-indicator/);
  assert.match(app, /<strong>\{t\("알림"\)\}<\/strong>/);
  assert.match(scheduleFields, /role="switch"/);
  assert.match(scheduleFields, /className="schedule-reminder-bell"/);
  assert.match(app, /TaskSelectionBar/);
  assert.match(app, /selectedTaskIds\.has\(task\.id\)/);
  assert.match(
    app,
    /selectableVisibleTasks[\s\S]*?visibleIds[\s\S]*?setTaskSelection/,
  );
  assert.match(app, /onDeleteSelected:\s*deleteSelectedTasks/);
  assert.match(
    app,
    /announceStatus\(t\("\{count\}개 할 일을 삭제했습니다\.", \{[\s\S]*?count: deletedResultCount/,
  );
  assert.match(app, /is-mobile-sheet/);
  assert.doesNotMatch(app, /quick-panel-mobile-selection|mobile-selection-count/);
  assert.doesNotMatch(app, /선택됨|다중 선택/);
  assert.match(
    app,
    /\{props\.compact && props\.selectedTaskIds\.size > 0 \? \([\s\S]*?className="list-selection-delete"[\s\S]*?t\("선택한 할 일 \{count\}개 삭제"[\s\S]*?props\.selectedTaskIds\.size[\s\S]*?\) : null\}/,
  );
  assert.match(
    app,
    /className="list-selection-delete"\s*aria-label=/,
  );
  assert.match(app, /className="task-swipe-actions"/);
  assert.match(
    app,
    /const swipeActionsVisible = compact[\s\S]*?swipeOpen[\s\S]*?swipeDragX < 0/,
  );
  assert.match(app, /\{swipeActionsVisible \? \([\s\S]*?className="task-swipe-actions"/);
  assert.match(app, /className="task-swipe-action task-swipe-edit"/);
  assert.match(app, /className="task-swipe-action task-swipe-delete"/);
  assert.match(app, /onPointerMove=\{\(event\) => \{/);
  assert.match(app, /TASK_SWIPE_OPEN_THRESHOLD_PX/);
  assert.match(app, /openCompactTaskEditor/);
  assert.match(
    app,
    /\{!compactLayout \|\| compactEditingTask \? \([\s\S]*?<QuickEditPanel/,
  );
  assert.match(app, /compactOpen=\{[\s\S]*?Boolean\(compactEditingTask\)/);
  assert.match(
    app,
    /window\.confirm\(t\("\{label\} 삭제할까요\?", \{ label \}\)\)/,
  );
  assert.match(app, /<PencilIcon \/>/);
  assert.match(app, /<p className="eyebrow">\{t\("프로젝트"\)\}<\/p>/);
  assert.doesNotMatch(app, /<p className="eyebrow">PROJECT<\/p>/);
  assert.doesNotMatch(app, /mobile-selection-close-button/);
  assert.doesNotMatch(app, /목록에서 할 일을 더 선택할 수 있습니다/);
  assert.match(
    css,
    /\.task-swipe-surface\s*\{[\s\S]*?translate3d\(var\(--task-swipe-x,[\s\S]*?transition:/,
  );
  assert.match(
    css,
    /\.task-swipe-actions\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?width:\s*112px/,
  );
  assert.match(
    css,
    /\.list-selection-delete\s*\{[\s\S]*?animation:\s*list-selection-delete-in/,
  );
  assert.match(
    app,
    /panelHeadingRef\.current\?\.focus\(\{ preventScroll: true \}\)/,
  );
  assert.match(app, /role=\{compact \? "dialog"/);
  assert.match(app, /aria-modal=\{compact \? true/);
  assert.match(app, /keepMobileFocusWithinLayer/);
  assert.match(app, /element\.setAttribute\("inert", ""\)/);
  assert.match(app, /createPortal\(/);
  assert.match(app, /className="quick-edit-layer"/);
  assert.match(app, /window\.visualViewport/);
  assert.match(app, /defaultScheduleDate=\{selectedDayDate\}/);
  assert.match(css, /\.quick-edit-layer\s*\{[\s\S]*?position:\s*fixed/);
  assert.match(css, /--quick-edit-viewport-height/);
  assert.match(css, /place-items:\s*center/);
  assert.match(
    css,
    /@media \(min-width:\s*600px\) and \(max-width:\s*960px\)[\s\S]*?height:\s*min\(760px,\s*calc\(100% - 16px\)\)/,
  );
  const shortViewportRules = css.match(
    /@media \(max-width:\s*960px\) and \(max-height:\s*640px\)\s*\{[\s\S]*?\n\}/,
  )?.[0] ?? "";
  assert.doesNotMatch(shortViewportRules, /height:\s*100%/);
  assert.match(app, /flushTaskFully/);
  assert.match(app, /restoreFocusRef/);
  assert.match(app, /\[data-task-edit-trigger\]/);
  assert.match(
    app,
    /const roadmapProjectLocked = Boolean\(currentTask\.roadmap_stage_id\)/,
  );
  assert.match(app, /disabled=\{roadmapProjectLocked\}/);
  assert.match(
    app,
    /aria-describedby=\{[\s\S]*?roadmapProjectLocked \? roadmapProjectHelpId/,
  );
  assert.match(
    app,
    /로드맵 단계에 연결되어 있어 여기서는 프로젝트를 변경할 수 없습니다/,
  );
  assert.doesNotMatch(app, /taskDraftSync\.flushAll\(\)/);
});

test("project creation lives with page actions instead of navigation or Settings", async () => {
  const [app, settings, timerSurfaces, css] = await Promise.all([
    readApplicationUi(),
    readFile(
      new URL("../src/components/SettingsSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../src/components/TimerSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readStyles(),
  ]);

  assert.match(app, /className="add-project-button"/);
  assert.match(app, /className="create-action-icon project-create-icon"/);
  assert.match(app, /className="create-action-icon task-create-icon"/);
  assert.match(app, /aria-label=\{t\("프로젝트 추가"\)\}/);
  assert.match(app, /aria-label=\{t\("할 일 추가"\)\}/);
  assert.doesNotMatch(app, /sidebar-project-add|mobile-project-add/);
  assert.match(app, /<ProjectComposerDialog/);
  assert.match(app, /onAddProject=\{\(\) => setProjectComposerOpen\(true\)\}/);
  assert.doesNotMatch(timerSurfaces, /onAddProject/);
  assert.match(timerSurfaces, /className="timer-mobile-close"/);
  assert.doesNotMatch(settings, /새 프로젝트 이름/);
  assert.doesNotMatch(settings, /onCreate\(name:/);
  assert.match(app, /aria-describedby="new-project-description"/);
  assert.match(app, /관련된 할 일을 한곳에 모아보세요/);
  assert.match(app, /프로젝트 만들기/);
  assert.match(app, /nameInputRef\.current\?\.focus/);
  assert.match(settings, /기준 시간대/);
  assert.match(settings, /어느 날짜에 표시될지 정합니다/);
  assert.match(settings, /현재 기기 시간대 사용/);
  assert.match(settings, /href="\/privacy"/);
  assert.match(settings, /href="\/terms"/);
  assert.match(
    settings,
    /\{submittedLocale \? t\("표시 언어 저장 중…"\) : languageStatus\}/,
  );
  assert.match(
    settings,
    /type LocalePersistence = "account" \| "device" \| "failed"/,
  );
  assert.match(settings, /"표시 언어를 이 기기에 저장했습니다\."/);
  assert.match(app, /isLocalePreferenceUnavailable/);
  assert.match(app, /persistence = "device"/);
  assert.match(
    settings,
    /role="status"\s*aria-live="polite"\s*aria-atomic="true"/,
  );
  assert.match(settings, /id="projects-title">\{t\("프로젝트"\)\}</);
  assert.match(settings, /className="project-menu-popover"/);
  assert.match(settings, /role="group"/);
  assert.doesNotMatch(settings, /role="menu"/);
  assert.doesNotMatch(settings, /로그인됨|작업 공간|서비스 정책/);
  assert.doesNotMatch(settings, /계정 시간대/);
  assert.match(
    css,
    /\.app-sidebar\s*\{[\s\S]*?grid-template-columns:\s*4fr 1fr/,
  );
  assert.match(css, /\.create-action-icon\s*\{[^}]*display:\s*block/);
  assert.match(
    css,
    /\.add-task-button,\s*\n\s*\.add-project-button\s*\{[\s\S]*?gap:\s*0;[\s\S]*?place-items:\s*center/,
  );
  assert.match(app, /<path d="M12 5v14M5 12h14" \/>/);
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
  assert.match(app, /startTimeControl=\{\(/);
  assert.match(app, /endTimeControl=\{\(/);
  assert.doesNotMatch(app, /<TimeRangeField/);
  assert.match(
    app,
    /scheduleOptionsPatchForModeTransition[\s\S]*?resolveScheduleTiming[\s\S]*?end_day_offset:\s*timing\.value\.endDayOffset/,
  );
  assert.match(app, /shiftScheduleStartPreservingDuration/);
  assert.match(app, /plannedMinutesBetween/);
  assert.match(
    app,
    /await onCreate\(\{\s*\.\.\.scheduleValidation\.value,\s*title:/,
  );
  assert.match(scheduleFields, /role="spinbutton"/);
  assert.match(scheduleFields, /event\.key === "ArrowUp"/);
  assert.match(timerSurfaces, /"focus-countdown"/);
  assert.match(timerSurfaces, /role="progressbar"/);
  assert.match(timerSurfaces, /className="focus-primary-actions"/);
  assert.match(timerSurfaces, /className=\{`focus-session-label/);
  assert.doesNotMatch(timerSurfaces, /className=\{`session-pill/);
  assert.doesNotMatch(timerSurfaces, /className="focus-status-card"/);
  assert.match(timerSurfaces, /timerDocumentTitle/);
  assert.match(
    app,
    /taskCountdownState\(task,[\s\S]*?elapsedSeconds:\s*task\.tracked_seconds/,
  );
  assert.match(app, /remainingDuration\.startsWith\("00:"\)/);
  assert.match(app, /t\("\{duration\} 남음"/);
  assert.match(app, /importantTasksTop4/);
  assert.match(app, /중요 업무 Top 4/);
  assert.match(app, /label: t\("검색"\), icon: "nav-search\.svg"/);
  assert.match(css, /\.focus-countdown-value/);
  assert.match(css, /\.workspace-progress/);
  assert.match(css, /\.app-loading/);
  assert.match(
    css,
    /\.timer-primary:hover:not\(:disabled\),\s*\.timer-primary:focus-visible:not\(:disabled\)/,
  );
  assert.doesNotMatch(
    css,
    /\.timer-primary:hover:not\(:disabled\)[^{]*\{[^}]*transform:\s*scale/,
  );
});

test("the workspace tab title follows the view and the timer, not App", async () => {
  const [app, timerSurfaces] = await Promise.all([
    readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
    readFile(
      new URL("../src/components/TimerSurfaces.tsx", import.meta.url),
      "utf8",
    ),
  ]);

  // TimerRuntime falls back to the view title whenever no timer state applies.
  assert.match(
    timerSurfaces,
    /document\.title = timerDocumentTitle\(\s*timer\?\.status \?\? \(timerEnded \? "stopped" : "idle"\),\s*remainingSeconds,\s*viewTitle,\s*\);\s*\}, \[locale, remainingSeconds, timer\?\.status, timerEnded, viewTitle\]\);/,
  );
  // Both workspace shells, the focus route and the main one, pass it in.
  assert.match(
    app,
    /const viewTitle = viewDocumentTitle\(activeView, selectedDayName\);/,
  );
  assert.equal(
    app.match(/<TimerRuntime\b(?:(?!\/>)[\s\S])*?viewTitle=\{viewTitle\}/g)
      ?.length,
    2,
  );
  // App's effects run after TimerRuntime's. Its default title is therefore
  // limited to the surfaces around the workspace, or a language change would
  // overwrite the view title.
  assert.equal(app.match(/document\.title =/g)?.length, 1);
  assert.match(
    app,
    /const workspaceShown = session === "authenticated"\s*&& user !== null\s*&& !user\.consent_required;\s*useEffect\(\(\) => \{\s*if \(!workspaceShown\) document\.title = t\("몰입 Molip"\);\s*\}, \[locale, workspaceShown\]\);/,
  );
});

test("compact navigation uses an immediate focus toolbar and resets page scroll", async () => {
  const [app, timerSurfaces, css] = await Promise.all([
    readApplicationUi(),
    readFile(
      new URL("../src/components/TimerSurfaces.tsx", import.meta.url),
      "utf8",
    ),
    readStyles(),
  ]);

  assert.match(
    app,
    /useLayoutEffect\([\s\S]*?scrollingElement\.scrollTop = 0[\s\S]*?focus\(\{ preventScroll: true \}\)/,
  );
  assert.match(app, /openOrStartFocusForTask/);
  // A phone row starts focus in one tap like a wide screen; only a start the
  // plan blocks opens the focus screen, which prints the reason (#51).
  assert.match(
    app,
    /async function openOrStartFocusForTask\(task: Task\) \{\s*if \(timer\?\.task_id === task\.id\) \{\s*openFocusView\(task\);\s*return;\s*\}[\s\S]*?if \(\s*compactLayout\s*&& taskCountdownState\(task, \{\s*elapsedSeconds: task\.tracked_seconds,\s*timeZone,\s*\}\)\.reason\s*\) \{\s*openFocusView\(task\);\s*return;\s*\}\s*await startTaskFromSavedState\(task\);\s*\}/,
  );
  // The start check must read the account's zone (UTC when there is none), so
  // pin the component-level value and keep the function from shadowing it.
  assert.match(
    app,
    /const \[user, setUser\] = useState<User \| null>\(null\);\s*const timeZone = user\?\.timezone \?\? "UTC";/,
  );
  const openStart = app.indexOf("async function openOrStartFocusForTask(");
  const openEnd = app.indexOf("await startTaskFromSavedState(task);", openStart);
  assert.ok(openStart >= 0 && openEnd > openStart);
  assert.doesNotMatch(
    app.slice(openStart, openEnd),
    /\b(?:const|let|var)\s+(?:timeZone\b|[{[][^}\]]*\btimeZone\b)/,
  );
  assert.match(app, /context="focus"/);
  assert.match(app, /mobileChromeClosing/);
  assert.match(app, /MOBILE_CHROME_EXIT_MS/);
  assert.doesNotMatch(timerSurfaces, />\s*이동\s*</);
  assert.doesNotMatch(timerSurfaces, /timer-navigation-popover|navigationOpen/);
  assert.match(timerSurfaces, /className="timer-mobile-close"/);
  assert.match(timerSurfaces, /<span>\{t\("닫기"\)\}<\/span>/);
  assert.match(timerSurfaces, /className="timer-primary-label"/);
  assert.doesNotMatch(timerSurfaces, /className="focus-brand"/);
  assert.match(timerSurfaces, /className="focus-desktop-close"/);
  assert.match(css, /\.focus-primary-actions\s*\{[\s\S]*?display:\s*none/);
  assert.match(css, /--mobile-enter-ease:\s*cubic-bezier\(0\.2, 0, 0, 1\)/);
  assert.match(
    css,
    /\.focus-route-shell:not\(\.is-mobile-chrome-closing\)[\s\S]*?\.timer-dock\.context-focus\s*\{[\s\S]*?animation:\s*none;[\s\S]*?transition:\s*none;/,
  );
  assert.match(css, /\.app-sidebar\.is-context-hidden/);
  assert.match(css, /\.is-mobile-chrome-closing \.timer-dock/);
});
