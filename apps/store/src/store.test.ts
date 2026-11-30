import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { INSTALLED_FILE, pluginsRootFor, prunePlugins } from "./store.js";

test("prune removes only version folders the store wrote, never a person's own files", async () => {
  const home = await fs.promises.mkdtemp(path.join(os.tmpdir(), "vestra-store-test-"));
  const root = pluginsRootFor(home);
  const write = async (relative: string, text = "x"): Promise<void> => {
    const file = path.join(root, relative);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, text);
  };
  const exists = (relative: string): boolean => fs.existsSync(path.join(root, relative));
  try {
    await write(
      INSTALLED_FILE,
      JSON.stringify({ Alpha: { version: "2.0.0", enabled: true, at: "2026-01-01T00:00:00.000Z" } }),
    );
    // Store data: the kept version, a superseded one, and an uninstalled plugin.
    await write("Alpha/2.0.0/index.js");
    await write("Alpha/1.0.0/index.js");
    await write("Removed/1.2.3/index.js");
    // This folder is also where people drop local plugins and keep their sources.
    await write("my-plugin-sources/src/index.ts", "// user work");
    await write("Local.plugin.js", "// local plugin");
    await write("Alpha/notes.txt", "kept next to the store versions");

    const removed = await prunePlugins(home);

    assert.deepEqual(removed, ["Alpha@1.0.0", "Removed", "Removed@1.2.3"]);
    assert.equal(exists("Alpha/2.0.0/index.js"), true);
    assert.equal(exists("Alpha/1.0.0"), false);
    assert.equal(exists("Removed"), false);
    assert.equal(exists("my-plugin-sources/src/index.ts"), true, "a person's folder is left alone");
    assert.equal(exists("Local.plugin.js"), true);
    assert.equal(exists("Alpha/notes.txt"), true);
  } finally {
    await fs.promises.rm(home, { recursive: true, force: true });
  }
});

import { setPluginEnabled } from "./store.js";

test("a name that Object.prototype also has is simply not installed", async () => {
  const home = await fs.promises.mkdtemp(path.join(os.tmpdir(), "vestra-store-test-"));
  const inherited = Object.prototype.toString as unknown as Record<string, unknown>;
  try {
    await assert.rejects(() => setPluginEnabled({ homeDir: home }, "toString", true), /not installed/);
    assert.equal("enabled" in inherited, false, "nothing was written onto a built-in");
  } finally {
    delete inherited["enabled"];
    delete inherited["at"];
    await fs.promises.rm(home, { recursive: true, force: true });
  }
});
