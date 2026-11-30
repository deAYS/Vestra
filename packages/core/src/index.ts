import {
  VESTRA_API_VERSION,
  VESTRA_BRANDING,
  VESTRA_COLORS,
  VESTRA_VERSION,
} from "@vestra/shared";
import { Logger } from "./api/logger.js";
import { Settings, type SettingsStore } from "./api/settings.js";
import { Styles, type StylesManager } from "./api/styles.js";
import { refreshLocalThemes, startThemes } from "./themes.js";
import { startPluginShortcuts } from "./pluginShortcuts.js";
import { BUILTIN_PLUGINS } from "./builtins.js";
import { pluginManager, type PluginManager } from "./pluginManager.js";
import { mountVestraSettings, unmountVestraSettings } from "./ui/mount.js";
import type { VestraUIDeps } from "./ui/types.js";
import { Webpack, type WebpackFinder } from "./webpack/index.js";
import { patcher, type Patcher } from "./api/patcher.js";
import { Discord, type DiscordAPI } from "./discord/index.js";
import { Native, NativeBridge } from "./api/native.js";
import { Toasts, type ToastManager } from "./api/toasts.js";
import {
  SAFE_MODE_ALLOWED_PLUGINS,
  reloadDiscord,
  restartInSafeMode,
  takeSafeModeRequest,
} from "./safeMode.js";
import { isBisectDone, resumeBisect, type BisectState } from "./pluginBisect.js";
import {
  mountOverlay,
  overlayController,
  startOverlayShortcuts,
} from "./ui/Overlay.js";

export interface VestraUI {
  mountSettings(container: Element, deps?: VestraUIDeps): () => void;
  unmountSettings(container: Element): void;
  openSettings(): void;
  closeSettings(): void;
  toggleSettings(): void;
}

export interface VestraRuntime {
  readonly version: string;
  readonly apiVersion: string;
  readonly started: boolean;
  start(): Promise<void>;
  stop(): Promise<void>;
  readonly Logger: typeof Logger;
  readonly Plugins: PluginManager;
  readonly Settings: SettingsStore;
  readonly Styles: StylesManager;
  readonly UI: VestraUI;
  readonly Webpack: WebpackFinder;
  readonly Patcher: Patcher;
  readonly Discord: DiscordAPI;
  readonly Native: NativeBridge;
  readonly Toasts: ToastManager;
}

// Store/local plugins load before start(); keep built-in names theirs.
pluginManager.reserveNames(BUILTIN_PLUGINS);

let started = false;
let exposedGlobal = false;
let stopThemes: (() => void) | undefined;
let stopOverlay: (() => void) | undefined;
let stopShortcuts: (() => void) | undefined;
let stopPluginShortcuts: (() => void) | undefined;
let updateTimer: ReturnType<typeof setInterval> | undefined;
let lastUpdateNotice = "";
let removeCloseFlush: (() => void) | undefined;
let stopProblemOffer: (() => void) | undefined;
/** Background plugin boot; stop() waits for it so nothing starts after stop. */
let pluginBoot: Promise<void> | undefined;

function bootPlugins(): void {
  pluginBoot = pluginManager.startEnabled().catch((err: unknown) => {
    Logger.captureError(err, "Vestra.start.Plugins");
  });
}

/** Bounded: every plugin start is time-boxed by the plugin manager. */
async function waitForPluginBoot(): Promise<void> {
  const boot = pluginBoot;
  pluginBoot = undefined;
  await boot;
}

function openTroubleshoot(): void {
  Settings.setPluginSetting("Vestra", "lastSettingsPage", "troubleshoot");
  overlayController.open();
}

/** Offer safe mode once per launch, on the first plugin that fails or stalls on start. */
function offerSafeModeOnProblem(): () => void {
  let offered = false;
  return pluginManager.onStartProblem(({ name, reason }) => {
    if (offered || !started) return;
    offered = true;
    Toasts.show({
      type: "warn",
      title:
        reason === "timeout"
          ? `${name} is taking too long to start`
          : `${name} failed to start and was turned off`,
      message:
        "If Discord misbehaves, restart in safe mode to run it without plugins.",
      durationMs: 0,
      action: {
        label: "Restart in safe mode",
        run: () => void restartInSafeMode(Settings),
      },
    });
  });
}

