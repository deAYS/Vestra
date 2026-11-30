import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const dist = path.join(root, "dist");

const dev =
  process.argv.includes("--dev") || process.env["VESTRA_MANAGER_DEV"] === "1";

const define = { __VESTRA_MANAGER_DEV__: dev ? "true" : "false", "process.env.NODE_ENV": dev ? '"development"' : '"production"' };

await fs.promises.rm(dist, { recursive: true, force: true });
await fs.promises.mkdir(path.join(dist, "main"), { recursive: true });
await fs.promises.mkdir(path.join(dist, "preload"), { recursive: true });
await fs.promises.mkdir(path.join(dist, "renderer"), { recursive: true });

// @vestra/* sources must be bundled: Electron's Node cannot load .ts.
// `original-fs` stays external; bundling it breaks the unpatched-fs bypass.
await build({
  entryPoints: [path.join(root, "src", "main", "index.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  define,
  external: ["electron", "original-fs"],
  outfile: path.join(dist, "main", "index.js"),
  logLevel: "info",
});

// Must be .cjs: package.json is "type": "module", so a .js CJS bundle fails
// with "module is not defined in ES module scope" before contextBridge runs.
await build({
  entryPoints: [path.join(root, "src", "preload", "index.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  define,
  external: ["electron"],
  outfile: path.join(dist, "preload", "index.cjs"),
  logLevel: "info",
});

await build({
  entryPoints: [path.join(root, "src", "renderer", "main.tsx")],
  bundle: true,
  platform: "browser",
  format: "iife",
  define,
  loader: { ".js": "jsx" },
  minify: !dev,
  outfile: path.join(dist, "renderer", "renderer.js"),
  logLevel: "info",
});

await fs.promises.copyFile(
  path.join(root, "src", "renderer", "index.html"),
  path.join(dist, "renderer", "index.html"),
);
await fs.promises.copyFile(
  path.join(root, "src", "renderer", "styles", "manager.css"),
  path.join(dist, "renderer", "manager.css"),
);

console.log(`Vestra Manager build complete (dev=${dev ? "true" : "false"}).`);
