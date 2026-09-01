import http from "http";
import path from "path";
import express from "express";
import { loadConfig } from "./config";
import { SonosDeviceManager } from "./sonos/manager";
import { Broadcaster } from "./ws/broadcaster";
import { devicesRouter } from "./api/devices";
import { contentRouter } from "./api/content";
import { googleRouter, type GoogleServices } from "./api/google";
import { photosRouter } from "./api/photos";
import { GoogleAuth, SCOPES } from "./google/auth";
import { CalendarService } from "./google/calendar";
import { TasksService } from "./google/tasks";
import { LocalPhotosService } from "./photos/local";

async function main() {
  const config = loadConfig();

  const app = express();
  app.use(express.json());

  // Allow requests from the dashboard (same LAN, different origin in dev)
  app.use((_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    next();
  });
  app.options("*", (_req, res) => res.sendStatus(204));

  const server = http.createServer(app);

  // Initialize Sonos
  const sonosManager = new SonosDeviceManager(config, (event) => broadcaster.broadcast(event));
  await sonosManager.initialize();

  // WebSocket broadcaster — when a dashboard connects and registers its Sonos devices,
  // we build the Hubitat ID ↔ Sonos speaker mapping.
  const broadcaster = new Broadcaster(server, (_ws, devices) => {
    console.log(`[ws] registering ${devices.length} Sonos device(s) from dashboard`);
    sonosManager.registerHubitatDevices(devices);
  });

  // REST routes
  // Optional Google integration (calendar + tasks) for the Home screen. All routes report
  // "not configured" when the google block is absent, so the dashboard just shows placeholders.
  const google: GoogleServices = buildGoogleServices(config);

  // Family-photo slideshow: plain image files in a local folder on the mini-PC (no Google).
  const photos = new LocalPhotosService(config.photos.dir);
  console.log(
    photos.isConfigured()
      ? `[photos] serving from ${config.photos.dir}`
      : `[photos] folder not found (${config.photos.dir}) — card shows a placeholder until images are added`,
  );

  app.get("/health", (_req, res) => res.json({ ok: true, speakers: sonosManager.deviceCount }));
  app.use("/devices", devicesRouter(sonosManager));
  app.use("/content", contentRouter(sonosManager));
  app.use(googleRouter(google));
  app.use(photosRouter(photos));

  // Optionally host the dashboard itself. `npm run build:minipc` (in the repo root) stages
  // dashboard.html + shc-config.json into backend/public, letting the mini-PC serve the dashboard
  // and the backend from a single origin. If the directory is empty this is a no-op and the
  // dashboard is still served from the Hubitat hub as before. `index: "dashboard.html"` makes `/`
  // resolve to the bundle. No file collides with the API routes above, so order is irrelevant.
  app.use(express.static(path.join(__dirname, "..", "public"), { index: "dashboard.html" }));

  server.listen(config.port, () => {
    console.log(`[server] listening on http://localhost:${config.port}`);
    console.log(`[server] WebSocket at ws://localhost:${config.port}/events`);
  });
}

function buildGoogleServices(config: Awaited<ReturnType<typeof loadConfig>>): GoogleServices {
  const g = config.google;
  if (!g) return {};

  // Request only the scopes the configured features need, to keep the consent screen minimal.
  const scopes: string[] = [SCOPES.calendar];
  if (g.tasks?.enabled) scopes.push(SCOPES.tasks);

  const auth = new GoogleAuth(g, scopes);
  const services: GoogleServices = {
    auth,
    calendar: new CalendarService(auth, g.calendar ?? {}),
    tasks: g.tasks?.enabled ? new TasksService(auth) : undefined,
  };
  console.log(
    `[google] configured (calendar${services.tasks ? " + tasks" : ""})` +
      (auth.hasToken() ? "" : " — awaiting one-time authorization at /google/auth"),
  );
  return services;
}

main().catch((err) => {
  console.error("[fatal]", err);
  process.exit(1);
});
