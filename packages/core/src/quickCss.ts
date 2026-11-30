import { Logger, type ScopedLogger } from "./api/logger.js";
import { Settings, type SettingsStore } from "./api/settings.js";
import { Styles, type StylesManager } from "./api/styles.js";

/** Styles id owned by QuickCSS. Do not inject under this id from elsewhere. */
export const QUICKCSS_STYLE_ID = "quickcss";

export interface QuickCssState {
  enabled: boolean;
  css: string;
}

/** How long a text edit of live CSS waits for the next keystroke before it is applied. */
export const QUICKCSS_APPLY_DELAY_MS = 150;

export interface StartQuickCssDeps {
  settings?: SettingsStore;
  styles?: StylesManager;
  logger?: ScopedLogger;
  /** Timer seam for the apply delay (tests inject a fake clock). */
  timers?: {
    setTimeout(callback: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
  };
}

/** One-shot apply of a customCss snapshot. Never throws; errors go through Logger. */
export function applyQuickCssState(state: QuickCssState, styles?: StylesManager): void {
  const target = styles ?? Styles;
  try {
    if (state.enabled && state.css.trim() !== "") {
      target.inject(QUICKCSS_STYLE_ID, state.css);
    } else {
      target.remove(QUICKCSS_STYLE_ID);
    }
  } catch (err: unknown) {
    Logger.captureError(err, "QuickCSS.apply");
  }
}

/**
 * Sync QuickCSS with Settings from now until the returned stop function runs.
 * Applies the current snapshot immediately, then re-applies on changes; an
 * edit of CSS that is already live is applied once typing pauses.
 * Stop unsubscribes and removes the element (safe to call twice).
 */
export function startQuickCss(deps?: StartQuickCssDeps): () => void {
  const settings = deps?.settings ?? Settings;
  const styles = deps?.styles ?? Styles;
  const logger = deps?.logger ?? Logger.extend("QuickCSS");

  const timers = deps?.timers ?? {
    setTimeout: (callback: () => void, ms: number): unknown =>
      globalThis.setTimeout(callback, ms),
    clearTimeout: (handle: unknown): void => {
      globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
    },
  };
  const isLive = (state: QuickCssState): boolean =>
    state.enabled && state.css.trim() !== "";

  /** What the stylesheet currently holds, and an edit waiting for a pause. */
  let applied: QuickCssState | undefined;
  let waiting: QuickCssState | undefined;
  let timer: unknown;
  const cancelWaiting = (): void => {
    if (timer !== undefined) timers.clearTimeout(timer);
    timer = undefined;
    waiting = undefined;
  };
  const commit = (state: QuickCssState): void => {
    cancelWaiting();
    applied = { enabled: state.enabled, css: state.css };
    try {
      applyQuickCssState(state, styles);
    } catch (err: unknown) {
      logger.captureError(err, "QuickCSS.apply");
    }
  };
  const apply = (state: QuickCssState): void => {
    const target = waiting ?? applied;
    if (target && target.enabled === state.enabled && target.css === state.css)
      return;
    // Each apply makes the browser parse the sheet again and restyle all of
    // Discord, so an edit of CSS that is already live waits for a pause in
    // typing. Switching it on or off, and the first apply, do not wait.
    if (applied && isLive(applied) && isLive(state)) {
      cancelWaiting();
      waiting = { enabled: state.enabled, css: state.css };
      timer = timers.setTimeout(() => {
        const next = waiting;
        timer = undefined;
        if (next) commit(next);
      }, QUICKCSS_APPLY_DELAY_MS);
      return;
    }
    commit(state);
  };

  try {
    apply(settings.getCustomCss());
  } catch (err: unknown) {
    logger.captureError(err, "QuickCSS.start");
  }

  let unsubscribe: (() => void) | undefined;
  try {
    unsubscribe = settings.subscribe((snapshot) => {
      apply(snapshot.customCss);
    });
  } catch (err: unknown) {
    logger.captureError(err, "QuickCSS.subscribe");
  }

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    cancelWaiting();
    try {
      unsubscribe?.();
    } catch (err: unknown) {
      logger.captureError(err, "QuickCSS.stop.unsubscribe");
    }
    try {
      styles.remove(QUICKCSS_STYLE_ID);
    } catch (err: unknown) {
      logger.captureError(err, "QuickCSS.stop.remove");
    }
  };
}
