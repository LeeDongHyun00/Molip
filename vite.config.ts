import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";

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
    plugins: [react()],
    server: {
      port: 3000,
      proxy: developmentApiProxy,
    },
    build: { outDir: "dist" },
  };
});
