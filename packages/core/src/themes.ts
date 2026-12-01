import {
  MAX_THEME_LIBRARY_CHARS,
  Settings,
  type SettingsStore,
  type Theme,
  type VestraSettings,
} from "./api/settings.js";
import {
  isThemePackageFile,
  parseThemePackage,
  type ThemePackageTheme,
} from "./themePackage.js";
import { Styles, type StylesManager } from "./api/styles.js";
import { Native, type NativeBridge } from "./api/native.js";
import glassCss from "../../../themes/liquid-glass.theme.css";
import afterglowCss from "../../../themes/afterglow.theme.css";
import { isSupersededAfterglow, isSupersededGlass } from "./themeHistory.js";
import { customizedThemeCss, glassInputs } from "./themeCustomization.js";
import { createGlassRenderer, type GlassRenderer } from "./glassWallpaper.js";
import { AUTOCOMPLETE_STATES_CSS } from "./themeInteractions.js";

const LEGACY_MIDNIGHT_THEME = `/**
 * @name Vestra Midnight
 * @author Vestra
 * @description Deep blue surfaces with a soft ice accent.
 */
:root, .theme-dark {
  --background-primary: #0b101b;
  --background-secondary: #090d16;
  --background-secondary-alt: #070b13;
  --background-tertiary: #06080d;
  --background-floating: #111a29;
  --channeltextarea-background: #141e30;
  --brand-500: #618df2;
  --brand-560: #527cdb;
  --brand-600: #436ac2;
  --text-link: #9ac6ff;
}
`;

const LEGACY_THEME_LIBRARY = [
  {
    name: "Vestra Midnight",
    description: "Deep navy · soft ice",
    colors: ["#06080d", "#0b101b", "#618df2"],
    css: LEGACY_MIDNIGHT_THEME,
  },
  {
    name: "Vestra Graphite",
    description: "Neutral charcoal · silver",
    colors: ["#101112", "#1b1d20", "#a3adb9"],
    css: `/** @name Vestra Graphite\n * @author Vestra\n */\n:root,.theme-dark{--background-primary:#1b1d20;--background-secondary:#151719;--background-secondary-alt:#121416;--background-tertiary:#101112;--background-floating:#23262a;--channeltextarea-background:#26292e;--brand-500:#858f9e;--brand-560:#727e90;--brand-600:#626f83;--text-link:#c1cfdf}`,
  },
  {
    name: "Vestra Rose",
    description: "Warm dusk · rose quartz",
    colors: ["#160d14", "#241622", "#c985a9"],
    css: `/** @name Vestra Rose\n * @author Vestra\n */\n:root,.theme-dark{--background-primary:#241622;--background-secondary:#1c111b;--background-secondary-alt:#180e16;--background-tertiary:#160d14;--background-floating:#30202e;--channeltextarea-background:#332131;--brand-500:#c985a9;--brand-560:#b47296;--brand-600:#a46388;--text-link:#efb3d0}`,
  },
  {
    name: "Vestra Aurora",
    description: "Forest shadows · mint",
    colors: ["#081311", "#101f1c", "#62bda4"],
    css: `/** @name Vestra Aurora\n * @author Vestra\n */\n:root,.theme-dark{--background-primary:#101f1c;--background-secondary:#0b1916;--background-secondary-alt:#091613;--background-tertiary:#081311;--background-floating:#1b3029;--channeltextarea-background:#1b3029;--brand-500:#62bda4;--brand-560:#4ba88e;--brand-600:#39917a;--text-link:#a4e5cc}`,
  },
] as const;

