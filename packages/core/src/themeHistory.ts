/**
 * Recognises exact copies of earlier built-in themes so they can be upgraded.
 * Only fingerprints are kept: the old stylesheets (about 15 KB each) would
 * otherwise ship in the runtime forever.
 */

function fnv1a(text: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Length plus two independent 32-bit hashes of the text with LF line endings. */
export function themeFingerprint(css: string): string {
  const text = css.replace(/\r\n/g, "\n");
  return `${text.length}:${fnv1a(text, 2166136261).toString(36)}:${fnv1a(text, 3141592653).toString(36)}`;
}

// themes/history keeps the files; theme-history.test.ts checks each against this table.
const SUPERSEDED_GLASS = new Set<string>([
  "11447:mo2io2:1nmcrl6", // 2.0.0
  "11496:18kbpcu:1dwgb6e", // 2.0.1
  "14635:a0n81h:15abfct", // 2.1.0
  "14790:kg6zy7:11d2p9j", // 2.2.0
  "15792:1rnqegu:2txynq", // 2.3.0
]);
const SUPERSEDED_AFTERGLOW = new Set<string>([
  "13421:1lpbkyb:vo3qzv", // 1.0.0
]);

export function isSupersededGlass(css: string): boolean {
  return SUPERSEDED_GLASS.has(themeFingerprint(css));
}

export function isSupersededAfterglow(css: string): boolean {
  return SUPERSEDED_AFTERGLOW.has(themeFingerprint(css));
}
