import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import {
  MAX_THEME_PACKAGE_BYTES,
  THEME_PACKAGE_EXTENSION,
  isThemePackageFile,
  parseThemePackage,
} from "../../../../packages/core/src/themePackage.js";
import type {
  ThemeAppearance,
  ThemeLinkFormat,
  ThemeOffer,
} from "../shared/themeLinks.js";

export const THEME_LINK_SCHEME = "vestra";
export const THEME_LINK_VERSION = 1;
/** Sources a link may download from; every redirect hop is checked against it too. */
export const THEME_SOURCE_HOSTS: readonly string[] = [
  "deays.github.io",
  "raw.githubusercontent.com",
  "gist.githubusercontent.com",
];
export const MAX_LINK_LENGTH = 4096;
/** Matches the Discord-side theme folder reader, which skips larger files. */
export const MAX_CSS_BYTES = 512_000;
/** Import theme's cap; the theme folder reader uses it for packages too. */
export const MAX_PACKAGE_BYTES = MAX_THEME_PACKAGE_BYTES;
export const FETCH_TIMEOUT_MS = 15_000;
export const MAX_REDIRECTS = 3;
export const MAX_FOLDER_THEMES = 32;
const PREVIEW_CHARS = 4000;

export class ThemeLinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ThemeLinkError";
  }
}

export interface ThemeLink {
  version: number;
  source: URL;
  format: ThemeLinkFormat;
  sha256?: string;
}

export interface PreparedTheme {
  name: string;
  author: string;
  format: ThemeLinkFormat;
  /** Exactly what is saved: the CSS file, or the package as downloaded. */
  content: string;
  /** The CSS shown before installing. */
  css: string;
  fileName: string;
  source: URL;
  remoteResources: number;
  appearance: ThemeAppearance;
}

/** Windows passes the link as its own argument; anything else on the command line is ignored. */
export function findThemeLinkArg(argv: readonly string[]): string | null {
  for (const value of argv.slice(1)) {
    if (typeof value === "string" && /^vestra:/i.test(value)) return value;
  }
  return null;
}

function single(params: URLSearchParams, name: string): string | undefined {
  const values = params.getAll(name);
  if (values.length > 1)
    throw new ThemeLinkError(`This Vestra link repeats "${name}".`);
  return values[0];
}

export function parseThemeLink(
  raw: unknown,
  hosts: readonly string[] = THEME_SOURCE_HOSTS,
): ThemeLink {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_LINK_LENGTH)
    throw new ThemeLinkError("This Vestra link is not valid.");
  let link: URL;
  try {
    link = new URL(raw);
  } catch {
    throw new ThemeLinkError("This Vestra link is not valid.");
  }
  if (
    link.protocol !== `${THEME_LINK_SCHEME}:` ||
    link.username !== "" ||
    link.password !== "" ||
    link.port !== ""
  )
    throw new ThemeLinkError("This Vestra link is not valid.");
  const version = single(link.searchParams, "v") ?? "1";
  if (!/^[1-9][0-9]{0,3}$/.test(version))
    throw new ThemeLinkError("This Vestra link is not valid.");
  if (Number(version) > THEME_LINK_VERSION)
    throw new ThemeLinkError(
      "This link needs a newer Vestra Manager. Update Vestra and try again.",
    );
  const action = `${link.hostname.toLowerCase()}${link.pathname.replace(/\/$/, "")}`;
  if (action !== "theme/install")
    throw new ThemeLinkError(
      "This Vestra link asks for something this Manager can't do. Update Vestra and try again.",
    );
  const sourceValue = single(link.searchParams, "url");
  if (sourceValue === undefined || sourceValue === "")
    throw new ThemeLinkError("This Vestra link has no theme address.");
  const sha256 = single(link.searchParams, "sha256");
  if (sha256 !== undefined && !/^[0-9a-f]{64}$/i.test(sha256))
    throw new ThemeLinkError("This Vestra link has an invalid checksum.");
  const { url, format } = validateSourceUrl(sourceValue, hosts);
  return {
    version: Number(version),
    source: url,
    format,
    ...(sha256 ? { sha256: sha256.toLowerCase() } : {}),
  };
}

