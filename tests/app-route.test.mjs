import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createServer } from "vite";

async function routeModule() {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  const module = await vite.ssrLoadModule("/src/appRoute.ts");
  return { vite, ...module };
}

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

test("every signed-in view has a stable path", async () => {
  const { vite, appRouteForPath, pathForAppRoute } = await routeModule();
  try {
    const views = [
      ["today", "/today"],
      ["inbox", "/find"],
      ["roadmap", "/roadmap"],
      ["calendar", "/calendar"],
      ["focus", "/focus"],
      ["settings", "/settings"],
    ];
    for (const [view, path] of views) {
      assert.equal(pathForAppRoute({ view, projectId: null }), path);
      assert.deepEqual(appRouteForPath(path), { view, projectId: null });
      assert.deepEqual(
        appRouteForPath(`${path}/`),
        { view, projectId: null },
        "a trailing slash resolves to the same view",
      );
    }
  } finally {
    await vite.close();
  }
});

test("a roadmap link round-trips its project", async () => {
  const { vite, appRouteForPath, pathForAppRoute } = await routeModule();
  try {
    const route = { view: "roadmap", projectId: PROJECT_ID };
    assert.equal(pathForAppRoute(route), `/roadmap/${PROJECT_ID}`);
    assert.deepEqual(appRouteForPath(`/roadmap/${PROJECT_ID}`), route);
    assert.deepEqual(
      appRouteForPath(`/roadmap/${PROJECT_ID.toUpperCase()}`),
      route,
      "a project id is normalised so one project has one URL",
    );
  } finally {
    await vite.close();
  }
});

test("public and unknown paths never resolve to a workspace view", async () => {
  const { vite, appRouteForPath, isAppRoutePath } = await routeModule();
  try {
    for (
      const path of [
        "/",
        "/login",
        "/privacy",
        "/terms",
        "/support",
        "/oauth/consent",
        "/today/extra",
        "/roadmap/not-a-uuid",
        "/roadmap/11111111-1111-4111-8111-111111111111/extra",
        "/focus/11111111-1111-4111-8111-111111111111",
      ]
    ) {
      assert.equal(appRouteForPath(path), null, path);
      assert.equal(isAppRoutePath(path), false, path);
    }
    assert.equal(isAppRoutePath("/today"), true);
  } finally {
    await vite.close();
  }
});

test("the workspace claims the address bar and history entries", async () => {
  const app = await readFile(
    new URL("../src/App.tsx", import.meta.url),
    "utf8",
  );

  // Entry adopts a deep link, later view changes push their own entry.
  assert.match(
    app,
    /if \(appRoutePathRef\.current === null\) \{[\s\S]*?const entryRoute = appRouteForPath\(window\.location\.pathname\)[\s\S]*?writeHistory\(pathForAppRoute\(entryRoute\), "replace"\)[\s\S]*?applyAppRouteRef\.current\(entryRoute\)/,
  );
  assert.match(
    app,
    /if \(appRoutePathRef\.current === appRoutePath\) return;\s*writeHistory\(appRoutePath, "push"\)/,
  );

  // Back and forward apply the URL without pushing a duplicate entry.
  assert.match(
    app,
    /addEventListener\("popstate", handleWorkspaceNavigation\)/,
  );
  assert.match(
    app,
    /appRoutePathRef\.current = pathForAppRoute\(route\);\s*applyAppRouteRef\.current\(route\)/,
  );

  // The applier is rebound every render so history never runs stale closures.
  assert.match(
    app,
    /applyAppRouteRef\.current = \(route: AppRoute\) => \{[\s\S]*?openProject\(route\.projectId\)[\s\S]*?navigateTo\(route\.view\)/,
  );

  // Signing out releases the workspace path.
  assert.match(
    app,
    /if \(session !== "authenticated"\) \{\s*appRoutePathRef\.current = null;/,
  );
});
