import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const KEY = "molip:chunk-reload-at";
const ORIGIN = "https://molip.test";
const CHUNK = `${ORIGIN}/assets/App-Old12345.js`;
const STYLESHEET = `${ORIGIN}/assets/LegalPage-Old12345.css`;
const ENTRY = `${ORIGIN}/assets/index-Old12345.js`;

/**
 * A window whose server answers each HEAD from `answers`: a status, an error
 * to reject with, or "hang" for a request that only ends when aborted. Any
 * other file is there (200). Timers only run when a test fires them.
 * `reloadPage` stands for the page a reload brings: a new window without
 * listeners, in the same tab, so session storage and the server carry over.
 */
async function withFakeWindow(run) {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  const previousWindow = globalThis.window;
  const values = new Map();
  const reloads = [];
  const checks = [];
  const answers = new Map();
  const timers = [];
  const openPage = () => Object.assign(new EventTarget(), {
    sessionStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
    },
    location: { origin: ORIGIN, reload: () => reloads.push(Date.now()) },
    navigator: { onLine: true },
    fetch(url, init) {
      checks.push({ url: String(url), method: init?.method, cache: init?.cache });
      const answer = answers.get(String(url)) ?? 200;
      if (answer === "hang") {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () =>
            reject(new DOMException("The operation was aborted.", "AbortError"))
          );
        });
      }
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve({ status: answer });
    },
    setTimeout(callback, delay) {
      timers.push({ callback, delay, cleared: false });
      return timers.length;
    },
    clearTimeout(id) {
      if (timers[id - 1]) timers[id - 1].cleared = true;
    },
  });
  globalThis.window = openPage();
  try {
    const module = await vite.ssrLoadModule("/src/chunkReload.ts");
    const load = (path) => vite.ssrLoadModule(path);
    const reloadPage = () => {
      globalThis.window = openPage();
    };
    await run({
      ...module,
      load,
      reloadPage,
      values,
      reloads,
      checks,
      answers,
      timers,
    });
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    await vite.close();
  }
}

/** The event Vite dispatches when a dynamic import or its CSS fails to load. */
function failChunkLoad(payload = chromiumImportError(CHUNK)) {
  const event = new Event("vite:preloadError", { cancelable: true });
  event.payload = payload;
  window.dispatchEvent(event);
  return event;
}

function chromiumImportError(url) {
  return new TypeError(`Failed to fetch dynamically imported module: ${url}`);
}

/** Lets the check's answer and the reload decision after it run. */
function settle() {
  return new Promise((resolve) => setImmediate(resolve));
}

test("a chunk the server reports gone reloads once and leaves a repeat within a minute to the error screen", async () => {
  await withFakeWindow(async ({ installChunkReload, reloadPage, values, reloads, checks, answers }) => {
    installChunkReload(ENTRY);
    answers.set(CHUNK, 404);

    const first = failChunkLoad();
    // Vite rethrows the import error only while the event is uncancelled;
    // that rethrow is what brings a repeated failure to the error boundary.
    assert.equal(first.defaultPrevented, false);
    assert.equal(reloads.length, 0, "nothing reloads before the server answers");
    await settle();
    assert.equal(reloads.length, 1);
    assert.ok(Number(values.get(KEY)) > 0, "the reload is recorded for the reloaded page");
    // The hashed files are cached for a year, so the cache must not answer.
    assert.deepEqual(checks, [{ url: CHUNK, method: "HEAD", cache: "no-store" }]);

    // The reloaded page installs its own listener; only the record is left.
    reloadPage();
    installChunkReload(ENTRY);
    const repeat = failChunkLoad();
    await settle();
    assert.equal(reloads.length, 1, "no second reload within 60 seconds");
    assert.equal(repeat.defaultPrevented, false);

    values.set(KEY, String(Date.now() - 59_000));
    failChunkLoad();
    await settle();
    assert.equal(reloads.length, 1);

    values.set(KEY, String(Date.now() - 61_000));
    failChunkLoad();
    await settle();
    assert.equal(reloads.length, 2, "a later deploy may reload the tab again");
  });
});

