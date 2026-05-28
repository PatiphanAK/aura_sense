import { fileURLToPath, URL } from "node:url";
import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";
import vueJsx from "@vitejs/plugin-vue-jsx";
import vueDevTools from "vite-plugin-vue-devtools";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const metricsTarget = env.VITE_METRICS_TARGET || "http://192.168.0.88:8428";

  return {
  plugins: [
    vue(),
    vueJsx(),
    vueDevTools(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.ico", "pwa-icon.svg"],
      manifest: {
        name: "SleepSmart — ติดตามการนอน บ้านอัจฉริยะ",
        short_name: "SleepSmart",
        description:
          "เดโม่แอปติดตามการนอนและควบคุมบ้านอัจฉริยะ (Progressive Web App)",
        lang: "th",
        theme_color: "#f3f1fb",
        background_color: "#f3f1fb",
        display: "standalone",
        orientation: "portrait",
        start_url: "/",
        scope: "/",
        icons: [
          {
            src: "pwa-icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any",
          },
          {
            src: "pwa-icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,ico,woff2}"],
        navigateFallback: "index.html",
      },
      devOptions: { enabled: true },
    }),
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    proxy: {
      // Forward the app's "/vm" base to VictoriaMetrics so the browser avoids
      // cross-origin / mixed-content blocks when fetching sensor metrics.
      "/vm": {
        target: metricsTarget,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/vm/, ""),
      },
    },
  },
  };
});
