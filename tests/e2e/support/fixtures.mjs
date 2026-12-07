import { test as base, expect } from "@playwright/test";

import {
  NOW,
  SESSION_STORAGE_KEY,
  createWorld,
  fakeSession,
  installBackend,
} from "./backend.mjs";

/**
 * `world` is the fake backend's state for one test, built from
 * `worldOptions` (for example `test.use({ worldOptions: EMPTY_ACCOUNT })`).
 * `signedIn` decides whether the page starts with a synthetic session in
 * storage.
 */
export const test = base.extend({
  signedIn: [true, { option: true }],
  worldOptions: [{}, { option: true }],
  world: async ({ worldOptions }, use) => {
    await use(createWorld(worldOptions));
  },
  page: async ({ page, world, signedIn, baseURL }, use, testInfo) => {
    // Time still runs after install; it only starts from a known instant.
    await page.clock.install({ time: new Date(NOW) });
    await installBackend(page, world, new URL(baseURL).origin);
    if (signedIn) {
      await page.addInitScript(
        ([key, value]) => {
          // Seed once per tab so a reload keeps whatever the app stored since.
          if (sessionStorage.getItem("browser-test-seeded")) return;
          localStorage.setItem(key, value);
          sessionStorage.setItem("browser-test-seeded", "1");
        },
        [SESSION_STORAGE_KEY, JSON.stringify(fakeSession(world))],
      );
    }

    await use(page);

    if (testInfo.status !== testInfo.expectedStatus) {
      // CI keeps no artifacts by default, so the request trail goes to stdout.
      console.log([
        `Requests of "${testInfo.title}":`,
        ...world.requests.map((line) => `  ${line}`),
        ...world.unhandled.map((line) => `  unhandled: ${line}`),
        ...world.blocked.map((line) => `  blocked: ${line}`),
      ].join("\n"));
    }
  },
});

export { expect };

/** Opens a signed-in view and waits until the workspace has rendered it. */
export async function openView(page, path) {
  await page.goto(path);
  await expect(page.locator("#main-content")).toBeVisible();
}

export function isPhone(testInfo) {
  return testInfo.project.name === "phone";
}

/** The start control differs by layout: the focus screen's own button on wide
 * screens, the dock at the bottom on a phone. Only one of them is rendered. */
export function focusStartButton(page) {
  return page.getByRole("button", { name: /집중 시작$/ });
}
