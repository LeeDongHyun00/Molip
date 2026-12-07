import {
  api,
  isMissingEndpointError,
  type ApiRequestOptions,
  type PushSubscriptionInput,
  type PushSubscriptionRecord,
} from "./api";

/*
 * Web Push on this device. Only enablePush registers the service worker or
 * asks for permission, and only a click on "알림 켜기" calls it; everything
 * else reads what the browser already has or removes it.
 *
 * The server id of this device's subscription is the only state, and it is
 * kept in memory, never in browser storage. When it is lost (a reload), the
 * start-up PUT or the next upsert hands it back.
 */

export const SERVICE_WORKER_PATH = "/sw.js";
/** Sign-out waits this long for the server delete, then carries on. */
export const SIGN_OUT_DELETE_TIMEOUT_MS = 3_000;
const WORKER_ACTIVATION_TIMEOUT_MS = 10_000;

/**
 * unsupported: no Web Push in this browser. ios-install: iPhone or iPad
 * Safari, which offers it only to an app added to the Home Screen. The rest
 * is Notification.permission.
 */
export type PushSupport =
  | "unsupported"
  | "ios-install"
  | "denied"
  | "default"
  | "granted";

/** The browser surface this module uses. Tests pass their own. */
export interface PushBrowser {
  serviceWorker?: Pick<
    ServiceWorkerContainer,
    "register" | "getRegistrations" | "ready"
  >;
  notification?: {
    readonly permission: NotificationPermission;
    requestPermission(): Promise<NotificationPermission>;
  };
  pushManager: boolean;
  userAgent: string;
  maxTouchPoints: number;
  /** Opened from the Home Screen or as an installed app. */
  standalone: boolean;
  secureContext: boolean;
  origin: string;
}

/** The API calls this module makes. Tests pass their own. */
export interface PushServer {
  putPushSubscription(
    subscription: PushSubscriptionInput,
    options?: ApiRequestOptions,
  ): Promise<PushSubscriptionRecord>;
  deletePushSubscription(
    id: string,
    options?: ApiRequestOptions,
  ): Promise<void>;
}

export interface PushDependencies {
  browser?: PushBrowser;
  server?: PushServer;
}

export interface PushDeviceState {
  support: PushSupport;
  /** Permission is granted and a subscription for the current key exists. */
  subscribed: boolean;
}

export type EnablePushResult = "subscribed" | "denied" | "default" | "unsupported";

interface DeviceSubscription {
  ownerId: string;
  id: string;
  endpoint: string;
}

let deviceSubscription: DeviceSubscription | null = null;

export function currentPushBrowser(): PushBrowser {
  const hasWindow = typeof window !== "undefined";
  const browserNavigator = typeof navigator === "undefined"
    ? undefined
    : navigator as Navigator & { standalone?: boolean };
  return {
    serviceWorker: browserNavigator && "serviceWorker" in browserNavigator
      ? browserNavigator.serviceWorker
      : undefined,
    notification: hasWindow && "Notification" in window
      ? window.Notification
      : undefined,
    pushManager: hasWindow && "PushManager" in window,
    userAgent: browserNavigator?.userAgent ?? "",
    maxTouchPoints: browserNavigator?.maxTouchPoints ?? 0,
    standalone: hasWindow && (
      (typeof window.matchMedia === "function"
        && window.matchMedia("(display-mode: standalone)").matches)
      || browserNavigator?.standalone === true
    ),
    secureContext: hasWindow && window.isSecureContext === true,
    origin: hasWindow ? window.location.origin : "",
  };
}

function isAppleMobile(browser: PushBrowser): boolean {
  return /\b(?:iPhone|iPad|iPod)\b/.test(browser.userAgent)
    // iPadOS Safari presents itself as a Mac unless asked for mobile sites.
    || (/\bMacintosh\b/.test(browser.userAgent) && browser.maxTouchPoints > 1);
}

