import { mkdir, writeFile } from "node:fs/promises";

// Sites serves this Vite SPA through a Cloudflare Worker. Legal documents are
// emitted as route-specific HTML for non-JavaScript crawlers, while all other
// browser navigations still fall back to the SPA entry point.
const worker = `const legalPaths = new Set(["/privacy", "/terms", "/support"]);

function secureHtml(response) {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("text/html")) return response;

  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  headers.set("X-Frame-Options", "DENY");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const normalizedPath = url.pathname.replace(/\\/+$/, "") || "/";
    const assetRequest = legalPaths.has(normalizedPath)
      ? new Request(new URL(normalizedPath + "/index.html", request.url), request)
      : request;
    const asset = await env.ASSETS.fetch(assetRequest);
    if (asset.status !== 404 || request.method !== "GET") {
      return secureHtml(asset);
    }

    const acceptsHtml = request.headers.get("accept")?.includes("text/html");
    if (!acceptsHtml) return asset;

    const fallback = await env.ASSETS.fetch(
      new Request(new URL("/index.html", request.url), request),
    );
    return secureHtml(fallback);
  },
};
`;

await mkdir("dist/server", { recursive: true });
await writeFile("dist/server/index.js", worker, "utf8");
