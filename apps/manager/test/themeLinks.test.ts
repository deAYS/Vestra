import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  findThemeLinkArg,
  fetchThemeSource,
  installThemeFile,
  isValidThemeFileName,
  MAX_CSS_BYTES,
  parseThemeLink,
  prepareTheme,
  safeThemeFileName,
  ThemeLinkError,
  validateSourceUrl,
} from "../src/main/themeLinks.js";
import { ThemeLinkController } from "../src/main/themeLinkController.js";
import type { ThemeLinkState } from "../src/shared/themeLinks.js";
import { exportThemePackage } from "../../../packages/core/src/themeTransfer.js";
import { SettingsStore } from "../../../packages/core/src/api/settings.js";
import { refreshLocalThemes } from "../../../packages/core/src/themes.js";

const PAGES = "https://deays.github.io/Vestra/themes/midnight.theme.css";
const link = (url: string, extra = ""): string =>
  `vestra://theme/install?url=${encodeURIComponent(url)}${extra}`;
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const temps: string[] = [];
function tempThemes(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vestra-theme-links-"));
  temps.push(dir);
  return path.join(dir, "themes");
}
afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function respond(body: BodyInit | null, init: ResponseInit = {}): Response {
  return new Response(body, { status: 200, ...init });
}
function fakeFetch(
  routes: Record<string, () => Response>,
  seen: string[] = [],
): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    seen.push(url);
    const route = routes[url];
    if (!route) return respond("missing", { status: 404 });
    return route();
  }) as typeof fetch;
}

describe("link parsing", () => {
  test("accepts the v1 install link with an allowlisted https source", () => {
    const parsed = parseThemeLink(link(PAGES, "&v=1"));
    assert.equal(parsed.source.href, PAGES);
    assert.equal(parsed.format, "css");
    assert.equal(parsed.version, 1);
    assert.equal(
      parseThemeLink(`VESTRA://theme/install/?url=${encodeURIComponent(PAGES)}`).format,
      "css",
    );
    const sha = "A".repeat(64);
    assert.equal(parseThemeLink(link(PAGES, `&sha256=${sha}`)).sha256, sha.toLowerCase());
    assert.equal(
      parseThemeLink(
        link("https://raw.githubusercontent.com/someone/themes/main/glow.vestra-theme.json"),
      ).format,
      "package",
    );
  });

  test("finds the link among Windows launch arguments", () => {
    assert.equal(findThemeLinkArg(["Vestra.exe", "--", link(PAGES)]), link(PAGES));
    assert.equal(findThemeLinkArg(["vestra://theme/install"]), null, "argv[0] is the executable");
    assert.equal(findThemeLinkArg(["Vestra.exe", "--maintain"]), null);
  });

  const rejected: Array<[string, unknown, RegExp]> = [
    ["http source", link("http://deays.github.io/Vestra/a.css"), /https/],
    ["file source", link("file:///C:/Windows/win.ini.css"), /https/],
    ["javascript source", link("javascript:alert(1)//.css"), /https/],
    ["data source", link("data:text/css,body{}"), /https/],
    ["ftp source", link("ftp://deays.github.io/a.css"), /https/],
    ["other host", link("https://evil.example/theme.css"), /evil\.example/],
    ["lookalike host", link("https://deays.github.io.evil.example/a.css"), /not from/],
    ["credentials", link("https://evil.example@raw.githubusercontent.com/a/b/c.css"), /not allowed/],
    ["custom port", link("https://raw.githubusercontent.com:8443/a/b/c.css"), /not allowed/],
    ["script file", link("https://raw.githubusercontent.com/a/b/theme.js"), /Only \.css/],
    ["disguised exe", link("https://raw.githubusercontent.com/a/b/theme.css.exe"), /Only \.css/],
    ["no source", "vestra://theme/install", /no theme address/],
    ["repeated source", link(PAGES, `&url=${encodeURIComponent(PAGES)}`), /repeats/],
    ["unknown action", `vestra://plugin/install?url=${encodeURIComponent(PAGES)}`, /can't do/],
    ["future version", link(PAGES, "&v=2"), /newer Vestra Manager/],
    ["bad version", link(PAGES, "&v=one"), /not valid/],
    ["bad checksum", link(PAGES, "&sha256=xyz"), /checksum/],
    ["other scheme", `https://deays.github.io/?url=${encodeURIComponent(PAGES)}`, /not valid/],
    ["oversize link", link(PAGES, `&pad=${"a".repeat(5000)}`), /not valid/],
    ["not a string", 42, /not valid/],
  ];
  for (const [name, raw, message] of rejected)
    test(`rejects ${name}`, () => {
      assert.throws(() => parseThemeLink(raw), (error: unknown) => {
        assert.ok(error instanceof ThemeLinkError);
        assert.match(error.message, message);
        return true;
      });
    });

  test("every website gallery entry builds a link this Manager accepts", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(import.meta.dirname, "..", "..", "..", "site", "themes.json"), "utf8"),
    ) as { site: string; themes: Array<{ file: string }> };
    assert.ok(manifest.themes.length > 0);
    for (const entry of manifest.themes) {
      const source = new URL(entry.file, manifest.site).href;
      const parsed = parseThemeLink(
        `vestra://theme/install?v=1&url=${encodeURIComponent(source)}&sha256=${"0".repeat(64)}`,
      );
      assert.equal(parsed.source.href, source);
    }
  });

  test("the allowlist can be narrowed or widened by the caller", () => {
    assert.throws(() => validateSourceUrl(PAGES, ["raw.githubusercontent.com"]));
    assert.equal(validateSourceUrl("https://example.org/x.css", ["example.org"]).format, "css");
  });
});

