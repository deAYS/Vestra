import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { SettingsStore } from "./api/settings.js";
import { Patcher } from "./api/patcher.js";
import { PluginManager, createSettingsEnabledStateStorage } from "./pluginManager.js";
import { readBisect, resumeBisect } from "./pluginBisect.js";
import { SAFE_MODE_REQUEST_KEY } from "./safeMode.js";
import { VestraSettingsPanel } from "./ui/VestraSettings.js";

test("troubleshoot page runs safe mode and the culprit finder end to end", async () => {
  const win = new Window();
  let reloads = 0;
  const keys = ["window", "document", "HTMLElement", "Element", "IS_REACT_ACT_ENVIRONMENT", "location"];
  const old = keys.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  const values = [win, win.document, win.HTMLElement, win.Element, true, { reload: () => { reloads++; } }];
  keys.forEach((key, i) => Object.defineProperty(globalThis, key, { value: values[i], configurable: true, writable: true }));
  const settings = new SettingsStore();
  const plugins = new PluginManager(createSettingsEnabledStateStorage(settings), undefined, new Patcher());
  for (const name of ["Alpha", "Beta"]) {
    settings.setEnabled(name, true);
    plugins.register({ name, description: "Fixture", authors: ["Test"], start() {} });
  }
  await plugins.startEnabled();
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node as unknown as Element);
  const button = (text: string) => [...node.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes(text));
  const click = async (text: string) => {
    const target = button(text);
    assert.ok(target, `button "${text}"`);
    await act(async () => { target.click(); for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
  };
  const phase = () => node.querySelector("[data-vestra-bisect]")?.getAttribute("data-vestra-bisect");
  try {
    await act(async () => { root.render(<VestraSettingsPanel settings={settings} plugins={plugins} version="test" initialPage="troubleshoot" />); });
    assert.equal(node.querySelector("[data-vestra-safe-mode]")?.getAttribute("data-vestra-safe-mode"), "off");
    await click("Restart in safe mode");
    assert.equal(settings.getPluginSetting("Vestra", SAFE_MODE_REQUEST_KEY), true);
    assert.equal(reloads, 1);
    await act(async () => { settings.setPluginSetting("Vestra", SAFE_MODE_REQUEST_KEY, false); });

    assert.equal(phase(), "idle");
    await click("Start");
    assert.equal(phase(), "reload");
    assert.equal(plugins.isEnabled("Alpha"), false);
    assert.equal(plugins.isEnabled("Beta"), true);
    await click("Reload now");
    assert.equal(reloads, 2);

    await act(async () => { resumeBisect(settings, true); });
    assert.equal(phase(), "ask");
    await click("Yes, it");
    assert.equal(phase(), "found");
    assert.match(node.textContent ?? "", /Found it: Alpha/);
    await click("Keep it off");
    assert.equal(phase(), "restored");
    assert.equal(readBisect(settings), undefined);
    assert.equal(plugins.isEnabled("Alpha"), false);
    assert.equal(plugins.isEnabled("Beta"), true);

    await click("Plugins");
    await click("Troubleshoot");
    assert.equal(phase(), "idle");
    await click("Start");
    await click("Plugins");
    assert.ok(node.querySelector("[data-vestra-troubleshoot-notice]"), "other pages show the running finder");
    await click("Open Troubleshoot");
    await click("Cancel");
    assert.equal(readBisect(settings), undefined);
    assert.equal(plugins.isEnabled("Beta"), true);
  } finally {
    await act(async () => { root.unmount(); });
    keys.forEach((key, i) => { const descriptor = old[i]; if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); });
    await win.happyDOM.close();
  }
});
