const DEFAULT_PORT = 17375;

type RunnerEvent =
  | { type: "status"; payload: RunnerStatus }
  | { type: "log"; payload: { level: string; message: string } };

type RunnerPhase =
  | "idle"
  | "polling"
  | "in_stock"
  | "adding_to_cart"
  | "checkout"
  | "needs_human"
  | "error"
  | "stopped"
  | "order";

type RunnerStatus = {
  phase: RunnerPhase;
  message: string;
  tcin?: string;
  lastCheckedAt?: string;
  priceUsd?: number;
  purchasable?: boolean;
};

type Site = "target" | "walmart";

/** Last opened runner WebSocket. Module-scoped so each `connectWs()` can `close()` the previous socket before opening another (avoids duplicate connections). */
let ws: WebSocket | null = null;
let lastNotifiedPhase: string | null = null;

/** Snapshot from last `status` WS event — logs append below so `log` messages do not replace phase/ status text. */
let wsLastStatusText = "";
let wsLogLines = "";

function $(id: string): HTMLInputElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as HTMLInputElement;
}

/** Digits only, or extract `########` from a Target URL (`…/A-########`). */
function parseTcinFromInput(raw: string): string {
  const t = raw.trim();
  if (!t) return "";
  const fromPath = t.match(/\/A-(\d{5,})/i);
  if (fromPath) return fromPath[1]!;
  return t.replace(/\D/g, "");
}

function parseTargetSite(raw: string): string {
  const site = raw.trim();
  if (!site) return "";

  return site.toLowerCase();
}

function isTargetSite(value: unknown): value is Site {
  return value === "target" || value === "walmart";
}

async function getRunnerPort(): Promise<number> {
  const { runnerPort } = await chrome.storage.sync.get("runnerPort");
  if (typeof runnerPort === "number" && Number.isFinite(runnerPort))
    return runnerPort;
  return DEFAULT_PORT;
}

async function baseUrl(): Promise<string> {
  const port = await getRunnerPort();
  return `http://127.0.0.1:${port}`;
}

async function wsUrl(): Promise<string> {
  const port = await getRunnerPort();
  return `ws://127.0.0.1:${port}/ws`;
}

function setStatus(text: string): void {
  const el = document.getElementById("status");
  if (el) el.textContent = text;
}

async function loadForm(): Promise<void> {
  /*retrieve key value pairs from chrome storage*/
  const s = await chrome.storage.sync.get([
    "runnerPort",
    "tcin",
    "pollIntervalMs",
    "zipCode",
    "maxPriceUsd",
    "headless",
    "targetSite",
  ]);

  /*populate extension form fields with chrome values*/
  $("runnerPort").value = String(s.runnerPort ?? DEFAULT_PORT);
  $("tcin").value = parseTcinFromInput(String(s.tcin ?? ""));
  $("pollIntervalMs").value = String(s.pollIntervalMs ?? 15_000);
  $("zipCode").value = String(s.zipCode ?? "");
  $("maxPriceUsd").value =
    s.maxPriceUsd != null && s.maxPriceUsd !== "" ? String(s.maxPriceUsd) : "";
  $("headless").checked = Boolean(s.headless);
  $("siteSelect").value = String(s.targetSite ?? "default");
}

async function persistFromForm(): Promise<void> {
  const runnerPort = Number($("runnerPort").value) || DEFAULT_PORT;
  const tcin = parseTcinFromInput($("tcin").value);
  $("tcin").value = tcin;
  const pollIntervalMs = Number($("pollIntervalMs").value) || 15_000;
  const zipCode = $("zipCode").value.trim();
  const maxRaw = $("maxPriceUsd").value.trim();
  const maxPriceUsd = maxRaw === "" ? "" : Number(maxRaw);
  const targetSite = $("siteSelect").value.trim().toLowerCase();
  await chrome.storage.sync.set({
    runnerPort,
    tcin,
    pollIntervalMs,
    zipCode,
    maxPriceUsd,
    targetSite,
    headless: $("headless").checked,
  });
}

async function readConfigBody(): Promise<Record<string, unknown>> {
  await persistFromForm();
  const s = await chrome.storage.sync.get([
    "tcin",
    "pollIntervalMs",
    "zipCode",
    "maxPriceUsd",
    "targetSite",
    "headless",
  ]);
  const tcin = parseTcinFromInput(String(s.tcin ?? ""));
  const pollIntervalMs = Number(s.pollIntervalMs) || 15_000;
  const zipCode = String(s.zipCode ?? "").trim();
  const maxRaw = s.maxPriceUsd;
  const maxPriceUsd =
    maxRaw === "" || maxRaw === undefined || maxRaw === null
      ? undefined
      : Number(maxRaw);
  const headless = Boolean(s.headless);
  const targetSite = s.targetSite.trim().toLowerCase();
  return {
    tcin,
    pollIntervalMs,
    zipCode: zipCode || undefined,
    maxPriceUsd,
    headless,
    targetSite,
  };
}

