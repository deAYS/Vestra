import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/** Sentinel file marking a directory tree as an isolated test install. */
export const TEST_SENTINEL = ".vestra-test-install";

/** Env var enabling test mode when no explicit `testMode` is passed. */
export const TEST_MODE_ENV = "VESTRA_TEST";

/** The single explicit override permitting live test writes. Never default true. */
export const LIVE_OVERRIDE_ENV = "VESTRA_ALLOW_LIVE_TESTS";

/** Prominent warning emitted when the live override is used. Never silent. */
export const LIVE_OVERRIDE_WARNING = "[Vestra] WARNING: live Discord test writes are enabled";

/** Gated by the Discord-mutation guard. Registry-only writes use the home guard instead. */
export const DESTRUCTIVE_OPERATIONS = [
  "install",
  "repair",
  "uninstall",
  "applyInject",
  "uninject",
  "resetToBackup",
  "updater-apply",
  "updater-rollback",
  "asar-write",
  "receipt-write",
  "backup-write",
] as const;

export type DestructiveOperation = (typeof DESTRUCTIVE_OPERATIONS)[number];

/** Never guarded: these paths do not call assertDestructiveTestTargetAllowed(). */
export const READ_ONLY_OPERATIONS = ["list", "status", "check", "registry-prune-dry-run"] as const;

export type ReadOnlyOperation = (typeof READ_ONLY_OPERATIONS)[number];

/** True for names in DESTRUCTIVE_OPERATIONS. */
export function isDestructiveOperation(name: string): boolean {
  return (DESTRUCTIVE_OPERATIONS as readonly string[]).includes(name);
}

/** Subset of the injector's `DiscoveryOptions`; shared cannot import the injector. */
export interface DiscoveryLike {
  platform?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
  extraRoots?: Array<{ channel: string; rootDir: string }> | undefined;
}

export interface SafetyOptions {
  /**
   * `true` enables the guards, `false` forces production even with test env vars.
   * Unset falls back to `VESTRA_TEST=1`.
   */
  testMode?: boolean | undefined;
  /**
   * Env and platform that define the real Discord roots (defaults to the process).
   * Tests point it at a fake LocalAppData.
   */
  discovery?: DiscoveryLike | undefined;
  /** Explicitly known fixture roots (allowed test targets / sandbox homes). */
  knownFixtureRoots?: string[] | undefined;
}

/** Explicit context wins; `VESTRA_TEST` is the fallback. `NODE_ENV` is deliberately ignored. */
export function isTestMode(explicit?: boolean): boolean {
  if (explicit === true) return true;
  if (explicit === false) return false;
  return process.env[TEST_MODE_ENV] === "1";
}

/** True only when the dangerous override is explicitly set to "1". */
export function isLiveOverrideEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env[LIVE_OVERRIDE_ENV] === "1";
}

/** Emit the prominent live-override warning. Never silent when overriding. */
export function emitLiveOverrideWarning(warn: (message: string) => void = console.warn): void {
  warn(LIVE_OVERRIDE_WARNING);
}

/** Resolve `.`/`..`, normalize separators, and compare case-insensitively on Windows. */
export function normalizeForCompare(p: string, platform: string = process.platform): string {
  const isWin = platform === "win32";
  const resolved = isWin ? path.win32.resolve(p) : path.resolve(p);
  let normalized = isWin ? path.win32.normalize(resolved) : path.normalize(resolved);
  // Drop a single trailing separator (never the root itself).
  if (normalized.length > 3 && (normalized.endsWith("\\") || normalized.endsWith("/"))) {
    normalized = normalized.slice(0, -1);
  }
  return isWin ? normalized.toLowerCase() : normalized;
}

/** True when `target` is `root` itself or nested anywhere under it. */
export function isUnderDir(target: string, root: string, platform: string = process.platform): boolean {
  const t = normalizeForCompare(target, platform);
  const r = normalizeForCompare(root, platform);
  if (t === r) return true;
  const sep = platform === "win32" ? "\\" : "/";
  return t.startsWith(r + sep);
}

function isUnderAny(target: string, roots: string[], platform: string): boolean {
  return roots.some((r) => isUnderDir(target, r, platform));
}

/**
 * Real Discord roots, computed from paths only (never reads them).
 * Mirrors the layout in `packages/injector/src/paths.ts`.
 */
export function getRealDiscordRoots(options?: {
  platform?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
}): string[] {
  const platform = options?.platform ?? process.platform;
  const env = options?.env ?? process.env;
  if (platform === "win32") {
    const base = env["LOCALAPPDATA"] ?? env["APPDATA"];
    if (base === undefined || base === "") return [];
    return ["Discord", "DiscordCanary", "DiscordPTB"].map((d) => path.join(base, d));
  }
  if (platform === "darwin") {
    return ["Discord.app", "Discord PTB.app", "Discord Canary.app"].map((d) =>
      path.join("/Applications", d),
    );
  }
  const home = env["HOME"] ?? "";
  const roots = ["/usr/share", "/opt"];
  if (home !== "") roots.unshift(path.join(home, ".config"));
  const names = ["discord", "Discord", "discord-ptb", "DiscordPTB", "discord-canary", "DiscordCanary"];
  return roots.flatMap((r) => names.map((n) => path.join(r, n)));
}

