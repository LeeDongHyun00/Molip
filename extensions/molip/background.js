const SITE = "__MOLIP_SITE__";
const TTL = 5 * 60 * 1000;
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  const run = async () => {
    if (message?.type === "molip.plan.open") {
      if (sender.url !== chrome.runtime.getURL("sidepanel.html") || sender.tab) throw Error("허용되지 않은 요청입니다.");
      if (!message.plan || JSON.stringify(message.plan).length > 48000) throw Error("계획의 크기를 확인해 주세요.");
      const now = Date.now();
      const stored = await chrome.storage.session.get(null);
      const expired = Object.entries(stored).filter(([key, value]) => key.startsWith("plan:") && value.expires <= now).map(([key]) => key);
      if (expired.length) await chrome.storage.session.remove(expired);
      if (Object.keys(stored).length - expired.length >= 10) throw Error("열어 둔 확인 화면이 많습니다. 잠시 후 다시 시도해 주세요.");
      const token = crypto.randomUUID();
      await chrome.storage.session.set({ [`plan:${token}`]: { plan: message.plan, expires: now + TTL } });
      const url = `${SITE}/import#handoff=${token}`;
      await chrome.tabs.create({ url });
      return { url };
    }
    if (message?.type === "molip.plan.take") {
      const url = new URL(sender.url ?? "about:blank");
      if (!sender.tab || url.origin !== SITE || url.pathname !== "/import" || !/^[a-f0-9-]{36}$/.test(message.token) || new URLSearchParams(url.hash.slice(1)).get("handoff") !== message.token) throw Error("허용되지 않은 전달 요청입니다.");
      const key = `plan:${message.token}`;
      const record = (await chrome.storage.session.get(key))[key];
      if (!record || record.expires <= Date.now()) throw Error("전달 시간이 만료되었습니다.");
      await chrome.storage.session.remove(key);
      return { plan: record.plan };
    }
    throw Error("알 수 없는 요청입니다.");
  };
  // Serialize consume operations so a handoff can never be delivered twice.
  queue = queue.then(run, run).then(respond, (error) => respond({ error: error.message }));
  return true;
});
let queue = Promise.resolve();
