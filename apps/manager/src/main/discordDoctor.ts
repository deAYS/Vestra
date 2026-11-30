import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { compareVersions } from "@vestra/shared";
import { isTestMode, isUnderDir } from "@vestra/shared/node/testSafety.js";
import { channelDisplayName, type DiscordChannel } from "../shared/channels.js";
import {
  formatBytes,
  type CacheClearResult,
  type HealthFinding,
  type HealthReport,
} from "../shared/doctor.js";
import type { DiscordInstallation } from "../shared/types.js";
import {
  belongsToRoot,
  imageNames,
  type DiscordLifecycle,
  type DiscordProcess,
} from "./discordLifecycle.js";

/**
 * Chromium caches under Discord's data folder that it rebuilds on the next start.
 * Logins and settings live elsewhere (Local Storage, IndexedDB, Network, settings.json).
 */
export const CACHE_FOLDERS = [
  "Cache",
  "Code Cache",
  "GPUCache",
  "DawnCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GPUPersistentCache",
  "GrShaderCache",
  "ShaderCache",
] as const;

const USER_DATA_DIRS: Record<DiscordChannel, string> = {
  stable: "discord",
  ptb: "discordptb",
  canary: "discordcanary",
};

/** Below this, Discord updates can fail to unpack. */
export const LOW_DISK_BYTES = 2 * 1024 ** 3;

export function userDataDir(channel: DiscordChannel, appData: string): string {
  return path.join(appData, USER_DATA_DIRS[channel]);
}

function assertClearAllowed(userData: string, testMode: boolean | undefined): void {
  const name = path.basename(userData).toLowerCase();
  if (!Object.values(USER_DATA_DIRS).includes(name))
    throw new Error("Not a Discord data folder. Nothing was deleted.");
  if (!isTestMode(testMode)) return;
  const appData = process.env["APPDATA"];
  const real =
    appData !== undefined && appData !== ""
      ? Object.values(USER_DATA_DIRS).map((dir) => path.join(appData, dir))
      : [];
  if (real.some((dir) => isUnderDir(userData, dir)) || !isUnderDir(userData, os.tmpdir()))
    throw new Error(`Refusing to clear a cache outside a test fixture: ${userData}`);
}

/** Total size of regular files below `target`, never following links. */
export async function sizeOf(target: string): Promise<number> {
  let stat: fs.Stats;
  try {
    stat = await fs.promises.lstat(target);
  } catch {
    return 0;
  }
  if (stat.isSymbolicLink()) return 0;
  if (!stat.isDirectory()) return stat.size;
  let entries: string[];
  try {
    entries = await fs.promises.readdir(target);
  } catch {
    return 0;
  }
  const sizes = await Promise.all(entries.map((entry) => sizeOf(path.join(target, entry))));
  return sizes.reduce((sum, size) => sum + size, 0);
}

async function cacheFolder(userData: string, name: string): Promise<string | undefined> {
  const target = path.join(userData, name);
  try {
    const stat = await fs.promises.lstat(target);
    // A linked cache folder could point anywhere, so it is left alone.
    return stat.isDirectory() && !stat.isSymbolicLink() ? target : undefined;
  } catch {
    return undefined;
  }
}

export async function cacheSize(userData: string): Promise<number> {
  let total = 0;
  for (const name of CACHE_FOLDERS) {
    const target = await cacheFolder(userData, name);
    if (target !== undefined) total += await sizeOf(target);
  }
  return total;
}

/** Deletes only the allowlisted cache folders directly inside `userData`. */
export async function clearCacheFolders(
  userData: string,
  options: { testMode?: boolean } = {},
): Promise<Omit<CacheClearResult, "channel" | "warning">> {
  assertClearAllowed(userData, options.testMode);
  const out = { freedBytes: 0, cleared: [] as string[], failed: [] as string[] };
  let root: fs.Stats;
  try {
    root = await fs.promises.lstat(userData);
  } catch {
    return out;
  }
  if (root.isSymbolicLink() || !root.isDirectory())
    throw new Error("Discord's data folder is not a normal folder. Nothing was deleted.");
  for (const name of CACHE_FOLDERS) {
    const target = await cacheFolder(userData, name);
    if (target === undefined) continue;
    const before = await sizeOf(target);
    try {
      await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      out.cleared.push(name);
      out.freedBytes += before;
    } catch {
      out.failed.push(name);
      out.freedBytes += Math.max(0, before - (await sizeOf(target)));
    }
  }
  return out;
}

export interface ClearCacheDeps {
  appData: string;
  lifecycle: Pick<DiscordLifecycle, "runClosed">;
  lock<T>(operation: () => Promise<T>): Promise<T>;
  testMode?: boolean;
}

/** Closes Discord if it is open, clears its cache, then reopens it. */
export function clearDiscordCache(
  deps: ClearCacheDeps,
  channel: DiscordChannel,
): Promise<CacheClearResult> {
  return deps.lock(async () => {
    const userData = userDataDir(channel, deps.appData);
    const options = deps.testMode === undefined ? {} : { testMode: deps.testMode };
    const outcome = await deps.lifecycle.runClosed(channel, () =>
      clearCacheFolders(userData, options),
    );
    const warnings: string[] = [];
    if (outcome.result.failed.length > 0)
      warnings.push("Some files were in use and were kept.");
    if (outcome.warning !== undefined) warnings.push(outcome.warning);
    return {
      channel,
      ...outcome.result,
      ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
    };
  });
}

