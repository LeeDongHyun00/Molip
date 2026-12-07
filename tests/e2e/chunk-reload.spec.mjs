import { expect, openView, test } from "./support/fixtures.mjs";

// Criterion 13 of #37: a chunk removed by a deploy reloads the tab once; when
// the reload does not help, the error screen stays instead of a reload loop.
// Only a 404 for the failed file counts as removed: offline or on a lost
// connection the tab keeps the error screen and does not reload.

const APP_CHUNK = /\/assets\/App-[\w-]+\.js$/;
const ERROR_HEADING = "화면을 불러오지 못했습니다";
const RELOAD_KEY = "molip:chunk-reload-at";

/**
 * Counts the documents this tab requests: the first visit plus reloads. A
 * history update inside the app is a navigation too, but it requests nothing.
 */
function countDocuments(page, baseURL) {
  const documents = { count: 0 };
  page.on("request", (request) => {
    if (
      request.isNavigationRequest()
      && request.frame() === page.mainFrame()
      && request.url().startsWith(baseURL)
    ) {
      documents.count += 1;
    }
  });
  return documents;
}

/**
 * Keeps every HEAD request each document sends, so a test can wait in the
 * page until the checks behind a reload decision have been answered.
 */
function recordChecks(page) {
  return page.addInitScript(() => {
    const send = window.fetch;
    window.chunkChecks = [];
    window.fetch = function (input, init) {
      const response = send.apply(this, arguments);
      if (init?.method === "HEAD") {
        window.chunkChecks.push({
          url: String(input),
          answered: response.then(() => undefined, () => undefined),
        });
      }
      return response;
    };
  });
}

/**
 * Waits until every check of this document has been answered and acted on,
 * and returns the checked URLs. The reload decision runs in the promise jobs
 * that follow an answer, so a task posted after the answers runs after it.
 */
function checksSettled(page) {
  return page.evaluate(async () => {
    await Promise.all(window.chunkChecks.map((check) => check.answered));
    await new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = resolve;
      channel.port2.postMessage(null);
    });
    return window.chunkChecks.map((check) => check.url);
  });
}

function reloadRecord(page) {
  return page.evaluate((key) => sessionStorage.getItem(key), RELOAD_KEY);
}

/**
 * Notes, numbered by document, when the error screen appears and when the
 * error boundary reports. The notes live in session storage, so a test can
 * still read what a document did after the tab reloaded.
 */
