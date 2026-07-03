import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// Build target: a single self-contained dashboard.html that can be uploaded to the
// Hubitat File Manager and served from http://{hub_ip}/local/dashboard.html.
//
// For local development against the real hub, set HUB_URL in a .env.local file, e.g.:
//   HUB_URL=http://192.168.1.50
// The dev server then proxies REST (/apps) and the event websocket (/eventsocket) to the
// hub so the browser sees them as same-origin (avoids CORS during dev). Without HUB_URL
// the app still runs fine in demo mode.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const hubUrl = env.HUB_URL;
  const wsTarget = hubUrl?.replace(/^http/, "ws");

  return {
    base: "./",
    plugins: [react(), viteSingleFile()],
    server: hubUrl
      ? {
          proxy: {
            "/apps": { target: hubUrl, changeOrigin: true },
            "/eventsocket": { target: wsTarget, ws: true, changeOrigin: true },
          },
        }
      : undefined,
    // Same proxy for `vite preview`, so the *built* bundle can be tested against a real hub.
    preview: hubUrl
      ? {
          proxy: {
            "/apps": { target: hubUrl, changeOrigin: true },
            "/eventsocket": { target: wsTarget, ws: true, changeOrigin: true },
          },
        }
      : undefined,
    build: {
      target: "es2022",
      cssCodeSplit: false,
      assetsInlineLimit: 100_000_000,
    },
  };
});