test("an offline tab neither checks nor reloads", async () => {
  await withFakeWindow(async ({ installChunkReload, values, reloads, checks, answers }) => {
    installChunkReload(ENTRY);
    answers.set(CHUNK, 404);
    window.navigator.onLine = false;

    const event = failChunkLoad();
    await settle();
    assert.equal(checks.length, 0);
    assert.equal(reloads.length, 0);
    assert.equal(values.has(KEY), false, "the reload of a later deploy stays available");
    assert.equal(event.defaultPrevented, false, "the error screen still shows");
  });
});

test("a file the server still has, or cannot serve, means the connection and keeps the error screen", async () => {
  await withFakeWindow(async ({ installChunkReload, values, reloads, checks, answers }) => {
    installChunkReload(ENTRY);

    for (const status of [200, 304, 410, 500, 503]) {
      answers.set(CHUNK, status);
      const event = failChunkLoad();
      await settle();
      assert.equal(reloads.length, 0, `a ${status} answer does not reload`);
      assert.equal(event.defaultPrevented, false);
    }
    assert.equal(checks.length, 5);
    assert.equal(values.has(KEY), false);
  });
});

test("a check that fails or never answers is a connection problem", async () => {
  await withFakeWindow(async ({ installChunkReload, values, reloads, answers, timers }) => {
    installChunkReload(ENTRY);

    answers.set(CHUNK, new TypeError("Failed to fetch"));
    failChunkLoad();
    await settle();
    assert.equal(reloads.length, 0, "a rejected request does not reload");
    assert.equal(timers.at(-1).cleared, true);

    answers.set(CHUNK, "hang");
    failChunkLoad();
    await settle();
    const timeout = timers.at(-1);
    assert.equal(timeout.delay, 5_000);
    assert.equal(timeout.cleared, false, "the check is still waiting");
    timeout.callback();
    await settle();
    assert.equal(reloads.length, 0, "an unanswered check gives up without a reload");
    assert.equal(values.has(KEY), false);
  });
});

test("a failure that names no file asks whether the running build is gone", async () => {
  await withFakeWindow(async ({ installChunkReload, reloads, checks, answers }) => {
    installChunkReload(ENTRY);

    // Safari's import error names no file.
    failChunkLoad(new TypeError("Importing a module script failed."));
    await settle();
    assert.equal(reloads.length, 0, "the entry is still deployed");
    // A file on another origin is never checked there.
    failChunkLoad(chromiumImportError("https://cdn.example/assets/App-Old12345.js"));
    await settle();
    assert.deepEqual(checks.map((check) => check.url), [ENTRY, ENTRY]);
    assert.equal(reloads.length, 0);

    answers.set(ENTRY, 404);
    failChunkLoad(new TypeError("Importing a module script failed."));
    await settle();
    assert.equal(reloads.length, 1, "a deploy removed the running build");
  });
});

test("a second load of a removed screen joins the first one's reload without the error screen", async () => {
  const consoleError = console.error;
  console.error = () => {};
  try {
    await withFakeWindow(async ({ installChunkReload, load, reloads, checks, answers }) => {
      const { reports, catchError } = await errorBoundary(load);
      installChunkReload(ENTRY);
      answers.set(STYLESHEET, 404);
      answers.set(CHUNK, 404);

      // The intro is loaded twice, as a prefetch and as the lazy screen.
      // Vite stops the first load at its failed stylesheet and skips that
      // stylesheet in the second, which then fails on the module itself.
      failChunkLoad(new Error(`Unable to preload CSS for ${STYLESHEET}`));
      const screenError = chromiumImportError(CHUNK);
      failChunkLoad(screenError);
      const caught = catchError(screenError);
      await settle();
      assert.deepEqual(checks.map((check) => check.url), [STYLESHEET, CHUNK]);
      assert.equal(reloads.length, 1, "the page reloads once");
      assert.equal(caught.screen(), "loading");
      assert.deepEqual(reports, [], "a page that is reloading reports nothing");

      // A check that settles while the page goes, here one whose request
      // fails, describes the leaving page too.
      const lateChunk = `${ORIGIN}/assets/Intro-Old12345.js`;
      answers.set(lateChunk, new TypeError("Failed to fetch"));
      const lateError = chromiumImportError(lateChunk);
      failChunkLoad(lateError);
      const late = catchError(lateError);
      await settle();
      assert.equal(late.screen(), "loading");
      assert.deepEqual(reports, []);
      assert.equal(reloads.length, 1);
    });
  } finally {
    console.error = consoleError;
  }
});

