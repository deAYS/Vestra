import type { DiscordChannel } from "./channels.js";

export interface CacheClearResult {
  channel: DiscordChannel;
  freedBytes: number;
  /** Allowlisted folders that were present and removed. */
  cleared: string[];
  /** Allowlisted folders that were only partly removed, usually because a file was in use. */
  failed: string[];
  warning?: string;
}

export type HealthLevel = "ok" | "info" | "warn";

export interface HealthFinding {
  id: string;
  level: HealthLevel;
  text: string;
  hint?: string;
  /** A safe action the Manager can run for this finding. */
  action?: "clear-cache";
}

export interface HealthReport {
  channel: DiscordChannel;
  findings: HealthFinding[];
}

export interface SafeModeResult {
  channel: DiscordChannel;
  warning?: string;
}

export function safeModeNotice(result: SafeModeResult): string {
  return result.warning
    ? `Safe mode is set for the next start. ${result.warning}`
    : "Discord opened in safe mode. Plugins are paused until it restarts.";
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024)
    return `${Math.max(0, Math.round(Number.isFinite(bytes) ? bytes : 0))} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const shown = value >= 100 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, "");
  return `${shown} ${units[unit]}`;
}

export function clearCacheNotice(result: CacheClearResult): string {
  const freed =
    result.freedBytes > 0
      ? `Freed ${formatBytes(result.freedBytes)} of Discord cache.`
      : "Discord's cache was already empty.";
  return result.warning ? `${freed} ${result.warning}` : freed;
}
