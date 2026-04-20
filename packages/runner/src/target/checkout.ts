import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright";
import { broadcastLog } from "../broadcast.js";
import { targetPdpUrl } from "./pdpUrl.js";

const HUMAN_PATTERNS = [
  /captcha/i,
  /verify\s+you.*re\s+human/i,
  /two[- ]factor/i,
  /one[- ]time/i,
  /sms\s+code/i,
  /authentication\s+required/i,
  /3[- ]?d\s*secure/i,
  /complete\s+verification/i,
];

/**
 * Any successful Redsky aggregation for the PDP — paths change; keep loose so we don't burn 45s waiting.
 */
function isRedskyPdpJson(res: {
  url: () => string;
  status: () => number;
}): boolean {
  const u = res.url();
  const s = res.status();
  if (
    s < 200 ||
    s >= 400 ||
    !u.includes("redsky.target.com/redsky_aggregations")
  ) {
    return false;
  }
  return /\/web\/(pdp_|product_)/.test(u) || u.includes("tcin=");
}

export function pageLooksLikeHumanGate(page: Page): boolean {
  const url = page.url();
  if (/challenge|verify|auth\/|signin|login/i.test(url)) return true;
  return false;
}

export async function detectHumanIntervention(page: Page): Promise<boolean> {
  if (pageLooksLikeHumanGate(page)) return true;
  const title = await page.title().catch(() => "");
  if (HUMAN_PATTERNS.some((r) => r.test(title))) return true;
  const text = await page.evaluate(
    () => document.body?.innerText?.slice(0, 8000) ?? "",
  );
  return HUMAN_PATTERNS.some((r) => r.test(text));
}

function addToCartLocator(page: Page) {
  return page
    .locator('[data-test="addToCartButton"]')
    .or(page.locator('button[data-test*="addToCart"]'))
    .or(page.locator('[data-test="buy-now-button"]'))
    .or(page.getByRole("button", { name: /add to cart/i }))
    .first();
}

export async function addToCartFromPdp(
  page: Page,
  tcin: string,
  zipCode?: string,
): Promise<void> {
  const url = targetPdpUrl(tcin, zipCode);
  const redskyWait = page.waitForResponse(isRedskyPdpJson, { timeout: 15_000 });

  await page.goto(url, { waitUntil: "load", timeout: 90_000 });

  try {
    await redskyWait;
  } catch {
    broadcastLog(
      "warn",
      "No matching Redsky PDP response in 15s — continuing (page may still render).",
    );
  }

  await delay(800);

  if (await detectHumanIntervention(page)) {
    throw new Error("needs_human: blocked before add to cart");
  }

  // const shipTab = page.locator('[data-test="shipItButton"]').first();
  // if (await shipTab.isVisible({ timeout: 4000 }).catch(() => false)) {
  //   console.log("clicking ship tab");
  //   await shipTab.scrollIntoViewIfNeeded();
  //   await shipTab.click({ timeout: 12_000 }).catch(() => {});
  //   await delay(1000);
  // }

  const addBtn = addToCartLocator(page);
  const clickAdd = async (force: boolean) => {
    await addBtn.waitFor({ state: "visible", timeout: 20_000 });
    console.log("clicking add to cart");
    await addBtn.scrollIntoViewIfNeeded();
    await delay(200);
    await addBtn.click({ timeout: 15_000, force });
  };

  try {
    await clickAdd(false);
  } catch (first) {
    broadcastLog("warn", `Add to cart: ${String(first)} — retry with force…`);
    await delay(1500);
    try {
      await clickAdd(true);
    } catch (second) {
      throw new Error(`Add to cart failed after retry: ${String(second)}`);
    }
  }

  await delay(1500);
}

export async function openCart(page: Page): Promise<void> {
  //tied to browser session no query paramters
  await page.goto("https://www.target.com/cart", {
    waitUntil: "load",
    timeout: 60_000,
  });
  console.log("open cart complete");

  await delay(400);
  if (await detectHumanIntervention(page)) {
    throw new Error("needs_human: blocked on cart");
  }
}

export async function proceedToCheckout(page: Page): Promise<void> {
  // .locator('[data-test="checkout-button"], a[href*="checkout"]')
  const checkoutBtn = page.locator('[data-test="checkout-button"]').first();
  try {
    await checkoutBtn.waitFor({ state: "visible", timeout: 15_000 });
    await checkoutBtn.scrollIntoViewIfNeeded();
    await checkoutBtn.click({ timeout: 20_000 });
    await delay(2500); //same as a set timeout for 2.5 seconds
  } catch {
    /* CTA varies */
  }
  if (await detectHumanIntervention(page)) {
    throw new Error("needs_human: blocked at checkout");
  }
}

export async function placeOrder(page: Page): Promise<void> {
  const orderBtn = page.locator('[data-test="placeOrderButton"]').first();
  try {
    await orderBtn.waitFor({ state: "visible", timeout: 15_000 });
    await orderBtn.scrollIntoViewIfNeeded();
    await orderBtn.click({ timeout: 20_000 });
    await delay(2500);
  } catch (err) {
    console.log("place order error: ", err);
  }
  if (await detectHumanIntervention(page)) {
    throw new Error("needs_human: blocked at checkout");
  }
}