interface Palette {
  base: string;
  chat: string;
  side: string;
  panel: string;
  raised: string;
  input: string;
  accent: string;
  hover: string;
  pressed: string;
  link: string;
}
const palettes: Palette[] = [
  {
    base: "#06080d",
    chat: "#0b101b",
    side: "#090d16",
    panel: "#070b13",
    raised: "#111a29",
    input: "#141e30",
    accent: "#618df2",
    hover: "#527cdb",
    pressed: "#436ac2",
    link: "#9ac6ff",
  },
  {
    base: "#101112",
    chat: "#1b1d20",
    side: "#151719",
    panel: "#121416",
    raised: "#23262a",
    input: "#26292e",
    accent: "#858f9e",
    hover: "#727e90",
    pressed: "#626f83",
    link: "#c1cfdf",
  },
  {
    base: "#160d14",
    chat: "#241622",
    side: "#1c111b",
    panel: "#180e16",
    raised: "#30202e",
    input: "#332131",
    accent: "#c985a9",
    hover: "#b47296",
    pressed: "#a46388",
    link: "#efb3d0",
  },
  {
    base: "#081311",
    chat: "#101f1c",
    side: "#0b1916",
    panel: "#091613",
    raised: "#1b3029",
    input: "#1b3029",
    accent: "#62bda4",
    hover: "#4ba88e",
    pressed: "#39917a",
    link: "#a4e5cc",
  },
];

/**
 * Modern tokens are set on nested theme scopes as well as :root; no hashed classes.
 * See docs/DISCORD_COMPATIBILITY.md.
 */
