import assert from "node:assert/strict";
import test from "node:test";

import { createServer } from "vite";

process.env.VITE_SUPABASE_URL = "https://molip-test.supabase.co";
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";

const ORIGIN = "https://www.molip.app";
const SUBSCRIPTION_ID = "00000000-0000-4000-8000-0000000000cc";
// Synthetic points and secrets: never real keys.
const VAPID_BYTES = Uint8Array.from([
  4,
  ...Array.from({ length: 64 }, (_, index) => index + 1),
]);
const VAPID_KEY = Buffer.from(VAPID_BYTES).toString("base64url");
const P256DH = Uint8Array.from([4, ...new Array(64).fill(7)]);
const AUTH = new Uint8Array(16).fill(9);
const DESKTOP_CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IPAD_DESKTOP_MODE =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";

let vite;
let push;
let ApiError;
let ownerSequence = 0;

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  push = await vite.ssrLoadModule("/src/push.ts");
  ({ ApiError } = await vite.ssrLoadModule("/src/api.ts"));
});

test.after(async () => {
  await vite.close();
});

/** Each test signs in as its own owner, so the in-memory id never leaks. */
function nextOwner() {
  ownerSequence += 1;
  return `00000000-0000-4000-8000-${String(ownerSequence).padStart(12, "0")}`;
}

function base64Url(value) {
  const bytes = ArrayBuffer.isView(value)
    ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    : new Uint8Array(value);
  return Buffer.from(bytes).toString("base64url");
}

/**
 * A browser with Web Push whose calls land in `log`, in the order the code
 * made them. `prompt` is what the permission prompt answers.
 */
function fakeBrowser({
  permission = "default",
  prompt = "granted",
  registered = false,
  subscribed = false,
  subscriptionKey = VAPID_BYTES,
  expirationTime = null,
  ...overrides
} = {}) {
  const log = [];
  let currentPermission = permission;
  let subscription = null;
  const registrations = [];

  function makeSubscription(key) {
    const value = {
      endpoint: "https://fcm.googleapis.com/fcm/send/node-test-device",
      expirationTime,
      options: {
        userVisibleOnly: true,
        applicationServerKey: Uint8Array.from(
          ArrayBuffer.isView(key) ? key : new Uint8Array(key),
        ).buffer,
      },
      getKey(name) {
        if (name === "p256dh") return P256DH.slice().buffer;
        return name === "auth" ? AUTH.slice().buffer : null;
      },
      async unsubscribe() {
        log.push("unsubscribe");
        if (subscription === value) subscription = null;
        return true;
      },
    };
    return value;
  }

  function makeRegistration() {
    const registration = {
      scope: `${ORIGIN}/`,
      active: { scriptURL: `${ORIGIN}/sw.js` },
      waiting: null,
      installing: null,
      pushManager: {
        async getSubscription() {
          return subscription;
        },
        async subscribe(options) {
          log.push(
            `subscribe ${base64Url(options.applicationServerKey)} ${options.userVisibleOnly}`,
          );
          subscription = makeSubscription(options.applicationServerKey);
          return subscription;
        },
      },
      async unregister() {
        log.push("unregister");
        registrations.splice(registrations.indexOf(registration), 1);
        return true;
      },
    };
    return registration;
  }

  if (registered) registrations.push(makeRegistration());
  if (subscribed) subscription = makeSubscription(subscriptionKey);
  const browser = {
    serviceWorker: {
      async register(url, options) {
        log.push(`register ${url} ${options.scope} ${options.updateViaCache}`);
        if (registrations.length === 0) registrations.push(makeRegistration());
        return registrations[0];
      },
      async getRegistrations() {
        return [...registrations];
      },
      get ready() {
        return Promise.resolve(registrations[0]);
      },
    },
    notification: {
      get permission() {
        return currentPermission;
      },
      async requestPermission() {
        log.push("requestPermission");
        currentPermission = prompt;
        return currentPermission;
      },
    },
    pushManager: true,
    userAgent: DESKTOP_CHROME,
    maxTouchPoints: 0,
    standalone: false,
    secureContext: true,
    origin: ORIGIN,
    ...overrides,
  };
  return {
    browser,
    log,
    registrations,
    subscription: () => subscription,
  };
}

