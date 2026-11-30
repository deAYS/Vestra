import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  CACHE_FOLDERS,
  LOW_DISK_BYTES,
  cacheSize,
  clearCacheFolders,
  clearDiscordCache,
  diagnose,
  userDataDir,
  type HealthDeps,
} from "../src/main/discordDoctor.js";
import {
  DiscordLifecycle,
  type DiscordProcess,
  type DiscordSystem,
} from "../src/main/discordLifecycle.js";
import type { DiscordInstallation, InstallerService } from "@vestra/installer";

const fixtures: string[] = [];

function fixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vestra-doctor-"));
  fixtures.push(dir);
  return dir;
}

function write(file: string, bytes: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(bytes, 1));
}

function tree(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      out.push(`${path.relative(dir, full)}${entry.isDirectory() ? "/" : `:${fs.statSync(full).size}`}`);
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(dir);
  return out.sort();
}

/** Login, settings and app state Discord keeps next to its caches. */
const PRESERVED = [
  "Local Storage/leveldb/000003.log",
  "IndexedDB/https_discord.com_0.indexeddb.leveldb/CURRENT",
  "Session Storage/CURRENT",
  "Network/Cookies",
  "Cookies",
  "settings.json",
  "Local State",
  "Preferences",
  "Service Worker/CacheStorage/index.txt",
  "Service Worker/Database/CURRENT",
  "WebStorage/QuotaManager",
  "blob_storage/data",
  "module_data/discord_voice/settings",
  "1.0.9270/modules/discord_desktop_core/index.js",
  "sentry/scope.json",
  "logs/renderer.log",
  "quotes.json",
];

