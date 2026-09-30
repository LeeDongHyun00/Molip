import { build } from "vite";
import react from "@vitejs/plugin-react";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const production = process.argv.includes("--production");
const site = production ? "https://www.molip.app" : "http://localhost:3000";
const destination = resolve(production ? "artifacts/molip-chrome-production" : "artifacts/molip-chrome");
await build({ configFile: false, root: resolve("extensions/molip"), base: "./", publicDir: false, plugins: [react()],
  worker: { format: "es" },
  // Explicit panel input; there is no conventional index.html in this package.
  build: { outDir: destination, emptyOutDir: true, rollupOptions: { input: resolve("extensions/molip/sidepanel.html") } },
});
await mkdir(`${destination}/models`, { recursive: true });
await cp("public/models/plan-model.wasm", `${destination}/models/plan-model.wasm`);
await cp("public/assets/brand/molip-mcp-icon.png", `${destination}/icon.png`);
await cp("extensions/molip/bridge.js", `${destination}/bridge.js`);
await cp("extensions/molip/THIRD_PARTY_NOTICES.txt", `${destination}/THIRD_PARTY_NOTICES.txt`);
await writeFile(`${destination}/background.js`, (await readFile("extensions/molip/background.js", "utf8")).replace('"__MOLIP_SITE__"', JSON.stringify(site)));
await writeFile(`${destination}/manifest.json`, JSON.stringify({
  manifest_version: 3, name: "Molip · 계획 가져오기", version: "0.1.0", minimum_chrome_version: "120",
  description: "붙여넣은 계획을 이 기기의 AI로 정리하고 Molip 로드맵으로 가져옵니다.",
  permissions: ["sidePanel", "storage"],
  action: { default_title: "Molip 계획 가져오기", default_icon: "icon.png" }, icons: { "128": "icon.png" },
  side_panel: { default_path: "sidepanel.html" }, background: { service_worker: "background.js" },
  content_scripts: [{ matches: [`${site}/import*`], js: ["bridge.js"], run_at: "document_start" }],
  content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co; worker-src 'self';" },
}, null, 2));
console.log(`Chrome package: ${destination}\nSave destination: ${site}/import`);
