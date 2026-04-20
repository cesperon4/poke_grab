import type { RunnerConfig, RunnerStatus } from "@poke-grab/shared";

let config: RunnerConfig | null = null;
let status: RunnerStatus = { phase: "idle", message: "Runner idle" };
let running = false;

export function getConfig(): RunnerConfig | null {
  return config;
}

export function setConfig(next: RunnerConfig): void {
  config = next;
}

export function getStatus(): RunnerStatus {
  return status;
}

export function setStatus(partial: Partial<RunnerStatus> & Pick<RunnerStatus, "phase" | "message">): void {
  status = { ...status, ...partial };
}

export function isRunning(): boolean {
  return running;
}

export function setRunning(value: boolean): void {
  running = value;
}
