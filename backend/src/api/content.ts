import { Router } from "express";
import type { SonosDeviceManager } from "../sonos/manager";
import { getCombinedContent } from "../sonos/browse";

export function contentRouter(manager: SonosDeviceManager): Router {
  const router = Router();

  router.get("/all", async (_req, res) => {
    const device = manager.getAnyDevice();
    if (!device) {
      res.status(503).json({ error: "No Sonos devices available" });
      return;
    }
    const content = await getCombinedContent(device);
    res.json(content);
  });

  return router;
}
