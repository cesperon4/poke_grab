import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type BrowserContext, type Page } from "playwright";
import type { RunnerConfig } from "@poke-grab/shared";
import * as state from "./state.js";
import { broadcastLog, broadcastStatus } from "./broadcast.js";
import { collectAvailabilityFromPage } from "./target/availability.js";
import {
  addToCartFromPdp,
  detectHumanIntervention,
  openCart,
  proceedToCheckout,
} from "./target/checkout.js";
import {
  getPlaywrightProxyFromEnv,
  isProxyEnvSetButInvalid,
} from "./proxyEnv.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = path.resolve(__dirname, "../../.playwright-profile");

let context: BrowserContext | null = null;
let loopAbort: AbortController | null = null;

function pushStatus(): void {
  broadcastStatus(state.getStatus());
}

export async function ensureContext(
  headless: boolean,
): Promise<BrowserContext> {
  if (context) return context;
  if (isProxyEnvSetButInvalid()) {
    broadcastLog(
      "warn",
      "POKE_GRAB_PROXY is set but could not be parsed; launching without proxy.",
    );
  }
  const proxy = getPlaywrightProxyFromEnv();
  if (proxy) {
    broadcastLog("info", `Outbound proxy: ${proxy.server}`);
  }
  broadcastLog(
    "info",
    `Launching browser (persistent profile: ${PROFILE_DIR})`,
  );
  context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless,
    viewport: { width: 1280, height: 900 },
    args: ["--disable-blink-features=AutomationControlled"],
    ...(proxy && { proxy }),
  });
  return context;
}

export async function closeContext(): Promise<void> {
  if (context) {
    await context.close().catch(() => {});
    context = null;
  }
}

export async function stopWatchLoop(): Promise<void> {
  console.log("stopping watch loop");
  loopAbort?.abort();
  loopAbort = null;
  state.setRunning(false);
  state.setStatus({ phase: "stopped", message: "Watch stopped" });
  pushStatus();
}

/** @returns whether the outer poll loop should exit */
async function runOnce(page: Page, cfg: RunnerConfig): Promise<boolean> {
  state.setStatus({
    phase: "polling",
    message: "Checking availability…",
    tcin: cfg.tcin,
    lastCheckedAt: new Date().toISOString(),
  });
  pushStatus();

  const avail = await collectAvailabilityFromPage(page, cfg.tcin, cfg.zipCode);
  const price = avail.priceUsd;
  const okPrice =
    cfg.maxPriceUsd === undefined ||
    (price !== undefined && price <= cfg.maxPriceUsd);

  state.setStatus({
    phase: "polling",
    message: `Last check: purchasable=${String(avail.purchasable)} price=$${price ?? "?"} (${avail.source})`,
    tcin: cfg.tcin,
    lastCheckedAt: new Date().toISOString(),
    priceUsd: price,
    purchasable: avail.purchasable,
  });
  pushStatus();

  const canTry =
    avail.purchasable === true &&
    okPrice &&
    (cfg.maxPriceUsd === undefined || price !== undefined);

  if (!canTry) {
    if (avail.purchasable === true && !okPrice) {
      broadcastLog(
        "warn",
        `Price ${String(price)} exceeds max ${String(cfg.maxPriceUsd)}; not purchasing`,
      );
    }
    return false;
  }

  state.setStatus({
    phase: "in_stock",
    message: "Item appears purchasable — attempting cart",
    tcin: cfg.tcin,
    priceUsd: price,
    purchasable: true,
  });
  pushStatus();

  try {
    state.setStatus({
      phase: "adding_to_cart",
      message: "Adding to cart…",
      tcin: cfg.tcin,
    });
    pushStatus();
    await addToCartFromPdp(page, cfg.tcin, cfg.zipCode);

    state.setStatus({
      phase: "checkout",
      message: "Opening cart / checkout…",
      tcin: cfg.tcin,
    });
    pushStatus();
    await openCart(page);
    await proceedToCheckout(page);
    console.log("checkout complete");

    state.setStatus({
      phase: "checkout",
      message: "Checkout page reached — complete payment manually if needed",
      tcin: cfg.tcin,
    });
    pushStatus();
    console.log("manual reached");
    if (await detectHumanIntervention(page)) {
      state.setStatus({
        phase: "needs_human",
        message:
          "Stopped: verification or login required (complete in browser window)",
        tcin: cfg.tcin,
      });
      pushStatus();
      return true;
    }

    console.log("detect");
    broadcastLog(
      "info",
      "Purchase flow reached checkout; stopping poll loop (avoid duplicate attempts)",
    );
    ///////
    console.log("setting order");
    state.setStatus({
      phase: "order",
      message: "Placing order",
      tcin: cfg.tcin,
    });
    pushStatus();

    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("needs_human")) {
      state.setStatus({ phase: "needs_human", message: msg, tcin: cfg.tcin });
    } else {
      state.setStatus({ phase: "error", message: msg, tcin: cfg.tcin });
    }
    pushStatus();
    broadcastLog("error", msg);
    return msg.includes("needs_human");
  }
}

export async function startWatchLoop(cfg: RunnerConfig): Promise<void> {
  if (state.isRunning()) {
    await stopWatchLoop();
  }
  state.setConfig(cfg);
  state.setRunning(true);
  loopAbort = new AbortController();
  const signal = loopAbort.signal;

  state.setStatus({
    phase: "polling",
    message: "Starting watch loop…",
    tcin: cfg.tcin,
  });
  pushStatus();

  try {
    const ctx = await ensureContext(cfg.headless ?? false);
    const page = await ctx.newPage();

    while (!signal.aborted) {
      try {
        const stop = await runOnce(page, cfg);
        if (stop || signal.aborted) break;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        state.setStatus({ phase: "error", message: msg, tcin: cfg.tcin });
        pushStatus();
        broadcastLog("error", msg);
      }
      if (signal.aborted) break;

      const human = await detectHumanIntervention(page).catch(() => false);
      if (human) {
        state.setStatus({
          phase: "needs_human",
          message:
            "Paused: complete verification in the browser, then stop and restart from the extension",
          tcin: cfg.tcin,
        });
        pushStatus();
        await delay(cfg.pollIntervalMs);
        continue;
      }

      await delay(cfg.pollIntervalMs);
    }
  } finally {
    console.log("finally");
    state.setRunning(false);
    if (!signal.aborted) {
      const ph = state.getStatus().phase;
      if (
        ph === "order" ||
        ph === "needs_human" ||
        ph === "checkout" ||
        ph === "error"
      ) {
        pushStatus();
      } else {
        state.setStatus({ phase: "idle", message: "Watch ended" });
        pushStatus();
      }
    } else {
      state.setStatus({ phase: "stopped", message: "Watch stopped" });
      pushStatus();
    }
  }
}
