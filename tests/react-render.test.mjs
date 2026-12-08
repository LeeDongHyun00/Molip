import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("the React application renders a visible initial screen", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { default: App } = await vite.ssrLoadModule("/src/App.tsx");
    const markup = renderToStaticMarkup(React.createElement(App));

    assert.match(markup, /<main class="app-loading" aria-busy="true">/);
    assert.match(markup, /class="loading-shell"/);
    assert.match(markup, /role="status">앱 불러오는 중/);
    assert.doesNotMatch(markup, /style="[^"]*background:\s*(?:#000|black)/i);
  } finally {
    await vite.close();
  }
});

test("the legal-consent gate renders explicit, independently checkable choices", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { ConsentScreen } = await vite.ssrLoadModule(
      "/src/components/AuthSurfaces.tsx",
    );
    const markup = renderToStaticMarkup(
      React.createElement(ConsentScreen, {
        onAccept: async () => undefined,
        onLogout: async () => undefined,
      }),
    );

    assert.match(markup, /id="consent-title">서비스 이용 확인/);
    assert.equal(markup.match(/type="checkbox"/g)?.length, 3);
    assert.match(markup, /href="\/terms"/);
    assert.match(markup, /href="\/privacy"/);
    assert.match(markup, /동의하고 계속/);
    assert.match(markup, /disabled=""/);
    assert.match(markup, />로그아웃</);
  } finally {
    await vite.close();
  }
});

test("the roadmap shell exposes three views and contextual stage creation", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { RoadmapView } = await vite.ssrLoadModule(
      "/src/components/RoadmapSurfaces.tsx",
    );
    const markup = renderToStaticMarkup(
      React.createElement(RoadmapView, {
        userId: "00000000-0000-4000-8000-000000000001",
        projects: [{
          id: "00000000-0000-4000-8000-000000000002",
          name: "Web launch",
          color: "#2563EB",
        }],
        selectedProjectId: "00000000-0000-4000-8000-000000000002",
        today: "2026-07-30",
        onProjectChange: () => undefined,
        onRequestCreateTask: () => undefined,
        onEditTask: () => undefined,
        onCompleteTask: () => undefined,
        onStartTask: () => undefined,
        currentTimer: null,
      }),
    );

    assert.match(markup, /aria-label="로드맵 보기"/);
    assert.match(markup, />보드</);
    assert.match(markup, />길</);
    assert.match(markup, />테이블</);
    // Creation lives in one outlined "추가" menu button; the menu itself is
    // only rendered while open, and the old black toolbar button is gone.
    assert.match(markup, /class="roadmap-add-menu-button"[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"/);
    assert.match(markup, />추가</);
    assert.doesNotMatch(markup, /role="menu"/);
    assert.doesNotMatch(markup, /roadmap-add-stage-button/);
    assert.doesNotMatch(markup, /roadmap-import-link/);
    assert.doesNotMatch(markup, /role="dialog"/);
  } finally {
    await vite.close();
  }
});

test("an empty roadmap offers the server AI only while plan generation is on", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { RoadmapView } = await vite.ssrLoadModule(
      "/src/components/RoadmapSurfaces.tsx",
    );
    const { FeatureFlagsContext } = await vite.ssrLoadModule(
      "/src/featureFlags.ts",
    );
    const view = React.createElement(RoadmapView, {
      userId: "00000000-0000-4000-8000-000000000001",
      projects: [],
      selectedProjectId: null,
      today: "2026-12-07",
      onProjectChange: () => undefined,
      onRequestCreateTask: () => undefined,
      onEditTask: () => undefined,
      onCompleteTask: () => undefined,
      onStartTask: () => undefined,
      currentTimer: null,
    });
    const withFlags = (planGeneration) => renderToStaticMarkup(
      React.createElement(
        FeatureFlagsContext.Provider,
        { value: { pushReminders: false, planGeneration } },
        view,
      ),
    );

    for (const markup of [renderToStaticMarkup(view), withFlags(false)]) {
      assert.match(
        markup,
        /<a class="roadmap-import-link" href="\/import">계획 가져오기<\/a>/,
      );
      assert.doesNotMatch(markup, /AI로 계획 만들기|import#paste/);
    }

    const on = withFlags(true);
    assert.match(
      on,
      /<a class="roadmap-empty-primary" href="\/import">AI로 계획 만들기<\/a>/,
    );
    assert.match(
      on,
      /<a class="roadmap-import-link" href="\/import#paste">만든 계획 가져오기<\/a>/,
    );
    assert.match(on, /목표와 쓸 수 있는 시간을 적으면 AI가 단계와 할 일, 날짜를 나눈 초안을 만들어요/);
    assert.doesNotMatch(on, />계획 가져오기</);
  } finally {
    await vite.close();
  }
});

