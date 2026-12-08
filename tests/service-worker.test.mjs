import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

const projectRoot = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
);
const ORIGIN = "https://www.molip.app";
const WORKER_FILE = path.join(projectRoot, "public", "sw.js");
const TASK_TAG = "task-00000000-0000-4000-8000-000000000001";

/**
 * Runs public/sw.js the way a browser does, against a fake worker scope.
 * Objects the worker builds belong to the vm realm, so tests compare them
 * through JSON.
 */
async function loadWorker({ windows = [] } = {}) {
  const source = await readFile(WORKER_FILE, "utf8");
  const listeners = new Map();
  const calls = {
    shown: [],
    opened: [],
    claimed: 0,
    skippedWaiting: 0,
    cacheReads: 0,
    matchAll: null,
  };
  const scope = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener(type, listener) {
      assert.equal(listeners.has(type), false, `${type} has one listener`);
      listeners.set(type, listener);
    },
    skipWaiting: async () => {
      calls.skippedWaiting += 1;
    },
    registration: {
      showNotification: async (title, options) => {
        calls.shown.push(JSON.parse(JSON.stringify({ title, options })));
      },
    },
    clients: {
      claim: async () => {
        calls.claimed += 1;
      },
      matchAll: async (options) => {
        calls.matchAll = JSON.parse(JSON.stringify(options));
        return windows;
      },
      openWindow: async (url) => {
        calls.opened.push(url);
        return null;
      },
    },
  };
  const context = { self: scope, URL };
  // A worker that reached for the Cache API would read this global.
  Object.defineProperty(context, "caches", {
    get() {
      calls.cacheReads += 1;
      return undefined;
    },
  });
  vm.createContext(context);
  vm.runInContext(source, context, { filename: "sw.js" });

  async function dispatch(type, event = {}) {
    const pending = [];
    listeners.get(type)({
      ...event,
      waitUntil: (promise) => pending.push(promise),
    });
    await Promise.all(pending);
  }
  return { source, listeners, calls, dispatch };
}

function pushEvent(payload) {
  return {
    data: {
      json() {
        return typeof payload === "string" ? JSON.parse(payload) : payload;
      },
    },
  };
}

function clickEvent(url) {
  const event = { closed: 0 };
  event.notification = {
    data: { url },
    close() {
      event.closed += 1;
    },
  };
  return event;
}

/**
 * An open window. `focusable: false` is a window the worker may not focus
 * (the click's user activation has lapsed). navigate() is logged, so a test
 * sees it if the worker ever reloads a window.
 */
function windowClient(url, log, { focusable = true } = {}) {
  const client = {
    url,
    async focus() {
      if (!focusable) throw new TypeError("Not allowed to focus a window");
      log.push(`focus ${client.url}`);
      return client;
    },
    async navigate(target) {
      log.push(`navigate ${target}`);
      return client;
    },
    postMessage(message) {
      log.push(`post ${JSON.stringify(message)}`);
    },
  };
  return client;
}

function navigateMessage(url) {
  return `post ${JSON.stringify({ type: "molip:navigate", url })}`;
}

// Each opens Molip's Today view and nothing else: two reported escapes, where
// the path was resolved a second time against the origin, and their
// backslash, encoded and dot-segment variants.
const ESCAPES = [
  `${ORIGIN}//evil.example/x`,
  "//www.molip.app//www.molip.app//evil.example/x",
  `${ORIGIN}/\\evil.example/x`,
  "/\\evil.example/x",
  "\\\\evil.example/x",
  "/\t/evil.example/x",
  `${ORIGIN}/a/..//evil.example/x`,
  `${ORIGIN}/%2F%2Fevil.example/x`,
  `${ORIGIN}/%2fevil.example/x`,
  `${ORIGIN}/%5Cevil.example/x`,
  `${ORIGIN}/%5c%5cevil.example/x`,
  "/%2F/evil.example/x",
  "%2F%2Fevil.example/x",
  "//www.molip.app/today",
  `https://evil.example@www.molip.app/today`,
  "https://www.molip.app@evil.example/today",
  "https://example.com/today",
  "//example.com/today",
  "javascript:alert(1)",
  "",
  "   ",
  null,
  42,
];

