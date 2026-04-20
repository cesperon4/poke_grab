import Fastify from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import type { RunnerConfig } from "@poke-grab/shared";
import { isTargetSite } from "@poke-grab/shared";
import * as state from "./state.js";
import { addClient, broadcastStatus } from "./broadcast.js";
import { startWatchLoop, stopWatchLoop } from "./watchLoop.js";

const PORT = Number(process.env.POKE_GRAB_RUNNER_PORT ?? "17375");

function parseConfig(body: unknown): RunnerConfig {
  if (!body || typeof body !== "object") throw new Error("Invalid JSON body");
  const b = body as Record<string, unknown>;
  const tcin = typeof b.tcin === "string" ? b.tcin.trim() : "";
  const targetSite = b.targetSite;
  if (!isTargetSite(targetSite)) throw new Error("invalid target site");
  if (!/^\d+$/.test(tcin)) throw new Error("tcin must be numeric string");
  const pollIntervalMs = Number(b.pollIntervalMs);
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 5000) {
    throw new Error("pollIntervalMs must be at least 5000");
  }
  const zipCode = typeof b.zipCode === "string" ? b.zipCode.trim() : undefined;
  const maxPriceUsd =
    b.maxPriceUsd === undefined || b.maxPriceUsd === null
      ? undefined
      : Number(b.maxPriceUsd);
  if (
    maxPriceUsd !== undefined &&
    (!Number.isFinite(maxPriceUsd) || maxPriceUsd <= 0)
  ) {
    throw new Error("maxPriceUsd must be positive when set");
  }
  const headless = typeof b.headless === "boolean" ? b.headless : undefined;
  return {
    tcin,
    pollIntervalMs,
    zipCode: zipCode || undefined,
    maxPriceUsd,
    headless,
    targetSite,
  };
}

export async function buildServer() {
  const app = Fastify({ logger: true });

  await app.register(cors, { origin: true });
  await app.register(websocket);

  app.get("/health", async () => ({ ok: true, port: PORT }));
  app.get("/status", async () => state.getStatus());

  app.post("/config", async (request) => {
    const cfg = parseConfig(request.body);
    state.setConfig(cfg);
    return { ok: true, config: cfg };
  });

  app.post("/start", async (request) => {
    if (state.isRunning()) {
      return { ok: false, error: "Already running" };
    }
    const body = request.body;
    if (body && typeof body === "object" && body !== null && "tcin" in body) {
      state.setConfig(parseConfig(body));
    }
    const finalCfg = state.getConfig();
    if (!finalCfg) {
      return {
        ok: false,
        error:
          "No config; POST /config first or include tcin in POST /start body",
      };
    }

    void startWatchLoop(finalCfg).catch((e) => {
      request.log.error(e);
    });
    return { ok: true, started: true };
  });

  app.post("/stop", async () => {
    console.log("[server/stop]");
    await stopWatchLoop();
    return { ok: true, stopped: true };
  });

  app.get("/ws", { websocket: true }, (socket) => {
    addClient(socket);
    broadcastStatus(state.getStatus());
  });

  return app;
}

export async function listen(): Promise<void> {
  const app = await buildServer();
  await app.listen({ port: PORT, host: "127.0.0.1" });
  app.log.info(`Runner listening on http://127.0.0.1:${PORT}`);
}
