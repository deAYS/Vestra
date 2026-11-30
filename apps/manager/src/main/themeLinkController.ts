import type { ThemeLinkState } from "../shared/themeLinks.js";
import { isThemeLinkAction } from "../shared/themeLinks.js";
import {
  fetchThemeSource,
  findInstalledCopy,
  findThemeLinkArg,
  installThemeFile,
  parseThemeLink,
  prepareTheme,
  themeOffer,
  ThemeLinkError,
  THEME_SOURCE_HOSTS,
  type PreparedTheme,
} from "./themeLinks.js";

export interface ThemeLinkControllerOptions {
  themesDir: string;
  publish(state: ThemeLinkState | null): void;
  fetch?: typeof fetch;
  hosts?: readonly string[];
  timeoutMs?: number;
}

/** Only messages written for users cross to the renderer; file system errors can embed paths. */
function messageOf(error: unknown): string {
  return error instanceof ThemeLinkError
    ? error.message
    : "Couldn't save the theme to your Vestra theme folder.";
}

/** One link at a time: a newer link replaces whatever is pending. */
export class ThemeLinkController {
  private state: ThemeLinkState | null = null;
  private prepared: PreparedTheme | null = null;
  private abort: AbortController | null = null;
  private sequence = 0;

  constructor(private readonly options: ThemeLinkControllerOptions) {}

  current(): ThemeLinkState | null {
    return this.state;
  }

  handleArgv(argv: readonly string[]): Promise<void> | null {
    const link = findThemeLinkArg(argv);
    return link === null ? null : this.open(link);
  }

  async open(raw: string): Promise<void> {
    this.abort?.abort();
    this.prepared = null;
    const id = `theme-link-${++this.sequence}`;
    const hosts = this.options.hosts ?? THEME_SOURCE_HOSTS;
    let link;
    try {
      link = parseThemeLink(raw, hosts);
    } catch (error) {
      this.set({ phase: "error", id, message: messageOf(error) });
      return;
    }
    const abort = new AbortController();
    this.abort = abort;
    this.set({ phase: "loading", id, host: link.source.hostname });
    try {
      const download = await fetchThemeSource(link, {
        signal: abort.signal,
        hosts,
        ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
        ...(this.options.timeoutMs ? { timeoutMs: this.options.timeoutMs } : {}),
      });
      const prepared = prepareTheme(download.bytes, link, download.url);
      const existing = await findInstalledCopy(
        this.options.themesDir,
        prepared.content,
      );
      if (this.state?.id !== id) return;
      this.prepared = prepared;
      this.set({ phase: "confirm", id, offer: themeOffer(prepared, existing) });
    } catch (error) {
      if (this.state?.id === id)
        this.set({ phase: "error", id, message: messageOf(error) });
    } finally {
      if (this.abort === abort) this.abort = null;
    }
  }

  async respond(id: unknown, action: unknown): Promise<ThemeLinkState | null> {
    if (typeof id !== "string" || !isThemeLinkAction(action))
      throw new TypeError("Invalid theme link response.");
    const state = this.state;
    if (state === null || state.id !== id) return state;
    if (action === "dismiss") {
      if (state.phase === "installing") return state;
      this.abort?.abort();
      this.prepared = null;
      this.set(null);
      return null;
    }
    const prepared = this.prepared;
    if (state.phase !== "confirm" || prepared === null || state.offer.existingFile)
      return state;
    this.set({ phase: "installing", id, offer: state.offer });
    try {
      const result = await installThemeFile(this.options.themesDir, prepared);
      if (this.state?.id === id) {
        this.prepared = null;
        this.set({ phase: "installed", id, offer: state.offer, fileName: result.fileName });
      }
    } catch (error) {
      if (this.state?.id === id)
        this.set({ phase: "error", id, message: messageOf(error) });
    }
    return this.state;
  }

  private set(state: ThemeLinkState | null): void {
    this.state = state;
    this.options.publish(state);
  }
}
