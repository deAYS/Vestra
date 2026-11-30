import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { ImageZoom } from "./plugins/utilities.js";

test("ImageZoom listens for the wheel only while its lens is open", async () => {
  // A cancellable wheel listener on the document makes every scroll in Discord
  // wait for the main thread, so it must not stay registered while idle.
  const win = new Window({ url: "https://discord.com/channels/1/2" });
  const keys = ["window", "document", "Element", "HTMLImageElement", "navigator"] as const;
  const descriptors = keys.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  for (const key of keys)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: key === "window" ? win : win[key],
    });
  let wheel = 0;
  const add = win.document.addEventListener.bind(win.document);
  const remove = win.document.removeEventListener.bind(win.document);
  win.document.addEventListener = ((type: string, ...rest: unknown[]) => {
    if (type === "wheel") wheel++;
    return (add as (...args: unknown[]) => void)(type, ...rest);
  }) as typeof win.document.addEventListener;
  win.document.removeEventListener = ((type: string, ...rest: unknown[]) => {
    if (type === "wheel") wheel--;
    return (remove as (...args: unknown[]) => void)(type, ...rest);
  }) as typeof win.document.removeEventListener;
  win.document.body.innerHTML = '<li id="chat-messages-2-3"><img src="https://cdn.discordapp.com/a.png"></li>';
  const image = win.document.querySelector("img")!;
  Object.defineProperty(image, "complete", { value: true });
  Object.defineProperty(image, "naturalWidth", { value: 800 });
  image.getBoundingClientRect = (() => ({ left: 10, top: 10, width: 400, height: 300, right: 410, bottom: 310 })) as typeof image.getBoundingClientRect;
  const lens = (): HTMLElement => win.document.querySelector("[data-vestra-image-lens]") as unknown as HTMLElement;
  try {
    await ImageZoom.start?.();
    assert.equal(wheel, 0, "no wheel listener while the lens is closed");
    image.dispatchEvent(new win.MouseEvent("mousemove", { bubbles: true, altKey: true, clientX: 50, clientY: 50 }) as never);
    assert.equal(lens().style.display, "block");
    assert.equal(wheel, 1, "the lens listens while it is open");
    win.document.dispatchEvent(new win.KeyboardEvent("keyup", { key: "Alt" }) as never);
    assert.equal(lens().style.display, "none");
    assert.equal(wheel, 0, "and stops once it closes");
    image.dispatchEvent(new win.MouseEvent("mousemove", { bubbles: true, altKey: true, clientX: 60, clientY: 60 }) as never);
    assert.equal(wheel, 1);
    await ImageZoom.stop?.();
    assert.equal(wheel, 0, "stopping the plugin removes it");
  } finally {
    await ImageZoom.stop?.();
    keys.forEach((key, i) => {
      const descriptor = descriptors[i];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
    await win.happyDOM.close();
  }
});
