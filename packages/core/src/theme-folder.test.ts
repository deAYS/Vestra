import { test } from "node:test";
import assert from "node:assert/strict";
import { SettingsStore } from "./api/settings.js";
import { DEFAULT_THEME_CUSTOMIZATION } from "./themeCustomization.js";
import { refreshLocalThemes, removeTheme } from "./themes.js";
import { exportThemePackage } from "./themeTransfer.js";
import { MAX_THEME_PACKAGE_BYTES } from "./themePackage.js";

const WALLPAPER = "data:image/png;base64,aGVsbG8=";

function packageText(
  name: string,
  css: string,
  customization: Record<string, unknown> | undefined = {
    ...DEFAULT_THEME_CUSTOMIZATION,
    blur: 12,
    backgroundImage: WALLPAPER,
  },
): string {
  return JSON.stringify({
    format: "vestra-theme",
    version: 1,
    theme: { name, author: "Ana", css, ...(customization ? { customization } : {}) },
  });
}

function folder(files: Array<{ filename: string; source: string }>) {
  return { readThemeFiles: async () => files };
}

test("a package in the theme folder imports with its CSS, appearance and wallpaper, turned off", async () => {
  const settings = new SettingsStore();
  await refreshLocalThemes(
    settings,
    folder([
      { filename: "Aurora.theme.css", source: "/** @name Aurora */\na{}" },
      { filename: "Glow.vestra-theme.json", source: packageText("Glow", "body{color:red}") },
    ]),
  );
  const themes = settings.getThemes();
  assert.deepEqual(themes.map((theme) => [theme.name, theme.sourceFile, theme.enabled]), [
    ["Aurora", "Aurora.theme.css", false],
    ["Glow", "Glow.vestra-theme.json", false],
  ]);
  const glow = themes[1]!;
  assert.equal(glow.css, "body{color:red}");
  assert.equal(glow.author, "Ana");
  assert.equal(glow.customization?.blur, 12);
  assert.equal(glow.customization?.backgroundImage, WALLPAPER);
  assert.equal(themes[0]!.customization, undefined, "CSS files carry no appearance");
});

test("Vestra's own export can be dropped into the folder as it is", async () => {
  const settings = new SettingsStore();
  const exported = exportThemePackage({
    id: "theme-x",
    name: "Exported",
    author: "Me",
    css: ":root{--x:1}",
    enabled: true,
    customization: { ...DEFAULT_THEME_CUSTOMIZATION, opacity: 40 },
  });
  await refreshLocalThemes(settings, folder([{ filename: "Exported.vestra-theme.json", source: exported }]));
  const [theme] = settings.getThemes();
  assert.equal(theme?.customization?.opacity, 40);
  assert.equal(theme?.enabled, false);
  assert.notEqual(theme?.id, "theme-x");
});

test("invalid and oversized packages are skipped and named; the rest of the folder still loads", async () => {
  const settings = new SettingsStore();
  const unsafe = packageText("Unsafe", "a{}", {
    ...DEFAULT_THEME_CUSTOMIZATION,
    backgroundImage: "javascript:alert(1)",
  });
  const oversized = packageText("Big", "a{}", undefined).replace(
    '"css":"a{}"',
    `"css":"a{}","pad":"${"x".repeat(MAX_THEME_PACKAGE_BYTES)}"`,
  );
  await assert.rejects(
    refreshLocalThemes(
      settings,
      folder([
        { filename: "Broken.vestra-theme.json", source: "{ not json" },
        { filename: "Unsafe.vestra-theme.json", source: unsafe },
        { filename: "Big.vestra-theme.json", source: oversized },
        { filename: "Other.vestra-theme.json", source: JSON.stringify({ format: "other" }) },
        { filename: "Fine.vestra-theme.json", source: packageText("Fine", "a{}") },
        { filename: "Plain.css", source: "b{}" },
      ]),
    ),
    {
      message:
        "Broken.vestra-theme.json, Unsafe.vestra-theme.json, Big.vestra-theme.json, Other.vestra-theme.json aren't valid Vestra theme packages.",
    },
  );
  assert.deepEqual(settings.getThemes().map((theme) => theme.sourceFile), [
    "Fine.vestra-theme.json",
    "Plain.css",
  ]);
});