/** The API side: writes go to `log` too, so their order is checkable. */
function fakeServer(log, { deleteFailure = null } = {}) {
  const calls = [];
  return {
    calls,
    async putPushSubscription(input, options) {
      log.push("PUT");
      calls.push({ method: "PUT", input, options });
      return {
        id: SUBSCRIPTION_ID,
        created_at: "2026-12-07T01:00:00.000Z",
        updated_at: "2026-12-07T01:00:00.000Z",
      };
    },
    async deletePushSubscription(id, options) {
      log.push(`DELETE ${id}`);
      calls.push({ method: "DELETE", id, options });
      if (deleteFailure) throw deleteFailure;
    },
  };
}

test("support follows the browser, and iPhone or iPad Safari asks for the Home Screen", () => {
  const support = (options) => push.pushSupport(fakeBrowser(options).browser);
  assert.equal(support(), "default");
  assert.equal(support({ permission: "granted" }), "granted");
  assert.equal(support({ permission: "denied" }), "denied");
  assert.equal(support({ pushManager: false }), "unsupported");
  assert.equal(support({ notification: undefined }), "unsupported");
  assert.equal(support({ serviceWorker: undefined }), "unsupported");
  assert.equal(support({ secureContext: false }), "unsupported");
  // Safari in a tab has no PushManager; an app on the Home Screen has it.
  assert.equal(
    support({ userAgent: IPHONE_SAFARI, pushManager: false }),
    "ios-install",
  );
  assert.equal(
    support({ userAgent: IPAD_DESKTOP_MODE, maxTouchPoints: 5, pushManager: false }),
    "ios-install",
  );
  assert.equal(support({ userAgent: IPHONE_SAFARI, standalone: true }), "default");
  assert.equal(support({ userAgent: IPAD_DESKTOP_MODE, maxTouchPoints: 0 }), "default");
});

test("keys travel as unpadded base64url and the VAPID key must be a P-256 point", () => {
  assert.equal(push.bytesToBase64Url(VAPID_BYTES), VAPID_KEY);
  assert.equal(push.bytesToBase64Url(Uint8Array.from([251, 255]).buffer), "-_8");
  assert.deepEqual([...push.base64UrlToBytes("-_8")], [251, 255]);
  assert.deepEqual([...push.applicationServerKey(VAPID_KEY)], [...VAPID_BYTES]);
  for (const invalid of [
    VAPID_KEY.slice(1),
    Buffer.from(Uint8Array.from([5, ...VAPID_BYTES.slice(1)])).toString("base64url"),
    `${VAPID_KEY.slice(0, -1)}=`,
    `${VAPID_KEY.slice(0, -1)}+`,
  ]) {
    assert.throws(() => push.applicationServerKey(invalid), TypeError);
  }

  const { subscription } = fakeBrowser({
    subscribed: true,
    expirationTime: 1_765_000_000_123.9,
  });
  assert.deepEqual(push.subscriptionInput(subscription()), {
    endpoint: "https://fcm.googleapis.com/fcm/send/node-test-device",
    keys: { p256dh: base64Url(P256DH), auth: base64Url(AUTH) },
    expiration_time: 1_765_000_000_123,
  });
});

