import { WebWorkerMLCEngineHandler } from "@mlc-ai/web-llm";
const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (event: MessageEvent) => { void handler.onmessage(event); };
self.addEventListener("unhandledrejection", () => {
  // A failed WASM/GPU promise must not leave the UI waiting for a reply forever.
  self.postMessage({ kind: "molip.fatal" });
});
