import {
  defineConfig,
  loadEnv,
  type HtmlTagDescriptor,
  type Plugin,
  type ProxyOptions,
} from "vite";
import react from "@vitejs/plugin-react";

/** Marks preload tags that only the workspace route needs. */
const APP_PRELOAD_ATTRIBUTE = "data-molip-app-preload";

/**
 * The workspace is a lazy chunk, so without hints the browser discovers it
 * only after the entry script runs. Preload it (and its static imports) from
 * the HTML, and open the Supabase connection before the first API call.
 */
function startupHints(supabaseUrl: string): Plugin {
  let supabaseOrigin: string | null = null;
  try {
    supabaseOrigin = supabaseUrl ? new URL(supabaseUrl).origin : null;
  } catch {
    supabaseOrigin = null;
  }

  return {
    name: "molip-startup-hints",
    transformIndexHtml: {
      order: "post",
      handler(_html, context) {
        const tags: HtmlTagDescriptor[] = [];
        if (supabaseOrigin) {
          tags.push({
            tag: "link",
            attrs: { rel: "preconnect", href: supabaseOrigin, crossorigin: "" },
            injectTo: "head",
          });
        }
        const bundle = context.bundle;
        if (!bundle) return tags;

        const chunks = Object.values(bundle).filter(
          (output) => output.type === "chunk",
        );
        const appChunk = chunks.find((chunk) =>
          chunk.facadeModuleId?.replaceAll("\\", "/").endsWith("/src/App.tsx")
        );
        if (!appChunk) {
          throw new Error("molip-startup-hints: the App chunk was not found");
        }
        const byFileName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
        const files: string[] = [];
        const visit = (fileName: string) => {
          const chunk = byFileName.get(fileName);
          if (!chunk || chunk.isEntry || files.includes(fileName)) return;
          files.push(fileName);
          chunk.imports.forEach(visit);
        };
        visit(appChunk.fileName);
        for (const file of files) {
          tags.push({
            tag: "link",
            attrs: {
              rel: "modulepreload",
              crossorigin: "",
              href: `/${file}`,
              [APP_PRELOAD_ATTRIBUTE]: "",
            },
            injectTo: "head",
          });
        }
        return tags;
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const supabaseUrl = (env.VITE_SUPABASE_URL ?? "")
    .trim()
    .replace(/\/+$/, "");
  const developmentApiProxy = supabaseUrl
    ? {
        "/__molip_api": {
          target: `${supabaseUrl}/functions/v1/api/api/v1`,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/__molip_api/, ""),
          configure: (proxy) => {
            proxy.on("proxyReq", (proxyRequest) => {
              // The browser calls this same-origin development route. Removing
              // its local Origin avoids weakening the deployed API allowlist.
              proxyRequest.removeHeader("origin");
            });
          },
        } satisfies ProxyOptions,
      }
    : undefined;

  return {
    plugins: [react(), startupHints(supabaseUrl)],
    server: {
      port: 3000,
      proxy: developmentApiProxy,
    },
    // The manifest lets the legal prerender step link the LegalPage CSS chunk.
    build: { outDir: "dist", manifest: true },
  };
});
