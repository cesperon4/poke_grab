import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright";
import {
  mergeParsed,
  parseProductJson,
  type ParsedProduct,
} from "./parseProductPayload.js";
import { targetPdpUrl } from "./pdpUrl.js";

export type AvailabilityResult = ParsedProduct & {
  source: "network" | "dom" | "next_data";
};

const JSON_LIKE = /\.json(\?|$)/i;
const REDSKY_OR_PDP =
  /redsky\.target\.com|\/redsky_|pdp_location|fulfillment|web\/pdp/i;

/** JSON from these URLs often mixes in other products (recommendations, OOS rails); merging their price confuses Math.min() with the hero TCIN. */
const SKIP_MERGE_PRODUCT_JSON =
  /recommendations_placement|pdp_recommendations_placement|related[_-]?product|placement_id=adapt_pdp_oos/i;

export async function collectAvailabilityFromPage(
  page: Page,
  tcin: string,
  zipCode?: string,
  timeoutMs = 45_000,
): Promise<AvailabilityResult> {
  const url = targetPdpUrl(tcin, zipCode);
  let best: ParsedProduct = {};

  const onResponse = async (
    res: import("playwright").Response,
  ): Promise<void> => {
    const u = res.url();
    if (!REDSKY_OR_PDP.test(u) && !JSON_LIKE.test(u)) return;
    if (SKIP_MERGE_PRODUCT_JSON.test(u)) return;
    try {
      const ct = res.headers()["content-type"] ?? "";
      if (!ct.includes("json") && !JSON_LIKE.test(u)) return;
      const text = await res.text();
      const parsed = parseProductJson(text);
      if (parsed) best = mergeParsed(best, parsed);
    } catch {
      /* ignore */
    }
  };

  page.on("response", onResponse);
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    await delay(1500);
  } finally {
    page.off("response", onResponse);
  }

  let source: AvailabilityResult["source"] = "network";
  if (best.purchasable === undefined && best.priceUsd === undefined) {
    const nextData = await extractNextData(page);
    if (nextData) {
      best = mergeParsed(best, nextData);
      source = "next_data";
    }
  }
  if (best.purchasable === undefined && best.priceUsd === undefined) {
    const dom = await extractDomHints(page);
    if (dom.purchasable !== undefined || dom.priceUsd !== undefined) {
      best = mergeParsed(best, dom);
      source = "dom";
    }
  }

  return { ...best, source };
}

async function extractNextData(page: Page): Promise<ParsedProduct | null> {
  const scriptText = await page
    .evaluate(() => {
      const el = document.getElementById("__NEXT_DATA__");
      return el?.textContent ?? null;
    })
    .catch(() => null);
  if (!scriptText) return null;
  return parseProductJson(scriptText);
}

async function extractDomHints(page: Page): Promise<ParsedProduct> {
  return page.evaluate(() => {
    const body = document.body?.innerText ?? "";
    const lower = body.toLowerCase();
    let purchasable: boolean | undefined;
    if (
      lower.includes("out of stock") ||
      lower.includes("sold out") ||
      lower.includes("unavailable")
    ) {
      purchasable = false;
    }
    const addBtn = document.querySelector(
      '[data-test="addToCartButton"], [data-test="shipItButton"], button[id*="addToCart"]',
    ) as HTMLButtonElement | null;
    if (
      addBtn &&
      !addBtn.disabled &&
      addBtn.getAttribute("aria-disabled") !== "true"
    ) {
      purchasable = true;
    }
    let priceUsd: number | undefined;
    const priceEl = document.querySelector('[data-test="product-price"]');
    const raw = priceEl?.textContent?.replace(/[^0-9.]/g, "") ?? "";
    const n = parseFloat(raw);
    if (Number.isFinite(n)) priceUsd = n;
    return { purchasable, priceUsd, rawHint: "dom" };
  });
}

/** Optional: quick check using env TCIN for scripts/tests */
export function tcinFromEnv(): string | undefined {
  const t = process.env.TARGET_TCIN?.trim();
  return t || undefined;
}
