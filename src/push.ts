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
 * start-up refresh hands it back.
 */

export const SERVICE_WORKER_PATH = "/sw.js";
/** Sign-out waits this long for the server delete, then carries on. */
export const SIGN_OUT_DELETE_TIMEOUT_MS = 3_000;
/**
 * Sign-out as a whole, browser calls included, gives up after this long so
 * logging out never hangs on a push API that does not answer.
 */
export const SIGN_OUT_TIMEOUT_MS = 5_000;
/** What public/sw.js posts to an open window when a reminder is clicked. */
export const REMINDER_NAVIGATE_MESSAGE = "molip:navigate";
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
    "register" | "getRegistrations"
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
const deviceListeners = new Set<() => void>();

/**
 * Calls `listener` after this module changed the device outside a Settings
 * click: the start-up refresh removed a subscription the server does not hold
 * for this account. Settings reads the device again. Returns the unsubscribe.
 */
export function onPushDeviceChange(listener: () => void): () => void {
  deviceListeners.add(listener);
  return () => {
    deviceListeners.delete(listener);
  };
}

function announceDeviceChange() {
  for (const listener of [...deviceListeners]) listener();
}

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

/**
 * PUT /push/subscriptions's body for a browser subscription. `refreshOnly` is
 * true for the start-up refresh, which may only renew a row this account
 * already holds, and false for the "알림 켜기" click.
 */
export function subscriptionInput(
  subscription: PushSubscription,
  refreshOnly: boolean,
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
    refresh_only: refreshOnly,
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

/** Resolves when `work` settles or after `milliseconds`, whichever is first. */
function settleWithin(work: Promise<unknown>, milliseconds: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    work.catch(() => undefined).finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });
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

/**
 * The registration once it has an active worker, which subscribe() needs.
 * This waits on what register() returned rather than on
 * navigator.serviceWorker.ready: Chromium never resolves ready on a page
 * whose controlling registration was unregistered and registered again,
 * which is what "알림 켜기" does after the start-up refresh cleared the
 * device.
 */
