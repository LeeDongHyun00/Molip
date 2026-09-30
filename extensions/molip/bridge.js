(() => {
  if (window.top !== window || location.pathname !== "/import") return;
  const token = new URLSearchParams(location.hash.slice(1)).get("handoff");
  if (!token || !/^[a-f0-9-]{36}$/.test(token)) return;
  let taken = false;
  window.addEventListener("message", async (event) => {
    if (taken || event.source !== window || event.origin !== location.origin || event.data?.type !== "molip.plan.ready" || event.data?.token !== token) return;
    taken = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: "molip.plan.take", token });
      if (result?.plan) window.postMessage({ type: "molip.plan.delivery", token, plan: result.plan }, location.origin);
    } catch { /* The page offers a JSON file fallback if delivery fails. */ }
  });
})();