describe("download", () => {
  test("returns the body of an allowlisted 200 response", async () => {
    const result = await fetchThemeSource(parseThemeLink(link(PAGES)), {
      fetch: fakeFetch({ [PAGES]: () => respond("body{}") }),
    });
    assert.equal(new TextDecoder().decode(result.bytes), "body{}");
  });

  test("refuses an oversize declared length and an oversize stream", async () => {
    const parsed = parseThemeLink(link(PAGES));
    await assert.rejects(
      fetchThemeSource(parsed, {
        fetch: fakeFetch({
          [PAGES]: () => respond("x", { headers: { "content-length": String(MAX_CSS_BYTES + 1) } }),
        }),
      }),
      /larger than 512 KB/,
    );
    const chunk = new Uint8Array(64_000).fill(97);
    let sent = 0;
    const stream = (): ReadableStream<Uint8Array> =>
      new ReadableStream({
        pull(controller) {
          sent += chunk.byteLength;
          controller.enqueue(chunk);
        },
      });
    await assert.rejects(
      fetchThemeSource(parsed, { fetch: fakeFetch({ [PAGES]: () => respond(stream()) }) }),
      /larger than 512 KB/,
    );
    assert.ok(sent < MAX_CSS_BYTES + 3 * chunk.byteLength, "stops reading after the cap");
  });

  test("reports HTTP errors and network failures without details", async () => {
    const parsed = parseThemeLink(link(PAGES));
    await assert.rejects(fetchThemeSource(parsed, { fetch: fakeFetch({}) }), /HTTP 404/);
    await assert.rejects(
      fetchThemeSource(parsed, {
        fetch: (async () => {
          throw new Error("getaddrinfo ENOTFOUND C:\\secret");
        }) as typeof fetch,
      }),
      (error: unknown) => error instanceof ThemeLinkError && !/secret/.test(error.message),
    );
  });

  test("times out", async () => {
    const hang = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
      )) as typeof fetch;
    await assert.rejects(
      fetchThemeSource(parseThemeLink(link(PAGES)), { fetch: hang, timeoutMs: 20 }),
      /timed out/,
    );
  });

  test("validates every redirect hop", async () => {
    const raw = "https://raw.githubusercontent.com/deAYS/Vestra/main/themes/midnight.theme.css";
    const seen: string[] = [];
    const ok = await fetchThemeSource(parseThemeLink(link(PAGES)), {
      fetch: fakeFetch(
        {
          [PAGES]: () => respond(null, { status: 302, headers: { location: raw } }),
          [raw]: () => respond("a{}"),
        },
        seen,
      ),
    });
    assert.equal(ok.url.href, raw);
    assert.deepEqual(seen, [PAGES, raw]);
    for (const location of [
      "http://deays.github.io/Vestra/themes/midnight.theme.css",
      "https://evil.example/midnight.theme.css",
      "https://raw.githubusercontent.com/a/b/payload.exe",
    ]) {
      const visited: string[] = [];
      await assert.rejects(
        fetchThemeSource(parseThemeLink(link(PAGES)), {
          fetch: fakeFetch(
            { [PAGES]: () => respond(null, { status: 301, headers: { location } }) },
            visited,
          ),
        }),
        ThemeLinkError,
      );
      assert.deepEqual(visited, [PAGES], `never requested ${location}`);
    }
    await assert.rejects(
      fetchThemeSource(parseThemeLink(link(PAGES)), {
        fetch: fakeFetch({ [PAGES]: () => respond(null, { status: 302, headers: { location: PAGES } }) }),
      }),
      /too many times/,
    );
  });
});

