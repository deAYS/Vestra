import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "site/dist");
await fs.mkdir(path.join(out, "assets"), { recursive: true });
await fs.mkdir(path.join(out, "themes"), { recursive: true });
for (const file of ["index.html", "style.css", "app.js", "404.html"])
  await fs.copyFile(path.join(root, "site", file), path.join(out, file));
await fs.copyFile(
  path.join(root, "assets/vestra-logo/logo-icon.svg"),
  path.join(out, "assets/mark.svg"),
);
for (const [source, target] of [
  ["overview-redesign.png", "settings.png"],
  ["themes.png", "themes.png"],
  ["css-editor.png", "css-editor.png"],
])
  await fs.copyFile(
    path.join(root, "docs/images", source),
    path.join(out, "assets", target),
  );
await fs.writeFile(path.join(out, ".nojekyll"), "");
await build({
  absWorkingDir: root,
  entryPoints: ["packages/injector/src/splash.ts"],
  bundle: true,
  loader: { ".css": "text" },
  platform: "browser",
  format: "iife",
  globalName: "VestraSplash",
  minify: true,
  outfile: path.join(out, "assets/startup.js"),
});
const result = await build({
  absWorkingDir: root,
  stdin: {
    contents: "export {THEME_LIBRARY} from './packages/core/src/themes.ts';",
    resolveDir: root,
  },
  bundle: true,
  loader: { ".css": "text" },
  platform: "node",
  format: "esm",
  write: false,
});
const { THEME_LIBRARY } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);
// Theme cards on the page use the colours read from each theme's own CSS.
function themeColors(id, css) {
  const read = (name) => {
    const values = [
      ...css.matchAll(
        new RegExp(`(?<![\\w-])--${name}:\\s*([^;]+?)\\s*(?:!important)?\\s*;`, "g"),
      ),
    ];
    const value = values.at(-1)?.[1];
    if (!value || !/^[#\w\s.,%()-]+$/.test(value))
      throw new Error(`${id}.theme.css: no usable --${name}`);
    return value;
  };
  const glass = read("vestra-theme-base") === "transparent";
  const pane = glass ? read("glass-pane") : "";
  return {
    // Liquid Glass panes float over its wallpaper; sizes become relative to the card.
    frame: glass
      ? read("vestra-wallpaper").replace(/(\d+(?:\.\d+)?)v[wh]\b/g, "$1%")
      : read("vestra-theme-base"),
    rail: glass ? pane : read("vestra-theme-base"),
    side: glass ? pane : read("vestra-theme-side"),
    chat: glass ? pane : read("vestra-theme-chat"),
    input: read("vestra-theme-input"),
    float: read("background-floating"),
    brand: read("brand-500"),
    text: read("header-primary"),
    muted: read("text-muted"),
    ...(glass
      ? { edge: read("glass-edge"), gap: "2cqw", radius: "3cqw" }
      : {}),
  };
}
let themeStyles = "";
for (const theme of THEME_LIBRARY) {
  const id = theme.name.replace("Vestra ", "").toLowerCase().replace(/\s+/g, "-");
  await fs.writeFile(path.join(out, "themes", `${id}.theme.css`), theme.css);
  const vars = Object.entries(themeColors(id, theme.css))
    .map(([key, value]) => `--t-${key}:${value}`)
    .join(";");
  themeStyles += `.theme-card[data-theme="${id}"]{${vars}}`;
}
const page = await fs.readFile(path.join(out, "index.html"), "utf8");
const styled = page.replace(
  '<style id="theme-colors"></style>',
  `<style id="theme-colors">${themeStyles}</style>`,
);
if (styled === page)
  throw new Error('site/index.html: <style id="theme-colors"></style> is missing');
await fs.writeFile(path.join(out, "index.html"), styled);
// The gallery manifest drives "Open in Vestra"; each link pins the file's SHA-256.
const manifest = JSON.parse(
  await fs.readFile(path.join(root, "site/themes.json"), "utf8"),
);
if (manifest.version !== 1 || !Array.isArray(manifest.themes))
  throw new Error("site/themes.json: expected version 1 with a themes array");
if (!/^https:\/\/[^/]+\/(?:.*\/)?$/.test(manifest.site ?? ""))
  throw new Error("site/themes.json: site must be an https URL ending in /");
const ids = new Set();
for (const entry of manifest.themes) {
  const where = `site/themes.json ${JSON.stringify(entry.id)}`;
  if (!/^[a-z0-9-]{1,60}$/.test(entry.id ?? "") || ids.has(entry.id))
    throw new Error(`${where}: id must be unique lowercase letters, digits and dashes`);
  ids.add(entry.id);
  for (const key of ["name", "author", "description"])
    if (typeof entry[key] !== "string" || !entry[key].trim() || entry[key].length > 120)
      throw new Error(`${where}: ${key} is required (120 characters at most)`);
  if (!/^themes\/[a-z0-9][a-z0-9.-]*(?:\.css|\.vestra-theme\.json)$/.test(entry.file ?? "") || entry.file.includes(".."))
    throw new Error(`${where}: file must be themes/<name>.css or themes/<name>.vestra-theme.json`);
  let bytes;
  try {
    bytes = await fs.readFile(path.join(out, entry.file));
  } catch {
    throw new Error(`${where}: ${entry.file} is not part of the built site`);
  }
  const limit = entry.file.endsWith(".css") ? 512_000 : 3_000_000;
  if (bytes.length > limit)
    throw new Error(`${where}: ${entry.file} is larger than Vestra accepts`);
  entry.sha256 = createHash("sha256").update(bytes).digest("hex");
  entry.bytes = bytes.length;
}
await fs.writeFile(
  path.join(out, "themes.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
console.log(
  `GitHub Pages site built in site/dist (${THEME_LIBRARY.length} theme downloads, ${manifest.themes.length} gallery entries + shared startup animation).`,
);
