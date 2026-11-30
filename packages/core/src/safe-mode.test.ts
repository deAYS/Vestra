import { test } from "node:test";
import assert from "node:assert/strict";
import { SettingsStore } from "./api/settings.js";
import { Patcher } from "./api/patcher.js";
import { ToastManager } from "./api/toasts.js";
import {
  PluginManager,
  createSettingsEnabledStateStorage,
  type PluginStartProblem,
} from "./pluginManager.js";
import {
  SAFE_MODE_ALLOWED_PLUGINS,
  restartInSafeMode,
  takeSafeModeRequest,
} from "./safeMode.js";
import {
  answerBisect,
  answerBisectStep,
  createBisect,
  finishBisect,
  isBisectDone,
  readBisect,
  resumeBisect,
  startBisect,
  type BisectState,
} from "./pluginBisect.js";

const NAMES = ["QuickCSS", "Alpha", "Beta", "Gamma", "Delta", "Epsilon"];

function diskBackend() {
  const backend = {
    disk: undefined as string | undefined,
    async readSettingsFile() { return backend.disk; },
    async writeSettingsFile(text: string) { backend.disk = text; },
  };
  return backend;
}

/** One Discord launch: a fresh store and manager over the same settings file. */
async function launch(backend: ReturnType<typeof diskBackend>, enabled?: readonly string[]) {
  const settings = new SettingsStore();
  await settings.connectStorage(backend);
  if (enabled) for (const name of NAMES) settings.setEnabled(name, enabled.includes(name));
  const safeMode = takeSafeModeRequest(settings);
  const bisect = resumeBisect(settings, !safeMode);
  const manager = new PluginManager(createSettingsEnabledStateStorage(settings), undefined, new Patcher());
  const started = new Set<string>();
  for (const name of NAMES)
    manager.register({
      name,
      description: "Fixture",
      authors: ["Test"],
      start() { started.add(name); },
      stop() { started.delete(name); },
    });
  manager.setSafeMode(safeMode, SAFE_MODE_ALLOWED_PLUGINS);
  await manager.startEnabled();
  const reload = async () => {
    await settings.flush();
    return launch(backend);
  };
  return { settings, manager, started, safeMode, bisect, reload };
}

test("safe mode lasts one launch, starts only QuickCSS and keeps saved flags", async () => {
  const backend = diskBackend();
  const first = await launch(backend, ["QuickCSS", "Alpha", "Beta"]);
  assert.deepEqual([...first.started].sort(), ["Alpha", "Beta", "QuickCSS"]);
  let reloads = 0;
  await restartInSafeMode(first.settings, () => { reloads++; });
  assert.equal(reloads, 1);

  const safe = await first.reload();
  assert.equal(safe.safeMode, true);
  assert.equal(safe.manager.isSafeMode(), true);
  assert.deepEqual([...safe.started], ["QuickCSS"]);
  assert.equal(safe.manager.isEnabled("Alpha"), true);
  assert.equal(safe.settings.getEnabled("Alpha"), true);
  assert.equal(safe.settings.getEnabled("Beta"), true);
  assert.equal(safe.settings.getEnabled("Gamma"), false);

  // A toggle in safe mode saves the choice without running the plugin.
  assert.equal(await safe.manager.enable("Gamma"), true);
  assert.equal(safe.manager.isStarted("Gamma"), false);
  assert.equal(safe.settings.getEnabled("Gamma"), true);

  const normal = await safe.reload();
  assert.equal(normal.safeMode, false);
  assert.deepEqual([...normal.started].sort(), ["Alpha", "Beta", "Gamma", "QuickCSS"]);
});

test("start failures and timeouts are reported once each", async () => {
  const settings = new SettingsStore();
  // The start timeout fires on the next macrotask instead of after 15 s.
  const timers = {
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
    clearTimeout: (id: unknown) => { clearTimeout(id as ReturnType<typeof setTimeout>); },
  };
  const manager = new PluginManager(createSettingsEnabledStateStorage(settings), undefined, new Patcher(), { timers });
  const problems: PluginStartProblem[] = [];
  const off = manager.onStartProblem((problem) => problems.push(problem));
  manager.register({ name: "Throws", description: "Fixture", authors: ["Test"], start() { throw new Error("boom"); } });
  manager.register({ name: "Hangs", description: "Fixture", authors: ["Test"], start: () => new Promise<void>(() => {}) });
  manager.register({ name: "Fine", description: "Fixture", authors: ["Test"], start() {} });
  await manager.enable("Throws");
  await manager.enable("Hangs");
  await manager.enable("Fine");
  assert.deepEqual(problems, [
    { name: "Throws", reason: "error" },
    { name: "Hangs", reason: "timeout" },
  ]);
  off();
  await manager.enable("Throws");
  assert.equal(problems.length, 2);
});