describe("validation before writing", () => {
  const css = parseThemeLink(link(PAGES));

  test("CSS keeps its content; name comes from @name or the file name", () => {
    const named = prepareTheme(bytes("/**\n * @name Night Owl\n * @author Ana\n */\nbody{}"), css, css.source);
    assert.equal(named.name, "Night Owl");
    assert.equal(named.author, "Ana");
    assert.equal(named.fileName, "midnight.theme.css");
    const plain = prepareTheme(bytes("body{background:url(https://x.example/a.png)}"), css, css.source);
    assert.equal(plain.name, "midnight");
    assert.equal(plain.remoteResources, 1);
  });

  test("rejects web pages, binary data, empty files and checksum mismatches", () => {
    assert.throws(() => prepareTheme(bytes("<!DOCTYPE html><html>"), css, css.source), /web page/);
    assert.throws(() => prepareTheme(new Uint8Array([0xff, 0xfe, 0x00]), css, css.source), /UTF-8/);
    assert.throws(() => prepareTheme(bytes("a{}\u0000"), css, css.source), /not a text theme/);
    assert.throws(() => prepareTheme(bytes("  \n"), css, css.source), /empty/);
    const body = bytes("body{}");
    const sha256 = createHash("sha256").update(body).digest("hex");
    assert.equal(prepareTheme(body, { ...css, sha256 }, css.source).content, "body{}");
    assert.throws(
      () => prepareTheme(bytes("body{ }"), { ...css, sha256 }, css.source),
      /checksum/,
    );
  });

  const pkgUrl = "https://raw.githubusercontent.com/a/b/main/glow.vestra-theme.json";
  const pkg = parseThemeLink(link(pkgUrl));

  test("keeps what Vestra exports unchanged, appearance included", () => {
    const exported = exportThemePackage({
      id: "theme-1",
      name: "Glow */ @name Evil\n",
      author: "Ana",
      css: "body{color:red}",
      enabled: true,
      customization: { opacity: 0.8 },
    } as Parameters<typeof exportThemePackage>[0]);
    const prepared = prepareTheme(bytes(exported), pkg, pkg.source);
    assert.equal(prepared.format, "package");
    assert.equal(prepared.name, "Glow / @name Evil");
    assert.equal(prepared.content, exported, "the package is saved as downloaded");
    assert.equal(prepared.css, "body{color:red}", "the preview shows its CSS");
    assert.equal(prepared.appearance, "settings");
    assert.equal(prepared.fileName, "Glow - @name Evil.vestra-theme.json");
  });

  test("reports a package's wallpaper and counts a linked one as a remote resource", () => {
    const withImage = (backgroundImage: string): string =>
      JSON.stringify({
        format: "vestra-theme",
        version: 1,
        theme: { name: "Wall", author: "Ana", css: "a{}", customization: { backgroundImage } },
      });
    const embedded = prepareTheme(bytes(withImage("data:image/png;base64,aGVsbG8=")), pkg, pkg.source);
    assert.equal(embedded.appearance, "wallpaper");
    assert.equal(embedded.remoteResources, 0);
    const linked = prepareTheme(bytes(withImage("https://images.example/wall.png")), pkg, pkg.source);
    assert.equal(linked.appearance, "wallpaper");
    assert.equal(linked.remoteResources, 1);
    const plain = JSON.stringify({ format: "vestra-theme", version: 1, theme: { name: "P", author: "", css: "a{}" } });
    assert.equal(prepareTheme(bytes(plain), pkg, pkg.source).appearance, "none");
    assert.throws(
      () => prepareTheme(bytes(withImage("javascript:alert(1)")), pkg, pkg.source),
      /not a supported/,
      "the same appearance rules as Import theme",
    );
  });

  test("rejects malformed packages", () => {
    const valid = { format: "vestra-theme", version: 1, theme: { name: "A", author: "B", css: "a{}" } };
    assert.throws(() => prepareTheme(bytes("{nope"), pkg, pkg.source), /valid JSON/);
    for (const bad of [
      { ...valid, format: "other" },
      { ...valid, version: 2 },
      { ...valid, theme: { ...valid.theme, css: "   " } },
      { ...valid, theme: { ...valid.theme, name: "" } },
      { ...valid, theme: { ...valid.theme, css: 5 } },
      [],
    ])
      assert.throws(() => prepareTheme(bytes(JSON.stringify(bad)), pkg, pkg.source), /not a supported/);
    const long = { ...valid, theme: { ...valid.theme, css: "a".repeat(512_001) } };
    assert.throws(() => prepareTheme(bytes(JSON.stringify(long)), pkg, pkg.source), /not a supported/);
    const oversized = new Uint8Array(3_000_001).fill(0x20);
    assert.throws(() => prepareTheme(oversized, pkg, pkg.source), /larger than 3 MB/);
  });

  test("file names cannot escape the theme folder", () => {
    for (const [input, expected] of [
      ["../../evil", "evil.css"],
      ["..\\..\\Windows\\evil.css", "Windows-evil.css"],
      ["C:\\Users\\x\\a.css", "C--Users-x-a.css"],
      [".hidden", "hidden.css"],
      ["CON", "theme-CON.css"],
      ["nul.theme", "theme-nul.theme.css"],
      ["a<b>c|d?.css", "a-b-c-d-.css"],
      ["...", "theme.css"],
      ["", "theme.css"],
    ] as const)
      assert.equal(safeThemeFileName(input), expected, input);
    assert.ok(safeThemeFileName("x".repeat(500)).length <= 94);
    assert.equal(safeThemeFileName("../Glow", ".vestra-theme.json"), "Glow.vestra-theme.json");
    assert.equal(safeThemeFileName("CON", ".vestra-theme.json"), "theme-CON.vestra-theme.json");
    assert.equal(safeThemeFileName("...", ".vestra-theme.json"), "theme.vestra-theme.json");
    const encoded = parseThemeLink(
      link("https://raw.githubusercontent.com/a/b/..%2F..%2F..%2Fevil.css"),
    );
    const prepared = prepareTheme(bytes("a{}"), encoded, encoded.source);
    assert.ok(isValidThemeFileName(prepared.fileName));
    assert.ok(!prepared.fileName.includes("/") && !prepared.fileName.includes(".."));
  });
});