export function validateSourceUrl(
  value: string,
  hosts: readonly string[] = THEME_SOURCE_HOSTS,
): { url: URL; format: ThemeLinkFormat } {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ThemeLinkError("The theme address is not a valid URL.");
  }
  if (url.protocol !== "https:")
    throw new ThemeLinkError("Theme links must use a secure https:// address.");
  if (url.username !== "" || url.password !== "" || url.port !== "")
    throw new ThemeLinkError("The theme address is not allowed.");
  const host = url.hostname.toLowerCase();
  if (!hosts.includes(host))
    throw new ThemeLinkError(
      `Vestra only installs linked themes from GitHub Pages and raw GitHub files, not from ${host}.`,
    );
  const file = url.pathname.toLowerCase();
  const format: ThemeLinkFormat | null = file.endsWith(".vestra-theme.json")
    ? "package"
    : file.endsWith(".css")
      ? "css"
      : null;
  if (format === null)
    throw new ThemeLinkError(
      "Only .css files and .vestra-theme.json packages can be installed.",
    );
  url.hash = "";
  return { url, format };
}

export interface FetchOptions {
  fetch?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  hosts?: readonly string[];
}

export function maxBytesFor(format: ThemeLinkFormat): number {
  return format === "package" ? MAX_PACKAGE_BYTES : MAX_CSS_BYTES;
}

function tooLarge(format: ThemeLinkFormat): ThemeLinkError {
  return new ThemeLinkError(
    format === "package"
      ? "This theme package is larger than 3 MB."
      : "This theme is larger than 512 KB.",
  );
}

async function readCapped(
  response: Response,
  limit: number,
  format: ThemeLinkFormat,
): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel().catch(() => undefined);
    throw tooLarge(format);
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge(format);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Downloads with a size cap and timeout; redirects are followed by hand so each hop is validated. */
export async function fetchThemeSource(
  link: Pick<ThemeLink, "source" | "format">,
  options: FetchOptions = {},
): Promise<{ bytes: Uint8Array; url: URL }> {
  const fetchImpl = options.fetch ?? fetch;
  const timeout = new AbortController();
  const timer = setTimeout(
    () => timeout.abort(),
    options.timeoutMs ?? FETCH_TIMEOUT_MS,
  );
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeout.signal])
    : timeout.signal;
  let url = link.source;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await fetchImpl(url.href, {
        redirect: "manual",
        credentials: "omit",
        signal,
        headers: { accept: "text/css, application/json;q=0.9, text/plain;q=0.8" },
      });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => undefined);
        const location = response.headers.get("location");
        if (!location)
          throw new ThemeLinkError("The theme server sent an invalid redirect.");
        const next = validateSourceUrl(
          new URL(location, url).href,
          options.hosts ?? THEME_SOURCE_HOSTS,
        );
        if (next.format !== link.format)
          throw new ThemeLinkError("The theme server redirected to a different kind of file.");
        url = next.url;
        continue;
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        throw new ThemeLinkError(
          `The theme server answered with HTTP ${response.status}.`,
        );
      }
      return {
        bytes: await readCapped(response, maxBytesFor(link.format), link.format),
        url,
      };
    }
    throw new ThemeLinkError("The theme server redirected too many times.");
  } catch (error) {
    if (error instanceof ThemeLinkError) throw error;
    if (timeout.signal.aborted)
      throw new ThemeLinkError("The theme download timed out.");
    if (options.signal?.aborted) throw new ThemeLinkError("The download was cancelled.");
    throw new ThemeLinkError(
      "Couldn't download the theme. Check your connection and try again.",
    );
  } finally {
    clearTimeout(timer);
  }
}

function cssField(css: string, name: string): string | undefined {
  return css.match(new RegExp(`@${name}\\s+([^\\r\\n*]+)`))?.[1]?.trim();
}