function presetCss(name: string, p: Palette, revision = 4): string {
  const tokens: Record<string, string> = {
    "app-frame-background": p.base,
    "app-frame-border": "#ffffff12",
    "background-primary": p.chat,
    "background-secondary": p.side,
    "background-secondary-alt": p.panel,
    "background-tertiary": p.base,
    "background-floating": p.raised,
    "background-base-lowest": p.base,
    "background-base-lower": p.side,
    "background-base-low": p.chat,
    "background-surface-high": p.raised,
    "background-surface-higher": p.input,
    "background-surface-highest": p.input,
    "background-accent": p.input,
    "background-code": p.panel,
    "background-mod-normal": p.raised,
    "background-mod-subtle": "#ffffff08",
    "background-mod-muted": "#ffffff0b",
    "background-mod-strong": "#ffffff14",
    "background-modifier-hover": "#ffffff09",
    "background-modifier-active": "#ffffff12",
    "background-modifier-selected": "#ffffff16",
    "background-modifier-accent": "#ffffff12",
    "background-brand": p.accent,
    "bg-base-primary": p.chat,
    "bg-base-secondary": p.side,
    "bg-base-tertiary": p.base,
    "bg-surface-overlay": p.raised,
    "bg-surface-raised": p.raised,
    "bg-surface-overlay-tmp": p.raised,
    "chat-background": p.chat,
    "chat-background-default": p.chat,
    "chat-background-selected": p.side,
    "home-background": p.chat,
    "channeltextarea-background": p.input,
    "input-background": p.input,
    "input-background-default": p.input,
    "input-text-default": "#eeeaf4",
    "input-placeholder-text-default": "#a49aaa",
    "modal-background": p.raised,
    "modal-footer-background": p.side,
    "card-primary-bg": p.raised,
    "card-background-default": p.raised,
    "activity-card-background": p.side,
    "custom-channel-members-bg": p.side,
    "brand-500": p.accent,
    "brand-560": p.hover,
    "brand-600": p.pressed,
    "brand-experiment": p.accent,
    "text-normal": "#e3dfea",
    "text-primary": "#e3dfea",
    "text-default": "#e3dfea",
    "text-secondary": "#b5acbf",
    "text-muted": "#a49aaa",
    "header-primary": "#f5f1fa",
    "header-secondary": "#b5acbf",
    "text-link": p.link,
    "text-link-low-saturation": p.link,
    "channels-default": "#b5acbf",
    "interactive-normal": "#b5acbf",
    "interactive-hover": "#f5f1fa",
    "interactive-active": "#ffffff",
    "interactive-muted": "#7c7387",
    "interactive-text-default": "#b5acbf",
    "interactive-text-hover": "#f5f1fa",
    "interactive-text-active": "#ffffff",
    "interactive-icon-default": "#b5acbf",
    "interactive-icon-hover": "#f5f1fa",
    "interactive-icon-active": "#ffffff",
    "interactive-background-hover": "#ffffff09",
    "interactive-background-selected": "#ffffff16",
    "interactive-background-active": "#ffffff12",
    "icon-default": "#b5acbf",
    "icon-muted": "#8d8399",
    "icon-strong": "#f5f1fa",
    "icon-subtle": "#b5acbf",
    "border-subtle": "#ffffff0d",
    "border-normal": "#ffffff18",
    "border-strong": "#ffffff26",
    "border-faint": "#ffffff08",
    "mention-background": `${p.accent}24`,
    "mention-foreground": p.link,
    "background-mentioned": `${p.accent}18`,
    "background-mentioned-hover": `${p.accent}26`,
    "message-mentioned-background-default": `${p.accent}18`,
    "message-mentioned-background-hover": `${p.accent}26`,
    "message-background-hover": "#ffffff05",
    "scrollbar-auto-track": p.side,
    "scrollbar-auto-thumb": p.input,
    "scrollbar-thin-thumb": p.input,
    "scrollbar-thin-track": "transparent",
    "control-primary-background-default": p.accent,
    "control-primary-background-hover": p.hover,
    "control-primary-background-active": p.pressed,
    "control-primary-text-default": "#ffffff",
    "control-primary-text-hover": "#ffffff",
    "control-primary-text-active": "#ffffff",
    "control-primary-icon-default": "#ffffff",
    "control-primary-icon-hover": "#ffffff",
    "control-primary-icon-active": "#ffffff",
    "control-secondary-background-default": p.input,
    "control-secondary-background-hover": p.raised,
    "control-secondary-background-active": p.side,
  };
  if (revision >= 3) {
    // Discord's custom backgrounds precede the solid-color fallback on surfaces.
    // A guaranteed-invalid value lets those surfaces use our semantic palette.
    for (const layer of [
      "app-frame",
      "chat",
      "chat-preview",
      "low",
      "lower",
      "lowest",
      "high",
      "higher",
      "highest",
    ]) {
      tokens[`background-gradient-${layer}`] = "initial";
    }
    tokens["vestra-theme-base"] = p.base;
    tokens["vestra-theme-chat"] = p.chat;
    tokens["vestra-theme-side"] = p.side;
    tokens["vestra-theme-input"] = p.input;
  }
  const scopes =
    revision >= 3
      ? ".theme-dark,.theme-darker,.theme-midnight,.theme-light,.custom-theme-background"
      : ".theme-dark,.theme-darker,.theme-midnight,.theme-light";
  const mount = ':is(#app-mount,[class*="appMount_"])';
  const surface = (selectors: string, color: string): string =>
    `${mount} :is(${selectors}):not(.custom-user-profile-theme):not(.custom-user-profile-theme *){background:var(--vestra-theme-${color})!important;}`;
  const surfaces =
    revision >= 3
      ? `\n${mount}{background:var(--vestra-theme-base)!important;}\n${surface('[class*="bg_"],[class*="guilds_"]', "base")}\n${surface('[class*="chat_"],[class*="chatContent_"]', "chat")}\n${surface('[class*="sidebarList_"],[class*="privateChannels_"],[class*="members_"],[class*="membersWrap_"]', "side")}\n${surface('[class*="channelTextArea_"],[class*="scrollableContainer_"]', "input")}`
      : "";
  const refinements = revision >= 4 ? `
${mount} :is([class*="container_"]:has(>[class*="tabBody_"]),[class*="applicationStore_"],[class*="shop_"],[class*="questHomePage_"],[class*="storePage_"]):not(.custom-user-profile-theme):not(.custom-user-profile-theme *){background:${p.chat}!important;}
${mount} :is(.user-profile-popout,.user-profile-modal,.user-profile-sidebar,[class*="menu_"][role="menu"],[class*="expressionPicker_"]):not(.custom-user-profile-theme):not(.custom-user-profile-theme *){background:${p.raised}!important;border-color:${p.accent}30!important;}
${mount} :is([class*="standardSidebarView_"],[class*="settingsModal_"],[class*="settingsLayer_"]):not(.custom-user-profile-theme):not(.custom-user-profile-theme *){background:${p.chat}!important;}
${mount} [class*="channelTextArea_"]:not(.custom-user-profile-theme *){border:1px solid ${p.accent}30!important;border-radius:12px!important;box-shadow:0 6px 24px #0002;}
${mount} [class*="channelTextArea_"]:focus-within{border-color:${p.accent}80!important;box-shadow:0 0 0 3px ${p.accent}0c;}
${mount} :is([class*="modeSelected_"] [class*="link_"],[class*="interactiveSelected_"]):not(.custom-user-profile-theme *){border-radius:10px!important;background:linear-gradient(100deg,${p.accent}26,${p.accent}0b)!important;box-shadow:inset 2px 0 ${p.accent};}
${mount} [class*="subtitleContainer_"]>section{background:linear-gradient(110deg,${p.accent}12,transparent)!important;border-bottom:1px solid ${p.accent}16;}
:root,body,:is(${scopes}):not(.custom-user-profile-theme){--control-primary-text-default:#111018!important;--control-primary-text-hover:#111018!important;--control-primary-text-active:#111018!important;--control-primary-icon-default:#111018!important;--control-primary-icon-hover:#111018!important;--control-primary-icon-active:#111018!important;}
` : "";
  return `/** @name ${name}\n * @author Vestra\n * @vestra-preset ${revision}\n */\n:root,body,:is(${scopes}):not(.custom-user-profile-theme){\n  color-scheme:dark;\n${Object.entries(
    tokens,
  )
    .map(([key, value]) => `  --${key}:${value}!important;`)
    .join("\n")}\n}${surfaces}${refinements}`;
}

