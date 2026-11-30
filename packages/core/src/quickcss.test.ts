import { test } from "node:test";
import assert from "node:assert/strict";
import { SettingsStore } from "./api/settings.js";
import type { StylesManager } from "./api/styles.js";
import { QUICKCSS_APPLY_DELAY_MS, startQuickCss } from "./quickCss.js";

function harness() {
  const applied: string[] = [];
  const styles = {
    inject: (_id: string, css: string) => void applied.push(css),
    remove: () => void applied.push("<removed>"),
  } as unknown as StylesManager;
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let seq = 0;
  return {
    applied,
    styles,
    timers: {
      setTimeout(fn: () => void, ms: number): unknown {
        timers.set(++seq, { at: now + ms, fn });
        return seq;
      },
      clearTimeout(handle: unknown): void {
        timers.delete(handle as number);
      },
    },
    advance(ms: number): void {
      now += ms;
      for (const [id, timer] of [...timers])
        if (timer.at <= now) {
          timers.delete(id);
          timer.fn();
        }
    },
  };
}

test("typing re-applies custom CSS once per pause, not once per keystroke", () => {
  // Every re-apply makes the browser parse the sheet again and restyle Discord.
  const h = harness();
  const settings = new SettingsStore();
  settings.setCustomCss({ enabled: true, css: "a{color:red}" });
  const stop = startQuickCss({ settings, styles: h.styles, timers: h.timers });
  assert.deepEqual(h.applied, ["a{color:red}"], "the saved CSS applies at once");

  for (const css of ["a{color:b}", "a{color:bl}", "a{color:blu}", "a{color:blue}"])
    settings.setCustomCssText(css);
  assert.equal(h.applied.length, 1, "nothing is re-applied in the middle of a burst");
  h.advance(QUICKCSS_APPLY_DELAY_MS);
  assert.deepEqual(h.applied, ["a{color:red}", "a{color:blue}"]);

  settings.setCustomCssEnabled(false);
  assert.equal(h.applied.at(-1), "<removed>", "switching it off does not wait");
  settings.setCustomCssText("b{}");
  settings.setCustomCssEnabled(true);
  assert.equal(h.applied.at(-1), "b{}", "switching it on does not wait");

  settings.setCustomCssText("b{color:red}");
  stop();
  const count = h.applied.length;
  h.advance(QUICKCSS_APPLY_DELAY_MS);
  assert.equal(h.applied.length, count, "a stopped plugin applies nothing later");
});
