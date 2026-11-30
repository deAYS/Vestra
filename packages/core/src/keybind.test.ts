import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { SettingsStore } from "./api/settings.js";
import {
  DEFAULT_OVERLAY_KEYBIND,
  isBindable,
  isTextEditingCombo,
} from "./ui/keybind.js";
import {
  createOverlayController,
  getOverlayKeybind,
  setOverlayKeybind,
  startOverlayShortcuts,
} from "./ui/Overlay.js";

test("chords the text box needs are recognised", () => {
  for (const combo of [
    "Ctrl+Shift+V",
    "Ctrl+V",
    "Ctrl+C",
    "Ctrl+Z",
    "Ctrl+Shift+Z",
    "Ctrl+B",
    "Shift+A",
    "Shift+Insert",
    "Ctrl+Backspace",
    "Shift+ArrowLeft",
  ])
    assert.equal(isTextEditingCombo(combo), true, combo);
  for (const combo of ["Alt+V", "Ctrl+Shift+Y", "Ctrl+Alt+F", "F8", "Ctrl+F9", "Alt+Shift+V"])
    assert.equal(isTextEditingCombo(combo), false, combo);
});

test("the default overlay shortcut is bindable and leaves typing and pasting alone", () => {
  assert.equal(isBindable(DEFAULT_OVERLAY_KEYBIND), true);
  assert.equal(isTextEditingCombo(DEFAULT_OVERLAY_KEYBIND), false);
});

test("a saved paste chord falls back to the default and cannot be chosen again", () => {
  const settings = new SettingsStore();
  settings.setPluginSetting("Vestra", "overlayKeybind", "Ctrl+Shift+V");
  assert.equal(getOverlayKeybind(settings), DEFAULT_OVERLAY_KEYBIND);
  assert.throws(() => setOverlayKeybind(settings, "Ctrl+Shift+V"), /typing or pasting/);
  setOverlayKeybind(settings, "Ctrl+Shift+Y");
  assert.equal(getOverlayKeybind(settings), "Ctrl+Shift+Y");
});

test("in the message box, paste-as-plain-text stays native and the default shortcut opens Vestra", () => {
  const win = new Window();
  const keys = ["window", "document", "HTMLElement", "Element"];
  const old = keys.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  const values = [win, win.document, win.HTMLElement, win.Element];
  keys.forEach((key, i) =>
    Object.defineProperty(globalThis, key, { value: values[i], configurable: true, writable: true }),
  );
  const controller = createOverlayController();
  const stop = startOverlayShortcuts({ settings: new SettingsStore(), controller });
  try {
    const box = document.createElement("div");
    box.setAttribute("contenteditable", "true");
    document.body.append(box);
    const press = (init: Record<string, unknown>): boolean => {
      const event = new win.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      box.dispatchEvent(event as unknown as Event);
      return event.defaultPrevented;
    };
    assert.equal(press({ key: "V", ctrlKey: true, shiftKey: true }), false, "the paste chord is not cancelled");
    assert.equal(controller.isOpen(), false, "and does not open Vestra");
    assert.equal(press({ key: "v", altKey: true }), true);
    assert.equal(controller.isOpen(), true, "the default shortcut works while typing");
  } finally {
    stop();
    keys.forEach((key, i) => {
      const descriptor = old[i];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
    void win.happyDOM.close();
  }
});
