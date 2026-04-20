/** Configuration sent from extension or POST /config */
export type RunnerConfig = {
  tcin: string;
  /** Milliseconds between availability checks */
  pollIntervalMs: number;
  /** Optional zip for shipping context on PDP */
  targetSite: string;

  zipCode?: string;
  /** Maximum price in USD; if current price exceeds, do not purchase */
  maxPriceUsd?: number;
  /** Default false — headed browser is less likely to be blocked */
  headless?: boolean;
};

export type RunnerPhase =
  | "idle"
  | "polling"
  | "in_stock"
  | "adding_to_cart"
  | "checkout"
  | "needs_human"
  | "error"
  | "stopped"
  | "order";

export type RunnerStatus = {
  phase: RunnerPhase;
  message: string;
  tcin?: string;
  lastCheckedAt?: string;
  priceUsd?: number;
  purchasable?: boolean;
};

export type RunnerEvent = {
  type: "status" | "log";
  payload: RunnerStatus | { level: "info" | "warn" | "error"; message: string };
};

type Site = "target" | "walmart";

export function isTargetSite(value: unknown): value is Site {
  return value === "target" || value === "walmart";
}