export const THEME_LIBRARY = [
  ...LEGACY_THEME_LIBRARY.map((preset, index) => ({
    ...preset,
    css: presetCss(preset.name, palettes[index]!),
  })),
  {
    name: "Vestra Afterglow",
    description: "Smoked copper · warm horizons",
    colors: ["#100b0b", "#1d1414", "#e6ad83"],
    css: afterglowCss,
  },
  {
    name: "Vestra Liquid Glass",
    description: "Pearl light · frosted floating panels",
    colors: ["#262132", "#5c4a67", "#ddd2ff"],
    css: glassCss,
  },
];
export const MIDNIGHT_THEME = THEME_LIBRARY[0]!.css;

/** Exact shipped CSS only: a custom theme sharing our name is never replaced. */
export function upgradeBuiltinThemes(store: SettingsStore): void {
  let changed = false;
  const next = store.getThemes().map((theme) => {
    if (
      theme.name === "Vestra Liquid Glass" &&
      theme.author === "Vestra" &&
      isSupersededGlass(theme.css)
    ) {
      changed = true;
      return { ...theme, css: glassCss };
    }
    if (theme.name === "Vestra Afterglow" && theme.author === "Vestra" && isSupersededAfterglow(theme.css)) {
      changed = true;
      return { ...theme, css: afterglowCss };
    }
    const index = LEGACY_THEME_LIBRARY.findIndex(
      (preset, index) =>
        (preset.css === theme.css ||
          presetCss(preset.name, palettes[index]!, 2) === theme.css ||
          presetCss(preset.name, palettes[index]!, 3) === theme.css) &&
        preset.name === theme.name &&
        theme.author === "Vestra",
    );
    if (index < 0) return theme;
    changed = true;
    return { ...theme, css: THEME_LIBRARY[index]!.css };
  });
  if (changed) store.setThemes(next);
}

export function applyThemePreset(
  store: SettingsStore,
  preset: (typeof THEME_LIBRARY)[number],
): void {
  upgradeBuiltinThemes(store);
  const existing = store.getThemes().find((theme) => theme.css === preset.css);
  const selected = existing ?? importTheme(store, preset.css, "preset.css");
  store.setThemes(
    store
      .getThemes()
      .map((theme) => ({ ...theme, enabled: theme.id === selected.id })),
  );
}

