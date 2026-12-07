import {
  PUSH_REMINDERS,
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
      endpoint: "https://fcm.googleapis.com/fcm/send/browser-test-device",
      keys: {
        p256dh: expect.stringMatching(/^[A-Za-z0-9_-]{87}$/),
        auth: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
      },
      expiration_time: null,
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
    const titles = section(page).getByRole("switch", { name: "알림에 할 일 제목 표시" });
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
      .toHaveText("서버에서 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    await expect(titles).toHaveAttribute("aria-checked", "false");
    expect(world.push.showTaskTitle).toBe(false);
  });

  test("a device that already allowed reminders syncs once at start and is cleared at sign-out", async ({ page, world }) => {
    await installFakePush(page, { permission: "granted", subscribed: true });
    await leaveWorkerFromEarlierVisit(page);

    await openView(page, "/settings");
    await expect(section(page).getByText(RECEIVING)).toBeVisible();
    await expect.poll(() => writes(world, SUBSCRIPTIONS_PUT).length).toBe(1);
    const [stored] = world.push.subscriptions;
    expect(await pushLog(page)).not.toContain("requestPermission");

    await page.getByRole("button", { name: "로그아웃" }).click();
    await expect.poll(() => workerScopes(page)).toEqual([]);
    const log = await pushLog(page);
    const deleted = `fetch DELETE /push/subscriptions/${stored.id}`;
    // Local first: the device stops receiving even if the request fails.
    expect(log).toContain("unsubscribe");
    expect(log.indexOf("unsubscribe")).toBeLessThan(log.indexOf(deleted));
    expect(log).not.toContain("requestPermission");
    expect(world.push.subscriptions).toEqual([]);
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
});