test("the worker handles install, activate, push and clicks, and nothing else", async () => {
  const worker = await loadWorker();
  assert.deepEqual(
    [...worker.listeners.keys()].sort(),
    ["activate", "install", "notificationclick", "push"],
  );

  await worker.dispatch("install");
  await worker.dispatch("activate");
  assert.equal(worker.calls.skippedWaiting, 1);
  assert.equal(worker.calls.claimed, 1);

  await worker.dispatch("push", pushEvent({ title: "보고서 초안", body: "" }));
  await worker.dispatch("notificationclick", clickEvent("/today"));
  // No offline copy: every request still goes to the network.
  assert.equal(worker.calls.cacheReads, 0);
  assert.doesNotMatch(worker.source, /\bcaches\b/);
  assert.doesNotMatch(worker.source, /addEventListener\(\s*["']fetch["']/);
  assert.doesNotMatch(worker.source, /\bimportScripts\b|\bfetch\(/);
});

test("a push shows the reminder the server composed", async () => {
  const worker = await loadWorker();
  await worker.dispatch("push", pushEvent(JSON.stringify({
    v: 1,
    title: "보고서 초안",
    body: "오전 9:00에 시작해요",
    tag: TASK_TAG,
    url: "/today",
    lang: "ko",
  })));

  assert.deepEqual(worker.calls.shown, [{
    title: "보고서 초안",
    options: {
      body: "오전 9:00에 시작해요",
      icon: "/icons/icon-192.png",
      // The href the click opens as it is, never resolved again.
      data: { url: `${ORIGIN}/today` },
      tag: TASK_TAG,
      lang: "ko",
    },
  }]);
});

test("a payload that cannot be read still shows the app name with no body", async () => {
  const unreadable = [
    { data: null },
    pushEvent("{not json"),
    pushEvent(["보고서 초안"]),
    pushEvent({ title: 42, body: { text: "x" }, lang: "fr" }),
    pushEvent({ title: "   ", url: "https://example.com/today" }),
  ];
  for (const event of unreadable) {
    const worker = await loadWorker();
    await worker.dispatch("push", event);
    assert.deepEqual(worker.calls.shown, [{
      title: "몰입 Molip",
      options: {
        body: "",
        icon: "/icons/icon-192.png",
        data: { url: `${ORIGIN}/today` },
      },
    }]);
  }
});

test("a click focuses an open Molip window and asks it to route, without reloading it", async () => {
  const log = [];
  const worker = await loadWorker({
    windows: [
      windowClient("https://example.com/", log),
      windowClient(`${ORIGIN}/settings`, log),
    ],
  });
  const event = clickEvent(`${ORIGIN}/today`);
  await worker.dispatch("notificationclick", event);

  assert.equal(event.closed, 1);
  assert.deepEqual(worker.calls.matchAll, {
    type: "window",
    includeUncontrolled: true,
  });
  // navigate() would reload the page and drop unsaved input there.
  assert.deepEqual(log, [
    `focus ${ORIGIN}/settings`,
    navigateMessage(`${ORIGIN}/today`),
  ]);
  assert.deepEqual(worker.calls.opened, []);
  assert.doesNotMatch(worker.source, /\.navigate\(/);
});

test("a click opens Molip when no window of it is open", async () => {
  const log = [];
  const worker = await loadWorker({
    windows: [windowClient("https://example.com/", log)],
  });
  await worker.dispatch("notificationclick", clickEvent(`${ORIGIN}/today`));

  assert.deepEqual(worker.calls.opened, [`${ORIGIN}/today`]);
  assert.deepEqual(log, []);
});

test("a same-origin href is opened as it is", async () => {
  const href = `${ORIGIN}/roadmap?view=list#stage-2`;
  const worker = await loadWorker();
  await worker.dispatch("notificationclick", clickEvent(href));
  await worker.dispatch("notificationclick", clickEvent("/roadmap?view=list#stage-2"));
  assert.deepEqual(worker.calls.opened, [href, href]);
});

test("a click never leaves Molip's origin, whatever the payload's url", async () => {
  for (const url of ESCAPES) {
    // Through a push first, as a real reminder arrives: the click opens what
    // the push stored, which must not be resolved again.
    const pushed = await loadWorker();
    await pushed.dispatch("push", pushEvent({ title: "보고서 초안", url }));
    const [{ options }] = pushed.calls.shown;
    assert.equal(options.data.url, `${ORIGIN}/today`, String(url));
    await pushed.dispatch("notificationclick", clickEvent(options.data.url));
    assert.deepEqual(pushed.calls.opened, [`${ORIGIN}/today`], String(url));

    // And straight to the click, with a window open and without one.
    const direct = await loadWorker();
    await direct.dispatch("notificationclick", clickEvent(url));
    assert.deepEqual(direct.calls.opened, [`${ORIGIN}/today`], String(url));

    const log = [];
    const open = await loadWorker({ windows: [windowClient(`${ORIGIN}/find`, log)] });
    await open.dispatch("notificationclick", clickEvent(url));
    assert.deepEqual(
      log,
      [`focus ${ORIGIN}/find`, navigateMessage(`${ORIGIN}/today`)],
      String(url),
    );
    assert.deepEqual(open.calls.opened, []);
  }

  // Encoded twice, a path stays on Molip as written.
  const twice = await loadWorker();
  await twice.dispatch("notificationclick", clickEvent("/%252F%252Fevil.example/x"));
  assert.deepEqual(twice.calls.opened, [`${ORIGIN}/%252F%252Fevil.example/x`]);
});

test("a window that cannot be focused still gets the page, and no second window opens", async () => {
  const log = [];
  const worker = await loadWorker({
    windows: [windowClient(`${ORIGIN}/settings`, log, { focusable: false })],
  });
  await worker.dispatch("notificationclick", clickEvent(`${ORIGIN}/today`));
  assert.deepEqual(log, [navigateMessage(`${ORIGIN}/today`)]);
  assert.deepEqual(worker.calls.opened, []);
});

test("Vercel serves /sw.js from the build output and has browsers revalidate it", async () => {
  const vercel = JSON.parse(
    await readFile(path.join(projectRoot, "vercel.json"), "utf8"),
  );
  // Vite copies public/ into the build output. Vercel answers an existing
  // file before any rewrite, so the SPA fallback never replaces the worker.
  assert.ok((await stat(WORKER_FILE)).isFile());
  assert.equal(
    vercel.rewrites.some((rule) => rule.source === "/sw.js"),
    false,
  );
  assert.deepEqual(
    vercel.headers.find((rule) => rule.source === "/sw.js"),
    {
      source: "/sw.js",
      headers: [{ key: "Cache-Control", value: "no-cache" }],
    },
  );
  const policy = vercel.headers
    .flatMap((rule) => rule.headers)
    .find((header) => header.key === "Content-Security-Policy").value;
  const workerSources = policy.split(";")
    .map((directive) => directive.trim().split(/\s+/))
    .find(([name]) => name === "worker-src")
    ?.slice(1);
  assert.ok(workerSources?.includes("'self'"), "worker-src must allow /sw.js");
});

test("the Sites worker returns /sw.js as stored and never as the SPA shell", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "molip-sites-worker-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const generated = spawnSync(
    process.execPath,
    [path.join(projectRoot, "scripts", "create-sites-worker.mjs")],
    { cwd: directory, encoding: "utf8" },
  );
  assert.equal(generated.status, 0, generated.stderr);
  const { default: worker } = await import(
    pathToFileURL(path.join(directory, "dist", "server", "index.js")).href
  );

  const workerScript = "self.addEventListener('push', () => {});";
  let workerPresent = true;
  const requested = [];
  const env = {
    ASSETS: {
      async fetch(request) {
        const { pathname } = new URL(request.url);
        requested.push(pathname);
        if (pathname === "/sw.js" && workerPresent) {
          return new Response(workerScript, {
            headers: { "content-type": "text/javascript; charset=utf-8" },
          });
        }
        if (pathname === "/index.html") {
          return new Response("<!doctype html>", {
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }
        return new Response("Not found", { status: 404 });
      },
    },
  };
  // What a browser sends when it registers or updates the worker.
  const scriptRequest = () =>
    new Request(`${ORIGIN}/sw.js`, {
      headers: { accept: "*/*", "service-worker": "script" },
    });

  const served = await worker.fetch(scriptRequest(), env);
  assert.equal(served.status, 200);
  assert.match(served.headers.get("content-type"), /^text\/javascript/);
  assert.equal(served.headers.get("content-security-policy"), null);
  assert.equal(await served.text(), workerScript);

  // A build without the file answers 404, which a registration reports,
  // instead of an HTML page that would only fail on its MIME type.
  workerPresent = false;
  const missing = await worker.fetch(scriptRequest(), env);
  assert.equal(missing.status, 404);
  assert.deepEqual(requested, ["/sw.js", "/sw.js"]);
});