function formatStatus(st: RunnerStatus): string {
  const parts = [
    `Phase: ${st.phase}`,
    st.message,
    st.tcin ? `TCIN: ${st.tcin}` : "",
    st.priceUsd != null ? `Price: $${st.priceUsd}` : "",
    st.purchasable != null ? `Purchasable: ${String(st.purchasable)}` : "",
    st.lastCheckedAt ? `Checked: ${st.lastCheckedAt}` : "",
  ];
  return parts.filter(Boolean).join("\n");
}

function maybeNotify(st: RunnerStatus): void {
  if (st.phase === lastNotifiedPhase) return;
  if (
    st.phase === "in_stock" ||
    st.phase === "needs_human" ||
    st.phase === "checkout"
  ) {
    lastNotifiedPhase = st.phase;
    const title =
      st.phase === "in_stock"
        ? "Poke Grab: in stock"
        : st.phase === "needs_human"
          ? "Poke Grab: needs you"
          : "Poke Grab: checkout";
    chrome.notifications.create({
      type: "basic",
      iconUrl: chrome.runtime.getURL("icon.png"),
      title,
      message: st.message.slice(0, 250),
    });
  }
}

function connectWs(): void {
  // Drop prior connection when this runs again (new port, save, start, etc.).
  ws?.close();
  //add void to beginning of function that return promise if we don't use the value
  void wsUrl().then((url) => {
    try {
      const socket = new WebSocket(url);
      // Same handle as `socket`; stored on `ws` so the next `connectWs()` can close it first.
      ws = socket;
      //set socket lifecycle hooks
      socket.onopen = () => setStatus("Connected to runner.");
      socket.onclose = () =>
        setStatus("WebSocket closed — is the runner running?");
      socket.onerror = () =>
        setStatus("WebSocket error — check runner on port.");
      socket.onmessage = (ev) => {
        try {
          const data = JSON.parse(String(ev.data)) as RunnerEvent;

          if (data.type === "status") {
            wsLastStatusText = formatStatus(data.payload);
            wsLogLines = "";
            setStatus(wsLastStatusText);
            maybeNotify(data.payload);
          } else if (data.type === "log") {
            const line = `[${data.payload.level}] ${data.payload.message}`;
            wsLogLines += (wsLogLines ? "\n" : "") + line;
            setStatus(
              wsLastStatusText
                ? `${wsLastStatusText}\n\n${wsLogLines}`
                : wsLogLines,
            );
          }
        } catch {
          /* ignore */
        }
      };
    } catch {
      setStatus("Could not open WebSocket.");
    }
  });
}

async function postJson(path: string, body?: unknown): Promise<void> {
  const b = await baseUrl();
  const req_headers = body
    ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    : { method: "POST" };

  const res = await fetch(`${b}${path}`, req_headers);
  const j = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || j.ok === false) {
    throw new Error(j.error ?? res.statusText);
  }
}

async function ping(): Promise<void> {
  try {
    const b = await baseUrl();
    const res = await fetch(`${b}/health`);
    if (!res.ok) throw new Error("bad health");
    setStatus("Runner is up. Connecting…");
    connectWs();
  } catch {
    setStatus("Runner not reachable — run npm run start:runner");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  void loadForm();
  void ping();

  $("save").addEventListener("click", async () => {
    await persistFromForm();
    const port = await getRunnerPort();
    setStatus(`Saved (port ${port}).`);
    connectWs();
  });

  $("start").addEventListener("click", async () => {
    try {
      const body = await readConfigBody(); // read from chrome storage
      if (
        !body.tcin ||
        typeof body.tcin !== "string" ||
        !/^\d+$/.test(body.tcin)
      ) {
        setStatus("TCIN must be a numeric string.");
        return;
      }
      if (
        !body.targetSite ||
        typeof body.targetSite !== "string" ||
        !isTargetSite(body.targetSite)
      ) {
        setStatus("Target Site value is invalid");
        return;
      }

      const tcin = body.tcin;
      const poll = Number(body.pollIntervalMs) || 15_000;
      if (tcin === String(poll)) {
        setStatus(
          "TCIN and poll interval are the same — you likely swapped fields. TCIN is the product id from the Target URL (…/A-########); poll interval is how often to check (e.g. 15000).",
        );
        return;
      }
      if (tcin === "5000" || tcin === "10000" || tcin === "15000") {
        setStatus(
          `"${tcin}" is usually a poll interval, not a TCIN. Open the Target product page and copy the digits after /A- in the address bar.`,
        );
        return;
      }
      if (tcin.length < 5) {
        setStatus(
          "TCIN looks too short. On Target, copy the number after /A- in the product URL (not the poll interval).",
        );
        return;
      }
      await postJson("/config", body);
      await postJson("/start", body);
      setStatus("Start requested…");
      connectWs();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    }
  });

  $("stop").addEventListener("click", async () => {
    try {
      await postJson("/stop");
      setStatus("Stop requested.");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    }
  });
});
