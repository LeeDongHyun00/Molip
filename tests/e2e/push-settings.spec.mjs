import {
  BROWSER_PUSH_ENDPOINT,
  OTHER_USER_ID,
  PUSH_REMINDERS,
  PUSH_REMINDERS_WITH_DEVICE,
  VAPID_PUBLIC_KEY,
  failRequests,
} from "./support/backend.mjs";
import { expect, openView, test } from "./support/fixtures.mjs";
import {
  IPHONE_SAFARI,
  installFakePush,
  leaveWorkerFromEarlierVisit,
  pushLog,
  serveDeployedPolicy,
  workerScopes,
} from "./support/push.mjs";

const SECTION = "할 일 알림";
const RECEIVING = "이 기기에서 알림을 받고 있어요";
const OFF = "이 기기에서는 알림이 꺼져 있어요";
const BLOCKED =
  "브라우저에서 이 사이트의 알림이 차단되어 있어요. 브라우저 설정에서 허용한 뒤 다시 눌러 주세요.";
const UNSUPPORTED = "이 브라우저는 웹 알림을 지원하지 않아요";
const HOME_SCREEN =
  "iPhone과 iPad에서는 Safari 공유 메뉴의 '홈 화면에 추가'로 설치한 뒤 알림을 켤 수 있어요";
const SUBSCRIPTIONS_PUT = "PUT /push/subscriptions";
const TITLE_SWITCH = "알림에 할 일 제목 표시";

function section(page) {
  return page.getByRole("region", { name: SECTION });
}

function writes(world, line) {
  return world.writes.filter((write) => `${write.method} ${write.path}` === line);
}

test.describe("with reminders off on the server", () => {
  test("no screen shows reminder controls, registers a worker or asks for permission", async ({ page, world }) => {
    await installFakePush(page);
    for (const path of ["/today", "/find", "/roadmap", "/calendar", "/focus", "/settings"]) {
      await openView(page, path);
      await page.waitForLoadState("networkidle");
      expect(await pushLog(page), path).toEqual([]);
    }
    await expect(page.getByRole("heading", { name: "GPT 연결" })).toBeVisible();
    await expect(page.getByRole("heading", { name: SECTION })).toHaveCount(0);
    expect(await workerScopes(page)).toEqual([]);
    expect(world.requests.filter((line) => line.includes("/push/"))).toEqual([]);
  });

  test("a worker left from an earlier visit is removed when the app starts", async ({ page, world }) => {
    await leaveWorkerFromEarlierVisit(page);
    expect(await workerScopes(page)).toHaveLength(1);

    await openView(page, "/today");
    await expect.poll(() => workerScopes(page)).toEqual([]);
    expect(world.requests.filter((line) => line.includes("/push/"))).toEqual([]);
  });

  test.describe("signed out", () => {
    test.use({ signedIn: false });

    test("a worker left behind is removed on the landing page", async ({ page }) => {
      await leaveWorkerFromEarlierVisit(page);
      expect(await workerScopes(page)).toHaveLength(1);
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect.poll(() => workerScopes(page)).toEqual([]);
    });
  });
});

