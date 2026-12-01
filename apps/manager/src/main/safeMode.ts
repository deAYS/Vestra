import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  getRealVestraHomes,
  isTestMode,
  isUnderDir,
} from "@vestra/shared/node/testSafety.js";
import { channelDisplayName, type DiscordChannel } from "../shared/channels.js";
import type { SafeModeResult } from "../shared/doctor.js";
import type { DiscordLifecycle } from "./discordLifecycle.js";
import { userDataDir } from "./discordDoctor.js";

/** The request Vestra consumes at startup (packages/core/src/safeMode.ts). */
export const SAFE_MODE_PLUGIN = "Vestra";
export const SAFE_MODE_REQUEST_KEY = "safeModeNextLaunch";
/** Same limit as the injector's settings reader and writer. */
export const MAX_SETTINGS_BYTES = 20 * 1024 * 1024;
/** Discord's userData copy that the injector still reads when nothing newer exists. */
const LEGACY_SETTINGS_FILE = "vestra-settings.json";

export class SafeModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SafeModeError";
  }
}

export function settingsFileFor(channel: DiscordChannel, appData: string): string {
  return path.join(appData, "Vestra", "settings", `${channel}.json`);
}

export function legacySettingsFileFor(channel: DiscordChannel, appData: string): string {
  return path.join(userDataDir(channel, appData), LEGACY_SETTINGS_FILE);
}