test("turning on asks inside the click, then registers, subscribes and sends one PUT", async () => {
  const owner = nextOwner();
  const device = fakeBrowser();
  const server = fakeServer(device.log);

  const pending = push.enablePush(owner, VAPID_KEY, {
    browser: device.browser,
    server,
  });
  // Nothing was awaited before the prompt, so it stays in the user gesture.
  assert.deepEqual(device.log, ["requestPermission"]);
  assert.equal(await pending, "subscribed");

  assert.deepEqual(device.log, [
    "requestPermission",
    "register /sw.js / none",
    `subscribe ${VAPID_KEY} true`,
    "PUT",
  ]);
  assert.deepEqual(server.calls[0].options, { expectedOwnerId: owner });
  assert.equal(server.calls[0].input.keys.p256dh, base64Url(P256DH));
  assert.deepEqual(
    await push.readPushDevice(VAPID_KEY, { browser: device.browser }),
    { support: "granted", subscribed: true },
  );
});

test("a refused or dismissed prompt stops before the worker, and unsupported devices are not asked", async () => {
  for (const [prompt, expected] of [["denied", "denied"], ["default", "default"]]) {
    const device = fakeBrowser({ prompt });
    const server = fakeServer(device.log);
    assert.equal(
      await push.enablePush(nextOwner(), VAPID_KEY, { browser: device.browser, server }),
      expected,
    );
    assert.deepEqual(device.log, ["requestPermission"]);
    assert.equal(device.registrations.length, 0);
  }
  for (const options of [
    { pushManager: false },
    { userAgent: IPHONE_SAFARI, pushManager: false },
  ]) {
    const device = fakeBrowser(options);
    assert.equal(
      await push.enablePush(nextOwner(), VAPID_KEY, {
        browser: device.browser,
        server: fakeServer(device.log),
      }),
      "unsupported",
    );
    assert.deepEqual(device.log, []);
  }
});

test("a subscription made with an earlier key is replaced and reads as off", async () => {
  const oldKey = Uint8Array.from([4, ...new Array(64).fill(3)]);
  const device = fakeBrowser({
    permission: "granted",
    registered: true,
    subscribed: true,
    subscriptionKey: oldKey,
  });
  assert.deepEqual(
    await push.readPushDevice(VAPID_KEY, { browser: device.browser }),
    { support: "granted", subscribed: false },
  );
  await push.enablePush(nextOwner(), VAPID_KEY, {
    browser: device.browser,
    server: fakeServer(device.log),
  });
  assert.deepEqual(device.log, [
    "requestPermission",
    "register /sw.js / none",
    "unsubscribe",
    `subscribe ${VAPID_KEY} true`,
    "PUT",
  ]);
});

test("turning off deletes on the server first, then unsubscribes and unregisters", async () => {
  const owner = nextOwner();
  const device = fakeBrowser();
  const server = fakeServer(device.log);
  await push.enablePush(owner, VAPID_KEY, { browser: device.browser, server });
  device.log.length = 0;

  await push.disablePush(owner, { browser: device.browser, server });
  assert.deepEqual(device.log, [
    `DELETE ${SUBSCRIPTION_ID}`,
    "unsubscribe",
    "unregister",
  ]);
  assert.deepEqual(server.calls.at(-1).options, { expectedOwnerId: owner });
  assert.equal(device.registrations.length, 0);
});

test("turning off recovers a lost id with one PUT and treats a missing row as gone", async () => {
  const device = fakeBrowser({
    permission: "granted",
    registered: true,
    subscribed: true,
  });
  const server = fakeServer(device.log, {
    deleteFailure: new ApiError(404, {
      error: { code: "not_found", message: "Push subscription" },
    }),
  });
  await push.disablePush(nextOwner(), { browser: device.browser, server });
  assert.deepEqual(device.log, [
    "PUT",
    `DELETE ${SUBSCRIPTION_ID}`,
    "unsubscribe",
    "unregister",
  ]);
});