test.describe("with reminders on", () => {
  test.use({ worldOptions: { push: PUSH_REMINDERS } });

  test("turning on asks once, registers /sw.js, subscribes with the server key and sends one PUT", async ({ page, world, baseURL }) => {
    const violations = await serveDeployedPolicy(page, baseURL);
    await installFakePush(page);
    await openView(page, "/settings");
    const reminders = section(page);
    await expect(reminders.getByText(OFF)).toBeVisible();
    const enable = reminders.getByRole("button", { name: "알림 켜기" });
    await expect(enable).toBeEnabled();
    // Opening Settings reads the settings once and changes nothing else.
    expect(await pushLog(page)).toEqual(["fetch GET /push/settings"]);
    expect(await workerScopes(page)).toEqual([]);

    await enable.click();
    await expect(reminders.getByText(RECEIVING).first()).toBeVisible();
    expect(await pushLog(page)).toEqual([
      "fetch GET /push/settings",
      "requestPermission",
      "register /sw.js / none",
      `subscribe ${VAPID_PUBLIC_KEY} true`,
      `fetch ${SUBSCRIPTIONS_PUT}`,
    ]);
    expect(writes(world, SUBSCRIPTIONS_PUT)).toHaveLength(1);
    expect(writes(world, SUBSCRIPTIONS_PUT)[0].body).toEqual({
      endpoint: BROWSER_PUSH_ENDPOINT,
      keys: {
        p256dh: expect.stringMatching(/^[A-Za-z0-9_-]{87}$/),
        auth: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
      },
      expiration_time: null,
      // The click, unlike the start-up refresh, may create the row.
      refresh_only: false,
    });
    expect(await workerScopes(page)).toEqual([`${new URL(baseURL).origin}/`]);
    const [stored] = world.push.subscriptions;

    await reminders.getByRole("button", { name: "이 기기에서 알림 끄기" }).click();
    await expect(reminders.getByText(OFF).first()).toBeVisible();
    expect((await pushLog(page)).slice(5)).toEqual([
      `fetch DELETE /push/subscriptions/${stored.id}`,
      "unsubscribe",
    ]);
    await expect.poll(() => workerScopes(page)).toEqual([]);
    expect(world.push.subscriptions).toEqual([]);
    expect(violations).toEqual([]);
  });

  test("a refused prompt explains how to unblock and sends nothing", async ({ page, world }) => {
    await installFakePush(page, { prompt: "denied" });
    await openView(page, "/settings");
    const reminders = section(page);
    await reminders.getByRole("button", { name: "알림 켜기" }).click();
    await expect(reminders.getByText(BLOCKED)).toBeVisible();
    expect(await pushLog(page)).toEqual([
      "fetch GET /push/settings",
      "requestPermission",
    ]);
    expect(writes(world, SUBSCRIPTIONS_PUT)).toEqual([]);
    expect(await workerScopes(page)).toEqual([]);
  });

  test("the section names the push services and links the privacy policy", async ({ page }) => {
    await installFakePush(page);
    await openView(page, "/settings");
    const reminders = section(page);
    await expect(reminders.getByText(
      "알림을 켜 둔 할 일은 시작 전이나 시작 시각에 이 기기로 알려 드려요",
    )).toBeVisible();
    await expect(reminders.getByRole("switch", { name: TITLE_SWITCH }))
      .toHaveAccessibleDescription(
        "계정의 모든 기기에 적용돼요. 끄면 알림에 할 일 제목을 보내지 않아요",
      );
    await expect(reminders.getByText(
      "알림은 암호화되어 브라우저가 쓰는 푸시 서비스(Google, Apple, Mozilla, Microsoft 중 하나)를 거쳐 전달돼요",
    )).toBeVisible();
    await expect(reminders.getByRole("link", { name: "개인정보 처리방침" }))
      .toHaveAttribute("href", "/privacy");
  });

  test("a blocked site shows the same help before any click", async ({ page }) => {
    await installFakePush(page, { permission: "denied", prompt: "denied" });
    await openView(page, "/settings");
    await expect(section(page).getByText(BLOCKED)).toBeVisible();
    await expect(section(page).getByRole("button", { name: "알림 켜기" }))
      .toBeVisible();
  });

  test("a browser without Web Push says so and offers no button", async ({ page }) => {
    await installFakePush(page, { pushManager: false });
    await openView(page, "/settings");
    const reminders = section(page);
    await expect(reminders.getByText(UNSUPPORTED)).toBeVisible();
    await expect(reminders.getByRole("button", { name: "알림 켜기" })).toHaveCount(0);
  });

  test.describe("on an iPhone outside the Home Screen", () => {
    test.use({ userAgent: IPHONE_SAFARI });

    test("Safari is told to add Molip to the Home Screen first", async ({ page }) => {
      await installFakePush(page, { pushManager: false });
      await openView(page, "/settings");
      const reminders = section(page);
      await expect(reminders.getByText(HOME_SCREEN)).toBeVisible();
      // The guidance shows before the settings read; the switch only after it.
      await expect(
        reminders.getByRole("switch", { name: "알림에 할 일 제목 표시" }),
      ).toBeVisible();
      await expect(reminders.getByRole("button", { name: "알림 켜기" })).toHaveCount(0);
      expect(await pushLog(page)).toEqual(["fetch GET /push/settings"]);
    });
  });

  test("the task title switch saves once and rolls back when saving fails", async ({ page, world }) => {
    await installFakePush(page);
    await openView(page, "/settings");
    const titles = section(page).getByRole("switch", { name: TITLE_SWITCH });
    await expect(titles).toHaveAttribute("aria-checked", "true");

    await titles.click();
    await expect(titles).toHaveAttribute("aria-checked", "false");
    await expect(titles).toBeEnabled();
    expect(writes(world, "PATCH /push/settings").map((write) => write.body))
      .toEqual([{ show_task_title: false }]);
    expect(world.push.showTaskTitle).toBe(false);

    failRequests(world, "PATCH", "/push/settings", 500, { times: 1 });
    await titles.click();
    await expect(section(page).getByRole("alert"))
      .toHaveText("알림 설정을 저장하지 못했습니다.");
    await expect(titles).toHaveAttribute("aria-checked", "false");
    expect(world.push.showTaskTitle).toBe(false);
  });

  test("a reminder click in an open window routes it without a reload", async ({ page, baseURL }) => {
    await installFakePush(page);
    await openView(page, "/settings");
    await expect(section(page).getByRole("button", { name: "알림 켜기" })).toBeVisible();
    await page.evaluate(() => {
      window.__sameDocument = true;
    });
    const origin = new URL(baseURL).origin;
    // What public/sw.js posts after it focuses this window.
    const post = (url) =>
      page.evaluate((data) => {
        navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data }));
      }, { type: "molip:navigate", url });

    await post("https://evil.example/today");
    await post(`${origin}//evil.example/today`);
    await expect(page).toHaveURL(/\/settings$/);

    await post(`${origin}/today`);
    await expect(page).toHaveURL(/\/today$/);
    await expect(page.locator("#main-content")).toBeVisible();
    expect(await page.evaluate(() => window.__sameDocument)).toBe(true);
  });

  test.describe("in a browser another account turned reminders on in", () => {
    test.use({
      worldOptions: {
        push: {
          ...PUSH_REMINDERS,
          subscriptions: [{ endpoint: BROWSER_PUSH_ENDPOINT, user_id: OTHER_USER_ID }],
        },
      },
    });

    test("the start-up refresh clears the device and shows it off until a click", async ({ page, world }) => {
      const theirs = structuredClone(world.push.subscriptions);
      await installFakePush(page, { permission: "granted", subscribed: true });
      await leaveWorkerFromEarlierVisit(page);

      await openView(page, "/settings");
      const reminders = section(page);
      await expect.poll(() => workerScopes(page)).toEqual([]);
      await expect(reminders.getByText(OFF).first()).toBeVisible();
      const enable = reminders.getByRole("button", { name: "알림 켜기" });
      await expect(enable).toBeVisible();
      // One refresh, answered 404, and no other request about the device.
      expect(writes(world, SUBSCRIPTIONS_PUT).map((write) => write.body.refresh_only))
        .toEqual([true]);
      const log = await pushLog(page);
      expect(log.filter((line) => line.startsWith("fetch ") && !line.endsWith("/push/settings")))
        .toEqual([`fetch ${SUBSCRIPTIONS_PUT}`]);
      expect(log).toContain("unsubscribe");
      expect(log).not.toContain("requestPermission");
      // The other account's row did not move.
      expect(world.push.subscriptions).toEqual(theirs);

      // The click is what takes this browser over.
      await enable.click();
      await expect(reminders.getByText(RECEIVING).first()).toBeVisible();
      expect(writes(world, SUBSCRIPTIONS_PUT).map((write) => write.body.refresh_only))
        .toEqual([true, false]);
      expect(world.push.subscriptions.map(({ user_id, endpoint }) => ({ user_id, endpoint })))
        .toEqual([{ user_id: world.profile.id, endpoint: BROWSER_PUSH_ENDPOINT }]);
    });
  });
});