test("a package that turns invalid keeps its saved copy with the file-unavailable label", async () => {
  const settings = new SettingsStore();
  const files = [{ filename: "Glow.vestra-theme.json", source: packageText("Glow", "body{color:red}") }];
  await refreshLocalThemes(settings, folder(files));
  const id = settings.getThemes()[0]!.id;
  settings.activateTheme(id);
  files[0] = { filename: "Glow.vestra-theme.json", source: "{" };
  await assert.rejects(refreshLocalThemes(settings, folder(files)), /isn't a valid Vestra theme package/);
  const kept = settings.getThemes()[0]!;
  assert.equal(kept.id, id);
  assert.equal(kept.sourceMissing, true);
  assert.equal(kept.enabled, true, "the selection is kept");
  assert.equal(kept.css, "body{color:red}");
  assert.equal(kept.customization?.backgroundImage, WALLPAPER);
  files[0] = { filename: "Glow.vestra-theme.json", source: packageText("Glow", "body{color:red}") };
  await refreshLocalThemes(settings, folder(files));
  assert.equal(settings.getThemes()[0]!.sourceMissing, false);
});

test("refresh updates a package's CSS and name but keeps appearance changed in Vestra", async () => {
  const settings = new SettingsStore();
  const files = [{ filename: "Glow.vestra-theme.json", source: packageText("Glow", "a{}") }];
  await refreshLocalThemes(settings, folder(files));
  const theme = settings.getThemes()[0]!;
  settings.setThemeCustomization(theme.id, { ...theme.customization!, blur: 30 });
  files[0] = {
    filename: "Glow.vestra-theme.json",
    source: packageText("Glow 2", "b{}", { ...DEFAULT_THEME_CUSTOMIZATION, blur: 2 }),
  };
  await refreshLocalThemes(settings, folder(files));
  const updated = settings.getThemes()[0]!;
  assert.equal(updated.id, theme.id);
  assert.equal(updated.name, "Glow 2");
  assert.equal(updated.css, "b{}");
  assert.equal(updated.customization?.blur, 30);
});

test("packages that would overflow the library size are skipped, not the whole refresh", async () => {
  const settings = new SettingsStore();
  const image = `data:image/png;base64,${"A".repeat(1_499_000)}`;
  const files = Array.from({ length: 13 }, (_, index) => ({
    filename: `Wall${String(index).padStart(2, "0")}.vestra-theme.json`,
    source: packageText(`Wall ${index}`, "a{}", { ...DEFAULT_THEME_CUSTOMIZATION, backgroundImage: image }),
  }));
  files.push({ filename: "Zed.css", source: "z{}" });
  await assert.rejects(refreshLocalThemes(settings, folder(files)), /Wall12\.vestra-theme\.json would make your theme library too large/);
  const names = settings.getThemes().map((theme) => theme.sourceFile);
  assert.equal(names.length, 13);
  assert.ok(names.includes("Zed.css"));
  assert.ok(!names.includes("Wall12.vestra-theme.json"));
});

test("package themes survive a settings reload and remove their own file", async () => {
  let disk: string | undefined;
  const storage = {
    readSettingsFile: async () => disk,
    writeSettingsFile: async (text: string) => {
      disk = text;
    },
  };
  const first = new SettingsStore();
  await first.connectStorage(storage);
  await refreshLocalThemes(first, folder([{ filename: "Glow.vestra-theme.json", source: packageText("Glow", "a{}") }]));
  await first.flush();
  const second = new SettingsStore();
  await second.connectStorage(storage);
  const [theme] = second.getThemes();
  assert.equal(theme?.sourceFile, "Glow.vestra-theme.json");
  assert.equal(theme?.customization?.backgroundImage, WALLPAPER);
  const removed: string[] = [];
  await removeTheme(second, theme!, {
    removeThemeFile: async (name: string) => {
      removed.push(name);
    },
  });
  assert.deepEqual(removed, ["Glow.vestra-theme.json"]);
  assert.equal(second.getThemes().length, 0);
});