test("a failed server delete leaves the device on for another try", async () => {
  const owner = nextOwner();
  const device = fakeBrowser();
  const server = fakeServer(device.log, {
    deleteFailure: new ApiError(500, { error: { code: "internal_error" } }),
  });
  await push.enablePush(owner, VAPID_KEY, { browser: device.browser, server });
  device.log.length = 0;

  await assert.rejects(push.disablePush(owner, { browser: device.browser, server }));
  assert.deepEqual(device.log, [`DELETE ${SUBSCRIPTION_ID}`]);
  assert.notEqual(device.subscription(), null);
  assert.equal(device.registrations.length, 1);
});

test("start-up sends a granted subscription once and never prompts", async () => {
  const owner = nextOwner();
  const device = fakeBrowser({
    permission: "granted",
    registered: true,
    subscribed: true,
  });
  const server = fakeServer(device.log);
  await push.syncPushOnStart(owner, true, { browser: device.browser, server });
  assert.deepEqual(device.log, ["PUT"]);
  assert.deepEqual(server.calls[0].options, { expectedOwnerId: owner });

  // Without permission, a subscription or a worker there is nothing to send.
  for (const options of [
    { permission: "default", registered: true, subscribed: true },
    { permission: "granted", registered: true },
    { permission: "granted", subscribed: true },
  ]) {
    const quiet = fakeBrowser(options);
    await push.syncPushOnStart(nextOwner(), true, {
      browser: quiet.browser,
      server: fakeServer(quiet.log),
    });
    assert.deepEqual(quiet.log, [], JSON.stringify(options));
  }
});

test("start-up with the feature off removes a leftover worker without the server", async () => {
  const device = fakeBrowser({
    permission: "granted",
    registered: true,
    subscribed: true,
  });
  const server = fakeServer(device.log);
  await push.syncPushOnStart(nextOwner(), false, { browser: device.browser, server });
  assert.deepEqual(device.log, ["unsubscribe", "unregister"]);
  assert.deepEqual(server.calls, []);
});

test("sign-out unsubscribes before the 3 s server delete, then unregisters", async () => {
  const owner = nextOwner();
  const device = fakeBrowser();
  const server = fakeServer(device.log);
  await push.enablePush(owner, VAPID_KEY, { browser: device.browser, server });
  device.log.length = 0;

  await push.pushOnSignOut(owner, { browser: device.browser, server });
  assert.deepEqual(device.log, [
    "unsubscribe",
    `DELETE ${SUBSCRIPTION_ID}`,
    "unregister",
  ]);
  assert.deepEqual(server.calls.at(-1).options, {
    expectedOwnerId: owner,
    timeoutMs: push.SIGN_OUT_DELETE_TIMEOUT_MS,
  });
  assert.equal(push.SIGN_OUT_DELETE_TIMEOUT_MS, 3_000);
});

test("sign-out finishes locally when the server fails or the id is unknown", async () => {
  const owner = nextOwner();
  const failing = fakeBrowser();
  const server = fakeServer(failing.log, {
    deleteFailure: new Error("offline"),
  });
  await push.enablePush(owner, VAPID_KEY, { browser: failing.browser, server });
  failing.log.length = 0;
  await push.pushOnSignOut(owner, { browser: failing.browser, server });
  assert.deepEqual(failing.log, [
    "unsubscribe",
    `DELETE ${SUBSCRIPTION_ID}`,
    "unregister",
  ]);

  // After a reload the id is gone: the device is still cleared, offline.
  const reloaded = fakeBrowser({
    permission: "granted",
    registered: true,
    subscribed: true,
  });
  await push.pushOnSignOut(nextOwner(), {
    browser: reloaded.browser,
    server: fakeServer(reloaded.log),
  });
  assert.deepEqual(reloaded.log, ["unsubscribe", "unregister"]);

  // Nothing registered: no browser change and no request.
  const empty = fakeBrowser();
  await push.pushOnSignOut(nextOwner(), {
    browser: empty.browser,
    server: fakeServer(empty.log),
  });
  await push.clearPushOnThisDevice({ browser: empty.browser });
  assert.deepEqual(empty.log, []);
});
