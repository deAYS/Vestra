import type { Theme, SettingsStore } from "./api/settings.js";
import { ThemePackageSchema, parseThemePackage } from "./themePackage.js";

export { MAX_THEME_PACKAGE_BYTES } from "./themePackage.js";

export function exportThemePackage(theme: Theme): string {
  return JSON.stringify(
    ThemePackageSchema.parse({ format: "vestra-theme", version: 1, theme }),
    null,
    2,
  );
}

export function importThemePackage(
  settings: SettingsStore,
  source: string,
): Theme {
  const content = parseThemePackage(source);
  if (settings.getThemes().length >= 32)
    throw new Error("Your library is full (32 themes).");
  const theme: Theme = {
    ...content,
    id: `theme-${crypto.randomUUID()}`,
    enabled: false,
  };
  settings.setThemes([...settings.getThemes(), theme]);
  return theme;
}

export function downloadThemePackage(theme: Theme): void {
  const data = exportThemePackage(theme);
  const blob = new Blob([data], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download =
    (theme.name
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
      .replace(/\.\./g, "-")
      .slice(0, 90) || "theme") + ".vestra-theme.json";
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
