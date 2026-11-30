import { useEffect, useState } from "react";
import { Logger } from "../api/logger.js";
import {
  answerBisectStep,
  finishBisect,
  isBisectDone,
  readBisect,
  startBisect,
  type BisectState,
} from "../pluginBisect.js";
import { reloadDiscord, restartInSafeMode } from "../safeMode.js";
import { useRefreshCounter, useSettingsSnapshot } from "./hooks.js";
import { pluginDisplayName } from "./PluginCard.js";
import { formatError, s } from "./theme.js";
import type { PageProps } from "./types.js";

function names(list: readonly string[]): string {
  return list.map(pluginDisplayName).join(", ");
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function TroubleshootPage({ settings, plugins }: PageProps): JSX.Element {
  useSettingsSnapshot(settings);
  const { refresh } = useRefreshCounter();
  useEffect(() => plugins.subscribe?.(refresh), [plugins, refresh]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [restored, setRestored] = useState(false);
  const safeMode = plugins.isSafeMode?.() === true;
  const bisect = readBisect(settings);
  const enabledCount = plugins.list().filter((p) => p.enabled).length;

  const run = (action: () => Promise<unknown>, after?: () => void): void => {
    setBusy(true);
    setError("");
    void action()
      .then(
        () => after?.(),
        (err: unknown) => {
          Logger.captureError(err, "SettingsUI:troubleshoot");
          setError(formatError(err));
        },
      )
      .finally(() => setBusy(false));
  };
  const finish = (keepDisabled?: string): void =>
    run(
      () => finishBisect(settings, plugins, keepDisabled),
      () => setRestored(true),
    );

  return (
    <section data-vestra-page="troubleshoot">
      <div style={s.header}>
        <h2 style={s.title}>Troubleshoot</h2>
        <p style={s.subtitle}>
          Get a working Discord back and find the plugin behind a problem.
        </p>
      </div>
      <h3 className="vs-section-label">Safe mode</h3>
      <div className="vs-setting-row" data-vestra-safe-mode={safeMode ? "on" : "off"}>
        <div>
          <strong>{safeMode ? "Safe mode is on" : "Safe mode"}</strong>
          <p>
            {safeMode
              ? "Plugins are paused until you reload Discord. Your theme and QuickCSS stay on."
              : "Reload Discord once with plugins paused. Your theme, QuickCSS and plugin choices stay as they are."}
          </p>
        </div>
        <button
          type="button"
          style={s.navButton}
          disabled={busy}
          onClick={() =>
            safeMode ? reloadDiscord() : run(() => restartInSafeMode(settings))
          }
        >
          {safeMode ? "Leave safe mode" : "Restart in safe mode"}
        </button>
      </div>
      <h3 className="vs-section-label">Find a problem plugin</h3>
      {bisect !== undefined ? (
        <BisectStep
          state={bisect}
          safeMode={safeMode}
          busy={busy}
          onAnswer={(gone) => run(() => answerBisectStep(settings, plugins, gone))}
          onFinish={finish}
        />
      ) : restored ? (
        <div className="vs-setting-row" data-vestra-bisect="restored">
          <div>
            <strong>Your plugins are back</strong>
            <p>Reload Discord to start clean.</p>
          </div>
          <button type="button" style={s.navButton} onClick={reloadDiscord}>
            Reload Discord
          </button>
        </div>
      ) : (
        <div className="vs-setting-row" data-vestra-bisect="idle">
          <div>
            <strong>Culprit finder</strong>
            <p>
              {enabledCount === 0
                ? "Turn on at least one plugin first."
                : "Vestra turns off half of your plugins, you reload Discord and say whether the problem is gone. A few rounds later, one plugin is left. Your plugins come back when you finish or cancel."}
            </p>
          </div>
          <button
            type="button"
            style={s.button}
            disabled={busy || enabledCount === 0}
            onClick={() => run(() => startBisect(settings, plugins))}
          >
            Start
          </button>
        </div>
      )}
      {error !== "" ? <div style={s.errorBox}>{error}</div> : null}
    </section>
  );
}

function BisectStep({
  state,
  safeMode,
  busy,
  onAnswer,
  onFinish,
}: {
  state: BisectState;
  safeMode: boolean;
  busy: boolean;
  onAnswer: (gone: boolean) => void;
  onFinish: (keepDisabled?: string) => void;
}): JSX.Element {
  const buttons = { ...s.row, flex: "none", flexWrap: "wrap" } as const;
  if (isBisectDone(state)) {
    const culprit = state.culprit;
    return culprit ? (
      <div className="vs-setting-row" data-vestra-bisect="found">
        <div>
          <strong>Found it: {pluginDisplayName(culprit)}</strong>
          <p>Turning it off made the problem go away.</p>
        </div>
        <div style={buttons}>
          <button type="button" style={s.button} disabled={busy} onClick={() => onFinish(culprit)}>
            Keep it off
          </button>
          <button type="button" style={s.navButton} disabled={busy} onClick={() => onFinish()}>
            Turn everything back on
          </button>
        </div>
      </div>
    ) : (
      <div className="vs-setting-row" data-vestra-bisect="none">
        <div>
          <strong>No plugin caused this</strong>
          <p>
            The problem stayed with plugins off, so it likely comes from Discord
            or your theme.
          </p>
        </div>
        <button type="button" style={s.button} disabled={busy} onClick={() => onFinish()}>
          Restore plugins
        </button>
      </div>
    );
  }
  const off = `Off for this test: ${names(state.testing)}.`;
  const cancel = (
    <button type="button" style={s.dangerButton} disabled={busy} onClick={() => onFinish()}>
      Cancel
    </button>
  );
  if (!state.reloaded) {
    return (
      <div className="vs-setting-row" data-vestra-bisect="reload">
        <div>
          <strong>Step {state.step}: reload Discord</strong>
          <p>
            {off}{" "}
            {safeMode
              ? "Safe mode is on, so reload Discord to run this test."
              : "Press Ctrl+R, then check whether the problem is still there."}
          </p>
        </div>
        <div style={buttons}>
          <button type="button" style={s.button} disabled={busy} onClick={reloadDiscord}>
            Reload now
          </button>
          {cancel}
        </div>
      </div>
    );
  }
  return (
    <div className="vs-setting-row" data-vestra-bisect="ask">
      <div>
        <strong>Step {state.step}: is the problem gone?</strong>
        <p>
          {off} {plural(state.suspects.length, "plugin")} left to check.
        </p>
      </div>
      <div style={buttons}>
        <button type="button" style={s.button} disabled={busy} onClick={() => onAnswer(true)}>
          Yes, it's gone
        </button>
        <button type="button" style={s.navButton} disabled={busy} onClick={() => onAnswer(false)}>
          No, still there
        </button>
        {cancel}
      </div>
    </div>
  );
}
