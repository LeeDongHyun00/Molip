// Browser-side fakes for the Web Push specs. Chromium's real service worker
// registers /sw.js from the preview server, but the permission prompt and
// the push service are replaced, so a run never contacts Google, Apple,
// Mozilla or Microsoft. Every call lands in window.__pushLog in order.

import { readFile } from "node:fs/promises";

import {
  BROWSER_PUSH_ENDPOINT,
  SUPABASE_URL,
  VAPID_PUBLIC_KEY,
} from "./backend.mjs";

export const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

/** Runs in the page before any of its scripts. */
function fakeBrowserPush({
  permission,
  prompt,
  subscribed,
  pushManager,
  vapidKey,
  endpoint,
}) {
  const log = [];
  window.__pushLog = log;
  const toBase64Url = (value) => {
    const bytes = ArrayBuffer.isView(value)
      ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      : new Uint8Array(value);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll("+", "-").replaceAll("/", "_")
      .replace(/=+$/, "");
  };
  const fromBase64Url = (value) =>
    Uint8Array.from(
      atob(
        value.replaceAll("-", "+").replaceAll("_", "/")
          + "=".repeat((4 - (value.length % 4)) % 4),
      ),
      (character) => character.charCodeAt(0),
    );

  // The API calls of the push flow, so their order against the browser
  // calls is visible.
  const fetchImplementation = window.fetch;
  window.fetch = function (input, init) {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.includes("/push/")) {
      const method = (init?.method ?? "GET").toUpperCase();
      log.push(`fetch ${method} ${url.pathname.replace(/^.*\/api\/v1/, "")}`);
    }
    return fetchImplementation.call(this, input, init);
  };

  const register = ServiceWorkerContainer.prototype.register;
  ServiceWorkerContainer.prototype.register = function (url, options) {
    log.push(`register ${url} ${options?.scope} ${options?.updateViaCache}`);
    return register.call(this, url, options);
  };

  let currentPermission = permission;
  function Notification() {
    throw new TypeError("Illegal constructor");
  }
  Object.defineProperty(Notification, "permission", {
    get: () => currentPermission,
  });
  Notification.requestPermission = async () => {
    log.push("requestPermission");
    currentPermission = prompt;
    return currentPermission;
  };
  Object.defineProperty(window, "Notification", {
    value: Notification,
    configurable: true,
    writable: true,
  });

  const p256dh = new Uint8Array(65).fill(7);
  p256dh[0] = 4;
  const auth = new Uint8Array(16).fill(9);
  let subscription = null;
  function fakeSubscription(key) {
    const value = {
      endpoint,
      expirationTime: null,
      options: {
        userVisibleOnly: true,
        applicationServerKey: Uint8Array.from(
          ArrayBuffer.isView(key)
            ? new Uint8Array(key.buffer, key.byteOffset, key.byteLength)
            : new Uint8Array(key),
        ).buffer,
      },
      getKey(name) {
        if (name === "p256dh") return p256dh.slice().buffer;
        return name === "auth" ? auth.slice().buffer : null;
      },
      async unsubscribe() {
        log.push("unsubscribe");
        if (subscription === value) subscription = null;
        return true;
      },
    };
    return value;
  }
  if (subscribed) subscription = fakeSubscription(fromBase64Url(vapidKey));
  PushManager.prototype.subscribe = async function (options) {
    log.push(
      `subscribe ${toBase64Url(options.applicationServerKey)} ${options.userVisibleOnly}`,
    );
    subscription = fakeSubscription(options.applicationServerKey);
    return subscription;
  };
  PushManager.prototype.getSubscription = async function () {
    return subscription;
  };
  // A browser without Web Push, or Safari in an iPhone tab.
  if (!pushManager) delete window.PushManager;
}

/**
 * `permission` is the starting Notification.permission and `prompt` what
 * the prompt answers. `subscribed` starts the device with a subscription made
 * for the fake server's key. `pushManager: false` removes Web Push.
 */
export async function installFakePush(page, options = {}) {
  await page.addInitScript(fakeBrowserPush, {
    permission: "default",
    prompt: "granted",
    subscribed: false,
    pushManager: true,
    vapidKey: VAPID_PUBLIC_KEY,
    endpoint: BROWSER_PUSH_ENDPOINT,
    ...options,
  });
}

export function pushLog(page) {
  return page.evaluate(() => [...(window.__pushLog ?? [])]);
}

export function workerScopes(page) {
  return page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistrations())
      .map((registration) => registration.scope)
  );
}

/** Registers /sw.js the way an earlier visit would have left it. */
export function registerWorkerDirectly(page) {
  return page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    return (await navigator.serviceWorker.ready).scope;
  });
}

/**
 * Leaves /sw.js registered from /privacy, which never mounts the app. On an
 * app page the start-up sync could run after the registration and send its
 * own PUT, or remove the worker, before the page under test loads.
 */
export async function leaveWorkerFromEarlierVisit(page) {
  await page.goto("/privacy");
  await registerWorkerDirectly(page);
}

/**
 * Serves the document with the Content-Security-Policy vercel.json deploys
 * (vite preview sends none). Only the Supabase host changes, to the fake
 * backend's, so the policy's worker-src is what the registration meets.
 */
export async function serveDeployedPolicy(page, baseURL) {
  const vercel = JSON.parse(
    await readFile(new URL("../../../vercel.json", import.meta.url), "utf8"),
  );
  const deployed = vercel.headers
    .flatMap((rule) => rule.headers)
    .find((header) => header.key === "Content-Security-Policy").value;
  const fakeHost = new URL(SUPABASE_URL).host;
  const policy = deployed.replaceAll("ttxlbrejhfgiqqdgmfpp.supabase.co", fakeHost);
  const appOrigin = new URL(baseURL).origin;
  await page.route(`${appOrigin}/**`, async (route) => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    return route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": policy },
    });
  });
  const violations = [];
  page.on("console", (message) => {
    if (
      message.type() === "error"
      && /Content Security Policy/i.test(message.text())
    ) {
      violations.push(message.text());
    }
  });
  return violations;
}
