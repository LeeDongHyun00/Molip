import assert from "node:assert/strict";
import test from "node:test";

import { createServer } from "vite";

test("create and timer writes send unique idempotency keys", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  const originalFetch = globalThis.fetch;
  const calls = [];

  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({}), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };
    const { api } = await vite.ssrLoadModule("/src/api.ts");

    await api.createProject("Project");
    await api.createTask({ title: "Task" });
    await api.timerAction("start", "00000000-0000-0000-0000-000000000001");
    await api.createProject("Retry project", null, "stable-project-retry-key");
    await api.createProject("Retry project", null, "stable-project-retry-key");

    assert.equal(calls.length, 5);
    const keys = calls.map(({ init }) => new Headers(init.headers).get("idempotency-key"));
    assert.ok(keys.every((key) => typeof key === "string" && key.length >= 8));
    assert.equal(new Set(keys.slice(0, 3)).size, 3);
    assert.deepEqual(keys.slice(3), ["stable-project-retry-key", "stable-project-retry-key"]);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});