afterEach(() => {
  for (const dir of fixtures.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("cache allowlist", () => {
  test("names only Chromium cache folders, never storage, cookies or settings", () => {
    assert.deepEqual(
      [...CACHE_FOLDERS],
      [
        "Cache",
        "Code Cache",
        "GPUCache",
        "DawnCache",
        "DawnGraphiteCache",
        "DawnWebGPUCache",
        "GPUPersistentCache",
        "GrShaderCache",
        "ShaderCache",
      ],
    );
    for (const name of CACHE_FOLDERS) {
      assert.doesNotMatch(name, /storage|indexeddb|cookie|session|settings|local state|preferences|network|module|[\\/]/i);
    }
  });

  test("user data folders match Discord's channel names", () => {
    const appData = path.join(os.tmpdir(), "AppData", "Roaming");
    assert.equal(userDataDir("stable", appData), path.join(appData, "discord"));
    assert.equal(userDataDir("ptb", appData), path.join(appData, "discordptb"));
    assert.equal(userDataDir("canary", appData), path.join(appData, "discordcanary"));
  });
});

describe("clearCacheFolders", () => {
  test("deletes every allowlisted cache, reports the size, and keeps everything else", async () => {
    const userData = path.join(fixture(), "discord");
    let expected = 0;
    for (const [index, name] of CACHE_FOLDERS.entries()) {
      write(path.join(userData, name, "data_0"), 1000 + index);
      write(path.join(userData, name, "nested", "f_000001"), 500);
      expected += 1500 + index;
    }
    write(path.join(userData, "Cache", "Cache_Data", "index"), 4096);
    expected += 4096;
    for (const file of PRESERVED) write(path.join(userData, ...file.split("/")), 64);
    const preserved = tree(userData).filter(
      (entry) => !CACHE_FOLDERS.some((name) => entry === `${name}/` || entry.startsWith(name + path.sep)),
    );

    assert.equal(await cacheSize(userData), expected);
    const result = await clearCacheFolders(userData, { testMode: true });

    assert.equal(result.freedBytes, expected);
    assert.deepEqual(result.cleared, [...CACHE_FOLDERS]);
    assert.deepEqual(result.failed, []);
    for (const name of CACHE_FOLDERS) assert.equal(fs.existsSync(path.join(userData, name)), false, name);
    assert.deepEqual(tree(userData), preserved, "non-cache folders and files survive untouched");
    for (const file of PRESERVED) assert.ok(fs.existsSync(path.join(userData, ...file.split("/"))), file);
  });

  test("clears only the caches that exist and tolerates a missing data folder", async () => {
    const root = fixture();
    const userData = path.join(root, "discordcanary");
    write(path.join(userData, "GPUCache", "index"), 10);
    write(path.join(userData, "settings.json"), 20);
    const result = await clearCacheFolders(userData, { testMode: true });
    assert.deepEqual(result, { freedBytes: 10, cleared: ["GPUCache"], failed: [] });
    assert.ok(fs.existsSync(path.join(userData, "settings.json")));
    assert.deepEqual(
      await clearCacheFolders(path.join(root, "discordptb"), { testMode: true }),
      { freedBytes: 0, cleared: [], failed: [] },
    );
  });

  test("never follows a linked cache folder out of the data folder", async () => {
    const root = fixture();
    const userData = path.join(root, "discord");
    const outside = path.join(root, "elsewhere");
    write(path.join(outside, "keep.txt"), 32);
    fs.mkdirSync(userData, { recursive: true });
    fs.symlinkSync(outside, path.join(userData, "Cache"), "junction");
    write(path.join(userData, "Code Cache", "js", "index"), 8);
    fs.symlinkSync(outside, path.join(userData, "Code Cache", "linked"), "junction");

    const result = await clearCacheFolders(userData, { testMode: true });
    assert.deepEqual(result.cleared, ["Code Cache"]);
    assert.equal(result.freedBytes, 8, "a link's target is never counted");
    assert.ok(fs.existsSync(path.join(outside, "keep.txt")), "link target survives");
    assert.ok(fs.lstatSync(path.join(userData, "Cache")).isSymbolicLink(), "linked cache folder is left alone");
  });

  test("refuses folders that aren't Discord data folders", async () => {
    const root = fixture();
    const other = path.join(root, "Vestra");
    write(path.join(other, "Cache", "data"), 10);
    await assert.rejects(clearCacheFolders(other, { testMode: true }), /Not a Discord data folder/);
    assert.ok(fs.existsSync(path.join(other, "Cache", "data")));
  });

  test("test mode refuses the real roaming Discord folders and anything outside temp", async () => {
    const fakeRoaming = fixture();
    const userData = path.join(fakeRoaming, "discord");
    write(path.join(userData, "Cache", "data"), 10);
    const saved = process.env["APPDATA"];
    process.env["APPDATA"] = fakeRoaming;
    try {
      await assert.rejects(clearCacheFolders(userData, { testMode: true }), /outside a test fixture/);
    } finally {
      if (saved === undefined) delete process.env["APPDATA"];
      else process.env["APPDATA"] = saved;
    }
    assert.ok(fs.existsSync(path.join(userData, "Cache", "data")), "nothing deleted");
    const outsideTemp = path.join(path.parse(os.tmpdir()).root, "vestra-never-created", "discord");
    await assert.rejects(clearCacheFolders(outsideTemp, { testMode: true }), /outside a test fixture/);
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

function lifecycleHarness(initial: DiscordProcess[]) {
  const calls: string[] = [];
  let running = [...initial];
  const service = {
    async discover() {
      return [install];
    },
  } as unknown as InstallerService;
  const system: DiscordSystem = {
    async processes() {
      return [...running];
    },
    async stop(proc) {
      calls.push(`stop:${proc.pid}`);
      running = running.filter((item) => item.pid !== proc.pid);
    },
    async launch(executable) {
      calls.push(`launch:${path.win32.basename(executable)}`);
    },
    exists: () => true,
    async wait() {
      calls.push("wait");
    },
  };
  return { calls, lifecycle: new DiscordLifecycle(service, system) };
}

describe("runClosed", () => {
  const client = { pid: 7, executable: `${install.appDir}\\Discord.exe` };
  const canary = { pid: 8, executable: "C:\\Fixture\\DiscordCanary\\app-1.0.3\\DiscordCanary.exe" };

  test("closes only this channel, runs the task while closed, then reopens it", async () => {
    const { calls, lifecycle } = lifecycleHarness([client, canary]);
    const outcome = await lifecycle.runClosed("stable", async () => {
      calls.push("task");
      return 5;
    });
    assert.deepEqual(outcome, { result: 5 });
    assert.deepEqual(calls, ["stop:7", "task", "launch:Discord.exe"]);
  });

  test("a closed Discord stays closed", async () => {
    const { calls, lifecycle } = lifecycleHarness([canary]);
    await lifecycle.runClosed("stable", async () => calls.push("task"));
    assert.deepEqual(calls, ["task"]);
  });

  test("a failing task still reopens Discord and keeps its error", async () => {
    const { calls, lifecycle } = lifecycleHarness([client]);
    await assert.rejects(
      lifecycle.runClosed("stable", async () => {
        throw new Error("disk trouble");
      }),
      /disk trouble/,
    );
    assert.deepEqual(calls, ["stop:7", "launch:Discord.exe"]);
  });

  test("waits for Discord's updater and never runs during an update", async () => {
    const updater = { pid: 9, executable: `${install.rootDir}\\Update.exe` };
    const { calls, lifecycle } = lifecycleHarness([client, updater]);
    let ran = false;
    await assert.rejects(
      lifecycle.runClosed("stable", async () => {
        ran = true;
      }),
      /Discord is updating/,
    );
    assert.equal(ran, false);
    assert.equal(calls.filter((call) => call === "wait").length, 30);
    assert.ok(!calls.some((call) => call.startsWith("stop")), "Discord is not closed");
  });
});

describe("clearDiscordCache", () => {
  test("runs under the lock and Discord lifecycle, and reports partial clears", async () => {
    const appData = fixture();
    write(path.join(appData, "discord", "Cache", "data"), 100);
    write(path.join(appData, "discord", "Local Storage", "leveldb", "LOG"), 5);
    const order: string[] = [];
    const result = await clearDiscordCache(
      {
        appData,
        testMode: true,
        lock: async (operation) => {
          order.push("lock");
          return operation();
        },
        lifecycle: {
          async runClosed(channel, task) {
            order.push(`closed:${channel}`);
            return { result: await task(), warning: "Discord didn't reopen. Open it manually." };
          },
        },
      },
      "stable",
    );
    assert.deepEqual(order, ["lock", "closed:stable"]);
    assert.equal(result.channel, "stable");
    assert.equal(result.freedBytes, 100);
    assert.equal(result.warning, "Discord didn't reopen. Open it manually.");
    assert.ok(fs.existsSync(path.join(appData, "discord", "Local Storage", "leveldb", "LOG")));
  });
});

describe("diagnose", () => {
  function deps(root: string, overrides: Partial<HealthDeps> = {}): HealthDeps {
    return {
      appData: path.join(root, "Roaming"),
      discover: async () => ({
        ...install,
        rootDir: path.join(root, "Discord"),
        appDir: path.join(root, "Discord", "app-1.0.3"),
      }),
      processes: async () => [],
      freeSpace: async () => 50 * 1024 ** 3,
      ...overrides,
    };
  }

  test("reports old versions, a pending update, the updater, low disk and cache size without changing anything", async () => {
    const root = fixture();
    const discord = path.join(root, "Discord");
    for (const version of ["1.0.1", "1.0.2", "1.0.3"]) write(path.join(discord, `app-${version}`, "Discord.exe"), 1024);
    write(path.join(discord, "packages", "Discord-1.0.4-full.nupkg"), 10);
    write(path.join(discord, "packages", "Discord-1.0.2-full.nupkg"), 10);
    write(path.join(root, "Roaming", "discord", "Cache", "Cache_Data", "data_1"), 2048);
    write(path.join(root, "Roaming", "discord", "settings.json"), 10);
    const before = tree(root);
    const report = await diagnose(
      deps(root, {
        processes: async () => [
          { pid: 1, executable: path.join(discord, "app-1.0.2", "Discord.exe") },
          { pid: 2, executable: path.join(discord, "Update.exe") },
        ],
        freeSpace: async () => LOW_DISK_BYTES - 1,
      }),
      "stable",
    );
    const byId = Object.fromEntries(report.findings.map((finding) => [finding.id, finding]));
    assert.equal(report.channel, "stable");
    assert.equal(byId["version"]?.text, "Discord Stable 1.0.3 is installed.");
    assert.equal(byId["running"]?.text, "Discord is running.");
    assert.equal(byId["updater-running"]?.level, "info");
    assert.equal(byId["update-ready"]?.text, "Discord 1.0.3 is ready but 1.0.2 is still running.");
    assert.equal(byId["update-ready"]?.hint, "Restart Discord to finish the update.");
    assert.equal(byId["update-downloaded"]?.text, "Discord 1.0.4 is downloaded but not installed yet.");
    assert.equal(byId["old-versions"]?.text, "2 older Discord versions still on disk (2 KB).");
    assert.equal(byId["old-versions"]?.hint, undefined, "no fix offered for old versions");
    assert.equal(byId["old-versions"]?.action, undefined);
    assert.equal(byId["disk"]?.level, "warn");
    assert.match(byId["disk"]?.text ?? "", /^Only 2 GB free on [A-Z]:\.$/);
    assert.equal(byId["cache"]?.text, "Discord's cache uses 2 KB.");
    assert.equal(byId["cache"]?.action, "clear-cache");
    for (const finding of report.findings)
      if (finding.id !== "cache") assert.equal(finding.action, undefined, finding.id);
    assert.deepEqual(tree(root), before, "the report is read-only");
  });

  test("a tidy, closed Discord reads as fine", async () => {
    const root = fixture();
    write(path.join(root, "Discord", "app-1.0.2", "Discord.exe"), 1);
    write(path.join(root, "Discord", "app-1.0.3", "Discord.exe"), 1);
    write(path.join(root, "Roaming", "discord", "settings.json"), 1);
    const report = await diagnose(deps(root), "stable");
    assert.deepEqual(
      report.findings.map((finding) => [finding.id, finding.level, finding.text]),
      [
        ["version", "ok", "Discord Stable 1.0.3 is installed."],
        ["running", "ok", "Discord is closed."],
        ["disk", "ok", `50 GB free on ${path.win32.parse(root).root.replace(/\\$/, "")}.`],
        ["cache", "ok", "Discord's cache is empty."],
      ],
    );
  });

  test("missing installs, unknown processes and missing data are plain findings", async () => {
    const root = fixture();
    const missing = await diagnose(deps(root, { discover: async () => undefined }), "ptb");
    assert.deepEqual(missing.findings, [
      { id: "not-found", level: "warn", text: "Discord PTB wasn't found.", hint: "Refresh the list." },
    ]);
    write(path.join(root, "Discord", "app-1.0.3", "Discord.exe"), 1);
    const report = await diagnose(
      deps(root, {
        processes: async () => {
          throw new Error("PowerShell unavailable");
        },
        freeSpace: async () => undefined,
      }),
      "stable",
    );
    const ids = report.findings.map((finding) => finding.id);
    assert.deepEqual(ids, ["version", "running", "cache"]);
    assert.equal(report.findings[1]?.text, "Couldn't tell whether Discord is running.");
    assert.equal(report.findings[2]?.text, "Discord hasn't saved any data yet.");
  });
});
