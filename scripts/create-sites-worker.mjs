import { mkdir, writeFile } from "node:fs/promises";

// Sites serves this Vite SPA through a Cloudflare Worker. Static assets are
// delegated to the platform binding, while browser navigations fall back to
// the SPA entry point so deep links such as /roadmap remain refresh-safe.
const worker = `export default {
  async fetch(request, env) {
    const asset = await env.ASSETS.fetch(request);
    if (asset.status !== 404 || request.method !== "GET") return asset;

    const acceptsHtml = request.headers.get("accept")?.includes("text/html");
    if (!acceptsHtml) return asset;

    return env.ASSETS.fetch(new Request(new URL("/index.html", request.url), request));
  },
};
`;

await mkdir("dist/server", { recursive: true });
await writeFile("dist/server/index.js", worker, "utf8");