export function importTheme(
  store: SettingsStore,
  css: string,
  filename: string,
): Theme {
  const theme = parseTheme(css, filename);
  store.setThemes([...store.getThemes(), theme]);
  return theme;
}

function newThemeId(): string {
  return `theme-${globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2)}`;
}

function parseTheme(css: string, filename: string): Theme {
  if (!css.trim()) throw new TypeError("The theme file is empty.");
  if (css.length > 512_000)
    throw new TypeError("Themes must be smaller than 512 KB.");
  const field = (name: string): string | undefined =>
    css.match(new RegExp(`@${name}\\s+([^\\r\\n*]+)`))?.[1]?.trim();
  const theme: Theme = {
    id: newThemeId(),
    name: (
      field("name") ||
      filename.replace(/\.theme\.css$|\.css$/i, "") ||
      "Untitled theme"
    ).slice(0, 120),
    author: (field("author") || "Unknown").slice(0, 120),
    css,
    enabled: false,
  };
  return theme;
}

const MAX_THEMES = 32;

export async function refreshLocalThemes(
  store: SettingsStore = Settings,
  native: Pick<NativeBridge, "readThemeFiles"> = Native,
): Promise<void> {
  const files = await native.readThemeFiles();
  const names = new Set(files.map((file) => file.filename));
  const current = store.getThemes();
  const next = current.map((theme) => ({
    ...theme,
    ...(theme.sourceFile
      ? { sourceMissing: !names.has(theme.sourceFile) }
      : {}),
  }));
  // The cap only refuses new files; themes already in the library keep refreshing.
  let refused = false;
  const unreadable: string[] = [];
  const tooLarge: string[] = [];
  let librarySize = JSON.stringify(next).length;
  for (const file of files) {
    const existing = next.find((theme) => theme.sourceFile === file.filename);
    if (isThemePackageFile(file.filename)) {
      let content: ThemePackageTheme;
      try {
        content = parseThemePackage(file.source);
      } catch {
        if (existing) existing.sourceMissing = true;
        unreadable.push(file.filename);
        continue;
      }
      if (existing) {
        // Appearance comes from the package only when it is added, so changes made in Vestra stay.
        existing.sourceMissing = false;
        Object.assign(existing, {
          css: content.css,
          name: content.name,
          author: content.author,
        });
      } else if (next.length >= MAX_THEMES) {
        refused = true;
      } else {
        const theme: Theme = {
          id: newThemeId(),
          name: content.name,
          author: content.author,
          css: content.css,
          enabled: false,
          sourceFile: file.filename,
          sourceMissing: false,
          ...(content.customization ? { customization: content.customization } : {}),
        };
        const size = JSON.stringify(theme).length + 1;
        if (librarySize + size > MAX_THEME_LIBRARY_CHARS) {
          tooLarge.push(file.filename);
          continue;
        }
        librarySize += size;
        next.push(theme);
      }
      continue;
    }
    if (!file.source.trim()) {
      if (existing) existing.sourceMissing = true;
      continue;
    }
    if (existing) {
      existing.sourceMissing = false;
      if (existing.css !== file.source) {
        const parsed = parseTheme(file.source, file.filename);
        Object.assign(existing, {
          css: parsed.css,
          name: parsed.name,
          author: parsed.author,
          sourceMissing: false,
        });
      }
    } else if (next.length >= MAX_THEMES) {
      refused = true;
    } else {
      next.push({
        ...parseTheme(file.source, file.filename),
        sourceFile: file.filename,
        sourceMissing: false,
      });
    }
  }
  if (JSON.stringify(next) !== JSON.stringify(current)) store.setThemes(next);
  upgradeBuiltinThemes(store);
  const problems: string[] = [];
  if (refused)
    problems.push(
      "Your library is full (32 themes). Remove a theme before importing more files.",
    );
  if (unreadable.length)
    problems.push(
      `${unreadable.join(", ")} ${unreadable.length === 1 ? "isn't a" : "aren't"} valid Vestra theme package${unreadable.length === 1 ? "" : "s"}.`,
    );
  if (tooLarge.length)
    problems.push(
      `${tooLarge.join(", ")} would make your theme library too large. Remove an image or a theme first.`,
    );
  if (problems.length) throw new Error(problems.join(" "));
}

