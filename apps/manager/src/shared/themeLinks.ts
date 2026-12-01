export type ThemeLinkFormat = "css" | "package";
/** What a package brings besides its CSS. */
export type ThemeAppearance = "none" | "settings" | "wallpaper";

/** What the confirmation shows; the renderer never receives a path or sends content back. */
export interface ThemeOffer {
  name: string;
  author: string;
  format: ThemeLinkFormat;
  sourceHost: string;
  sourceUrl: string;
  fileName: string;
  bytes: number;
  preview: string;
  previewTruncated: boolean;
  remoteResources: number;
  appearance: ThemeAppearance;
  existingFile?: string;
}

export type ThemeLinkState =
  | { phase: "loading"; id: string; host: string }
  | { phase: "confirm"; id: string; offer: ThemeOffer }
  | { phase: "installing"; id: string; offer: ThemeOffer }
  | { phase: "installed"; id: string; offer: ThemeOffer; fileName: string }
  | { phase: "error"; id: string; message: string };

export type ThemeLinkAction = "install" | "dismiss";

export function isThemeLinkAction(value: unknown): value is ThemeLinkAction {
  return value === "install" || value === "dismiss";
}
