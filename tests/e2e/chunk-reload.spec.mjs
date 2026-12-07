import { expect, test } from "./support/fixtures.mjs";

// Criterion 13 of #37: a chunk removed by a deploy reloads the tab once; when
// the reload does not help, the error screen stays instead of a reload loop.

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

test("a chunk missing once reloads the tab once and the app renders", async ({ page, baseURL }) => {
  const documents = countDocuments(page, baseURL);
  // The deploy removed the chunk the open document asks for; the reloaded
  // document gets the new build.
  await page.route(APP_CHUNK, (route) =>
    documents.count < 2
      ? route.fulfill({ status: 404, body: "" })
      : route.fallback()
  );
  // The reload can interrupt the first load, so do not wait for it.
  await page.goto("/today", { waitUntil: "commit" });

  await expect(page.locator("#main-content")).toBeVisible();
  expect(documents.count).toBe(2);
  await expect(page.getByRole("heading", { name: ERROR_HEADING })).toHaveCount(0);
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), RELOAD_KEY),
  ).not.toBeNull();
});

test("a chunk that stays missing reloads once, then keeps the error screen", async ({ page, baseURL }) => {
  const documents = countDocuments(page, baseURL);
  await page.route(APP_CHUNK, (route) =>
    route.fulfill({ status: 404, body: "" })
  );
  await page.goto("/today", { waitUntil: "commit" });

  // The first document may paint the error screen before its reload lands,
  // so wait for the reload before looking at the screen.
  await expect.poll(() => documents.count).toBe(2);
  await expect(page.getByRole("heading", { name: ERROR_HEADING })).toBeVisible();

  // Another failure within the minute neither claims nor starts a reload. A
  // reload's document request follows the event only shortly after, so watch
  // for one during a bounded second instead of counting right away.
  const recorded = await page.evaluate(
    (key) => sessionStorage.getItem(key),
    RELOAD_KEY,
  );
  expect(recorded).not.toBeNull();
  const reloadRequested = page
    .waitForRequest(
      (request) =>
        request.isNavigationRequest() && request.frame() === page.mainFrame(),
      { timeout: 1_000 },
    )
    .then(() => true, () => false);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  });
  expect(await reloadRequested).toBe(false);
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), RELOAD_KEY),
  ).toBe(recorded);
  await expect(page.getByRole("heading", { name: ERROR_HEADING })).toBeVisible();
  expect(documents.count).toBe(2);
});
