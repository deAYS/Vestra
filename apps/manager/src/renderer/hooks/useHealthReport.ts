import { useCallback, useEffect, useRef, useState } from "react";
import type { DiscordChannel } from "../../shared/channels.js";
import type { HealthReport } from "../../shared/doctor.js";
import { managerApi } from "../types.js";

export interface HealthState {
  channel: DiscordChannel | null;
  report: HealthReport | null;
  loading: boolean;
  error: string | null;
  open(channel: DiscordChannel): Promise<void>;
  close(): void;
}

/** The read-only Discord health report shown for one row at a time. */
export function useHealthReport(): HealthState {
  const [channel, setChannel] = useState<DiscordChannel | null>(null);
  const [report, setReport] = useState<HealthReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const open = useCallback(async (next: DiscordChannel): Promise<void> => {
    const id = ++request.current;
    setChannel(next);
    setReport(null);
    setError(null);
    setLoading(true);
    try {
      const result = await managerApi().discordHealth({ channels: [next] });
      if (mounted.current && id === request.current) setReport(result);
    } catch (err: unknown) {
      if (mounted.current && id === request.current)
        setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mounted.current && id === request.current) setLoading(false);
    }
  }, []);

  const close = useCallback((): void => {
    request.current++;
    setChannel(null);
    setReport(null);
    setError(null);
    setLoading(false);
  }, []);

  return { channel, report, loading, error, open, close };
}
