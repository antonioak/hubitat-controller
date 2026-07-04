import http from "http";
import express from "express";
import { loadConfig } from "./config";
import { SonosDeviceManager } from "./sonos/manager";
import { Broadcaster } from "./ws/broadcaster";
import { devicesRouter } from "./api/devices";
import { contentRouter } from "./api/content";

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
  app.get("/health", (_req, res) => res.json({ ok: true, speakers: sonosManager.deviceCount }));
  app.use("/devices", devicesRouter(sonosManager));
  app.use("/content", contentRouter(sonosManager));

  server.listen(config.port, () => {
    console.log(`[server] listening on http://localhost:${config.port}`);
    console.log(`[server] WebSocket at ws://localhost:${config.port}/events`);
  });
}

main().catch((err) => {
  console.error("[fatal]", err);
  process.exit(1);
});
