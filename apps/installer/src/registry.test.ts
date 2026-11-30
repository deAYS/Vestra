import { mock, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { loadRegistry, saveRegistry } from "./registry.js";

test("a registry that cannot be read is an error, not an empty registry", async () => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "vestra-registry-test-"));
  const file = path.join(dir, "installs.json");
  try {
    await saveRegistry(file, {
      stable: { asarPath: "stable", channel: "stable", installVersion: "1", payloadVersion: "1", at: "now" },
      canary: { asarPath: "canary", channel: "canary", installVersion: "1", payloadVersion: "1", at: "now" },
    });
    const busy = Object.assign(new Error("EBUSY: resource busy or locked, open"), { code: "EBUSY" });
    const spy = mock.method(fs.promises, "readFile", (() => Promise.reject(busy)) as typeof fs.promises.readFile);
    try {
      // An empty result here would make the next save drop every other record.
      await assert.rejects(() => loadRegistry(file), /EBUSY/);
    } finally {
      spy.mock.restore();
    }
    assert.deepEqual(Object.keys(await loadRegistry(file)).sort(), ["canary", "stable"]);
    assert.deepEqual(await loadRegistry(path.join(dir, "missing.json")), {}, "a missing file is an empty registry");
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});
