import { fileURLToPath, URL } from "node:url";
import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";
import vueJsx from "@vitejs/plugin-vue-jsx";
import vueDevTools from "vite-plugin-vue-devtools";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import basicSsl from "@vitejs/plugin-basic-ssl";

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const metricsTarget = env.VITE_METRICS_TARGET || "http://192.168.0.88:8428";
  const sleepQualityTarget = env.VITE_SLEEP_QUALITY_TARGET || "http://192.168.0.88:1323";

  return {
    plugins: [
      vue(),
      vueJsx(),
      vueDevTools(),
      tailwindcss(),
      basicSsl(),
      VitePWA({
        registerType: "autoUpdate",
        includeAssets: ["favicon.ico", "icon.png"],
        manifest: {
          name: "Aura Sense — ติดตามการนอน บ้านอัจฉริยะ",
          short_name: "Aura Sense",
          description: "เดโม่แอปติดตามการนอนและควบคุมบ้านอัจฉริยะ (Progressive Web App)",
          lang: "th",
          theme_color: "#f3f1fb",
          background_color: "#f3f1fb",
          display: "standalone",
          orientation: "portrait",
          start_url: "/",
          scope: "/",
          icons: [
            {
              src: "icon.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "icon.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        workbox: {
          globPatterns: ["**/*.{js,css,html,svg,ico,png,woff2}"],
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
      host: true,
      proxy: {
        // Forward the app's "/vm" base to VictoriaMetrics so the browser avoids
        // cross-origin / mixed-content blocks when fetching sensor metrics.
        "/vm": {
          target: metricsTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/vm/, ""),
        },
        // Sleep-quality endpoint (/yum1?window_minutes=…) on a separate port.
        "/yum": {
          target: sleepQualityTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/yum/, ""),
        },
      },
    },
  };
});