export function pushSupport(
  browser: PushBrowser = currentPushBrowser(),
): PushSupport {
  if (isAppleMobile(browser) && !browser.standalone) return "ios-install";
  if (
    !browser.secureContext
    || !browser.serviceWorker
    || !browser.pushManager
    || !browser.notification
  ) {
    return "unsupported";
  }
  const permission = browser.notification.permission;
  return permission === "granted" || permission === "denied"
    ? permission
    : "default";
}

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) {
    throw new TypeError("The value is not base64url");
  }
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export function bytesToBase64Url(value: ArrayBuffer | ArrayBufferView): string {
  const bytes = ArrayBuffer.isView(value)
    ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** The VAPID key as subscribe() takes it: an uncompressed P-256 point. */
export function applicationServerKey(vapidPublicKey: string): Uint8Array<ArrayBuffer> {
  const bytes = base64UrlToBytes(vapidPublicKey);
  if (bytes.length !== 65 || bytes[0] !== 0x04) {
    throw new TypeError("The VAPID public key is not a P-256 point");
  }
  return bytes;
}

/** PUT /push/subscriptions's body for a browser subscription. */
export function subscriptionInput(
  subscription: PushSubscription,
): PushSubscriptionInput {
  const p256dh = subscription.getKey("p256dh");
  const auth = subscription.getKey("auth");
  if (!p256dh || !auth) {
    throw new TypeError("The push subscription has no encryption keys");
  }
  const expires = subscription.expirationTime;
  return {
    endpoint: subscription.endpoint,
    keys: { p256dh: bytesToBase64Url(p256dh), auth: bytesToBase64Url(auth) },
    expiration_time: typeof expires === "number" && Number.isFinite(expires)
      ? Math.max(0, Math.floor(expires))
      : null,
  };
}

function madeWithKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const current = subscription.options?.applicationServerKey;
  // A browser that does not report the key keeps its subscription.
  if (!current) return true;
  const bytes = new Uint8Array(current);
  return bytes.length === key.length
    && bytes.every((byte, index) => byte === key[index]);
}

/** Registrations of /sw.js on this origin; there is no other worker. */
async function reminderRegistrations(
  browser: PushBrowser,
): Promise<ServiceWorkerRegistration[]> {
  if (!browser.serviceWorker) return [];
  const script = `${browser.origin}${SERVICE_WORKER_PATH}`;
  const registrations = await browser.serviceWorker.getRegistrations();
  return registrations.filter((registration) =>
    [registration.active, registration.waiting, registration.installing]
      .some((worker) => worker?.scriptURL === script)
  );
}