/** Errors crossing the IPC bridge keep only their message, not `code`. */
function isMissingFileError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    code === "ENOENT" ||
    /\bENOENT\b/.test(error instanceof Error ? error.message : String(error))
  );
}

/** Remove a theme and its local file; a file that is already gone counts as removed. */
export async function removeTheme(
  store: SettingsStore,
  theme: Pick<Theme, "id" | "sourceFile">,
  native: Pick<NativeBridge, "removeThemeFile"> = Native,
): Promise<void> {
  if (theme.sourceFile) {
    try {
      await native.removeThemeFile(theme.sourceFile);
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
    }
  }
  store.setThemes(store.getThemes().filter((entry) => entry.id !== theme.id));
}

/**
 * Key over everything theme styles depend on; equal keys mean equal inputs.
 * Large strings become content tokens, so comparing keys stays cheap.
 */
export function createThemeSyncKey(): (
  state: Pick<VestraSettings, "themes" | "customCss">,
) => string {
  let keyTokens = new Map<string, number>();
  let nextKeyToken = 0;
  return (state) => {
    const seen = new Map<string, number>();
    const token = (text: string): string => {
      let value = seen.get(text) ?? keyTokens.get(text);
      if (value === undefined) value = ++nextKeyToken;
      seen.set(text, value);
      return `${text.length}#${value}`;
    };
    const key = JSON.stringify({
      themes: state.themes
        .filter((theme) => theme.enabled)
        .map((theme) => [
          theme.id,
          token(theme.css),
          theme.customization
            ? {
                ...theme.customization,
                backgroundImage: token(theme.customization.backgroundImage),
              }
            : null,
        ]),
      quickCss: [state.customCss.enabled, state.customCss.css.length],
    });
    keyTokens = seen;
    return key;
  };
}

function isStylesheet(node: Element): boolean {
  const tag = node.tagName.toLowerCase();
  return (
    tag === "style" ||
    (tag === "link" &&
      (node.getAttribute("rel") ?? "").toLowerCase().split(/\s+/).includes("stylesheet"))
  );
}

