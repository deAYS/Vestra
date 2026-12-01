import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vm from "node:vm";
import {
  MAX_SETTINGS_BYTES,
  SAFE_MODE_REQUEST_KEY,
  legacySettingsFileFor,
  openInSafeMode,
  requestSafeModeInFile,
  settingsFileFor,
  type SafeModeDeps,
} from "../src/main/safeMode.js";
import { DiscordLifecycle, type DiscordSystem } from "../src/main/discordLifecycle.js";
import { buildSettingsSource } from "../../../packages/injector/src/settingsSource.js";
import { SettingsStore } from "../../../packages/core/src/api/settings.js";
import {
  SAFE_MODE_REQUEST_KEY as CORE_REQUEST_KEY,
  takeSafeModeRequest,
} from "../../../packages/core/src/safeMode.js";
import type { DiscordInstallation, InstallerService } from "@vestra/installer";

const fixtures: string[] = [];

function fixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vestra-safe-mode-"));
  fixtures.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of fixtures.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function put(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function read(file: string): string {
  return fs.readFileSync(file, "utf8");
}

const SAVED = {
  plugins: {
    Vestra: { enabled: true, settings: { lastSettingsPage: "themes", startupNotification: false } },
    BetterFolders: { enabled: true, settings: { sidebar: 2 } },
  },
  customCss: { enabled: true, css: "body{color:red}" },
  themes: [{ id: "theme-a", name: "A", author: "Me", css: ".a{}", enabled: true }],
  futureKey: { kept: [1, 2, 3] },
};

function settingsIn(root: string, channel: "stable" | "canary" = "stable") {
  const appData = path.join(root, "Roaming");
  return {
    appData,
    file: settingsFileFor(channel, appData),
    legacyFile: legacySettingsFileFor(channel, appData),
  };
}

/** The injector's own reader, run as it is in Discord's main process. */
function injectorRead(appData: string, executable = "Discord.exe"): Promise<string | null> {
  const backend = vm.runInNewContext(`${buildSettingsSource()};({readSettings})`, {
    fs,
    path,
    Buffer,
    process: { execPath: path.join(appData, executable) },
    SETTINGS_FILE: "vestra-settings.json",
    app: {
      getPath: (kind: string) =>
        kind === "appData" ? appData : path.join(appData, executable === "Discord.exe" ? "discord" : "discordcanary"),
    },
  }) as { readSettings(): Promise<string | null> };
  return backend.readSettings();
}

describe("safe mode request in the settings file", () => {
  test("uses the runtime's key", () => {
    assert.equal(SAFE_MODE_REQUEST_KEY, CORE_REQUEST_KEY);
  });

  test("adds the request, keeps every other setting and backs up the previous file", async () => {
    const { appData, file } = settingsIn(fixture());
    const previous = JSON.stringify(SAVED);
    put(file, previous);
    put(`${file}.bak`, '{"old":true}');

    await requestSafeModeInFile(file, { testMode: true });

    const next = JSON.parse(read(file));
    assert.deepEqual(next, {
      ...SAVED,
      plugins: {
        ...SAVED.plugins,
        Vestra: {
          enabled: true,
          settings: { ...SAVED.plugins.Vestra.settings, [SAFE_MODE_REQUEST_KEY]: true },
        },
      },
    });
    assert.equal(read(`${file}.bak`), previous, "the last valid file is the backup");
    assert.deepEqual(
      fs.readdirSync(path.dirname(file)).sort(),
      ["stable.json", "stable.json.bak"],
      "no temp files are left",
    );
    assert.equal(await injectorRead(appData), read(file), "the injector reads the new file");
  });

  test("Vestra starts in safe mode once and keeps the user's settings", async () => {
    const { file } = settingsIn(fixture());
    put(file, JSON.stringify(SAVED));
    await requestSafeModeInFile(file, { testMode: true });

    let disk = read(file);
    const store = new SettingsStore();
    await store.connectStorage({
      readSettingsFile: async () => disk,
      writeSettingsFile: async (text: string) => {
        disk = text;
      },
    });
    assert.equal(takeSafeModeRequest(store), true);
    assert.equal(takeSafeModeRequest(store), false, "only the next launch");
    const snapshot = store.getSnapshot();
    assert.deepEqual(snapshot.themes.map((theme) => theme.id), ["theme-a"]);
    assert.deepEqual(snapshot.customCss, SAVED.customCss);
    assert.deepEqual(snapshot.plugins["BetterFolders"], SAVED.plugins.BetterFolders);
    assert.equal(store.getPluginSetting("Vestra", "lastSettingsPage"), "themes");
  });

  test("adds a Vestra entry when there is none and migrates a bare boolean", async () => {
    const { file } = settingsIn(fixture());
    put(file, '{"plugins":{"Other":{"enabled":false,"settings":{}}}}');
    await requestSafeModeInFile(file, { testMode: true });
    assert.deepEqual(JSON.parse(read(file)).plugins, {
      Other: { enabled: false, settings: {} },
      Vestra: { enabled: false, settings: { [SAFE_MODE_REQUEST_KEY]: true } },
    });
    put(file, '{"plugins":{"Vestra":true}}');
    await requestSafeModeInFile(file, { testMode: true });
    assert.deepEqual(JSON.parse(read(file)).plugins.Vestra, {
      enabled: true,
      settings: { [SAFE_MODE_REQUEST_KEY]: true },
    });
  });

  test("a missing file starts from the backup the injector would load, and leaves it alone", async () => {
    const { appData, file, legacyFile } = settingsIn(fixture());
    const backup = JSON.stringify(SAVED);
    put(`${file}.bak`, backup);
    put(legacyFile, '{"legacy":true}');
    await requestSafeModeInFile(file, { legacyFile, testMode: true });
    assert.equal(read(`${file}.bak`), backup);
    const next = JSON.parse(read(file));
    assert.deepEqual(next.themes, SAVED.themes);
    assert.equal(next.plugins.Vestra.settings[SAFE_MODE_REQUEST_KEY], true);
    assert.equal(await injectorRead(appData), read(file));
  });

  test("with no desktop file the legacy settings are the base", async () => {
    const { file, legacyFile } = settingsIn(fixture());
    put(`${file}.bak`, "{ broken");
    put(legacyFile, JSON.stringify(SAVED));
    await requestSafeModeInFile(file, { legacyFile, testMode: true });
    assert.deepEqual(JSON.parse(read(file)).customCss, SAVED.customCss);
    assert.equal(read(`${file}.bak`), "{ broken", "the backup is not touched");
    assert.equal(read(legacyFile), JSON.stringify(SAVED));
  });

  test("never creates settings from nothing", async () => {
    const { file, legacyFile } = settingsIn(fixture());
    await assert.rejects(
      requestSafeModeInFile(file, { legacyFile, testMode: true }),
      /hasn't saved settings for this Discord yet/,
    );
    assert.equal(fs.existsSync(path.dirname(file)), false, "nothing was written");
  });

  for (const [name, text] of [
    ["unreadable JSON", '{"plugins":{'],
    ["a JSON array", "[]"],
    ["a damaged plugin list", '{"plugins":[]}'],
    ["a damaged Vestra entry", '{"plugins":{"Vestra":"on"}}'],
  ] as const)
    test(`never overwrites ${name}`, async () => {
      const { file } = settingsIn(fixture());
      put(file, text);
      put(`${file}.bak`, JSON.stringify(SAVED));
      await assert.rejects(
        requestSafeModeInFile(file, { testMode: true }),
        /Nothing was changed/,
      );
      assert.equal(read(file), text);
      assert.equal(read(`${file}.bak`), JSON.stringify(SAVED));
    });

  test("a damaged file says whether a backup can restore it", async () => {
    const { file } = settingsIn(fixture());
    put(file, "{ interrupted");
    put(`${file}.bak`, JSON.stringify(SAVED));
    await assert.rejects(requestSafeModeInFile(file, { testMode: true }), /restores it from its backup/);
    fs.rmSync(`${file}.bak`);
    await assert.rejects(requestSafeModeInFile(file, { testMode: true }), /can't be read/);
    assert.equal(read(file), "{ interrupted");
    assert.equal(fs.existsSync(`${file}.bak`), false);
  });

  test("an oversized file is refused, not replaced", async () => {
    const { file } = settingsIn(fixture());
    const big = `{"pad":"${"x".repeat(MAX_SETTINGS_BYTES)}"}`;
    put(file, big);
    await assert.rejects(requestSafeModeInFile(file, { testMode: true }), /can't be read/);
    assert.equal(fs.statSync(file).size, Buffer.byteLength(big));
  });

  test("concurrent requests are written one after another", async () => {
    const { file } = settingsIn(fixture());
    put(file, JSON.stringify(SAVED));
    await Promise.all([
      requestSafeModeInFile(file, { testMode: true }),
      requestSafeModeInFile(file, { testMode: true }),
    ]);
    assert.equal(JSON.parse(read(file)).plugins.Vestra.settings[SAFE_MODE_REQUEST_KEY], true);
    assert.equal(JSON.parse(read(`${file}.bak`)).plugins.Vestra.settings[SAFE_MODE_REQUEST_KEY], true);
  });

  test("test mode refuses the real Vestra folder and anything outside temp", async () => {
    const fakeRoaming = fixture();
    const file = settingsFileFor("stable", fakeRoaming);
    put(file, JSON.stringify(SAVED));
    const saved = process.env["APPDATA"];
    process.env["APPDATA"] = fakeRoaming;
    try {
      assert.throws(() => requestSafeModeInFile(file, { testMode: true }), /outside a test fixture/);
    } finally {
      if (saved === undefined) delete process.env["APPDATA"];
      else process.env["APPDATA"] = saved;
    }
    assert.equal(read(file), JSON.stringify(SAVED));
    const outside = settingsFileFor("stable", path.join(path.parse(os.tmpdir()).root, "vestra-never-created"));
    assert.throws(() => requestSafeModeInFile(outside, { testMode: true }), /outside a test fixture/);
  });
});

const install: DiscordInstallation = {
  channel: "stable",
  version: "1.0.3",
  rootDir: "C:\\Fixture\\Discord",
  appDir: "C:\\Fixture\\Discord\\app-1.0.3",
  asarPath: "C:\\Fixture\\Discord\\app-1.0.3\\resources\\app.asar",
  isActive: true,
};

function harness(running: boolean) {
  const calls: string[] = [];
  let processes = running ? [{ pid: 7, executable: `${install.appDir}\\Discord.exe` }] : [];
  const service = {
    async discover() {
      return [install];
    },
  } as unknown as InstallerService;
  const system: DiscordSystem = {
    async processes() {
      return [...processes];
    },
    async stop(proc) {
      calls.push(`stop:${proc.pid}`);
      processes = processes.filter((item) => item.pid !== proc.pid);
    },
    async launch(executable) {
      calls.push(`launch:${path.win32.basename(executable)}`);
    },
    exists: () => true,
    async wait() {},
  };
  return { calls, lifecycle: new DiscordLifecycle(service, system) };
}

describe("openInSafeMode", () => {
  function deps(root: string, lifecycle: SafeModeDeps["lifecycle"], calls: string[], installed = true): SafeModeDeps {
    return {
      appData: settingsIn(root).appData,
      lifecycle,
      testMode: true,
      installed: async () => installed,
      lock: async (operation) => {
        calls.push("lock");
        try {
          return await operation();
        } finally {
          calls.push("unlock");
        }
      },
    };
  }

  test("closes Discord under the lock, writes the request while it is closed, then reopens it", async () => {
    const root = fixture();
    const { file } = settingsIn(root);
    put(file, JSON.stringify(SAVED));
    const { calls, lifecycle } = harness(true);
    const runClosed = lifecycle.runClosed.bind(lifecycle);
    const result = await openInSafeMode(
      deps(root, {
        runClosed: (channel, task, options) =>
          runClosed(
            channel,
            async () => {
              calls.push(`write:${JSON.parse(read(file)).plugins.Vestra.settings[SAFE_MODE_REQUEST_KEY] ?? "none"}`);
              const value = await task();
              calls.push(`written:${JSON.parse(read(file)).plugins.Vestra.settings[SAFE_MODE_REQUEST_KEY]}`);
              return value;
            },
            options,
          ),
      }, calls),
      "stable",
    );
    assert.deepEqual(result, { channel: "stable" });
    assert.deepEqual(calls, ["lock", "stop:7", "write:none", "written:true", "launch:Discord.exe", "unlock"]);
  });

  test("opens a closed Discord too", async () => {
    const root = fixture();
    put(settingsIn(root).file, JSON.stringify(SAVED));
    const { calls, lifecycle } = harness(false);
    await openInSafeMode(deps(root, lifecycle, calls), "stable");
    assert.deepEqual(calls, ["lock", "launch:Discord.exe", "unlock"]);
  });

  test("a refused request never closes Discord", async () => {
    const root = fixture();
    const { file } = settingsIn(root);
    put(file, "{ damaged");
    const { calls, lifecycle } = harness(true);
    await assert.rejects(openInSafeMode(deps(root, lifecycle, calls), "stable"), /Nothing was changed/);
    assert.deepEqual(calls, ["lock", "unlock"]);
    assert.equal(read(file), "{ damaged");

    put(file, JSON.stringify(SAVED));
    const other = harness(true);
    await assert.rejects(
      openInSafeMode(deps(root, other.lifecycle, other.calls, false), "stable"),
      /Vestra isn't installed in Discord Stable\./,
    );
    assert.deepEqual(other.calls, ["lock", "unlock"]);
    assert.equal(read(file), JSON.stringify(SAVED));
  });

  test("a failed write reopens Discord normally and keeps the error", async () => {
    const root = fixture();
    const { file } = settingsIn(root);
    put(file, JSON.stringify(SAVED));
    const { calls, lifecycle } = harness(true);
    const runClosed = lifecycle.runClosed.bind(lifecycle);
    await assert.rejects(
      openInSafeMode(
        deps(root, {
          runClosed: (channel, _task, options) =>
            runClosed(channel, async () => {
              throw new Error("disk trouble");
            }, options),
        }, calls),
        "stable",
      ),
      /disk trouble/,
    );
    assert.deepEqual(calls, ["lock", "stop:7", "launch:Discord.exe", "unlock"]);
    assert.equal(read(file), JSON.stringify(SAVED));
  });

  test("reports a Discord that didn't open", async () => {
    const root = fixture();
    put(settingsIn(root).file, JSON.stringify(SAVED));
    const result = await openInSafeMode(
      deps(root, {
        async runClosed(_channel, task) {
          return { result: await task(), warning: "Discord didn't reopen. Open it manually." };
        },
      }, []),
      "stable",
    );
    assert.deepEqual(result, { channel: "stable", warning: "Discord didn't reopen. Open it manually." });
  });
});