function recordErrorScreen(page) {
  return page.addInitScript(() => {
    const documentNumber =
      Number(sessionStorage.getItem("test:documents") ?? 0) + 1;
    sessionStorage.setItem("test:documents", String(documentNumber));
    const note = (what) => {
      const notes = JSON.parse(sessionStorage.getItem("test:notes") ?? "[]");
      notes.push(`${documentNumber}: ${what}`);
      sessionStorage.setItem("test:notes", JSON.stringify(notes));
    };
    window.addEventListener("molip:client-error", (event) => {
      if (event.detail.context.source === "react-error-boundary") note("report");
    });
    let shown = false;
    new MutationObserver(() => {
      if (!shown && document.getElementById("app-error-title")) {
        shown = true;
        note("error screen");
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

async function errorScreenNotes(page) {
  const notes = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("test:notes") ?? "[]")
  );
  return notes.sort();
}

test("a chunk missing once reloads the tab once and the app renders", async ({ page, baseURL }) => {
  const documents = countDocuments(page, baseURL);
  const checks = [];
  // The deploy removed the chunk the open document asks for; the reloaded
  // document gets the new build. The check for the file gets the same 404.
  await page.route(APP_CHUNK, (route) => {
    if (route.request().method() === "HEAD") checks.push(documents.count);
    return documents.count < 2
      ? route.fulfill({ status: 404, body: "" })
      : route.fallback();
  });
  // The reload can interrupt the first load, so do not wait for it.
  await page.goto("/today", { waitUntil: "commit" });

  await expect(page.locator("#main-content")).toBeVisible();
  expect(documents.count).toBe(2);
  expect(checks, "the first document checked the file before it reloaded")
    .toEqual([1]);
  await expect(page.getByRole("heading", { name: ERROR_HEADING })).toHaveCount(0);
  expect(await reloadRecord(page)).not.toBeNull();
});

test("a tab that reloads for a missing chunk shows neither the error screen nor a report", async ({ page, baseURL }) => {
  const documents = countDocuments(page, baseURL);
  await recordErrorScreen(page);
  // React logs every error a boundary catches. Holding the check until then
  // gives the first document every chance to show the error before it
  // reloads, whatever the timing of the machine.
  let boundaryCaught;
  const caught = new Promise((resolve) => {
    boundaryCaught = resolve;
  });
  page.on("console", (message) => {
    if (
      message.type() === "error"
      && message.text().includes("Failed to fetch dynamically imported module")
    ) {
      boundaryCaught();
    }
  });
  await page.route(APP_CHUNK, async (route) => {
    if (documents.count >= 2) return route.fallback();
    if (route.request().method() === "HEAD") await caught;
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("/today", { waitUntil: "commit" });

  await expect(page.locator("#main-content")).toBeVisible();
  expect(documents.count).toBe(2);
  expect(await errorScreenNotes(page)).toEqual([]);
});

test("a chunk that stays missing reloads once, then keeps the error screen", async ({ page, baseURL }) => {
  const documents = countDocuments(page, baseURL);
  await recordChecks(page);
  await recordErrorScreen(page);
  let chunkUrl = "";
  await page.route(APP_CHUNK, (route) => {
    chunkUrl = route.request().url();
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("/today", { waitUntil: "commit" });

  // The first document shows the loading screen until its reload lands, so
  // wait for the reload before looking for the error screen.
  await expect.poll(() => documents.count).toBe(2);
  await expect(page.getByRole("heading", { name: ERROR_HEADING })).toBeVisible();
  const recorded = await reloadRecord(page);
  expect(recorded).not.toBeNull();

  // Another failure within the minute: the server still says the file is
  // gone, so only the one-reload-per-minute rule keeps the tab here.
  await page.evaluate((url) => {
    const event = new Event("vite:preloadError", { cancelable: true });
    event.payload = new TypeError(
      `Failed to fetch dynamically imported module: ${url}`,
    );
    window.dispatchEvent(event);
  }, chunkUrl);
  expect(await checksSettled(page)).toEqual([chunkUrl, chunkUrl]);
  expect(await reloadRecord(page)).toBe(recorded);
  expect(documents.count).toBe(2);
  await expect(page.getByRole("heading", { name: ERROR_HEADING })).toBeVisible();
  // Only the page that stayed shows and reports the error.
  expect(await errorScreenNotes(page)).toEqual(["2: error screen", "2: report"]);
});

for (const [connection, answerCheck] of [
  ["a lost connection", (route) => route.abort("connectionreset")],
  // The file is there again, so the failure was the connection's.
  ["a connection that recovered", (route) => route.fallback()],
]) {
  test(`a chunk that fails on ${connection} keeps the error screen without a reload`, async ({ page, baseURL }) => {
    const documents = countDocuments(page, baseURL);
    await recordChecks(page);
    await recordErrorScreen(page);
    let chunkUrl = "";
    await page.route(APP_CHUNK, (route) => {
      if (route.request().method() === "HEAD") return answerCheck(route);
      chunkUrl = route.request().url();
      return route.abort("connectionreset");
    });
    await page.goto("/today", { waitUntil: "commit" });

    await expect(page.getByRole("heading", { name: ERROR_HEADING })).toBeVisible();
    expect(await checksSettled(page)).toEqual([chunkUrl]);
    expect(await reloadRecord(page)).toBeNull();
    expect(documents.count).toBe(1);
    await expect(page.getByRole("heading", { name: ERROR_HEADING })).toBeVisible();
    // The error is reported as it would be without the check.
    expect(await errorScreenNotes(page)).toEqual(["1: error screen", "1: report"]);
  });
}

test("an offline tab neither checks nor reloads", async ({ page, baseURL }) => {
  const documents = countDocuments(page, baseURL);
  await recordChecks(page);
  await openView(page, "/today");
  // index.html preloads the workspace chunk, so its link names the file.
  const chunkUrl = await page
    .locator('link[rel="modulepreload"][href*="/assets/App-"]')
    .evaluate((link) => link.href);

  await page.context().setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  // The listener decides before it would send anything, so the dispatch
  // returning is enough to read the outcome.
  await page.evaluate((url) => {
    const event = new Event("vite:preloadError", { cancelable: true });
    event.payload = new TypeError(
      `Failed to fetch dynamically imported module: ${url}`,
    );
    window.dispatchEvent(event);
  }, chunkUrl);
  expect(await checksSettled(page)).toEqual([]);
  expect(await reloadRecord(page)).toBeNull();
  expect(documents.count).toBe(1);
});