export interface HealthDeps {
  appData: string;
  discover(channel: DiscordChannel): Promise<DiscordInstallation | undefined>;
  processes(): Promise<DiscordProcess[]>;
  /** Free bytes on the drive holding `dir`, or undefined when unknown. */
  freeSpace(dir: string): Promise<number | undefined>;
}

export async function freeSpace(dir: string): Promise<number | undefined> {
  try {
    const stats = await fs.promises.statfs(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return undefined;
  }
}

async function appVersions(rootDir: string): Promise<string[]> {
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && /^app-\d+(\.\d+)*$/.test(entry.name))
    .map((entry) => entry.name.slice(4))
    .sort(compareVersions);
}

async function downloadedVersions(rootDir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await fs.promises.readdir(path.join(rootDir, "packages"));
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const match = /^.+?-(\d+(?:\.\d+)+)-(?:full|delta)\.nupkg$/i.exec(name);
    return match?.[1] !== undefined ? [match[1]] : [];
  });
}

function versionFolderOf(executable: string, rootDir: string): string | undefined {
  const first = path.win32.relative(rootDir, executable).split(/[\\/]/)[0] ?? "";
  return /^app-\d+(\.\d+)*$/.test(first) ? first.slice(4) : undefined;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** Read-only checks for one Discord channel. Nothing here changes files or processes. */
export async function diagnose(deps: HealthDeps, channel: DiscordChannel): Promise<HealthReport> {
  const findings: HealthFinding[] = [];
  const name = channelDisplayName(channel);
  const install = await deps.discover(channel);
  if (install === undefined) {
    findings.push({
      id: "not-found",
      level: "warn",
      text: `${name} wasn't found.`,
      hint: "Refresh the list.",
    });
    return { channel, findings };
  }
  const versions = await appVersions(install.rootDir);
  const newest = versions[versions.length - 1] ?? install.version ?? undefined;
  findings.push({
    id: "version",
    level: "ok",
    text: newest !== undefined ? `${name} ${newest} is installed.` : `${name} is installed.`,
  });

  let processes: DiscordProcess[] | undefined;
  try {
    processes = await deps.processes();
  } catch {
    processes = undefined;
  }
  const image = imageNames[channel].toLowerCase();
  const mine = (processes ?? []).filter((proc) => belongsToRoot(proc.executable, install.rootDir));
  const clients = mine.filter((proc) => path.win32.basename(proc.executable).toLowerCase() === image);
  if (processes === undefined)
    findings.push({ id: "running", level: "info", text: "Couldn't tell whether Discord is running." });
  else
    findings.push({
      id: "running",
      level: "ok",
      text: clients.length > 0 ? "Discord is running." : "Discord is closed.",
    });
  if (mine.some((proc) => path.win32.basename(proc.executable).toLowerCase() === "update.exe"))
    findings.push({
      id: "updater-running",
      level: "info",
      text: "Discord's updater is running.",
      hint: "Wait for it to finish before clearing the cache.",
    });

  const running = new Set(
    clients.flatMap((proc) => {
      const version = versionFolderOf(proc.executable, install.rootDir);
      return version !== undefined ? [version] : [];
    }),
  );
  if (newest !== undefined && [...running].some((version) => compareVersions(version, newest) < 0))
    findings.push({
      id: "update-ready",
      level: "info",
      text: `Discord ${newest} is ready but ${[...running].sort(compareVersions)[0]} is still running.`,
      hint: "Restart Discord to finish the update.",
    });
  const staged = (await downloadedVersions(install.rootDir)).sort(compareVersions).pop();
  if (staged !== undefined && newest !== undefined && compareVersions(staged, newest) > 0)
    findings.push({
      id: "update-downloaded",
      level: "info",
      text: `Discord ${staged} is downloaded but not installed yet.`,
      hint: "Discord installs it the next time it starts.",
    });

  const older = versions.slice(0, -1);
  if (older.length > 1) {
    let size = 0;
    for (const version of older) size += await sizeOf(path.join(install.rootDir, `app-${version}`));
    findings.push({
      id: "old-versions",
      level: "info",
      text: `${plural(older.length, "older Discord version")} still on disk (${formatBytes(size)}).`,
    });
  }

  const free = await deps.freeSpace(install.rootDir);
  if (free !== undefined) {
    const drive = path.win32.parse(install.rootDir).root.replace(/[\\/]+$/, "") || "this drive";
    findings.push(
      free < LOW_DISK_BYTES
        ? {
            id: "disk",
            level: "warn",
            text: `Only ${formatBytes(free)} free on ${drive}.`,
            hint: "Free up some space. Discord updates can fail on a full drive.",
          }
        : { id: "disk", level: "ok", text: `${formatBytes(free)} free on ${drive}.` },
    );
  }

  const userData = userDataDir(channel, deps.appData);
  if (!fs.existsSync(userData)) {
    findings.push({ id: "cache", level: "info", text: "Discord hasn't saved any data yet." });
  } else {
    const size = await cacheSize(userData);
    findings.push(
      size > 0
        ? {
            id: "cache",
            level: "info",
            text: `Discord's cache uses ${formatBytes(size)}.`,
            hint: "Clearing it can fix slow loading or broken images.",
            action: "clear-cache",
          }
        : { id: "cache", level: "ok", text: "Discord's cache is empty." },
    );
  }
  return { channel, findings };
}
