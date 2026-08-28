import { Router } from "express";
import type { SonosDeviceManager } from "../sonos/manager";
import { sendSonosCommand } from "../sonos/commands";

export function devicesRouter(manager: SonosDeviceManager): Router {
  const router = Router();

  router.get("/:id/queue", async (req, res) => {
    const { id } = req.params;
    if (!manager.getDevice(id)) {
      res.status(404).json({ error: `No Sonos device mapped to Hubitat id ${id}` });
      return;
    }
    try {
      const queue = await manager.getQueue(id);
      res.json(queue);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[api] queue for device ${id} failed:`, message);
      res.status(500).json({ error: message });
    }
  });

  router.post("/:id/command", async (req, res) => {
    const { id } = req.params;
    const { command, arg } = req.body as { command: string; arg?: string | number };

    if (!command) {
      res.status(400).json({ error: "command is required" });
      return;
    }

    const device = manager.getDevice(id);
    if (!device) {
      res.status(404).json({ error: `No Sonos device mapped to Hubitat id ${id}` });
      return;
    }

    try {
      if (command === "joinGroup") {
        const coordinatorName = manager.getSonosName(String(arg ?? ""));
        if (!coordinatorName) {
          res.status(404).json({ error: `No Sonos device mapped to coordinator id ${arg}` });
          return;
        }
        await device.JoinGroup(coordinatorName);
      } else {
        await sendSonosCommand(device, command, arg);
      }
      // Group membership commands change topology, but the UPnP topology events don't
      // reliably reach the backend — poll to pick up the new membership.
      if (command === "joinGroup" || command === "leaveGroup") {
        manager.scheduleTopologyRefresh();
      }
      // Track-changing commands land on a new track whose AVTransport event may be missed —
      // poll the coordinator shortly after so the dashboard's title/art update promptly.
      if (
        command === "nextTrack" ||
        command === "previousTrack" ||
        command === "restartTrack" ||
        command === "setTrack"
      ) {
        manager.scheduleTrackRefresh(id);
      }
      res.json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[api] command ${command} on device ${id} failed:`, message);
      res.status(500).json({ error: message });
    }
  });

  return router;
}
