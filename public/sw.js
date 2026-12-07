// Molip's service worker. It shows task reminders and opens Molip when one is
// clicked, nothing else: it has no fetch handler and never uses the Cache API,
// so pages and data load from the network exactly as they do without it. The
// web registers it only after a person turns reminders on in Settings.

const FALLBACK_TITLE = "몰입 Molip";
const FALLBACK_URL = "/today";
const ICON = "/icons/icon-192.png";
const LANGUAGES = new Set(["ko", "en", "ja", "zh-CN"]);

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/** A path on this origin, or the Today view for anything else. */
function sameOriginPath(value) {
  if (typeof value !== "string" || value === "") return FALLBACK_URL;
  try {
    const url = new URL(value, self.location.origin);
    return url.origin === self.location.origin
      ? `${url.pathname}${url.search}${url.hash}`
      : FALLBACK_URL;
  } catch {
    return FALLBACK_URL;
  }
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
    data: { url: sameOriginPath(payload.url) },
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

async function openMolip(path) {
  const target = new URL(path, self.location.origin).href;
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  const open = windows.find((client) =>
    new URL(client.url).origin === self.location.origin
  );
  if (!open) {
    await self.clients.openWindow(target);
    return;
  }
  const focused = (await open.focus()) ?? open;
  if (focused.url === target) return;
  try {
    await focused.navigate(target);
  } catch {
    // A tab this worker does not control cannot be navigated from here. It is
    // focused already, which still brings Molip to the front.
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openMolip(sameOriginPath(event.notification.data?.url)));
});
