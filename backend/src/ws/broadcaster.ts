import { WebSocketServer, WebSocket } from "ws";
import type { IncomingMessage, Server } from "http";

export interface BackendEvent {
  source: "DEVICE";
  deviceId: string;
  name: string;
  value: string | number | boolean | null;
}

export class Broadcaster {
  private wss: WebSocketServer;
  private onRegister: (ws: WebSocket, devices: { id: string; label: string }[]) => void;

  constructor(
    server: Server,
    onRegister: (ws: WebSocket, devices: { id: string; label: string }[]) => void,
  ) {
    this.onRegister = onRegister;
    this.wss = new WebSocketServer({ server, path: "/events" });

    this.wss.on("connection", (ws: WebSocket, _req: IncomingMessage) => {
      console.log("[ws] client connected");

      ws.on("message", (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { type: string; devices?: { id: string; label: string }[] };
          if (msg.type === "register" && Array.isArray(msg.devices)) {
            this.onRegister(ws, msg.devices);
            ws.send(JSON.stringify({ type: "ready" }));
          }
        } catch {
          // ignore malformed messages
        }
      });

      ws.on("close", () => console.log("[ws] client disconnected"));
      ws.on("error", (err) => console.error("[ws] error:", err));
    });
  }

  broadcast(event: BackendEvent) {
    const payload = JSON.stringify(event);
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }
}