/** Reconcile ordered theme styles; QuickCSS always wins at equal specificity. */
export function startThemes(
  store: SettingsStore = Settings,
  styles: StylesManager = Styles,
  options: { glass?: GlassRenderer } = {},
): () => void {
  const doc = typeof document !== "undefined" ? document : undefined;
  const view = doc?.defaultView;
  /** Pre-blurred wallpaper for the active customized theme's glass panes. */
  const glass =
    options.glass ??
    (doc && view ? createGlassRenderer({ document: doc, window: view }) : undefined);
  upgradeBuiltinThemes(store);
  const owned = new Set<string>();
  let activeIds: string[] = [];
  let lastKey: string | undefined;
  const themeSyncKey = createThemeSyncKey();
  const styleNode = (id: string): Element | null =>
    doc?.querySelector(`style[data-vestra-style="${id}"]`) ?? null;
  /** Keep theme styles, then QuickCSS, last in <head>; move them only when the order breaks. */
  const ensureOrder = (): void => {
    const head = doc?.head;
    if (!head) return;
    const ordered = activeIds
      .map((id) => styleNode(`theme-${id}`))
      .filter((node): node is Element => node !== null);
    const quick = styleNode("quickcss");
    if (quick) ordered.push(quick);
    if (!ordered.length) return;
    const wanted = new Set<Element>(ordered);
    let position = 0;
    let inOrder = true;
    for (const child of head.children) {
      if (wanted.has(child)) {
        if (child !== ordered[position]) {
          inOrder = false;
          break;
        }
        position++;
      } else if (position > 0 && isStylesheet(child)) {
        inOrder = false;
        break;
      }
    }
    if (inOrder && position === ordered.length) return;
    const batch = doc!.createDocumentFragment();
    for (const node of ordered) batch.appendChild(node);
    head.appendChild(batch);
  };
  const apply = (themes: readonly Theme[]): void => {
    const active = themes.filter((theme) => theme.enabled);
    activeIds = active.map((theme) => theme.id);
    const desired = new Set(active.map((theme) => `theme-${theme.id}`));
    if (active.length) desired.add("theme-profile-surfaces");
    if (active.length) desired.add("theme-autocomplete-states");
    for (const id of owned)
      if (!desired.has(id)) {
        styles.remove(id);
        owned.delete(id);
      }
    for (const theme of active) {
      const id = `theme-${theme.id}`;
      // Reattach if Discord rebuilt <head> or removed our style node.
      styles.inject(id, customizedThemeCss(theme));
      owned.add(id);
    }
    if (active.length) {
      styles.inject("theme-autocomplete-states", AUTOCOMPLETE_STATES_CSS);
      owned.add("theme-autocomplete-states");
      styles.inject(
        "theme-profile-surfaces",
        `:root{--vestra-profile-activity-bg:var(--background-surface-high,var(--background-floating));--vestra-profile-activity-border:var(--border-subtle,#ffffff14)}:is(.custom-user-profile-theme,[class*="userPopout_"],[class*="userProfile_"]) :is([class*="biteSize_"],[class*="activityBiteSizePopout_"],[class*="activityCard_"],[class*="activity_"]){--background-surface-high:var(--vestra-profile-activity-bg)!important;--background-base-low:var(--vestra-profile-activity-bg)!important;background-color:var(--vestra-profile-activity-bg)!important;border-color:var(--vestra-profile-activity-border)!important;}`,
      );
      owned.add("theme-profile-surfaces");
    }
    // The renderer ignores repeated identical inputs (forced re-syncs).
    const wallpaper = active.map(glassInputs).find((inputs) => inputs) ?? null;
    if (wallpaper) glass?.update(wallpaper);
    else glass?.stop();
    ensureOrder();
  };
  /** Settings path: rebuild styles only when the theme inputs changed. */
  const sync = (
    state: Pick<VestraSettings, "themes" | "customCss"> = {
      themes: store.getThemes(),
      customCss: store.getCustomCss(),
    },
    force = false,
  ): void => {
    const key = themeSyncKey(state);
    if (!force && key === lastKey) return;
    lastKey = key;
    apply(state.themes);
  };
  sync();
  const unsubscribe = store.subscribe((snapshot) => sync(snapshot));
  let active = true;
  let scheduled = false;
  let headObserver: MutationObserver | undefined;
  let rootObserver: MutationObserver | undefined;
  const Observer =
    doc?.defaultView?.MutationObserver ?? globalThis.MutationObserver;
  if (doc && typeof Observer !== "undefined") {
    /** DOM path: re-attach removed nodes, otherwise only check the order. */
    const check = (): void => {
      if ([...owned].some((id) => !styleNode(id)?.isConnected))
        sync(undefined, true);
      else ensureOrder();
    };
    const schedule = (): void => {
      if (scheduled || !active) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (active) check();
      });
    };
    const observeHead = (): void => {
      headObserver?.disconnect();
      if (doc.head) {
        headObserver = new Observer(schedule);
        headObserver.observe(doc.head, { childList: true });
      }
      schedule();
    };
    observeHead();
    rootObserver = new Observer(observeHead);
    rootObserver.observe(doc.documentElement, { childList: true });
  }
  return () => {
    active = false;
    headObserver?.disconnect();
    rootObserver?.disconnect();
    unsubscribe();
    for (const id of owned) styles.remove(id);
    owned.clear();
    glass?.stop();
  };
}
