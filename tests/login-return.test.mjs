import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

test("login restores a tab-local workspace destination once and rejects stale or unsafe destinations", async () => {
  const vite = await createServer({ appType: "custom", logLevel: "silent", server: { middlewareMode: true } });
  const previousWindow = globalThis.window;
  const values = new Map();
  globalThis.window = { sessionStorage: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  } };
  try {
    const { rememberLoginReturn, takeLoginReturn } = await vite.ssrLoadModule("/src/loginReturn.ts");
    const path = "/roadmap/11111111-1111-4111-8111-111111111111";
    rememberLoginReturn(path, 1000);
    rememberLoginReturn("/login", 1500);
    assert.deepEqual(takeLoginReturn(2000), { view: "roadmap", projectId: "11111111-1111-4111-8111-111111111111" });
    assert.equal(takeLoginReturn(2000), null, "intent is consumed once");
    for (const path of ["https://evil.example/roadmap", "//evil.example", "/oauth/consent", "/roadmap/not-a-uuid", "/login?next=https://evil.example"]) {
      rememberLoginReturn(path, 1000);
      assert.equal(takeLoginReturn(2000), null, path);
    }
    rememberLoginReturn("/roadmap", 1000);
    assert.equal(takeLoginReturn(1000 + 30 * 60 * 1000 + 1), null);
    rememberLoginReturn("/roadmap", 3000);
    assert.equal(takeLoginReturn(2000), null, "reject future timestamps");
    values.set("molip.loginReturn.v1", "broken JSON");
    assert.equal(takeLoginReturn(2000), null);
    window.sessionStorage.getItem = () => { throw new Error("storage blocked"); };
    assert.equal(takeLoginReturn(2000), null);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    await vite.close();
  }
});
