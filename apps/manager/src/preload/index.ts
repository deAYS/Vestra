import { contextBridge, ipcRenderer } from "electron";
import { MANAGER_IPC } from "../shared/channels.js";
import type { UpdateState } from "../shared/updates.js";
import type { ThemeLinkAction, ThemeLinkState } from "../shared/themeLinks.js";
import type {
  CheckSummary,
  DiscordInstallation,
  InstallerProgressEvent,
  OperationSummary,
  StatusSummary,
  MaintenanceStatus,
  RunStatusMap,
} from "../shared/types.js";
import type {
  CacheClearResult,
  HealthReport,
  SafeModeResult,
} from "../shared/doctor.js";
import type {
  DiscordChannel,
  ManagerWindowAction,
  ManagerWindowState,
} from "../shared/channels.js";

declare const __VESTRA_MANAGER_DEV__: boolean;

export interface VestraManagerApi {
  updateState(): Promise<UpdateState>;
  checkUpdate(): Promise<UpdateState>;
  downloadUpdate(): Promise<UpdateState>;
  installUpdate(): Promise<UpdateState>;
  dismissUpdateError(): Promise<UpdateState>;
  onUpdate(listener: (state: UpdateState) => void): () => void;
  windowAction(action: ManagerWindowAction): void;
  onWindowState(listener: (state: ManagerWindowState) => void): () => void;
  discover(): Promise<DiscordInstallation[]>;
  status(args?: { channels?: DiscordChannel[] }): Promise<StatusSummary>;
  check(args?: { channels?: DiscordChannel[] }): Promise<CheckSummary>;
  install(args: { channels: DiscordChannel[] }): Promise<OperationSummary>;
  repair(args: { channels: DiscordChannel[] }): Promise<OperationSummary>;
  uninstall(args: { channels: DiscordChannel[] }): Promise<OperationSummary>;
  restartDiscord(args: { channels: DiscordChannel[] }): Promise<OperationSummary>;
  discordRunning(args: { channels: DiscordChannel[] }): Promise<boolean>;
  clearDiscordCache(args: { channels: DiscordChannel[] }): Promise<CacheClearResult>;
  discordHealth(args: { channels: DiscordChannel[] }): Promise<HealthReport>;
  openSafeMode(args: { channels: DiscordChannel[] }): Promise<SafeModeResult>;
  runStatus(): Promise<RunStatusMap>;
  onProgress(listener: (event: InstallerProgressEvent) => void): () => void;
  isDevelopmentBuild(): boolean;
  maintenanceStatus(): Promise<MaintenanceStatus>;
  setMaintenance(enabled: boolean): Promise<MaintenanceStatus>;
  themeLinkState(): Promise<ThemeLinkState | null>;
  respondThemeLink(id: string, action: ThemeLinkAction): Promise<ThemeLinkState | null>;
  onThemeLink(listener: (state: ThemeLinkState | null) => void): () => void;
}

const api: VestraManagerApi = {
  updateState: () => ipcRenderer.invoke(MANAGER_IPC.updateGet),
  checkUpdate: () => ipcRenderer.invoke(MANAGER_IPC.updateCheck),
  downloadUpdate: () => ipcRenderer.invoke(MANAGER_IPC.updateDownload),
  installUpdate: () => ipcRenderer.invoke(MANAGER_IPC.updateInstall),
  dismissUpdateError: () =>
    ipcRenderer.invoke(MANAGER_IPC.updateDismissError),
  onUpdate: (listener) => {
    const wrapped = (_event: unknown, state: UpdateState): void =>
      listener(state);
    ipcRenderer.on(MANAGER_IPC.updateState, wrapped);
    return () => ipcRenderer.removeListener(MANAGER_IPC.updateState, wrapped);
  },
  windowAction: (action) => ipcRenderer.send(MANAGER_IPC.windowAction, action),
  onWindowState: (listener) => {
    const wrapped = (_event: unknown, state: ManagerWindowState): void =>
      listener(state);
    ipcRenderer.on(MANAGER_IPC.windowState, wrapped);
    ipcRenderer.send(MANAGER_IPC.windowAction, "sync");
    return () => ipcRenderer.removeListener(MANAGER_IPC.windowState, wrapped);
  },
  discover: () => ipcRenderer.invoke(MANAGER_IPC.discover),
  status: (args) => ipcRenderer.invoke(MANAGER_IPC.status, args ?? {}),
  check: (args) => ipcRenderer.invoke(MANAGER_IPC.check, args ?? {}),
  install: (args) => ipcRenderer.invoke(MANAGER_IPC.install, args),
  repair: (args) => ipcRenderer.invoke(MANAGER_IPC.repair, args),
  uninstall: (args) => ipcRenderer.invoke(MANAGER_IPC.uninstall, args),
  restartDiscord: (args) => ipcRenderer.invoke(MANAGER_IPC.restartDiscord, args),
  discordRunning: (args) => ipcRenderer.invoke(MANAGER_IPC.discordRunning, args),
  clearDiscordCache: (args) =>
    ipcRenderer.invoke(MANAGER_IPC.clearDiscordCache, args),
  discordHealth: (args) => ipcRenderer.invoke(MANAGER_IPC.discordHealth, args),
  openSafeMode: (args) => ipcRenderer.invoke(MANAGER_IPC.openSafeMode, args),
  runStatus: () => ipcRenderer.invoke(MANAGER_IPC.runStatus),
  maintenanceStatus: () => ipcRenderer.invoke(MANAGER_IPC.maintenanceStatus),
  setMaintenance: (enabled) =>
    ipcRenderer.invoke(MANAGER_IPC.maintenanceSet, enabled),
  themeLinkState: () => ipcRenderer.invoke(MANAGER_IPC.themeLinkGet),
  respondThemeLink: (id, action) =>
    ipcRenderer.invoke(MANAGER_IPC.themeLinkRespond, String(id), String(action)),
  onThemeLink: (listener) => {
    const wrapped = (_event: unknown, state: ThemeLinkState | null): void =>
      listener(state);
    ipcRenderer.on(MANAGER_IPC.themeLinkState, wrapped);
    return () =>
      ipcRenderer.removeListener(MANAGER_IPC.themeLinkState, wrapped);
  },
  onProgress: (listener) => {
    const wrapped = (_event: unknown, event: InstallerProgressEvent): void => {
      listener(event);
    };
    ipcRenderer.on(MANAGER_IPC.progress, wrapped);
    return () => {
      ipcRenderer.removeListener(MANAGER_IPC.progress, wrapped);
    };
  },
  isDevelopmentBuild: () =>
    typeof __VESTRA_MANAGER_DEV__ !== "undefined"
      ? __VESTRA_MANAGER_DEV__
      : false,
};

if (typeof __VESTRA_MANAGER_DEV__ !== "undefined" && __VESTRA_MANAGER_DEV__) {
  console.log("[Vestra Manager] preload loaded");
}

try {
  contextBridge.exposeInMainWorld("vestraManager", api);
} catch (err: unknown) {
  if (typeof __VESTRA_MANAGER_DEV__ !== "undefined" && __VESTRA_MANAGER_DEV__) {
    console.error(
      `[Vestra Manager] preload expose failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  throw err;
}
