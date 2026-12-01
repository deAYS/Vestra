// Manager security contract: narrow preload API, hardened window, no Node in the renderer.

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

const SRC = path.join(import.meta.dirname, "..", "src");
const ROOT = path.join(import.meta.dirname, "..");

function read(rel: string): string {
  return fs.readFileSync(path.join(SRC, rel), "utf8");
}

/** Strip line/block comments so doc prose can't trip the leak scanner. */
function codeOnly(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/.*$/gm, "$1");
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

describe("security boundary", () => {
  test("19. renderer cannot access Node APIs", () => {
    const rendererFiles = listFiles(path.join(SRC, "renderer")).filter((f) =>
      /\.(ts|tsx)$/.test(f),
    );
    assert.ok(rendererFiles.length > 0);
    const banned = [
      "node:fs",
      "node:path",
      "node:child_process",
      "child_process",
      "require(",
      "process.env",
    ];
    for (const file of rendererFiles) {
      const content = codeOnly(fs.readFileSync(file, "utf8"));
      for (const token of banned) {
        assert.ok(
          !content.includes(token),
          `${path.basename(file)} leaks ${token}`,
        );
      }
    }
  });

  test("20. preload exposes only the narrow Manager API", () => {
    const preload = codeOnly(read(path.join("preload", "index.ts")));
    assert.match(preload, /exposeInMainWorld\("vestraManager"/);
    for (const method of [
      "discover",
      "status",
      "check",
      "install",
      "repair",
      "uninstall",
      "onProgress",
      "isDevelopmentBuild",
    ]) {
      assert.ok(preload.includes(method), `preload missing ${method}`);
    }
    for (const banned of [
      "node:fs",
      "node:path",
      "child_process",
      "require(",
    ]) {
      assert.ok(!preload.includes(banned), `preload leaks ${banned}`);
    }
    assert.ok(!preload.includes("invokeAny"), "no arbitrary invoke");
  });

  test("window material picker is gone from preload, channels and window", () => {
    const preload = codeOnly(read(path.join("preload", "index.ts")));
    assert.ok(!preload.includes("setWindowMaterial"));
    const channels = codeOnly(read(path.join("shared", "channels.ts")));
    assert.ok(!/material/i.test(channels), "channels mention material");
    assert.match(channels, /interface ManagerWindowState\s*\{\s*maximized: boolean;\s*\}/);
    const windowSrc = codeOnly(read(path.join("main", "window.ts")));
    assert.ok(!/material|mica|acrylic/i.test(windowSrc), "window mentions material");
    const chrome = codeOnly(read(path.join("renderer", "components", "WindowChrome.tsx")));
    assert.ok(!/material|<select/i.test(chrome), "chrome has a picker");
  });

  test("window enforces contextIsolation + no nodeIntegration", () => {
    const windowSrc = read(path.join("main", "window.ts"));
    assert.match(windowSrc, /contextIsolation:\s*true/);
    assert.match(windowSrc, /nodeIntegration:\s*false/);
  });

  test("preload ships as .cjs (loadable under type:module)", () => {
    // A CJS preload emitted as .js under "type": "module" dies before contextBridge runs.
    const buildScript = fs.readFileSync(
      path.join(ROOT, "scripts", "build.mjs"),
      "utf8",
    );
    assert.ok(buildScript.includes("index.cjs"), "build emits preload as .cjs");
    const windowSrc = read(path.join("main", "window.ts"));
    assert.ok(windowSrc.includes("index.cjs"), "window loads the .cjs preload");
    assert.ok(
      !windowSrc.includes('"index.js"'),
      "no stale .js preload reference",
    );
  });

  test("main bridge registers six methods and forces uninstall purge=false", () => {
    const bridge = read(path.join("main", "installerBridge.ts"));
    for (const channel of [
      "discover",
      "status",
      "check",
      "install",
      "repair",
      "uninstall",
    ]) {
      assert.ok(bridge.includes(channel), `bridge missing ${channel}`);
    }

    assert.match(bridge, /runManagerOperation\(/);
    assert.match(read(path.join("main", "operations.ts")), /lifecycle\.run\(/);
    const lifecycle = read(path.join("main", "discordLifecycle.ts"));
    assert.match(lifecycle, /purge:\s*false/);
  });

  test("run status, running check and Restart Discord are sender-checked handlers", () => {
    const bridge = codeOnly(read(path.join("main", "installerBridge.ts")));
    assert.equal(
      (bridge.match(/ipcMain\.handle\(/g) ?? []).length,
      1,
      "every handler goes through the sender-checked handle()",
    );
    for (const name of ["runStatus", "discordRunning", "restartDiscord"])
      assert.match(bridge, new RegExp(`handle\\(MANAGER_IPC\\.${name},`), name);
    // Restart Discord is the locked lifecycle operation, never a bare process call.
    assert.match(
      bridge,
      /handle\(MANAGER_IPC\.restartDiscord,[^;]*mutate\("restart"/,
    );
    const operations = codeOnly(read(path.join("main", "operations.ts")));
    assert.match(operations, /withInstallLock\(home,/);
    assert.match(operations, /lifecycle\.run\(/);
    const preload = codeOnly(read(path.join("preload", "index.ts")));
    for (const name of ["runStatus", "discordRunning", "restartDiscord"])
      assert.ok(preload.includes(`MANAGER_IPC.${name}`), `preload missing ${name}`);
  });

  test("Discord doctor handlers are sender-checked, validated and locked", () => {
    const bridge = codeOnly(read(path.join("main", "installerBridge.ts")));
    for (const name of ["clearDiscordCache", "discordHealth"])
      assert.match(
        bridge,
        new RegExp(`handle\\(MANAGER_IPC\\.${name},[^;]*singleChannel\\(raw\\)`),
        `${name} takes exactly one validated channel`,
      );
    // Clearing the cache closes Discord through the lifecycle under the install lock.
    assert.match(
      bridge,
      /handle\(MANAGER_IPC\.clearDiscordCache,[^;]*lifecycle,[^;]*withInstallLock\(/,
    );
    const doctor = codeOnly(read(path.join("main", "discordDoctor.ts")));
    assert.match(doctor, /lifecycle\.runClosed\(/);
    assert.match(doctor, /deps\.lock\(/);
    const preload = codeOnly(read(path.join("preload", "index.ts")));
    for (const name of ["clearDiscordCache", "discordHealth"])
      assert.ok(preload.includes(`MANAGER_IPC.${name}, args)`), `preload missing ${name}`);
  });

  test("safe mode is one sender-checked, validated and locked handler", () => {
    const bridge = codeOnly(read(path.join("main", "installerBridge.ts")));
    assert.equal((bridge.match(/MANAGER_IPC\.openSafeMode/g) ?? []).length, 1);
    assert.match(
      bridge,
      /handle\(MANAGER_IPC\.openSafeMode,[^;]*lifecycle,[^;]*withInstallLock\([^;]*singleChannel\(raw\)/,
      "one validated channel, Discord lifecycle and the install lock",
    );
    const safeMode = codeOnly(read(path.join("main", "safeMode.ts")));
    assert.match(safeMode, /deps\.lock\(/);
    assert.match(safeMode, /lifecycle\.runClosed\(/);
    // The renderer names a channel only; the file path is chosen in main.
    const preload = codeOnly(read(path.join("preload", "index.ts")));
    assert.ok(preload.includes("MANAGER_IPC.openSafeMode, args)"), "preload missing openSafeMode");
    assert.equal((preload.match(/MANAGER_IPC\.openSafeMode/g) ?? []).length, 1);
  });

  test("theme link IPC is sender-checked and only answers by id", () => {
    const ipc = codeOnly(read(path.join("main", "themeLinkIpc.ts")));
    const handlers = ipc.match(/ipcMain\.handle\(/g) ?? [];
    const checks = ipc.match(/if \(!isManagerSender\(event, rendererUrl\)\)/g) ?? [];
    assert.equal(handlers.length, 2);
    assert.equal(checks.length, handlers.length, "every theme link handler checks its sender");
    assert.match(ipc, /handle\(\s*MANAGER_IPC\.themeLinkRespond,\s*\(event, id: unknown, action: unknown\)/);
    // Registration only for packaged Windows builds, never from tests or dev runs.
    assert.match(ipc, /!app\.isPackaged \|\|\s*process\.platform !== "win32" \|\|\s*process\.env\["VESTRA_TEST"\] === "1"/);
    assert.match(ipc, /PORTABLE_EXECUTABLE_FILE/);
    const nsis = fs.readFileSync(path.join(ROOT, "build", "installer.nsh"), "utf8");
    assert.match(
      nsis,
      /\$\{ifNot\} \$\{isUpdated\}\s+DeleteRegKey HKCU "Software\\Classes\\vestra"\s+\$\{endIf\}/,
      "a real uninstall removes the link registration; updates keep it",
    );
    const preload = codeOnly(read(path.join("preload", "index.ts")));
    for (const name of ["themeLinkGet", "themeLinkRespond", "themeLinkState"])
      assert.ok(preload.includes(`MANAGER_IPC.${name}`), `preload missing ${name}`);
    const shared = codeOnly(read(path.join("shared", "themeLinks.ts")));
    assert.ok(!/path|dir/i.test(shared.replace(/existingFile|fileName/g, "")), "no paths reach the renderer");
  });

  test("shared and renderer code never import from main", () => {
    for (const dir of ["shared", "renderer"]) {
      for (const file of listFiles(path.join(SRC, dir)).filter((f) => /\.(ts|tsx)$/.test(f))) {
        const content = codeOnly(fs.readFileSync(file, "utf8"));
        assert.ok(!/from "[^"]*\/main\//.test(content), `${path.basename(file)} imports main`);
      }
    }
  });

  test("manager uses the shared service; process control stays in the main process", () => {
    const all = listFiles(SRC).filter((f) => /\.(ts|tsx|mjs)$/.test(f));
    for (const file of all) {
      const content = codeOnly(fs.readFileSync(file, "utf8"));
      assert.ok(!content.includes("vestra.mjs"), path.basename(file));
    }
    const bridge = codeOnly(read(path.join("main", "installerBridge.ts")));
    assert.match(bridge, /InstallerService/);
  });
});