type Candidate =
  | { kind: "missing" }
  | { kind: "invalid" }
  | { kind: "valid"; text: string; value: Record<string, unknown> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The injector's validSettings rules: at most 20 MB of JSON whose root is an object. */
function parseSettings(text: string): Record<string, unknown> | undefined {
  if (Buffer.byteLength(text, "utf8") > MAX_SETTINGS_BYTES) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Any error other than a missing file is thrown: a file we couldn't read is never replaced. */
async function readCandidate(file: string): Promise<Candidate> {
  let text: string;
  try {
    if ((await fs.promises.stat(file)).size > MAX_SETTINGS_BYTES) return { kind: "invalid" };
    text = await fs.promises.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "missing" };
    throw error;
  }
  const value = parseSettings(text);
  return value === undefined ? { kind: "invalid" } : { kind: "valid", text, value };
}

interface Plan {
  /** Current main file text, copied to `.bak` before it is replaced. */
  previous?: string;
  next: string;
}

const UNREADABLE =
  "Vestra's settings for this Discord can't be read, so safe mode wasn't turned on. Nothing was changed.";

/** The settings Discord would load next (same order as the injector), with the request added. */
async function plan(file: string, legacyFile: string | undefined): Promise<Plan> {
  const main = await readCandidate(file);
  if (main.kind === "invalid") {
    const backup = await readCandidate(`${file}.bak`);
    throw new SafeModeError(
      backup.kind === "valid"
        ? "Vestra's settings file is damaged. Open Discord once so Vestra restores it from its backup, then try again. Nothing was changed."
        : UNREADABLE,
    );
  }
  let base: Record<string, unknown> | undefined;
  let damaged = false;
  if (main.kind === "valid") base = main.value;
  else {
    for (const fallback of [`${file}.bak`, ...(legacyFile ? [legacyFile] : [])]) {
      const candidate = await readCandidate(fallback);
      if (candidate.kind === "valid") {
        base = candidate.value;
        break;
      }
      if (candidate.kind === "invalid") damaged = true;
    }
  }
  if (base === undefined)
    throw new SafeModeError(
      damaged
        ? UNREADABLE
        : "Vestra hasn't saved settings for this Discord yet. Open Discord once, then try again.",
    );
  const next = withSafeModeRequest(base);
  if (Buffer.byteLength(next, "utf8") > MAX_SETTINGS_BYTES)
    throw new SafeModeError("Vestra's settings are larger than 20 MB. Nothing was changed.");
  return main.kind === "valid" ? { previous: main.text, next } : { next };
}

/** Adds the request like SettingsStore.setPluginSetting; every other key is copied as it is. */
export function withSafeModeRequest(settings: Record<string, unknown>): string {
  const plugins = settings["plugins"] ?? {};
  if (!isRecord(plugins)) throw new SafeModeError(UNREADABLE);
  const entry = plugins[SAFE_MODE_PLUGIN];
  let current: Record<string, unknown>;
  if (entry === undefined) current = {};
  // A bare boolean is the legacy `{ enabled }` shape the runtime still migrates.
  else if (typeof entry === "boolean") current = { enabled: entry };
  else if (isRecord(entry)) current = entry;
  else throw new SafeModeError(UNREADABLE);
  const options = isRecord(current["settings"]) ? current["settings"] : {};
  return JSON.stringify({
    ...settings,
    plugins: {
      ...plugins,
      [SAFE_MODE_PLUGIN]: {
        ...current,
        enabled: typeof current["enabled"] === "boolean" ? current["enabled"] : false,
        settings: { ...options, [SAFE_MODE_REQUEST_KEY]: true },
      },
    },
  });
}

function assertWriteAllowed(file: string, testMode: boolean | undefined): void {
  if (!isTestMode(testMode)) return;
  if (
    getRealVestraHomes().some((home) => isUnderDir(file, home)) ||
    !isUnderDir(file, os.tmpdir())
  )
    throw new Error(`Refusing to write settings outside a test fixture: ${file}`);
}

let writes: Promise<unknown> = Promise.resolve();

/**
 * Asks Vestra for safe mode on its next start. Uses the injector's write rules: the previous
 * valid file goes to `.bak` first, then the new file replaces it through a temp file and rename.
 * A damaged or unreadable settings file is never overwritten.
 */
export function requestSafeModeInFile(
  file: string,
  options: { legacyFile?: string; testMode?: boolean } = {},
): Promise<void> {
  assertWriteAllowed(file, options.testMode);
  const write = writes
    .catch(() => {})
    .then(async () => {
      const { previous, next } = await plan(file, options.legacyFile);
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      if (previous !== undefined) {
        await fs.promises.writeFile(`${file}.bak.tmp`, previous, "utf8");
        await fs.promises.rename(`${file}.bak.tmp`, `${file}.bak`);
      }
      await fs.promises.writeFile(`${file}.tmp`, next, "utf8");
      await fs.promises.rename(`${file}.tmp`, file);
    });
  writes = write;
  return write;
}

/** Read-only check, so Discord is not closed for a request that would be refused. */
export async function checkSafeModeRequest(
  file: string,
  options: { legacyFile?: string } = {},
): Promise<void> {
  await plan(file, options.legacyFile);
}

export interface SafeModeDeps {
  appData: string;
  lifecycle: Pick<DiscordLifecycle, "runClosed">;
  lock<T>(operation: () => Promise<T>): Promise<T>;
  /** Whether Vestra is installed in this channel's Discord. */
  installed(channel: DiscordChannel): Promise<boolean>;
  testMode?: boolean;
}

/** Closes Discord if it is open, saves the safe mode request, then opens Discord. */
export function openInSafeMode(
  deps: SafeModeDeps,
  channel: DiscordChannel,
): Promise<SafeModeResult> {
  return deps.lock(async () => {
    if (!(await deps.installed(channel)))
      throw new SafeModeError(`Vestra isn't installed in ${channelDisplayName(channel)}.`);
    const file = settingsFileFor(channel, deps.appData);
    const options = {
      legacyFile: legacySettingsFileFor(channel, deps.appData),
      ...(deps.testMode === undefined ? {} : { testMode: deps.testMode }),
    };
    await checkSafeModeRequest(file, options);
    const outcome = await deps.lifecycle.runClosed(
      channel,
      () => requestSafeModeInFile(file, options),
      { alwaysReopen: true },
    );
    return { channel, ...(outcome.warning !== undefined ? { warning: outcome.warning } : {}) };
  });
}