test("a check that cannot finish still ends in the error screen and its report", async () => {
  const consoleError = console.error;
  console.error = () => {};
  try {
    await withFakeWindow(async ({ installChunkReload, load, reloads, answers }) => {
      const { reports, catchError } = await errorBoundary(load);
      installChunkReload(ENTRY);
      answers.set(CHUNK, 404);
      window.setTimeout = () => {
        throw new TypeError("Timers are unavailable.");
      };

      const error = chromiumImportError(CHUNK);
      failChunkLoad(error);
      const caught = catchError(error);
      await settle();
      assert.equal(reloads.length, 0);
      assert.equal(caught.screen(), "error");
      assert.deepEqual(reports, ["react-error-boundary"]);
    });
  } finally {
    console.error = consoleError;
  }
});

test("the failed file is read from the error each browser and Vite raise", async () => {
  await withFakeWindow(async ({ failedChunkUrl }) => {
    assert.equal(failedChunkUrl(chromiumImportError(CHUNK)), CHUNK);
    assert.equal(
      failedChunkUrl(new TypeError(`error loading dynamically imported module: ${CHUNK}`)),
      CHUNK,
    );
    assert.equal(
      failedChunkUrl(new Error(`Unable to preload CSS for ${STYLESHEET}`)),
      STYLESHEET,
    );
    assert.equal(failedChunkUrl(new TypeError(`Could not load ${CHUNK}.`)), CHUNK);
    assert.equal(failedChunkUrl(`Failed to fetch dynamically imported module: ${CHUNK}`), CHUNK);
    assert.equal(failedChunkUrl(new TypeError("Importing a module script failed.")), null);
    assert.equal(failedChunkUrl(chromiumImportError("https://cdn.example/App.js")), null);
    assert.equal(failedChunkUrl(undefined), null);
  });
});

/**
 * Walks the error boundary through what React does when a child throws:
 * derive the state, commit, then componentDidCatch. Reports go to `reports`.
 */
async function errorBoundary(load) {
  const { default: ErrorBoundary } = await load("/src/ErrorBoundary.tsx");
  const { configureErrorReporting } = await load("/src/observability.ts");
  const reports = [];
  configureErrorReporting({
    enabled: true,
    send(event) {
      reports.push(event.context.source);
      return true;
    },
  });
  const loading = React.createElement("main", { "aria-busy": "true" }, "loading");
  /** Renders the error state; React commits it later, with `commit`. */
  function renderError(error) {
    const boundary = new ErrorBoundary({
      children: null,
      reloadingFallback: loading,
    });
    boundary.state = ErrorBoundary.getDerivedStateFromError(error);
    boundary.setState = (update) => {
      boundary.state = { ...boundary.state, ...update };
    };
    return {
      commit: () => boundary.componentDidCatch(error, { componentStack: "" }),
      screen: () => {
        const markup = renderToStaticMarkup(boundary.render());
        if (markup.includes("화면을 불러오지 못했습니다")) return "error";
        return markup.includes("loading") ? "loading" : markup;
      },
      retry: () => boundary.retry(),
    };
  }
  return {
    reports,
    renderError,
    catchError(error) {
      const rendered = renderError(error);
      rendered.commit();
      return rendered;
    },
  };
}

