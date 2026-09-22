import assert from "node:assert/strict";
import test from "node:test";

import { createServer } from "vite";

function project(index) {
  return {
    id: `project-${index}`,
    name: `Project ${index}`,
    color: null,
  };
}

function snapshot(item) {
  return {
    project: item,
    stages: [],
    tasks: [],
  };
}

test("Today roadmap fallback is single-flight, priority-first, and concurrency bounded", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { createTodayRoadmapLoader } = await vite.ssrLoadModule(
      "/src/todayRoadmapLoader.ts",
    );
    const projects = Array.from({ length: 7 }, (_, index) => project(index));
    const starts = [];
    let capabilityCalls = 0;
    let activeRequests = 0;
    let maximumRequests = 0;
    let roadmapCalls = 0;
    const loader = createTodayRoadmapLoader({
      capabilities: async () => {
        capabilityCalls += 1;
        return {
          roadmap: true,
          roadmap_today: false,
          roadmap_stage_update: false,
        };
      },
      todayRoadmaps: async () => {
        throw new Error("canonical route should not be called");
      },
      roadmap: async (projectId) => {
        roadmapCalls += 1;
        starts.push(projectId);
        activeRequests += 1;
        maximumRequests = Math.max(maximumRequests, activeRequests);
        await new Promise((resolve) => setTimeout(resolve, 8));
        activeRequests -= 1;
        const item = projects.find((candidate) => candidate.id === projectId);
        return snapshot(item);
      },
      now: () => Date.now(),
    });
    const request = {
      userId: "user-a",
      date: "2026-08-01",
      projects,
      revision: 0,
      priorityProjectIds: ["project-5", "project-2"],
    };
    const firstProgress = [];
    const secondProgress = [];
    const [first, second] = await Promise.all([
      loader.load({
        ...request,
        onProgress: (progress) => firstProgress.push(progress.snapshots.length),
      }),
      loader.load({
        ...request,
        onProgress: (progress) => secondProgress.push(progress.snapshots.length),
      }),
    ]);

    assert.equal(capabilityCalls, 1);
    assert.equal(roadmapCalls, projects.length);
    assert.ok(maximumRequests <= 3);
    assert.deepEqual(starts.slice(0, 2), ["project-5", "project-2"]);
    assert.equal(first.snapshots.length, projects.length);
    assert.deepEqual(second.snapshots, first.snapshots);
    assert.ok(firstProgress.some((count) => count > 0 && count < projects.length));
    assert.ok(secondProgress.some((count) => count > 0 && count < projects.length));

    const cached = await loader.load(request);
    assert.equal(cached.cached, true);
    assert.equal(roadmapCalls, projects.length);
  } finally {
    await vite.close();
  }
});

test("Today roadmap fallback does not reuse stale project metadata", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { createTodayRoadmapLoader } = await vite.ssrLoadModule(
      "/src/todayRoadmapLoader.ts",
    );
    const initialProject = project(0);
    let currentProject = initialProject;
    let roadmapCalls = 0;
    const loader = createTodayRoadmapLoader({
      capabilities: async () => ({
        roadmap: true,
        roadmap_today: false,
        roadmap_stage_update: false,
      }),
      todayRoadmaps: async () => {
        throw new Error("canonical route should not be called");
      },
      roadmap: async () => {
        roadmapCalls += 1;
        return snapshot(currentProject);
      },
      now: () => Date.now(),
    });
    const base = {
      userId: "user-a",
      date: "2026-08-01",
      projects: [initialProject],
      revision: 0,
    };

    const initial = await loader.load(base);
    assert.equal(initial.snapshots[0].project.name, "Project 0");

    currentProject = {
      ...initialProject,
      name: "Renamed project",
      color: "#123456",
    };
    const refreshed = await loader.load({
      ...base,
      projects: [currentProject],
    });

    assert.equal(roadmapCalls, 2);
    assert.deepEqual(refreshed.snapshots[0].project, currentProject);
  } finally {
    await vite.close();
  }
});

test("Today roadmap force loads do not join warm non-force cache flights", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { createTodayRoadmapLoader } = await vite.ssrLoadModule(
      "/src/todayRoadmapLoader.ts",
    );
    const projects = [project(0)];
    let roadmapCalls = 0;
    const loader = createTodayRoadmapLoader({
      capabilities: async () => ({
        roadmap: true,
        roadmap_today: false,
        roadmap_stage_update: false,
      }),
      todayRoadmaps: async () => {
        throw new Error("canonical route should not be called");
      },
      roadmap: async () => {
        roadmapCalls += 1;
        return snapshot({
          ...projects[0],
          name: `Server project ${roadmapCalls}`,
        });
      },
      now: () => Date.now(),
    });
    const request = {
      userId: "user-a",
      date: "2026-08-01",
      projects,
      revision: 0,
    };

    await loader.load(request);
    const [cached, forced] = await Promise.all([
      loader.load(request),
      loader.load({ ...request, force: true }),
    ]);

    assert.equal(roadmapCalls, 2);
    assert.equal(cached.cached, true);
    assert.equal(cached.snapshots[0].project.name, "Server project 1");
    assert.equal(forced.cached, false);
    assert.equal(forced.snapshots[0].project.name, "Server project 2");
  } finally {
    await vite.close();
  }
});

test("Today roadmap canonical responses are cached without crossing user or date keys", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { createTodayRoadmapLoader } = await vite.ssrLoadModule(
      "/src/todayRoadmapLoader.ts",
    );
    const projects = [project(0)];
    let todayCalls = 0;
    const loader = createTodayRoadmapLoader({
      capabilities: async () => ({
        roadmap: true,
        roadmap_today: true,
        roadmap_stage_update: false,
      }),
      todayRoadmaps: async () => {
        todayCalls += 1;
        return { roadmaps: [snapshot(projects[0])] };
      },
      roadmap: async () => {
        throw new Error("legacy fallback should not be called");
      },
      now: () => Date.now(),
    });
    const base = {
      userId: "user-a",
      date: "2026-08-01",
      projects,
      revision: 0,
    };

    await loader.load(base);
    assert.equal((await loader.load(base)).cached, true);
    await loader.load({ ...base, date: "2026-08-02" });
    await loader.load({ ...base, userId: "user-b" });

    assert.equal(todayCalls, 3);
  } finally {
    await vite.close();
  }
});
