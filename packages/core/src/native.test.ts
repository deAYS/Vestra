import { test } from "node:test";
import assert from "node:assert/strict";
import { createNativeBridge, NativeDeniedError } from "./api/native.js";
import type { ScopedLogger } from "./api/logger.js";

const noop = (): void => {};
const logger: ScopedLogger = {
  scope: "Test",
  debug: noop,
  log: noop,
  info: noop,
  warn: noop,
  error: noop,
  captureError: noop,
};

function bridge() {
  const sent: unknown[][] = [];
  const native = createNativeBridge({ logger });
  native.connect({
    capabilities: ["app:getPath"],
    invoke: async (_channel, args) => {
      sent.push([...args]);
      return "ok";
    },
  });
  return { native, sent };
}

test("a value referenced twice is sent; only a real cycle is refused", async () => {
  const { native, sent } = bridge();
  const shared = { name: "userData" };
  assert.equal(await native.invoke("app:getPath", shared, [shared, { again: shared }]), "ok");
  assert.equal(sent.length, 1);

  const cyclic: Record<string, unknown> = { name: "loop" };
  cyclic["self"] = cyclic;
  await assert.rejects(
    () => native.invoke("app:getPath", cyclic),
    (error: unknown) => error instanceof NativeDeniedError && /circular/.test(error.message),
  );
  assert.equal(sent.length, 1, "nothing was sent for the cyclic value");
});