test("the error boundary shows loading and holds its report while the tab may still reload", async () => {
  const consoleError = console.error;
  console.error = () => {};
  try {
    await withFakeWindow(async ({ installChunkReload, load, reloadPage, values, reloads, answers }) => {
      const { reports, catchError, renderError } = await errorBoundary(load);
      installChunkReload(ENTRY);

      // A deploy removed the chunk: the page reloads without either.
      answers.set(CHUNK, 404);
      let error = chromiumImportError(CHUNK);
      failChunkLoad(error);
      let caught = catchError(error);
      assert.equal(caught.screen(), "loading", "the check has not answered yet");
      await settle();
      assert.equal(reloads.length, 1);
      assert.equal(caught.screen(), "loading");
      assert.deepEqual(reports, [], "a page that is reloading reports nothing");

      // The same failure on the reloaded page within the minute: no reload,
      // so the error screen and its report follow the check.
      reloadPage();
      installChunkReload(ENTRY);
      error = chromiumImportError(CHUNK);
      failChunkLoad(error);
      caught = catchError(error);
      assert.equal(caught.screen(), "loading");
      await settle();
      assert.equal(reloads.length, 1);
      assert.equal(caught.screen(), "error");
      assert.deepEqual(reports, ["react-error-boundary"]);
      // Retrying rethrows the same error, which is already decided, so the
      // error screen comes back at once instead of a loading flash.
      caught.retry();
      assert.equal(caught.screen(), "");
      assert.equal(catchError(error).screen(), "error");
      await settle();
      assert.deepEqual(reports, ["react-error-boundary", "react-error-boundary"]);

      // A file that is still there: the connection failed, as on main.
      values.clear();
      reports.length = 0;
      answers.set(CHUNK, 200);
      error = chromiumImportError(CHUNK);
      failChunkLoad(error);
      caught = catchError(error);
      await settle();
      assert.equal(caught.screen(), "error");
      assert.deepEqual(reports, ["react-error-boundary"]);
      assert.equal(reloads.length, 1);

      // React rendered while the check was open and commits after it ruled
      // out a reload: the commit must still bring the error screen.
      reports.length = 0;
      error = chromiumImportError(CHUNK);
      failChunkLoad(error);
      const rendered = renderError(error);
      assert.equal(rendered.screen(), "loading");
      await settle();
      rendered.commit();
      await settle();
      assert.equal(rendered.screen(), "error");
      assert.deepEqual(reports, ["react-error-boundary"]);
    });
  } finally {
    console.error = consoleError;
  }
});

test("without a chunk check the error boundary shows and reports the error at once", async () => {
  const consoleError = console.error;
  console.error = () => {};
  try {
    await withFakeWindow(async ({ installChunkReload, load, checks, answers }) => {
      const { reports, catchError } = await errorBoundary(load);
      installChunkReload(ENTRY);
      answers.set(CHUNK, 404);

      window.navigator.onLine = false;
      const offline = chromiumImportError(CHUNK);
      failChunkLoad(offline);
      assert.equal(catchError(offline).screen(), "error");
      assert.deepEqual(reports, ["react-error-boundary"]);

      assert.equal(catchError(new Error("render failed")).screen(), "error");
      assert.deepEqual(reports, ["react-error-boundary", "react-error-boundary"]);
      assert.equal(checks.length, 0);
    });
  } finally {
    console.error = consoleError;
  }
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
  await withFakeWindow(async ({ installChunkReload, reloads, answers }) => {
    installChunkReload(ENTRY);
    answers.set(CHUNK, 404);

    window.sessionStorage.setItem = () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
    failChunkLoad();
    await settle();
    assert.equal(reloads.length, 0, "a reload that cannot be recorded is skipped");

    Object.defineProperty(window, "sessionStorage", {
      get() {
        throw new DOMException("Access is denied.", "SecurityError");
      },
    });
    const event = failChunkLoad();
    await settle();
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