function whenActive(
  registration: ServiceWorkerRegistration,
): Promise<ServiceWorkerRegistration> {
  if (registration.active) return Promise.resolve(registration);
  const worker = registration.installing ?? registration.waiting;
  if (!worker) {
    return Promise.reject(new Error("The service worker has nothing to activate"));
  }
  return new Promise((resolve, reject) => {
    const settle = () => {
      if (registration.active) {
        worker.removeEventListener("statechange", settle);
        resolve(registration);
      } else if (worker.state === "redundant") {
        worker.removeEventListener("statechange", settle);
        reject(new Error("The service worker could not be installed"));
      }
    };
    worker.addEventListener("statechange", settle);
    settle();
  });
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
  const registration = await withTimeout(
    browser.serviceWorker.register(SERVICE_WORKER_PATH, {
      scope: "/",
      updateViaCache: "none",
    }).then(whenActive),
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
  // A click may also take this browser over from another account that used
  // it; the start-up refresh never does.
  const record = await server.putPushSubscription(
    subscriptionInput(subscription, false),
    { expectedOwnerId: ownerId },
  );
  deviceSubscription = { ownerId, id: record.id, endpoint: subscription.endpoint };
  return "subscribed";
}

/**
 * Turns reminders off for this device: the server row first, so a failure
 * leaves everything as it was for another try, then the browser's
 * subscription and the worker.
 *
 * Only a row whose id this page load holds is deleted. Without the id the
 * device is turned off locally: finding the row would take a PUT, which needs
 * current consent, and the push service answers "gone" for the unsubscribed
 * endpoint at the next reminder, which removes the row (the 90-day purge
 * catches the rest).
 */
export async function disablePush(
  ownerId: string,
  dependencies: PushDependencies = {},
): Promise<void> {
  const browser = dependencies.browser ?? currentPushBrowser();
  const server = dependencies.server ?? api;
  const registrations = await reminderRegistrations(browser);
  const subscription = await subscriptionOf(registrations[0]);
  const known = deviceSubscription?.ownerId === ownerId
    ? deviceSubscription
    : null;
  if (known) {
    try {
      await server.deletePushSubscription(known.id, {
        expectedOwnerId: ownerId,
      });
    } catch (error) {
      // 404: the server already removed the row.
      if (!isMissingEndpointError(error)) throw error;
    }
  }
  if (subscription) await subscription.unsubscribe();
  deviceSubscription = null;
  await Promise.all(
    registrations.map((registration) => registration.unregister()),
  );
}

/**
 * Runs once when a signed-in workspace opens. With the feature on, a device
 * that already allowed notifications and holds a subscription refreshes it
 * with one PUT and is never asked for permission. The refresh only renews a
 * row this account already holds: a 404 means none does (another account
 * turned reminders on in this browser, or the row was removed), so the
 * subscription and the worker are cleared here without another request and
 * Settings shows the device as off. With the feature off, a worker left
 * behind is removed.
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
  let record: PushSubscriptionRecord;
  try {
    record = await server.putPushSubscription(
      subscriptionInput(subscription, true),
      { expectedOwnerId: ownerId },
    );
  } catch (error) {
    if (!isMissingEndpointError(error)) throw error;
    await clearPushOnThisDevice(dependencies);
    announceDeviceChange();
    return;
  }
  deviceSubscription = { ownerId, id: record.id, endpoint: subscription.endpoint };
}

/**
 * Sign-out, which matters most on a shared device. The server delete, for at
 * most SIGN_OUT_DELETE_TIMEOUT_MS, starts together with the browser clean-up
 * (the subscription, then the worker). The delete goes out at once, while
 * logout() still holds the session it needs, and the clean-up never waits for
 * the network, so this account's reminders stop arriving here even offline.
 * The whole of it gives up after SIGN_OUT_TIMEOUT_MS, so sign-out goes on even
 * when a browser call never answers; the signed-out app clears whatever is
 * left when it starts. Never throws.
 */
export function pushOnSignOut(
  ownerId: string,
  dependencies: PushDependencies = {},
): Promise<void> {
  return settleWithin(
    clearDeviceForSignOut(ownerId, dependencies),
    SIGN_OUT_TIMEOUT_MS,
  );
}

async function clearDeviceForSignOut(
  ownerId: string,
  dependencies: PushDependencies,
): Promise<void> {
  const server = dependencies.server ?? api;
  const remembered = deviceSubscription?.ownerId === ownerId
    ? deviceSubscription
    : null;
  deviceSubscription = null;
  // Not after the browser calls: when they are slow, the overall limit ends
  // sign-out before the delete is sent, and the server keeps sending this
  // account's reminders, titles included, to a shared device.
  const serverDelete = async () => {
    if (!remembered) return;
    await server.deletePushSubscription(remembered.id, {
      expectedOwnerId: ownerId,
      timeoutMs: SIGN_OUT_DELETE_TIMEOUT_MS,
    });
  };
  const localClear = async () => {
    const browser = dependencies.browser ?? currentPushBrowser();
    const registrations = await reminderRegistrations(browser);
    for (const registration of registrations) {
      const subscription = await subscriptionOf(registration);
      await subscription?.unsubscribe().catch(() => false);
    }
    await Promise.all(
      registrations.map((registration) =>
        registration.unregister().catch(() => false)
      ),
    );
  };
  // Neither failure stops sign-out. The signed-out app clears what is left on
  // this device when it starts; a row the delete missed goes when the push
  // service answers "gone" for the unsubscribed endpoint.
  await Promise.allSettled([serverDelete(), localClear()]);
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

/**
 * The path a reminder click asks this window to show, or null. public/sw.js
 * posts {type: "molip:navigate", url} to an open Molip window instead of
 * reloading it; the URL is checked here again and must be absolute and on
 * `origin`.
 */
export function reminderNavigationPath(
  data: unknown,
  origin: string,
): string | null {
  if (typeof data !== "object" || data === null) return null;
  const message = data as { type?: unknown; url?: unknown };
  if (
    message.type !== REMINDER_NAVIGATE_MESSAGE
    || typeof message.url !== "string"
  ) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(message.url);
  } catch {
    return null;
  }
  if (url.origin !== origin || /^\/[/\\]/.test(url.pathname)) return null;
  return url.pathname;
}

type ServiceWorkerMessages = Pick<
  ServiceWorkerContainer,
  "addEventListener" | "removeEventListener"
>;

function currentServiceWorkerMessages(): ServiceWorkerMessages | undefined {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator
    ? navigator.serviceWorker
    : undefined;
}

/**
 * Calls `navigate` with the path of each reminder click the service worker
 * hands to this window. Where there can be no service worker there is
 * nothing to listen to. Returns the cleanup.
 */
export function listenForReminderNavigation(
  navigate: (path: string) => void,
  messages: ServiceWorkerMessages | undefined = currentServiceWorkerMessages(),
  origin: string = typeof window === "undefined" ? "" : window.location.origin,
): () => void {
  if (!messages || !origin) return () => {};
  const listener = (event: MessageEvent) => {
    const path = reminderNavigationPath(event.data, origin);
    if (path !== null) navigate(path);
  };
  messages.addEventListener("message", listener);
  return () => messages.removeEventListener("message", listener);
}