describe("writing into the theme folder", () => {
  test("creates the folder and writes a new file", async () => {
    const dir = tempThemes();
    const result = await installThemeFile(dir, { fileName: "glow.css", content: "a{}" });
    assert.deepEqual(result, { fileName: "glow.css", status: "installed" });
    assert.equal(fs.readFileSync(path.join(dir, "glow.css"), "utf8"), "a{}");
  });

  test("never overwrites: a different theme with the same name gets a suffix", async () => {
    const dir = tempThemes();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "glow.css"), "original{}");
    const result = await installThemeFile(dir, { fileName: "glow.css", content: "new{}" });
    assert.equal(result.fileName, "glow-1.css");
    assert.equal(fs.readFileSync(path.join(dir, "glow.css"), "utf8"), "original{}");
    assert.equal(fs.readFileSync(path.join(dir, "glow-1.css"), "utf8"), "new{}");
  });

  test("identical content is reported as already installed, not duplicated", async () => {
    const dir = tempThemes();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "mine.css"), "same{}");
    const result = await installThemeFile(dir, { fileName: "glow.css", content: "same{}" });
    assert.deepEqual(result, { fileName: "mine.css", status: "already-installed" });
    assert.deepEqual(fs.readdirSync(dir), ["mine.css"]);
  });

  const pkgText = JSON.stringify({
    format: "vestra-theme",
    version: 1,
    theme: { name: "Glow", author: "Ana", css: "a{}", customization: { blur: 4 } },
  });

  test("saves a package unchanged as .vestra-theme.json and never overwrites", async () => {
    const dir = tempThemes();
    fs.mkdirSync(dir, { recursive: true });
    const other = pkgText.replace("a{}", "b{}");
    fs.writeFileSync(path.join(dir, "Glow.vestra-theme.json"), other);
    const result = await installThemeFile(dir, { fileName: "Glow.vestra-theme.json", content: pkgText });
    assert.deepEqual(result, { fileName: "Glow-1.vestra-theme.json", status: "installed" });
    assert.equal(fs.readFileSync(path.join(dir, "Glow-1.vestra-theme.json"), "utf8"), pkgText);
    assert.equal(fs.readFileSync(path.join(dir, "Glow.vestra-theme.json"), "utf8"), other);
    assert.deepEqual(
      await installThemeFile(dir, { fileName: "Again.vestra-theme.json", content: pkgText }),
      { fileName: "Glow-1.vestra-theme.json", status: "already-installed" },
    );
  });

  test("checks a package again before writing it", async () => {
    const dir = tempThemes();
    for (const content of ["{", JSON.stringify({ format: "vestra-theme", version: 1, theme: {} })])
      await assert.rejects(
        installThemeFile(dir, { fileName: "bad.vestra-theme.json", content }),
        ThemeLinkError,
      );
    await assert.rejects(
      installThemeFile(dir, { fileName: "big.vestra-theme.json", content: " ".repeat(3_000_001) }),
      /larger than 3 MB/,
    );
    await assert.rejects(
      installThemeFile(dir, { fileName: "big.css", content: " ".repeat(MAX_CSS_BYTES + 1) }),
      /larger than 512 KB/,
    );
    assert.equal(fs.existsSync(dir), false, "nothing was written");
  });

  test("packages and CSS files share the 32-theme folder limit", async () => {
    const dir = tempThemes();
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 16; i++) fs.writeFileSync(path.join(dir, `t${i}.css`), `t${i}{}`);
    for (let i = 0; i < 16; i++)
      fs.writeFileSync(path.join(dir, `p${i}.vestra-theme.json`), pkgText.replace("a{}", `p${i}{}`));
    await assert.rejects(
      installThemeFile(dir, { fileName: "Glow.vestra-theme.json", content: pkgText }),
      /32 themes/,
    );
  });

  test("refuses unsafe names and a full folder", async () => {
    const dir = tempThemes();
    for (const fileName of ["../evil.css", "a/b.css", "x.js", "CON.css", ".css"])
      await assert.rejects(installThemeFile(dir, { fileName, content: "a{}" }), /not allowed/);
    assert.ok(!fs.existsSync(path.join(path.dirname(dir), "evil.css")));
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 32; i++) fs.writeFileSync(path.join(dir, `t${i}.css`), `t${i}{}`);
    await assert.rejects(
      installThemeFile(dir, { fileName: "new.css", content: "new{}" }),
      /32 themes/,
    );
  });
});

