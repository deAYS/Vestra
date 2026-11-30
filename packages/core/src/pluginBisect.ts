import { z } from "zod";
import { Logger } from "./api/logger.js";
import type { SettingsStore } from "./api/settings.js";

export const BISECT_SETTING_KEY = "pluginBisect";

const BisectStateSchema = z.object({
  /** Plugins enabled when the finder started; restored when it ends. */
  original: z.array(z.string()).min(1),
  /** The culprit is one of these. */
  suspects: z.array(z.string()),
  /** Turned off for the current round. */
  testing: z.array(z.string()),
  /** An earlier "gone" answer proved a plugin is involved. */
  confirmed: z.boolean(),
  step: z.number().int().min(1),
  /** Discord was reloaded since this round's plugins were turned off. */
  reloaded: z.boolean(),
  /** Set when finished: a plugin name, or null when no plugin was to blame. */
  culprit: z.string().nullable().optional(),
});

export type BisectState = z.infer<typeof BisectStateSchema>;

export interface BisectPlugins {
  list(): readonly { definition: { name: string }; enabled: boolean }[];
  enable(name: string): Promise<boolean>;
  disable(name: string): Promise<boolean>;
}

function firstHalf(names: readonly string[]): string[] {
  return names.slice(0, Math.ceil(names.length / 2));
}

export function createBisect(enabled: readonly string[]): BisectState {
  if (enabled.length === 0)
    throw new Error("Turn on at least one plugin first.");
  const original = [...new Set(enabled)];
  return {
    original,
    suspects: original,
    testing: firstHalf(original),
    confirmed: false,
    step: 1,
    reloaded: false,
  };
}

export function isBisectDone(state: BisectState): boolean {
  return state.culprit !== undefined;
}

/**
 * Narrow the suspects from one answer. A last suspect that was never turned off
 * gets one more round on its own, so a problem no plugin causes is not blamed on one.
 */
export function answerBisect(state: BisectState, gone: boolean): BisectState {
  if (isBisectDone(state)) return state;
  const off = new Set(state.testing);
  const suspects = state.suspects.filter((name) => off.has(name) === gone);
  const confirmed = state.confirmed || gone;
  if (suspects.length === 0)
    return { ...state, suspects, confirmed, culprit: null };
  if (suspects.length === 1 && confirmed)
    return { ...state, suspects, confirmed, culprit: suspects[0]! };
  return {
    ...state,
    suspects,
    confirmed,
    testing: firstHalf(suspects),
    step: state.step + 1,
    reloaded: false,
  };
}

/** Saved enabled flags for this round: the user's set minus the plugins under test. */
export function bisectFlags(state: BisectState): Record<string, boolean> {
  const off = new Set(state.testing);
  return Object.fromEntries(state.original.map((name) => [name, !off.has(name)]));
}

export function readBisect(settings: SettingsStore): BisectState | undefined {
  const parsed = BisectStateSchema.safeParse(
    settings.getPluginSetting("Vestra", BISECT_SETTING_KEY),
  );
  return parsed.success ? parsed.data : undefined;
}

function writeBisect(settings: SettingsStore, state: BisectState | undefined): void {
  settings.setPluginSetting(
    "Vestra",
    BISECT_SETTING_KEY,
    state === undefined ? null : (JSON.parse(JSON.stringify(state)) as unknown),
  );
}

async function applyFlags(
  settings: SettingsStore,
  plugins: BisectPlugins,
  flags: Readonly<Record<string, boolean>>,
): Promise<void> {
  const registered = new Map(
    plugins.list().map((entry) => [entry.definition.name, entry.enabled]),
  );
  for (const [name, enabled] of Object.entries(flags)) {
    const current = registered.get(name);
    try {
      // A plugin that is not loaded right now still gets its saved flag back.
      if (current === undefined) {
        if (settings.getEnabled(name) !== enabled) settings.setEnabled(name, enabled);
      } else if (current !== enabled) {
        await (enabled ? plugins.enable(name) : plugins.disable(name));
      }
    } catch (err: unknown) {
      Logger.captureError(err, `PluginBisect "${name}"`);
    }
  }
}

export async function startBisect(
  settings: SettingsStore,
  plugins: BisectPlugins,
): Promise<BisectState> {
  if (readBisect(settings) !== undefined)
    throw new Error("The culprit finder is already running.");
  const state = createBisect(
    plugins.list().filter((entry) => entry.enabled).map((entry) => entry.definition.name),
  );
  writeBisect(settings, state);
  await applyFlags(settings, plugins, bisectFlags(state));
  return state;
}

export async function answerBisectStep(
  settings: SettingsStore,
  plugins: BisectPlugins,
  gone: boolean,
): Promise<BisectState> {
  const state = readBisect(settings);
  if (state === undefined) throw new Error("The culprit finder is not running.");
  if (!state.reloaded && !isBisectDone(state))
    throw new Error("Reload Discord before answering.");
  const next = answerBisect(state, gone);
  writeBisect(settings, next);
  if (!isBisectDone(next)) await applyFlags(settings, plugins, bisectFlags(next));
  return next;
}

/** End the finder and turn the original plugins back on, except `keepDisabled`. */
export async function finishBisect(
  settings: SettingsStore,
  plugins: BisectPlugins,
  keepDisabled?: string,
): Promise<void> {
  const state = readBisect(settings);
  if (state === undefined) return;
  const flags: Record<string, boolean> = {};
  for (const name of state.original) flags[name] = name !== keepDisabled;
  await applyFlags(settings, plugins, flags);
  writeBisect(settings, undefined);
}

/**
 * Run at launch before plugins start: re-applies this round's flags and, when the
 * launch can test the round, records that Discord was reloaded.
 */
export function resumeBisect(
  settings: SettingsStore,
  canTest: boolean,
): BisectState | undefined {
  const state = readBisect(settings);
  if (state === undefined) return undefined;
  for (const [name, enabled] of Object.entries(bisectFlags(state)))
    if (settings.getEnabled(name) !== enabled) settings.setEnabled(name, enabled);
  if (!canTest || state.reloaded || isBisectDone(state)) return state;
  const next = { ...state, reloaded: true };
  writeBisect(settings, next);
  return next;
}
