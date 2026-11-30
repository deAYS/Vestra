import { useEffect, useRef, type KeyboardEvent } from "react";
import { channelDisplayName, type DiscordChannel } from "../../shared/channels.js";

import type { HealthState } from "../hooks/useHealthReport.js";

interface Props {
  health: HealthState & { channel: DiscordChannel };
  busy: boolean;
  onClearCache(channel: DiscordChannel): void;
}


/** Read-only Discord health report. Escape closes; Tab stays inside. */
export function HealthReportDialog({ health, busy, onClearCache }: Props): JSX.Element {
  const { channel, report, loading, error } = health;
  const dialog = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      health.close();
      return;
    }
    if (event.key !== "Tab") return;
    const nodes = Array.from(
      dialog.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [],
    );
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  return (
    <div className="vs-dialog-backdrop" data-testid="health-dialog" onKeyDown={onKeyDown}>
      <div
        ref={dialog}
        className="vs-dialog vs-health"
        role="dialog"
        aria-modal="true"
        aria-labelledby="vs-health-title"
        aria-busy={loading}
      >
        <h2 id="vs-health-title">{channelDisplayName(channel)} health</h2>
        {loading ? (
          <p role="status" data-testid="health-loading">
            Checking Discord…
          </p>
        ) : error !== null ? (
          <p role="alert" data-testid="health-error">
            Couldn't check Discord. {error}
          </p>
        ) : report !== null ? (
          <ul className="vs-health__list" data-testid="health-findings">
            {report.findings.map((finding) => (
              <li
                key={finding.id}
                className="vs-health__item"
                data-testid={`health-${finding.id}`}
                data-level={finding.level}
              >
                <span className={`vs-dot vs-dot--${finding.level}`} aria-hidden="true" />
                <div className="vs-health__copy">
                  <span>{finding.text}</span>
                  {finding.hint !== undefined ? (
                    <span className="vs-health__hint">{finding.hint}</span>
                  ) : null}
                </div>
                {finding.action === "clear-cache" ? (
                  <button
                    type="button"
                    className="vs-btn vs-btn--secondary vs-health__action"
                    disabled={busy}
                    data-testid="health-clear-cache"
                    onClick={() => {
                      health.close();
                      onClearCache(channel);
                    }}
                  >
                    Clear cache
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="vs-dialog__actions">
          <button
            type="button"
            className="vs-btn vs-btn--secondary"
            disabled={loading}
            onClick={() => void health.open(channel)}
            data-testid="health-recheck"
          >
            Check again
          </button>
          <button
            type="button"
            ref={closeButton}
            className="vs-btn vs-btn--primary"
            onClick={health.close}
            data-testid="health-close"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
