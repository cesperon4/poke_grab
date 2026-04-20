/**
 * Best-effort extraction of price and purchasability from Target PDP JSON blobs.
 * Shapes change; we try multiple paths used by redsky / Next data.
 */

export type ParsedProduct = {
  priceUsd?: number;
  purchasable?: boolean;
  rawHint?: string;
};

function num(n: unknown): number | undefined {
  if (typeof n === "number" && Number.isFinite(n)) return n;
  if (typeof n === "string") {
    const x = parseFloat(n.replace(/[^0-9.]/g, ""));
    return Number.isFinite(x) ? x : undefined;
  }
  return undefined;
}

function walkFindPurchasable(obj: unknown, depth = 0): boolean | undefined {
  if (depth > 12 || obj === null || obj === undefined) return undefined;
  if (typeof obj !== "object") return undefined;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const v = walkFindPurchasable(item, depth + 1);
      if (v !== undefined) return v;
    }
    return undefined;
  }
  const rec = obj as Record<string, unknown>;
  const keys = Object.keys(rec);
  for (const k of keys) {
    const lk = k.toLowerCase();
    if (
      lk === "available_to_purchase" ||
      lk === "availabletopurchase" ||
      lk === "is_purchasable" ||
      lk === "purchasable"
    ) {
      const val = rec[k];
      if (typeof val === "boolean") return val;
    }
    if (lk === "availability_status" || lk === "availabilitystatus") {
      const val = String(rec[k] ?? "").toLowerCase();
      if (val.includes("in_stock") || val === "in stock" || val === "instock")
        return true;
      if (val.includes("out_of_stock") || val.includes("sold out"))
        return false;
    }
  }
  for (const k of keys) {
    const v = walkFindPurchasable(rec[k], depth + 1);
    if (v !== undefined) return v;
  }
  return undefined;
}

/** Keys that usually mean “price you pay” / sale — not list / compare-at. */
const PAY_PRICE_KEY =
  /^(current_retail|currentretail|current_retail_min|display_min|min_sale_price|sale_price|deal_price|offer_price|promotional_price|formatted_current_price|formatted_current_min)$/i;

/** Keys that usually mean MSRP / was / compare — skip for “what it costs now”. */
const SKIP_PRICE_KEY =
  /(reg_retail|regular_retail|list_price|compare_at|was_price|formatted_comparison)/i;

function gatherPayPrices(
  obj: unknown,
  depth = 0,
  out: number[] = [],
): number[] {
  if (depth > 14 || obj === null || obj === undefined) return out;
  if (Array.isArray(obj)) {
    for (const item of obj) gatherPayPrices(item, depth + 1, out);
    return out;
  }
  if (typeof obj !== "object") return out;
  const rec = obj as Record<string, unknown>;
  for (const k of Object.keys(rec)) {
    if (SKIP_PRICE_KEY.test(k)) continue;
    const lk = k.toLowerCase();
    if (PAY_PRICE_KEY.test(lk)) {
      const v = rec[k];
      const p = num(v);
      if (p !== undefined && p > 0 && p < 1_000_000) out.push(p);
    }
    if (lk === "price" && typeof rec[k] === "object" && rec[k] !== null) {
      const pr = rec[k] as Record<string, unknown>;
      const cur = num(pr["current_retail"]) ?? num(pr["currentRetail"]);
      if (cur !== undefined && cur > 0 && cur < 1_000_000) out.push(cur);
    }
  }
  for (const k of Object.keys(rec)) {
    if (SKIP_PRICE_KEY.test(k)) continue;
    gatherPayPrices(rec[k], depth + 1, out);
  }
  return out;
}

/** Prefer the lowest plausible “pay now” price when JSON contains list + sale. */
function bestPriceFromTargetJson(data: unknown): number | undefined {
  const pay = gatherPayPrices(data);
  if (pay.length === 0) return undefined;
  return Math.min(...pay);
}

/** Legacy first-hit walk — fallback if gather finds nothing */
function walkFindPrice(obj: unknown, depth = 0): number | undefined {
  if (depth > 12 || obj === null || obj === undefined) return undefined;
  if (typeof obj !== "object") return undefined;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const p = walkFindPrice(item, depth + 1);
      if (p !== undefined) return p;
    }
    return undefined;
  }
  const rec = obj as Record<string, unknown>;
  for (const k of Object.keys(rec)) {
    const lk = k.toLowerCase();
    if (
      lk === "current_retail" ||
      lk === "currentretail" ||
      lk === "current_retail_min"
    ) {
      const p = num(rec[k]);
      if (p !== undefined) return p;
    }
    if (lk === "price" && typeof rec[k] === "object" && rec[k] !== null) {
      const pr = rec[k] as Record<string, unknown>;
      const cur = num(pr["current_retail"]) ?? num(pr["currentRetail"]);
      if (cur !== undefined) return cur;
    }
  }
  for (const k of Object.keys(rec)) {
    const p = walkFindPrice(rec[k], depth + 1);
    if (p !== undefined) return p;
  }
  return undefined;
}

export function parseProductJson(text: string): ParsedProduct | null {
  try {
    const data = JSON.parse(text) as unknown;
    const purchasable = walkFindPurchasable(data);
    const priceUsd = bestPriceFromTargetJson(data) ?? walkFindPrice(data);
    if (purchasable === undefined && priceUsd === undefined) return null;
    return { purchasable, priceUsd, rawHint: "json" };
  } catch {
    return null;
  }
}

export function mergeParsed(a: ParsedProduct, b: ParsedProduct): ParsedProduct {
  const prices = [a.priceUsd, b.priceUsd].filter(
    (x): x is number => x !== undefined && Number.isFinite(x),
  );
  const priceUsd = prices.length === 0 ? undefined : Math.min(...prices);
  return {
    priceUsd,
    purchasable: b.purchasable !== undefined ? b.purchasable : a.purchasable,
    rawHint: [a.rawHint, b.rawHint].filter(Boolean).join("+") || undefined,
  };
}
