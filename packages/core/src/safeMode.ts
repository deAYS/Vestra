import { Logger } from "./api/logger.js";
import type { SettingsStore } from "./api/settings.js";

export const SAFE_MODE_REQUEST_KEY = "safeModeNextLaunch";

/** Plugins that keep running in safe mode: QuickCSS only applies the user's own CSS. */
export const SAFE_MODE_ALLOWED_PLUGINS: readonly string[] = ["QuickCSS"];

/** Ask for safe mode on the next launch only. Enabled flags are not touched. */
export function requestSafeMode(settings: SettingsStore): void {
  settings.setPluginSetting("Vestra", SAFE_MODE_REQUEST_KEY, true);
}

/** True at most once per request, so the launch after safe mode is normal again. */
export function takeSafeModeRequest(settings: SettingsStore): boolean {
  if (settings.getPluginSetting("Vestra", SAFE_MODE_REQUEST_KEY) !== true)
    return false;
  settings.setPluginSetting("Vestra", SAFE_MODE_REQUEST_KEY, false);
  return true;
}

export function reloadDiscord(): void {
  try {
    const location = (globalThis as { location?: { reload?: () => void } })
      .location;
    location?.reload?.();
  } catch (err: unknown) {
    Logger.captureError(err, "SafeMode.reload");
  }
}

/** Save the request before reloading so a pending settings write cannot drop it. */
export async function restartInSafeMode(
  settings: SettingsStore,
  reload: () => void = reloadDiscord,
): Promise<void> {
  requestSafeMode(settings);
  try {
    await settings.flush();
  } catch (err: unknown) {
    Logger.captureError(err, "SafeMode.flush");
  }
  reload();
}
