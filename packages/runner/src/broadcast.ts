import type { RunnerEvent, RunnerStatus } from "@poke-grab/shared";
import type { WebSocket } from "ws";

const clients = new Set<WebSocket>();

export function addClient(ws: WebSocket): void {
  clients.add(ws);
  ws.on("close", () => clients.delete(ws));
}

export function broadcastStatus(status: RunnerStatus): void {
  const ev: RunnerEvent = { type: "status", payload: status };
  const raw = JSON.stringify(ev);
  for (const ws of clients) {
    try {
      ws.send(raw);
    } catch {
      clients.delete(ws);
    }
  }
}

export function broadcastLog(level: "info" | "warn" | "error", message: string): void {
  const ev: RunnerEvent = { type: "log", payload: { level, message } };
  const raw = JSON.stringify(ev);
  for (const ws of clients) {
    try {
      ws.send(raw);
    } catch {
      clients.delete(ws);
    }
  }
}