test("roadmap periods surface context on Today and progress counts completed tasks only", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const {
      activeRoadmapProjects,
      buildRoadmapViewModel,
      isRoadmapLoadAbort,
      roadmapOverallProgress,
      roadmapProgress,
      roadmapStageIsActiveOnDate,
      resolveTodayRoadmapTask,
    } = await vite.ssrLoadModule("/src/components/RoadmapSurfaces.tsx");
    assert.deepEqual(roadmapProgress([
      { completed_at: "2026-07-30T10:00:00.000Z" },
      { completed_at: null },
      { completed_at: null },
    ]), { completed: 1, total: 3, percent: 33 });
    assert.deepEqual(roadmapOverallProgress([
      {
        completed_at: "2026-07-30T10:00:00.000Z",
        roadmap_stage_id: "00000000-0000-4000-8000-000000000003",
      },
      {
        completed_at: null,
        roadmap_stage_id: "00000000-0000-4000-8000-000000000003",
      },
      {
        completed_at: "2026-07-30T11:00:00.000Z",
        roadmap_stage_id: null,
      },
    ]), { completed: 1, total: 2, percent: 50 });
    const { ApiRequestAbortedError } = await vite.ssrLoadModule("/src/api.ts");
    const { taskScheduleFitsDateBounds } = await vite.ssrLoadModule(
      "/src/components/TaskSurfaces.tsx",
    );
    assert.equal(taskScheduleFitsDateBounds({
      scheduled_date: "2026-07-30",
      end_day_offset: 0,
    }, "2026-07-29", "2026-07-30"), true);
    assert.equal(taskScheduleFitsDateBounds({
      scheduled_date: "2026-07-30",
      end_day_offset: 1,
    }, "2026-07-29", "2026-07-30"), false);
    assert.equal(
      isRoadmapLoadAbort(new ApiRequestAbortedError()),
      true,
    );
    assert.equal(isRoadmapLoadAbort(new Error("network failed")), false);
    const unresolvedTask = { id: "task-state", version: 2, completed_at: null };
    const staleCompletedTask = {
      ...unresolvedTask,
      version: 1,
      completed_at: "2026-07-30T10:00:00.000Z",
    };
    const optimisticCompletedTask = {
      ...unresolvedTask,
      completed_at: "2026-07-30T10:00:00.000Z",
    };
    assert.equal(
      resolveTodayRoadmapTask(unresolvedTask, {
        [unresolvedTask.id]: staleCompletedTask,
      }),
      unresolvedTask,
    );
    assert.equal(
      resolveTodayRoadmapTask(unresolvedTask, {
        [unresolvedTask.id]: optimisticCompletedTask,
      }),
      optimisticCompletedTask,
    );
    assert.equal(roadmapStageIsActiveOnDate({
      start_date: "2026-07-29",
      target_date: "2026-08-02",
    }, "2026-07-31"), true);
    assert.equal(roadmapStageIsActiveOnDate({
      start_date: "2026-08-01",
      target_date: "2026-08-02",
    }, "2026-07-31"), false);
    const projectA = { id: "project-a", name: "Alpha", color: null };
    const projectB = { id: "project-b", name: "Beta", color: null };
    const stage = (id, projectId, title, position, startDate, targetDate) => ({
      id,
      project_id: projectId,
      title,
      description: "",
      start_date: startDate,
      target_date: targetDate,
      position,
      version: 1,
      created_at: "2026-07-01T00:00:00.000Z",
      updated_at: "2026-07-01T00:00:00.000Z",
    });
    const task = (id, projectId, stageId, position, completedAt = null) => ({
      id,
      project_id: projectId,
      roadmap_stage_id: stageId,
      roadmap_position: position,
      completed_at: completedAt,
    });
    const viewModelSnapshot = {
      project: projectA,
      stages: [
        stage("stage-v1", projectA.id, "Discover", 1, "2026-07-20", "2026-07-31"),
        stage("stage-v2", projectA.id, "Deliver", 2, "2026-08-01", "2026-08-10"),
      ],
      tasks: [
        {
          ...task("task-v2", projectA.id, "stage-v1", 2),
          scheduled_date: "2026-07-30",
          end_day_offset: 1,
        },
        {
          ...task(
            "task-v1",
            projectA.id,
            "stage-v1",
            1,
            "2026-07-28T10:00:00.000Z",
          ),
          scheduled_date: "2026-07-28",
          end_day_offset: 0,
        },
        {
          ...task(
            "task-v3",
            projectA.id,
            "stage-v2",
            1,
            "2026-08-02T10:00:00.000Z",
          ),
          scheduled_date: null,
          end_day_offset: 0,
        },
        {
          ...task(
            "task-unassigned",
            projectA.id,
            null,
            1,
            "2026-07-30T11:00:00.000Z",
          ),
          scheduled_date: null,
          end_day_offset: 0,
        },
      ],
    };
    const viewModel = buildRoadmapViewModel(viewModelSnapshot);
    assert.deepEqual(viewModel.stages.map((item) => item.id), [
      "stage-v1",
      "stage-v2",
    ]);
    assert.deepEqual(
      viewModel.tasksByStage.get("stage-v1").map((item) => item.id),
      ["task-v1", "task-v2"],
    );
    assert.deepEqual(viewModel.progressByStage.get("stage-v1"), {
      completed: 1,
      total: 2,
      percent: 50,
    });
    assert.deepEqual(viewModel.allProgress, {
      completed: 2,
      total: 3,
      percent: 67,
    });
    assert.equal(viewModel.activeStageId, "stage-v1");
    assert.equal(viewModel.activeStageIndex, 0);
    assert.equal(viewModel.completedStagePrefix, 0);
    assert.equal(viewModel.nextTask?.id, "task-v2", "skip completed tasks in the current stage");
    assert.equal(buildRoadmapViewModel(null).nextTask, null);
    assert.equal(buildRoadmapViewModel({
      ...viewModelSnapshot,
      tasks: viewModelSnapshot.tasks.map((item) => ({
        ...item, completed_at: "2026-09-16T00:00:00.000Z",
      })),
    }).nextTask, null, "a finished roadmap must not suggest completed work");
    assert.equal(buildRoadmapViewModel({
      ...viewModelSnapshot,
      tasks: [
        { ...viewModelSnapshot.tasks[0], id: "optimistic-pending", roadmap_position: 0 },
        ...viewModelSnapshot.tasks,
      ],
    }).nextTask?.id, "task-v2", "do not start a task before its create request finishes");
    assert.equal(buildRoadmapViewModel({
      ...viewModelSnapshot,
      tasks: [task("later-task", projectA.id, "stage-v2", 0)],
    }).nextTask, null, "an empty first stage must not skip ahead to a later stage");
    assert.deepEqual(viewModel.unassignedTasks.map((item) => item.id), [
      "task-unassigned",
    ]);

    let classificationReads = 0;
    const countedTasks = Array.from({ length: 500 }, (_, index) => {
      const countedTask = {
        id: `task-counted-${index}`,
        completed_at: null,
        roadmap_position: index,
        scheduled_date: null,
        end_day_offset: 0,
      };
      Object.defineProperty(countedTask, "roadmap_stage_id", {
        enumerable: true,
        get() {
          classificationReads += 1;
          return index % 2 ? "stage-v1" : "stage-v2";
        },
      });
      return countedTask;
    });
    buildRoadmapViewModel({
      project: projectA,
      stages: viewModelSnapshot.stages,
      tasks: countedTasks,
    });
    assert.equal(
      classificationReads,
      countedTasks.length,
      "each task should be classified into a stage exactly once",
    );
    const grouped = activeRoadmapProjects([{
      project: projectA,
      stages: [
        stage("stage-a2", projectA.id, "Build", 1, "2026-07-25", "2026-08-03"),
        stage("stage-a1", projectA.id, "Design", 2, "2026-07-20", "2026-08-01"),
      ],
      tasks: [
        task("task-a2", projectA.id, "stage-a2", 1),
        task("task-a1", projectA.id, "stage-a1", 1, "2026-07-30T10:00:00.000Z"),
      ],
    }, {
      project: projectB,
      stages: [
        stage("stage-b1", projectB.id, "Launch", 1, "2026-07-30", "2026-08-02"),
      ],
      tasks: [task("task-b1", projectB.id, "stage-b1", 1)],
    }], "2026-07-30");
    assert.deepEqual(grouped.map((group) => group.project.id), [
      "project-a",
      "project-b",
    ]);
    assert.deepEqual(grouped[0].stages.map((item) => item.stage.id), [
      "stage-a1",
      "stage-a2",
    ]);
    assert.equal(grouped[0].tasks.length, 2);
    assert.equal(grouped[1].stages.length, 1);
    const appSource = await readFile(
      new URL("../src/App.tsx", import.meta.url),
      "utf8",
    );
    const roadmapSource = await readFile(
      new URL("../src/components/RoadmapSurfaces.tsx", import.meta.url),
      "utf8",
    );
    const todayLoaderSource = await readFile(
      new URL("../src/todayRoadmapLoader.ts", import.meta.url),
      "utf8",
    );
    assert.match(appSource, /<TodayRoadmapFocus/);
    assert.match(appSource, /<DayPlanner/);
    assert.match(appSource, /roadmapContent=\{\(/);
    assert.match(todayLoaderSource, /dependencies\.todayRoadmaps\(request\.date/);
    assert.match(todayLoaderSource, /const FALLBACK_CONCURRENCY = 3/);
    assert.match(todayLoaderSource, /const flights = new Map/);
    assert.doesNotMatch(todayLoaderSource, /Promise\.allSettled/);
    assert.match(roadmapSource, /className="roadmap-task-focus"/);
    assert.match(roadmapSource, /void onStartTask\(item\)/);
    assert.doesNotMatch(roadmapSource, /roadmap-task-delete/);
    assert.match(roadmapSource, /t\("진행 중인 로드맵"\)/);
    assert.match(roadmapSource, /roadmapProgress\(resolvedTasks\)/);
    assert.match(roadmapSource, /className="task-check today-roadmap-task-check"/);
    assert.match(roadmapSource, /onCompleteTask\(\s*task,\s*event\.target\.checked/);
    assert.match(appSource, /<TodayRoadmapFocus[\s\S]*?onCompleteTask=\{completeTask\}/);
    assert.doesNotMatch(roadmapSource, /today-roadmap-percent/);
    assert.match(appSource, /onRequestCreateTask=\{openRoadmapTaskComposer\}/);
    assert.match(roadmapSource, /t\("계획일"\)/);
    assert.match(roadmapSource, /t\("예상 소요"\)/);
    assert.match(roadmapSource, /capabilities\.roadmap_stage_update/);
    assert.match(roadmapSource, /aria-current=\{current \? "step"/);
    assert.match(roadmapSource, /inlineRoadmapPath && selected/);
  } finally {
    await vite.close();
  }
});

test("the new project composer counts its name like the server", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { ProjectComposerDialog } = await vite.ssrLoadModule(
      "/src/components/AppChrome.tsx",
    );
    const { TEXT_LIMITS } = await vite.ssrLoadModule(
      "/supabase/functions/_shared/data-contract.ts",
    );
    const markup = renderToStaticMarkup(
      React.createElement(ProjectComposerDialog, {
        open: true,
        busy: false,
        onClose: () => undefined,
        onCreate: async () => false,
      }),
    );
    const input = markup.match(/<input[^>]*id="new-project-name"[^>]*>/)?.[0];
    const maximum = TEXT_LIMITS.projectName;

    assert.equal(maximum, 120);
    assert.ok(input);
    assert.match(input, /required=""/);
    // A maxlength counts UTF-16 units of the untrimmed text: it refused 61
    // emoji the server accepts. The limit is checked in code instead.
    assert.doesNotMatch(input, /maxlength/i);
    assert.match(input, /aria-invalid="false"/);
    assert.match(input, /aria-describedby="new-project-name-help"/);
    assert.match(
      markup,
      new RegExp(
        `<span aria-label="0자, 최대 ${maximum}자">0(?:<!-- -->)?/(?:<!-- -->)?${maximum}</span>`,
      ),
    );
    assert.match(markup, /<button type="submit"[^>]*disabled=""/);
  } finally {
    await vite.close();
  }
});
