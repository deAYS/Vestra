import { test } from "node:test";
import assert from "node:assert/strict";
import glass201 from "../../../themes/history/liquid-glass-2.0.1.theme.css";
import glass210 from "../../../themes/history/liquid-glass-2.1.0.theme.css";
import glass220 from "../../../themes/history/liquid-glass-2.2.0.theme.css";
import glass230 from "../../../themes/history/liquid-glass-2.3.0.theme.css";
import afterglow100 from "../../../themes/history/afterglow-1.0.0.theme.css";
import { THEME_LIBRARY } from "./themes.js";
import { isSupersededAfterglow, isSupersededGlass } from "./themeHistory.js";

// 2.0.0 shipped without the rail padding and was never kept as a file.
const glass200 = glass201
  .replace("@version 2.0.1", "@version 2.0.0")
  .replace("padding-top:12px!important;box-sizing:border-box;", "");

test("every shipped Liquid Glass and Afterglow version is recognised by its fingerprint", () => {
  // The runtime carries fingerprints, not the old stylesheets: this is the
  // only place the two can drift apart.
  for (const [version, css] of Object.entries({ "2.0.0": glass200, "2.0.1": glass201, "2.1.0": glass210, "2.2.0": glass220, "2.3.0": glass230 })) {
    assert.equal(isSupersededGlass(css), true, `Liquid Glass ${version}`);
    assert.equal(isSupersededGlass(css.replace(/\n/g, "\r\n")), true, `Liquid Glass ${version} with CRLF`);
  }
  assert.equal(isSupersededAfterglow(afterglow100), true);
  assert.equal(isSupersededAfterglow(afterglow100.replace(/\n/g, "\r\n")), true);
});

test("the current themes and edited copies are not treated as superseded", () => {
  const glass = THEME_LIBRARY.find((theme) => theme.name === "Vestra Liquid Glass")!.css;
  const afterglow = THEME_LIBRARY.find((theme) => theme.name === "Vestra Afterglow")!.css;
  assert.equal(isSupersededGlass(glass), false);
  assert.equal(isSupersededAfterglow(afterglow), false);
  assert.equal(isSupersededGlass(`${glass230}\n/* my edits */`), false);
  assert.equal(isSupersededGlass(glass230.replace("#ffffff2d", "#ffffff2e")), false, "one changed character");
  assert.equal(isSupersededAfterglow(`${afterglow100} `), false);
  assert.equal(isSupersededGlass(afterglow100), false);
});
