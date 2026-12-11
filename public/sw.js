// Molip's service worker. It shows task reminders and opens Molip when one is
// clicked, nothing else: it has no fetch handler and never uses the Cache API,
// so pages and data load from the network exactly as they do without it. The
// web registers it only after a person turns reminders on in Settings.

const FALLBACK_TITLE = "몰입 Molip";
const FALLBACK_PATH = "/today";
const ICON = "/icons/icon-192.png";
const LANGUAGES = new Set(["ko", "en", "ja", "zh-CN"]);
// The message an open Molip window routes on (listenForReminderNavigation in
// src/push.ts).
const NAVIGATE_MESSAGE = "molip:navigate";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function isMolipUrl(value) {
  try {
    return new URL(value).origin === self.location.origin;
  } catch {
    return false;
  }
}

/**
 * "//host" and "/\host" name another host when they are resolved as a
 * reference, and so do their percent-encoded forms once something decodes
 * the path first.
 */
function startsLikeAnotherHost(path) {
  let decoded;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return true;
  }
  return /^[/\\]{2}/.test(path) || /^[/\\]{2}/.test(decoded);
}

/**
 * The address a reminder opens: the URL itself when it is on this origin,
 * and the Today view for anything else. The result is an absolute href that
 * is opened as it is and never resolved a second time: resolving the path
 * "//other.example/" of https://www.molip.app//other.example/ again would
 * leave Molip.
 */
function molipHref(value) {
  const fallback = new URL(FALLBACK_PATH, self.location.origin).href;
  if (typeof value !== "string") return fallback;
  const reference = value.trim();
  if (reference === "" || /^[/\\]{2}/.test(reference)) return fallback;
  let url;
  try {
    url = new URL(reference, self.location.origin);
  } catch {
    return fallback;
  }
  if (
    url.origin !== self.location.origin
    || url.username !== ""
    || url.password !== ""
    || startsLikeAnotherHost(url.pathname)
  ) {
    return fallback;
  }
  return url.href;
}

function boundedText(value, limit) {
  return typeof value === "string" ? value.slice(0, limit) : "";
}

/**
 * The server sends {v, title, body, tag, url, lang}. A payload that cannot be
 * read still shows a notification, as userVisibleOnly promises the browser,
 * with the app's name and no body.
 */
function reminderNotification(data) {
  let payload = null;
  try {
    payload = data ? data.json() : null;
  } catch {
    payload = null;
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    payload = {};
  }
  const options = {
    body: boundedText(payload.body, 500),
    icon: ICON,
    data: { url: molipHref(payload.url) },
  };
  const tag = boundedText(payload.tag, 100);
  if (tag) options.tag = tag;
  if (LANGUAGES.has(payload.lang)) options.lang = payload.lang;
  return {
    title: boundedText(payload.title, 200).trim() || FALLBACK_TITLE,
    options,
  };
}

self.addEventListener("push", (event) => {
  const { title, options } = reminderNotification(event.data);
  event.waitUntil(self.registration.showNotification(title, options));
});

/**
 * An open Molip window is focused and asked to show the page itself, so
 * whatever is being typed there survives; navigating the WindowClient would
 * reload it. Without one, a new window opens on the page.
 */
async function openMolip(value) {
  const target = molipHref(value);
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  const open = windows.find((client) => isMolipUrl(client.url));
  // Checked once more right before use: nothing but this origin is opened.
  if (!isMolipUrl(target)) return;
  if (!open) {
    await self.clients.openWindow(target);
    return;
  }
  try {
    await open.focus();
  } catch {
    // Focus needs the click's user activation. The window still gets the
    // page, and shows it when the person switches to it.
  }
  open.postMessage({ type: NAVIGATE_MESSAGE, url: target });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openMolip(event.notification.data?.url));
});