async function subscriptionOf(
  registration: ServiceWorkerRegistration | undefined,
): Promise<PushSubscription | null> {
  if (!registration?.pushManager) return null;
  try {
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("The service worker did not activate in time")),
      milliseconds,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function serverId(
  ownerId: string,
  subscription: PushSubscription,
  server: PushServer,
): Promise<string> {
  if (
    deviceSubscription?.ownerId === ownerId
    && deviceSubscription.endpoint === subscription.endpoint
  ) {
    return deviceSubscription.id;
  }
  const record = await server.putPushSubscription(
    subscriptionInput(subscription),
    { expectedOwnerId: ownerId },
  );
  deviceSubscription = { ownerId, id: record.id, endpoint: subscription.endpoint };
  return record.id;
}

/** What Settings shows for this device. Asks nothing and registers nothing. */
export async function readPushDevice(
  vapidPublicKey: string | null,
  dependencies: PushDependencies = {},
): Promise<PushDeviceState> {
  const browser = dependencies.browser ?? currentPushBrowser();
  const support = pushSupport(browser);
  if (support !== "granted") return { support, subscribed: false };
  const [registration] = await reminderRegistrations(browser);
  const subscription = await subscriptionOf(registration);
  if (!subscription) return { support, subscribed: false };
  let key: Uint8Array | null;
  try {
    key = vapidPublicKey === null ? null : applicationServerKey(vapidPublicKey);
  } catch {
    key = null;
  }
  return {
    support,
    // A subscription made with an earlier VAPID key no longer receives.
    subscribed: key === null || madeWithKey(subscription, key),
  };
}

/**
 * Turns reminders on for this device. Call it from the click itself: Safari
 * shows the permission prompt only inside a user gesture, so nothing is
 * awaited before requestPermission. The order is permission, worker,
 * subscription with the server's key, then one PUT.
 */
export async function enablePush(
  ownerId: string,
  vapidPublicKey: string,
  dependencies: PushDependencies = {},
): Promise<EnablePushResult> {
  const browser = dependencies.browser ?? currentPushBrowser();
  const server = dependencies.server ?? api;
  const support = pushSupport(browser);
  if (
    support === "unsupported"
    || support === "ios-install"
    || !browser.notification
    || !browser.serviceWorker
  ) {
    return "unsupported";
  }
  const key = applicationServerKey(vapidPublicKey);
  const permission = await browser.notification.requestPermission();
  if (permission !== "granted") {
    return permission === "denied" ? "denied" : "default";
  }
  await browser.serviceWorker.register(SERVICE_WORKER_PATH, {
    scope: "/",
    updateViaCache: "none",
  });
  const registration = await withTimeout(
    browser.serviceWorker.ready,
    WORKER_ACTIVATION_TIMEOUT_MS,
  );
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !madeWithKey(subscription, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
  const record = await server.putPushSubscription(
    subscriptionInput(subscription),
    { expectedOwnerId: ownerId },
  );
  deviceSubscription = { ownerId, id: record.id, endpoint: subscription.endpoint };
  return "subscribed";
}

/**
 * Turns reminders off for this device: the server row first, so a failure
 * leaves everything as it was for another try, then the browser's
 * subscription and the worker.
 */
export async function disablePush(
  ownerId: string,
  dependencies: PushDependencies = {},
): Promise<void> {
  const browser = dependencies.browser ?? currentPushBrowser();
  const server = dependencies.server ?? api;
  const registrations = await reminderRegistrations(browser);
  const subscription = await subscriptionOf(registrations[0]);
  if (subscription) {
    const id = await serverId(ownerId, subscription, server);
    try {
      await server.deletePushSubscription(id, { expectedOwnerId: ownerId });
    } catch (error) {
      // 404: the server already removed the row, or the feature is off there.
      if (!isMissingEndpointError(error)) throw error;
    }
    await subscription.unsubscribe();
  }
  deviceSubscription = null;
  await Promise.all(
    registrations.map((registration) => registration.unregister()),
  );
}

/**
 * Runs once when a signed-in workspace opens. With the feature on, a device
 * that already allowed notifications and holds a subscription sends it with
 * one PUT (which also moves it from another account that used it) and is
 * never asked for permission. With the feature off, a worker left behind is
 * removed.
 */
export async function syncPushOnStart(
  ownerId: string,
  enabled: boolean,
  dependencies: PushDependencies = {},
): Promise<void> {
  const browser = dependencies.browser ?? currentPushBrowser();
  const server = dependencies.server ?? api;
  const registrations = await reminderRegistrations(browser);
  if (registrations.length === 0) return;
  if (!enabled) {
    await clearPushOnThisDevice(dependencies);
    return;
  }
  if (browser.notification?.permission !== "granted") return;
  const subscription = await subscriptionOf(registrations[0]);
  if (!subscription) return;
  const record = await server.putPushSubscription(
    subscriptionInput(subscription),
    { expectedOwnerId: ownerId },
  );
  deviceSubscription = { ownerId, id: record.id, endpoint: subscription.endpoint };
}

/**
 * Sign-out, which matters most on a shared device. The browser's
 * subscription goes first because that needs no network: this account's
 * reminders stop arriving here even offline. Then the server row, for at most
 * SIGN_OUT_DELETE_TIMEOUT_MS, then the worker. Never throws.
 */
export async function pushOnSignOut(
  ownerId: string,
  dependencies: PushDependencies = {},
): Promise<void> {
  const browser = dependencies.browser ?? currentPushBrowser();
  const server = dependencies.server ?? api;
  const remembered = deviceSubscription?.ownerId === ownerId
    ? deviceSubscription
    : null;
  deviceSubscription = null;
  try {
    const registrations = await reminderRegistrations(browser);
    for (const registration of registrations) {
      const subscription = await subscriptionOf(registration);
      await subscription?.unsubscribe().catch(() => false);
    }
    if (remembered) {
      await server.deletePushSubscription(remembered.id, {
        expectedOwnerId: ownerId,
        timeoutMs: SIGN_OUT_DELETE_TIMEOUT_MS,
      }).catch(() => undefined);
    }
    await Promise.all(
      registrations.map((registration) =>
        registration.unregister().catch(() => false)
      ),
    );
  } catch {
    // Sign-out goes on. The signed-out app clears what is left on start.
  }
}

/**
 * Removes the subscription and the worker from this browser without calling
 * the server: for a signed-out app and for a deleted account, whose server
 * rows are already gone or unreachable.
 */
export async function clearPushOnThisDevice(
  dependencies: PushDependencies = {},
): Promise<void> {
  const browser = dependencies.browser ?? currentPushBrowser();
  deviceSubscription = null;
  const registrations = await reminderRegistrations(browser);
  for (const registration of registrations) {
    const subscription = await subscriptionOf(registration);
    await subscription?.unsubscribe().catch(() => false);
    await registration.unregister().catch(() => false);
  }
}