/** Header fields end at "*" or a line break when Vestra parses them. */
function headerValue(value: string): string {
  return value.replace(/[\r\n*]+/g, " ").replace(/\s+/g, " ").trim();
}

function countRemoteResources(css: string): number {
  return (css.match(/@import\b|url\(\s*["']?\s*(?:https?:)?\/\//gi) ?? []).length;
}

const RESERVED_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

function extensionOf(name: string): string {
  return isThemePackageFile(name) ? THEME_PACKAGE_EXTENSION : ".css";
}

/** Mirrors validAddonName in the injector, plus Windows device names. */
export function isValidThemeFileName(name: string): boolean {
  return (
    name.length > 4 &&
    name.length <= 140 &&
    name[0] !== "." &&
    !/[<>:"/\\|?*\x00-\x1f\x7f]/.test(name) &&
    !name.includes("..") &&
    (name.toLowerCase().endsWith(".css") || isThemePackageFile(name)) &&
    !/[. ]$/.test(name) &&
    !RESERVED_NAME.test(name)
  );
}

export function safeThemeFileName(
  base: string,
  extension: ".css" | typeof THEME_PACKAGE_EXTENSION = ".css",
): string {
  let stem = base
    .normalize("NFC")
    .replace(/\.css$/i, "")
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, "-")
    .replace(/\.{2,}/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[. -]+|[. ]+$/g, "")
    .slice(0, 90)
    .replace(/[. ]+$/g, "");
  if (stem === "") stem = "theme";
  if (RESERVED_NAME.test(stem)) stem = `theme-${stem}`;
  const name = `${stem}${extension}`;
  if (!isValidThemeFileName(name)) return `theme${extension}`;
  return name;
}

function urlFileStem(url: URL): string {
  const last = url.pathname.split("/").pop() ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

export function prepareTheme(
  bytes: Uint8Array,
  link: Pick<ThemeLink, "format" | "sha256">,
  source: URL,
): PreparedTheme {
  if (link.sha256) {
    const actual = createHash("sha256").update(bytes).digest("hex");
    if (actual !== link.sha256)
      throw new ThemeLinkError("The downloaded file doesn't match the link's checksum.");
  }
  if (bytes.byteLength > maxBytesFor(link.format)) throw tooLarge(link.format);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ThemeLinkError("The downloaded file is not UTF-8 text.");
  }
  if (text.includes("\u0000"))
    throw new ThemeLinkError("The downloaded file is not a text theme.");
  if (link.format === "css") {
    if (!text.trim()) throw new ThemeLinkError("The theme file is empty.");
    if (/^\s*<(?:!doctype|html|head|body)\b/i.test(text))
      throw new ThemeLinkError("This link points to a web page, not a CSS file.");
    const stem = urlFileStem(source);
    return {
      name: (
        cssField(text, "name") ||
        stem.replace(/\.theme\.css$|\.css$/i, "") ||
        "Untitled theme"
      ).slice(0, 120),
      author: (cssField(text, "author") || "Unknown").slice(0, 120),
      format: "css",
      content: text,
      css: text,
      fileName: safeThemeFileName(stem),
      source,
      remoteResources: countRemoteResources(text),
      appearance: "none",
    };
  }
  const theme = checkedPackage(text);
  const name = headerValue(theme.name) || "Untitled theme";
  const wallpaper = theme.customization?.backgroundImage ?? "";
  // Saved unchanged so Vestra imports the same appearance and wallpaper.
  return {
    name,
    author: headerValue(theme.author) || "Unknown",
    format: "package",
    content: text,
    css: theme.css,
    fileName: safeThemeFileName(name, THEME_PACKAGE_EXTENSION),
    source,
    remoteResources:
      countRemoteResources(theme.css) + (wallpaper.startsWith("https:") ? 1 : 0),
    appearance: !theme.customization ? "none" : wallpaper ? "wallpaper" : "settings",
  };
}

/** The same checks Vestra's Import theme and theme folder apply. */
function checkedPackage(text: string): ReturnType<typeof parseThemePackage> {
  try {
    return parseThemePackage(text);
  } catch (error) {
    throw new ThemeLinkError(
      error instanceof SyntaxError
        ? "This theme package isn't valid JSON."
        : "This is not a supported Vestra theme package.",
    );
  }
}

export function themeOffer(prepared: PreparedTheme, existingFile?: string): ThemeOffer {
  const preview = prepared.css.slice(0, PREVIEW_CHARS);
  return {
    name: prepared.name,
    author: prepared.author,
    format: prepared.format,
    sourceHost: prepared.source.hostname,
    sourceUrl: prepared.source.href,
    fileName: prepared.fileName,
    bytes: Buffer.byteLength(prepared.content, "utf8"),
    preview,
    previewTruncated: preview.length < prepared.css.length,
    remoteResources: prepared.remoteResources,
    appearance: prepared.appearance,
    ...(existingFile ? { existingFile } : {}),
  };
}

async function themesFolder(dir: string): Promise<string> {
  const root = path.resolve(dir);
  await fs.promises.mkdir(root, { recursive: true });
  const info = await fs.promises.lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new ThemeLinkError("The Vestra theme folder is not a regular folder.");
  return root;
}

interface FolderScan {
  count: number;
  identical?: string;
}

async function scanFolder(root: string, content: string): Promise<FolderScan> {
  const size = Buffer.byteLength(content, "utf8");
  const scan: FolderScan = { count: 0 };
  for (const entry of await fs.promises.readdir(root, { withFileTypes: true })) {
    if (!entry.isFile() || !isValidThemeFileName(entry.name)) continue;
    scan.count++;
    if (scan.identical) continue;
    try {
      const file = path.join(root, entry.name);
      if ((await fs.promises.lstat(file)).size !== size) continue;
      if ((await fs.promises.readFile(file, "utf8")) === content)
        scan.identical = entry.name;
    } catch {
      /* unreadable files are not duplicates */
    }
  }
  return scan;
}

/** Returns the name of a file in the folder that already has this exact content. */
export async function findInstalledCopy(
  dir: string,
  content: string,
): Promise<string | undefined> {
  try {
    return (await scanFolder(path.resolve(dir), content)).identical;
  } catch {
    return undefined;
  }
}

/** Creates a new file only; an existing name gets a numbered suffix and is never replaced. */
export async function installThemeFile(
  dir: string,
  prepared: Pick<PreparedTheme, "content" | "fileName">,
): Promise<{ fileName: string; status: "installed" | "already-installed" }> {
  if (!isValidThemeFileName(prepared.fileName))
    throw new ThemeLinkError("The theme file name is not allowed.");
  const extension = extensionOf(prepared.fileName);
  const format: ThemeLinkFormat = extension === ".css" ? "css" : "package";
  if (Buffer.byteLength(prepared.content, "utf8") > maxBytesFor(format)) throw tooLarge(format);
  if (format === "package") checkedPackage(prepared.content);
  const root = await themesFolder(dir);
  const scan = await scanFolder(root, prepared.content);
  if (scan.identical) return { fileName: scan.identical, status: "already-installed" };
  if (scan.count >= MAX_FOLDER_THEMES)
    throw new ThemeLinkError(
      "Your theme folder already has 32 themes. Remove one in Vestra before adding more.",
    );
  const stem = prepared.fileName.slice(0, -extension.length);
  for (let index = 0; index < 100; index++) {
    const candidate = index === 0 ? prepared.fileName : `${stem}-${index}${extension}`;
    if (!isValidThemeFileName(candidate)) break;
    const target = path.join(root, candidate);
    if (path.dirname(target) !== root)
      throw new ThemeLinkError("The theme file name is not allowed.");
    try {
      await fs.promises.writeFile(target, prepared.content, {
        encoding: "utf8",
        flag: "wx",
      });
      return { fileName: candidate, status: "installed" };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new ThemeLinkError("Too many theme files already use this name.");
}