function showLaunchNotice(safeMode: boolean, bisect: BisectState | undefined): void {
  if (safeMode) {
    Toasts.show({
      title: "Safe mode",
      message: "Plugins are paused for this session. Your theme and QuickCSS stay on.",
      durationMs: 10000,
      action: { label: "Leave safe mode", run: reloadDiscord },
    });
    return;
  }
  if (bisect !== undefined && bisect.reloaded && !isBisectDone(bisect)) {
    Toasts.show({
      title: `Finding the culprit, step ${bisect.step}`,
      message: "Is the problem gone? Tell Vestra to continue.",
      durationMs: 0,
      action: { label: "Answer", run: openTroubleshoot },
    });
    return;
  }
  const enabled = pluginManager.list().filter((p) => p.enabled).length;
  if (Settings.getPluginSetting("Vestra", "startupNotification") !== false)
    Toasts.info(
      `${VESTRA_BRANDING.name} is ready`,
      `${enabled} plugin${enabled === 1 ? "" : "s"} enabled. Your workspace is ready.`,
      5000,
    );
}

/** Page close cannot await: write pending settings through the blocking channel. */
function installCloseFlush(): void {
  if (removeCloseFlush) return;
  const target = globalThis as {
    addEventListener?: (type: string, listener: () => void) => void;
    removeEventListener?: (type: string, listener: () => void) => void;
  };
  if (
    typeof target.addEventListener !== "function" ||
    typeof target.removeEventListener !== "function"
  )
    return;
  const flushOnClose = (): void => {
    try {
      Settings.flushSync();
    } catch (err: unknown) {
      Logger.captureError(err, "Vestra.close.Settings.flush");
    }
  };
  target.addEventListener("beforeunload", flushOnClose);
  target.addEventListener("pagehide", flushOnClose);
  removeCloseFlush = () => {
    target.removeEventListener?.("beforeunload", flushOnClose);
    target.removeEventListener?.("pagehide", flushOnClose);
    removeCloseFlush = undefined;
  };
}

async function checkUpdateNotice(): Promise<void> {
  if (!Native.isAvailable()) return;
  try {
    const update = await Native.checkForUpdates();
    if (
      started &&
      update.available &&
      update.version &&
      update.version !== lastUpdateNotice
    ) {
      lastUpdateNotice = update.version;
      Toasts.info(
        "Vestra update available",
        `v${update.version} is ready to download. Open About Vestra → Updates.`,
        10000,
      );
    }
  } catch {
    /* An offline update check must not interrupt Discord startup. */
  }
}
let lifecycle: Promise<void> = Promise.resolve();

// Serialize the whole runtime lifecycle, including concurrent start/stop calls.
function schedule(operation: () => Promise<void>): Promise<void> {
  const next = lifecycle.then(operation, operation);
  lifecycle = next.catch(() => {});
  return next;
}

function printBanner(): void {
  const style = `color:${VESTRA_COLORS.text};background:${VESTRA_COLORS.primary};padding:2px 6px;border-radius:4px`;
  console.log(
    `%c${VESTRA_BRANDING.name}%c v${VESTRA_VERSION} — ${VESTRA_BRANDING.tagline}`,
    style,
    `color:${VESTRA_COLORS.mutedText}`,
  );
}

function exposeGlobal(runtime: VestraRuntime): void {
  try {
    const g = globalThis as Record<string, unknown>;
    if (g[VESTRA_BRANDING.globalObject] === undefined) {
      g[VESTRA_BRANDING.globalObject] = runtime;
      exposedGlobal = true;
    }
  } catch (err: unknown) {
    Logger.captureError(err, "exposeGlobal");
  }
}

function revokeGlobal(): void {
  if (!exposedGlobal) return;
  try {
    const g = globalThis as Record<string, unknown>;
    if (g[VESTRA_BRANDING.globalObject] === runtime) {
      delete g[VESTRA_BRANDING.globalObject];
    }
  } catch (err: unknown) {
    Logger.captureError(err, "revokeGlobal");
  } finally {
    exposedGlobal = false;
  }
}

export async function start(): Promise<void> {
  return schedule(startRuntime);
}

