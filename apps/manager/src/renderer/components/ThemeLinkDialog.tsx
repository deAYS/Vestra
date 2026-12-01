import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type {
  ThemeLinkAction,
  ThemeLinkState,
  ThemeOffer,
} from "../../shared/themeLinks.js";
import { managerApi } from "../types.js";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const REFRESH_HINT =
  "In Discord, open Vestra → Themes and click Refresh files. It starts turned off.";

function OfferDetails({ offer }: { offer: ThemeOffer }): JSX.Element {
  return (
    <>
      <dl className="vs-theme-link__facts">
        <dt>Author</dt>
        <dd data-testid="theme-link-author">{offer.author}</dd>
        <dt>Source</dt>
        <dd>
          <b data-testid="theme-link-host">{offer.sourceHost}</b>
          <span className="vs-theme-link__url">{offer.sourceUrl}</span>
        </dd>
        <dt>Saved as</dt>
        <dd>
          {offer.fileName} · {formatSize(offer.bytes)}
        </dd>
        {offer.appearance !== "none" ? (
          <>
            <dt>Includes</dt>
            <dd data-testid="theme-link-appearance">
              {offer.appearance === "wallpaper"
                ? "CSS, appearance settings and wallpaper"
                : "CSS and appearance settings"}
            </dd>
          </>
        ) : null}
      </dl>
      {offer.remoteResources > 0 ? (
        <p className="vs-theme-link__note" data-testid="theme-link-remote">
          This theme loads {offer.remoteResources} resource
          {offer.remoteResources === 1 ? "" : "s"} from other websites when it is turned on.
        </p>
      ) : null}
      <details className="vs-theme-link__preview">
        <summary>Preview CSS</summary>
        <pre data-testid="theme-link-preview">
          {offer.preview}
          {offer.previewTruncated ? "\n…" : ""}
        </pre>
      </details>
    </>
  );
}

function copyFor(state: ThemeLinkState): {
  title: string;
  body: string;
  primary?: string;
  close: string;
} {
  switch (state.phase) {
    case "loading":
      return {
        title: "Getting theme…",
        body: `Downloading from ${state.host}.`,
        close: "Cancel",
      };
    case "confirm":
      return state.offer.existingFile
        ? {
            title: `${state.offer.name} is already installed`,
            body: `It is in your theme folder as ${state.offer.existingFile}. ${REFRESH_HINT}`,
            close: "Close",
          }
        : {
            title: `Install ${state.offer.name}?`,
            body: "Only install themes from people you trust. Nothing in the file is run; Vestra applies it as CSS when you turn it on.",
            primary: "Install theme",
            close: "Cancel",
          };
    case "installing":
      return {
        title: `Installing ${state.offer.name}…`,
        body: "Saving to your Vestra theme folder.",
        primary: "Install theme",
        close: "Cancel",
      };
    case "installed":
      return {
        title: `${state.offer.name} is installed`,
        body: `Saved as ${state.fileName}. ${REFRESH_HINT}`,
        close: "Done",
      };
    case "error":
      return {
        title: "Couldn't install this theme",
        body: state.message,
        close: "Close",
      };
  }
}

/** Shows a theme link the main process downloaded and validated; it only answers by id. */
export function ThemeLinkDialog(): JSX.Element | null {
  const [state, setState] = useState<ThemeLinkState | null>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const api = managerApi();
    let active = true;
    const off = api.onThemeLink((next) => {
      if (active) setState(next);
    });
    api
      .themeLinkState()
      .then((next) => {
        if (active) setState(next);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      off();
    };
  }, []);

  const phase = state?.phase;
  const id = state?.id;
  useEffect(() => {
    if (phase === undefined) return;
    dialog.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [phase, id]);

  if (state === null) return null;
  const copy = copyFor(state);
  const busy = state.phase === "installing";
  const respond = (action: ThemeLinkAction): void => {
    void managerApi()
      .respondThemeLink(state.id, action)
      .then((next) => setState(next))
      .catch(() => undefined);
  };
  const offer = "offer" in state ? state.offer : null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (!busy) respond("dismiss");
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled), summary") ?? [],
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  return (
    <div
      className="vs-dialog-backdrop"
      data-testid="theme-link-dialog"
      data-phase={state.phase}
      onKeyDown={onKeyDown}
    >
      <div
        ref={dialog}
        className="vs-dialog vs-theme-link"
        role="dialog"
        aria-modal="true"
        aria-labelledby="vs-theme-link-title"
        aria-describedby="vs-theme-link-body"
        aria-busy={state.phase === "loading" || busy}
      >
        <h2 id="vs-theme-link-title" data-testid="theme-link-title">
          {copy.title}
        </h2>
        <p id="vs-theme-link-body" data-testid="theme-link-body">
          {copy.body}
        </p>
        {offer && state.phase !== "installed" ? <OfferDetails offer={offer} /> : null}
        <div className="vs-dialog__actions">
          <button
            type="button"
            className="vs-btn vs-btn--secondary"
            onClick={() => respond("dismiss")}
            disabled={busy}
            data-testid="theme-link-close"
          >
            {copy.close}
          </button>
          {copy.primary ? (
            <button
              type="button"
              className="vs-btn vs-btn--primary"
              onClick={() => respond("install")}
              disabled={busy}
              data-testid="theme-link-install"
            >
              {copy.primary}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