describe("controller", () => {
  function setup(routes: Record<string, () => Response>) {
    const states: Array<ThemeLinkState | null> = [];
    const themesDir = tempThemes();
    const controller = new ThemeLinkController({
      themesDir,
      fetch: fakeFetch(routes),
      publish: (state) => states.push(state),
    });
    return { controller, states, themesDir };
  }

  test("download, confirm and install a linked theme", async () => {
    const { controller, states, themesDir } = setup({
      [PAGES]: () => respond("/** @name Midnight */\nbody{}"),
    });
    await controller.handleArgv(["Vestra.exe", "--", link(PAGES)]);
    assert.deepEqual(states.map((s) => s?.phase), ["loading", "confirm"]);
    const state = controller.current();
    assert.ok(state?.phase === "confirm");
    assert.equal(state.offer.name, "Midnight");
    assert.equal(state.offer.sourceHost, "deays.github.io");
    assert.equal(fs.existsSync(themesDir), false, "nothing is written before confirmation");
    assert.equal((await controller.respond("theme-link-0", "install"))?.phase, "confirm", "stale id is ignored");
    const done = await controller.respond(state.id, "install");
    assert.ok(done?.phase === "installed");
    assert.equal(
      fs.readFileSync(path.join(themesDir, "midnight.theme.css"), "utf8"),
      "/** @name Midnight */\nbody{}",
    );
    await controller.respond(state.id, "dismiss");
    assert.equal(controller.current(), null);
  });

  test("a linked package lands in the folder as is and Vestra imports its appearance", async () => {
    const url = "https://raw.githubusercontent.com/a/b/main/glow.vestra-theme.json";
    const wallpaper = "data:image/png;base64,aGVsbG8=";
    const text = JSON.stringify({
      format: "vestra-theme",
      version: 1,
      theme: { name: "Glow", author: "Ana", css: "body{color:red}", customization: { blur: 9, backgroundImage: wallpaper } },
    });
    const { controller, themesDir } = setup({ [url]: () => respond(text) });
    await controller.open(link(url));
    const state = controller.current();
    assert.ok(state?.phase === "confirm");
    assert.equal(state.offer.fileName, "Glow.vestra-theme.json");
    assert.equal(state.offer.appearance, "wallpaper");
    assert.equal(state.offer.preview, "body{color:red}");
    const done = await controller.respond(state.id, "install");
    assert.ok(done?.phase === "installed");
    const saved = fs.readFileSync(path.join(themesDir, done.fileName), "utf8");
    assert.equal(saved, text);

    const settings = new SettingsStore();
    await refreshLocalThemes(settings, {
      readThemeFiles: async () => [{ filename: done.fileName, source: saved }],
    });
    const [theme] = settings.getThemes();
    assert.equal(theme?.css, "body{color:red}");
    assert.equal(theme?.enabled, false);
    assert.equal(theme?.customization?.blur, 9);
    assert.equal(theme?.customization?.backgroundImage, wallpaper);
  });

  test("a second link for the same theme is offered as already installed", async () => {
    const { controller, themesDir } = setup({ [PAGES]: () => respond("body{}") });
    fs.mkdirSync(themesDir, { recursive: true });
    fs.writeFileSync(path.join(themesDir, "kept.css"), "body{}");
    await controller.open(link(PAGES));
    const state = controller.current();
    assert.ok(state?.phase === "confirm");
    assert.equal(state.offer.existingFile, "kept.css");
    assert.equal((await controller.respond(state.id, "install"))?.phase, "confirm");
    assert.deepEqual(fs.readdirSync(themesDir), ["kept.css"]);
  });

  test("invalid links end in an error state without any request", async () => {
    let requests = 0;
    const controller = new ThemeLinkController({
      themesDir: tempThemes(),
      fetch: (async () => {
        requests++;
        return respond("a{}");
      }) as typeof fetch,
      publish: () => undefined,
    });
    await controller.open(link("http://deays.github.io/Vestra/a.css"));
    const state = controller.current();
    assert.ok(state?.phase === "error");
    assert.match(state.message, /https/);
    assert.equal(requests, 0);
    await assert.rejects(controller.respond(state.id, "run"), TypeError);
    await assert.rejects(controller.respond(5, "install"), TypeError);
  });

  test("dismissing while loading cancels the download", async () => {
    let aborted = false;
    const controller = new ThemeLinkController({
      themesDir: tempThemes(),
      fetch: ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          }),
        )) as typeof fetch,
      publish: () => undefined,
    });
    const pending = controller.open(link(PAGES));
    const loading = controller.current();
    assert.ok(loading?.phase === "loading");
    await controller.respond(loading.id, "dismiss");
    await pending;
    assert.equal(aborted, true);
    assert.equal(controller.current(), null);
  });
});