async function startRuntime(): Promise<void> {
  if (started) {
    Logger.warn("Vestra.start() called while already started — ignoring.");
    return;
  }
  try {
    printBanner();
    Logger.info("Starting Vestra runtime…");
    // Load settings before plugins so saved flags apply; Settings.load() salvages corrupt data.
    try {
      if (Native.isAvailable() && !(await Settings.connectStorage(Native))) {
        Toasts.error(
          "Preferences could not be saved",
          "Vestra cannot access its settings file. Check file permissions before restarting Discord.",
        );
      }
      Settings.load();
    } catch (err: unknown) {
      Logger.captureError(err, "Vestra.start.Settings.load");
    }
    // Both run before plugins start so this launch uses the right flags.
    let safeMode = false;
    let bisect: BisectState | undefined;
    try {
      safeMode = takeSafeModeRequest(Settings);
      bisect = resumeBisect(Settings, !safeMode);
    } catch (err: unknown) {
      Logger.captureError(err, "Vestra.start.Troubleshoot");
    }
    pluginManager.setSafeMode(safeMode, SAFE_MODE_ALLOWED_PLUGINS);
    installCloseFlush();
    // Boot persisted plugins registered before start().
    for (const plugin of BUILTIN_PLUGINS) {
      if (!pluginManager.get(plugin.name)) pluginManager.register(plugin);
    }
    stopThemes?.();
    if (Native.isAvailable()) {
      try {
        await refreshLocalThemes();
      } catch (error) {
        Logger.captureError(error, "Local theme files");
      }
    }
    stopThemes = startThemes();
    // Mount the overlay before plugins start so a slow plugin never delays the UI.
    try {
      stopOverlay?.();
      stopShortcuts?.();
      stopPluginShortcuts?.();
      stopOverlay = mountOverlay({
        settings: Settings,
        plugins: pluginManager,
        version: VESTRA_VERSION,
      });
      stopShortcuts = startOverlayShortcuts({ settings: Settings });
      stopPluginShortcuts = startPluginShortcuts(Settings, pluginManager);
    } catch (err: unknown) {
      Logger.captureError(err, "Vestra.start.Overlay");
    }
    exposeGlobal(runtime);
    started = true;
    stopProblemOffer?.();
    stopProblemOffer = offerSafeModeOnProblem();
    // start() resolves once the UI is up (the loader then closes the splash);
    // plugins keep booting in the background.
    bootPlugins();
    clearInterval(updateTimer);
    updateTimer = setInterval(
      () => void checkUpdateNotice(),
      6 * 60 * 60 * 1000,
    );
    void checkUpdateNotice();
    Logger.info("Vestra runtime started.");
    try {
      showLaunchNotice(safeMode, bisect);
    } catch (err: unknown) {
      Logger.captureError(err, "Vestra.start.Toast");
    }
  } catch (err: unknown) {
    Logger.captureError(err, "Vestra.start");
    stopProblemOffer?.();
    stopProblemOffer = undefined;
    pluginManager.abortBoot();
    await waitForPluginBoot();
    await pluginManager.shutdown();
    stopThemes?.();
    stopOverlay?.();
    stopShortcuts?.();
    stopPluginShortcuts?.();
    try {
      await Settings.flush();
    } catch (flushErr: unknown) {
      Logger.captureError(flushErr, "Vestra.start.Settings.flush");
    }
    removeCloseFlush?.();
    revokeGlobal();
    throw err;
  }
}

export async function stop(): Promise<void> {
  return schedule(stopRuntime);
}

async function stopRuntime(): Promise<void> {
  clearInterval(updateTimer);
  updateTimer = undefined;
  if (!started) return;
  try {
    stopProblemOffer?.();
    stopProblemOffer = undefined;
    stopPluginShortcuts?.();
    stopPluginShortcuts = undefined;
    Logger.info("Stopping Vestra runtime…");
    // No further plugin starts; wait only for the one in flight.
    pluginManager.abortBoot();
    await waitForPluginBoot();
    // Suspend running plugins; enabled flags persist for next start().
    await pluginManager.shutdown();
    // Plugins release their own resources; themes belong to the runtime.
    try {
      stopThemes?.();
    } catch (err: unknown) {
      Logger.captureError(err, "Vestra.stop.QuickCSS");
    } finally {
      stopThemes = undefined;
    }
    try {
      stopShortcuts?.();
    } catch (err: unknown) {
      Logger.captureError(err, "Vestra.stop.Shortcuts");
    } finally {
      stopShortcuts = undefined;
    }
    try {
      stopOverlay?.();
    } catch (err: unknown) {
      Logger.captureError(err, "Vestra.stop.Overlay");
    } finally {
      stopOverlay = undefined;
    }
    // Pending changes only; a clean store does not rewrite the file.
    try {
      await Settings.flush();
    } catch (err: unknown) {
      Logger.captureError(err, "Vestra.stop.Settings.save");
    } finally {
      removeCloseFlush?.();
    }
    revokeGlobal();
  } catch (err: unknown) {
    Logger.captureError(err, "Vestra.stop");
    throw err;
  } finally {
    started = false;
    Logger.info("Vestra runtime stopped.");
  }
}

export const UI: VestraUI = {
  mountSettings: (container, deps) => mountVestraSettings(container, deps),
  unmountSettings: (container) => {
    unmountVestraSettings(container);
  },
  openSettings: () => {
    overlayController.open();
  },
  closeSettings: () => {
    overlayController.close();
  },
  toggleSettings: () => {
    overlayController.toggle();
  },
};

export const runtime: VestraRuntime = {
  version: VESTRA_VERSION,
  apiVersion: VESTRA_API_VERSION,
  get started(): boolean {
    return started;
  },
  start,
  stop,
  Logger,
  Plugins: pluginManager,
  Settings,
  Styles,
  UI,
  Webpack,
  Patcher: patcher,
  Discord,
  Native,
  Toasts,
};

export const Vestra: VestraRuntime = runtime;
export default Vestra;