/** Real Vestra homes from paths only; mirrors `resolveHome()` in apps/installer/src/home.ts. */
export function getRealVestraHomes(options?: {
  platform?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
}): string[] {
  const platform = options?.platform ?? process.platform;
  const env = options?.env ?? process.env;
  if (platform === "win32") {
    const base = env["APPDATA"];
    return base !== undefined && base !== "" ? [path.join(base, "Vestra")] : [];
  }
  if (platform === "darwin") {
    const home = env["HOME"] ?? os.homedir();
    return home !== "" ? [path.join(home, "Library", "Application Support", "Vestra")] : [];
  }
  const xdg = env["XDG_CONFIG_HOME"];
  if (xdg !== undefined && xdg !== "") return [path.join(xdg, "Vestra")];
  const home = env["HOME"] ?? os.homedir();
  return home !== "" ? [path.join(home, ".config", "Vestra")] : [];
}

/**
 * Walk up from `startDir` (its parent for a file) for `.vestra-test-install`.
 * Only the sentinel file counts, never the path spelling.
 */
export function hasTestSentinel(startDir: string): boolean {
  let dir = path.resolve(startDir);
  try {
    if (fs.statSync(dir).isFile()) dir = path.dirname(dir);
  } catch {
    // Missing path: treat as a directory and still walk up.
  }
  for (let i = 0; i < 10; i++) {
    try {
      if (fs.statSync(path.join(dir, TEST_SENTINEL)).isFile()) return true;
    } catch {
      // Miss — keep walking.
    }
    const parent = path.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
  return false;
}

/**
 * Mutation guard. No-op in production; in test mode throws unless the target is a sentinel
 * fixture, a known fixture root, or the live override is on. Paths are normalized first.
 */
export function assertDestructiveTestTargetAllowed(
  targetPath: string,
  options?: SafetyOptions,
): void {
  if (!isTestMode(options?.testMode)) return;
  if (isLiveOverrideEnabled()) {
    emitLiveOverrideWarning();
    return;
  }
  const platform = options?.discovery?.platform ?? process.platform;
  const env = options?.discovery?.env ?? process.env;
  const realRoots = getRealDiscordRoots({ platform, env });
  if (isUnderAny(targetPath, realRoots, platform)) {
    throw new Error(
      `Refusing destructive test write to real Discord install: ${targetPath} ` +
        `(set ${LIVE_OVERRIDE_ENV}=1 to override explicitly)`,
    );
  }
  if (hasTestSentinel(targetPath)) return;
  const known: string[] = [
    ...(options?.knownFixtureRoots ?? []),
    ...(options?.discovery?.extraRoots?.map((r) => r.rootDir) ?? []),
  ];
  if (known.length > 0 && isUnderAny(targetPath, known, platform)) return;
  throw new Error(
    `Refusing destructive test write to unknown location (no ${TEST_SENTINEL} fixture identity): ${targetPath} ` +
      `(set ${LIVE_OVERRIDE_ENV}=1 to override explicitly)`,
  );
}

/**
 * Home guard. No-op in production; in test mode the home must be under `os.tmpdir()`
 * or a known fixture root. Dry runs that write nothing skip it.
 */
export function assertTestHomeAllowed(homeDir: string, options?: SafetyOptions): void {
  if (!isTestMode(options?.testMode)) return;
  if (isLiveOverrideEnabled()) {
    emitLiveOverrideWarning();
    return;
  }
  const platform = options?.discovery?.platform ?? process.platform;
  const env = options?.discovery?.env ?? process.env;
  const realHomes = getRealVestraHomes({ platform, env });
  if (realHomes.length > 0 && isUnderAny(homeDir, realHomes, platform)) {
    throw new Error(
      `Refusing test registry write to real Vestra home: ${homeDir} ` +
        `(set ${LIVE_OVERRIDE_ENV}=1 to override explicitly)`,
    );
  }
  if (isUnderDir(homeDir, os.tmpdir(), platform)) return;
  const known = options?.knownFixtureRoots ?? [];
  if (known.length > 0 && isUnderAny(homeDir, known, platform)) return;
  throw new Error(
    `Refusing test registry write outside sandbox home (use an os.tmpdir() fixture or knownFixtureRoots): ${homeDir} ` +
      `(set ${LIVE_OVERRIDE_ENV}=1 to override explicitly)`,
  );
}