test.describe("with reminders on for a device the server already holds", () => {
  test.use({ worldOptions: { push: PUSH_REMINDERS_WITH_DEVICE } });

  test("a device that already allowed reminders syncs once at start and is cleared at sign-out", async ({ page, world }) => {
    const [held] = world.push.subscriptions;
    await installFakePush(page, { permission: "granted", subscribed: true });
    await leaveWorkerFromEarlierVisit(page);

    await openView(page, "/settings");
    await expect(section(page).getByText(RECEIVING)).toBeVisible();
    await expect.poll(() => writes(world, SUBSCRIPTIONS_PUT).length).toBe(1);
    // The refresh renews the row this account holds and never creates one.
    expect(writes(world, SUBSCRIPTIONS_PUT)[0].body.refresh_only).toBe(true);
    const [stored] = world.push.subscriptions;
    expect(stored.id).toBe(held.id);
    expect(await pushLog(page)).not.toContain("requestPermission");

    await page.getByRole("button", { name: "로그아웃" }).click();
    await expect.poll(() => workerScopes(page)).toEqual([]);
    // The delete starts together with the local clean-up, so neither waits
    // for the other and the worker can be gone before the row is.
    await expect.poll(() => world.push.subscriptions).toEqual([]);
    const log = await pushLog(page);
    expect(log).toContain(`fetch DELETE /push/subscriptions/${stored.id}`);
    expect(log).toContain("unsubscribe");
    expect(log).not.toContain("requestPermission");
    expect(writes(world, SUBSCRIPTIONS_PUT)).toHaveLength(1);
  });

  test("sign-out still clears the device when the server delete fails", async ({ page, world }) => {
    await installFakePush(page, { permission: "granted", subscribed: true });
    await leaveWorkerFromEarlierVisit(page);
    await openView(page, "/settings");
    await expect(section(page).getByText(RECEIVING)).toBeVisible();
    await expect.poll(() => writes(world, SUBSCRIPTIONS_PUT).length).toBe(1);
    const [stored] = world.push.subscriptions;
    failRequests(world, "DELETE", `/push/subscriptions/${stored.id}`, 500);

    await page.getByRole("button", { name: "로그아웃" }).click();
    await expect.poll(() => workerScopes(page)).toEqual([]);
    expect(await pushLog(page)).toContain("unsubscribe");
  });

  test("sign-out after the server turned reminders off still deletes the device", async ({ page, world }) => {
    await installFakePush(page, { permission: "granted", subscribed: true });
    await leaveWorkerFromEarlierVisit(page);
    await openView(page, "/settings");
    await expect(section(page).getByText(RECEIVING)).toBeVisible();
    await expect.poll(() => writes(world, SUBSCRIPTIONS_PUT).length).toBe(1);
    const [stored] = world.push.subscriptions;
    // Every other push route answers 404 from here on; the delete still works.
    world.push.enabled = false;

    await page.getByRole("button", { name: "로그아웃" }).click();
    await expect.poll(() => workerScopes(page)).toEqual([]);
    await expect.poll(() => world.push.subscriptions).toEqual([]);
    expect(await pushLog(page))
      .toContain(`fetch DELETE /push/subscriptions/${stored.id}`);
  });
});
