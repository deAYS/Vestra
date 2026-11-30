import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, BrowserWindow, ipcMain } from "electron";
import { MANAGER_IPC } from "../shared/channels.js";
import { isManagerSender } from "./sender.js";
import { ThemeLinkController } from "./themeLinkController.js";
import { THEME_LINK_SCHEME } from "./themeLinks.js";

export function setupThemeLinks(
  homeDir: string,
  options: { fetch?: typeof fetch } = {},
): ThemeLinkController {
  const rendererUrl = pathToFileURL(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "renderer",
      "index.html",
    ),
  ).href;
  const controller = new ThemeLinkController({
    themesDir: path.join(homeDir, "themes"),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    publish: (state) => {
      for (const win of BrowserWindow.getAllWindows())
        if (!win.webContents.isDestroyed())
          win.webContents.send(MANAGER_IPC.themeLinkState, state);
    },
  });
  ipcMain.handle(MANAGER_IPC.themeLinkGet, (event) => {
    if (!isManagerSender(event, rendererUrl))
      throw new Error("Untrusted Manager IPC sender.");
    return controller.current();
  });
  ipcMain.handle(
    MANAGER_IPC.themeLinkRespond,
    (event, id: unknown, action: unknown) => {
      if (!isManagerSender(event, rendererUrl))
        throw new Error("Untrusted Manager IPC sender.");
      return controller.respond(id, action);
    },
  );
  return controller;
}

/**
 * NSIS and Portable builds do not register URL schemes, so the Manager does it per user.
 * "--" keeps a link from being read as a Chromium switch.
 */
export function registerThemeLinkProtocol(): boolean {
  if (
    !app.isPackaged ||
    process.platform !== "win32" ||
    process.env["VESTRA_TEST"] === "1"
  )
    return false;
  const target = process.env["PORTABLE_EXECUTABLE_FILE"] || process.execPath;
  const args = ["--"];
  if (app.isDefaultProtocolClient(THEME_LINK_SCHEME, target, args)) return true;
  return app.setAsDefaultProtocolClient(THEME_LINK_SCHEME, target, args);
}
