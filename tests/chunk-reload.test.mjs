import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createServer } from "vite";

const KEY = "molip:chunk-reload-at";

async function withFakeWindow(run) {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  const previousWindow = globalThis.window;
  const values = new Map();
  const reloads = [];
  globalThis.window = Object.assign(new EventTarget(), {
    sessionStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
    },
    location: { reload: () => reloads.push(Date.now()) },
  });
  try {
    const module = await vite.ssrLoadModule("/src/chunkReload.ts");
    await run({ ...module, values, reloads });
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    await vite.close();
  }
}

function failChunkLoad() {
  // The event Vite dispatches when a dynamic import or its CSS fails to load.
  const event = new Event("vite:preloadError", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

test("a missing chunk reloads once and leaves a repeat within a minute to the error screen", async () => {
  await withFakeWindow(async ({ installChunkReload, values, reloads }) => {
    installChunkReload();

    const first = failChunkLoad();
    assert.equal(reloads.length, 1);
    assert.ok(Number(values.get(KEY)) > 0, "the reload is recorded for the reloaded page");
    // Vite rethrows the import error only while the event is uncancelled;
    // that rethrow is what brings a repeated failure to the error boundary.
    assert.equal(first.defaultPrevented, false);

    const repeat = failChunkLoad();
    assert.equal(reloads.length, 1, "no second reload within 60 seconds");
    assert.equal(repeat.defaultPrevented, false);

    values.set(KEY, String(Date.now() - 59_000));
    failChunkLoad();
    assert.equal(reloads.length, 1);

    values.set(KEY, String(Date.now() - 61_000));
    failChunkLoad();
    assert.equal(reloads.length, 2, "a later deploy may reload the tab again");
  });
});

test("the reload window is 60 seconds from the recorded reload", async () => {
  await withFakeWindow(async ({ claimChunkReload, values }) => {
    assert.equal(claimChunkReload(1_000_000), true);
    assert.equal(values.get(KEY), "1000000");
    assert.equal(claimChunkReload(1_000_000 + 59_999), false);
    assert.equal(values.get(KEY), "1000000", "a refused reload keeps the record");
    assert.equal(claimChunkReload(1_000_000 + 60_000), true);
    assert.equal(values.get(KEY), "1060000");

    values.set(KEY, "not a timestamp");
    assert.equal(claimChunkReload(2_000_000), true);
    assert.equal(values.get(KEY), "2000000");
  });
});

test("blocked sessionStorage never reloads, so it cannot loop", async () => {
  await withFakeWindow(async ({ installChunkReload, reloads }) => {
    installChunkReload();

    window.sessionStorage.setItem = () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
    failChunkLoad();
    assert.equal(reloads.length, 0, "a reload that cannot be recorded is skipped");

    Object.defineProperty(window, "sessionStorage", {
      get() {
        throw new DOMException("Access is denied.", "SecurityError");
      },
    });
    const event = failChunkLoad();
    assert.equal(reloads.length, 0);
    assert.equal(event.defaultPrevented, false, "the error screen still shows");
  });
});

test("the entry listens for chunk failures before it starts any dynamic import", async () => {
  const entry = await readFile(new URL("../src/main.tsx", import.meta.url), "utf8");

  assert.match(entry, /^import \{ installChunkReload \} from "\.\/chunkReload";$/m);
  const install = entry.indexOf("installChunkReload();");
  assert.ok(install > 0);
  assert.ok(install < entry.indexOf('import("./App")'));
});