test("a toast action runs once, dismisses the toast and never throws", () => {
  const manager = new ToastManager();
  let runs = 0;
  const id = manager.show({ title: "Problem", durationMs: 0, action: { label: "Fix", run: () => { runs++; throw new Error("ignored"); } } });
  assert.equal(manager.list()[0]?.action?.label, "Fix");
  manager.runAction(id);
  manager.runAction(id);
  assert.equal(runs, 1);
  assert.equal(manager.list().length, 0);
  assert.throws(() => manager.show({ title: "Bad", action: { label: " ", run: () => {} } }), TypeError);
});

function simulate(count: number, culprit: number | undefined): { state: BisectState; rounds: number } {
  const names = Array.from({ length: count }, (_, i) => `P${i}`);
  let state = createBisect(names);
  let rounds = 0;
  while (!isBisectDone(state)) {
    const gone = culprit !== undefined && state.testing.includes(names[culprit]!);
    state = answerBisect(state, gone);
    rounds++;
    assert.ok(rounds <= 20, "bisect terminates");
  }
  return { state, rounds };
}

test("bisect finds every culprit and blames none when plugins are not the cause", () => {
  for (let count = 1; count <= 12; count++) {
    const limit = Math.ceil(Math.log2(count)) + 1;
    for (let culprit = 0; culprit < count; culprit++) {
      const { state, rounds } = simulate(count, culprit);
      assert.equal(state.culprit, `P${culprit}`, `${count} plugins, culprit ${culprit}`);
      assert.ok(rounds <= limit, `${count} plugins took ${rounds} rounds`);
    }
    const { state } = simulate(count, undefined);
    assert.equal(state.culprit, null, `${count} plugins, no culprit`);
  }
  assert.throws(() => createBisect([]), /at least one plugin/);
});

test("the culprit finder survives reloads, keeps the culprit off and restores the rest", async () => {
  const backend = diskBackend();
  const original = ["QuickCSS", "Alpha", "Beta", "Gamma", "Delta"];
  let session = await launch(backend, original);
  await startBisect(session.settings, session.manager);
  await assert.rejects(answerBisectStep(session.settings, session.manager, true), /Reload Discord/);
  const culprit = "Gamma";
  for (let guard = 0; guard < 10; guard++) {
    const state = readBisect(session.settings)!;
    if (isBisectDone(state)) break;
    session = await session.reload();
    assert.equal(session.bisect?.reloaded, true);
    for (const name of original)
      assert.equal(session.started.has(name), !state.testing.includes(name), `${name} follows the round`);
    await answerBisectStep(session.settings, session.manager, !session.started.has(culprit));
  }
  const done = readBisect(session.settings)!;
  assert.equal(done.culprit, culprit);
  await finishBisect(session.settings, session.manager, culprit);
  assert.equal(readBisect(session.settings), undefined);
  session = await session.reload();
  assert.deepEqual([...session.started].sort(), ["Alpha", "Beta", "Delta", "QuickCSS"]);
  assert.equal(session.settings.getEnabled("Epsilon"), false);
});

test("cancelling the culprit finder brings back the original set", async () => {
  const backend = diskBackend();
  const original = ["Alpha", "Beta", "Gamma"];
  let session = await launch(backend, original);
  await startBisect(session.settings, session.manager);
  await assert.rejects(startBisect(session.settings, session.manager), /already running/);
  session = await session.reload();
  assert.ok(session.started.size < original.length);
  await finishBisect(session.settings, session.manager);
  assert.equal(readBisect(session.settings), undefined);
  session = await session.reload();
  assert.deepEqual([...session.started].sort(), ["Alpha", "Beta", "Gamma"]);
});

test("a safe mode launch does not count as testing a culprit finder round", async () => {
  const backend = diskBackend();
  const session = await launch(backend, ["Alpha", "Beta"]);
  await startBisect(session.settings, session.manager);
  await restartInSafeMode(session.settings, () => {});
  const safe = await session.reload();
  assert.equal(safe.safeMode, true);
  assert.equal(safe.bisect?.reloaded, false);
  const next = await safe.reload();
  assert.equal(next.bisect?.reloaded, true);
});
