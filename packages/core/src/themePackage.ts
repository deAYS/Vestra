import { z } from "zod";

// No runtime state here: the Manager validates linked packages with these same rules.

export const ThemeCustomizationSchema = z.object({
  surfaceOverrides: z.boolean().default(true),
  opacity: z.number().min(0).max(100).default(28),
  blur: z.number().min(0).max(48).default(26),
  saturation: z.number().min(0).max(200).default(125),
  brightness: z.number().min(0).max(120).default(100),
  radius: z.number().min(0).max(30).default(22),
  homeOpacity: z.number().min(0).max(100).default(55),
  popupOpacity: z.number().min(0).max(100).default(94),
  settingsOpacity: z.number().min(0).max(100).default(96),
  textColor: z.string().regex(/^(?:#[0-9a-fA-F]{6})?$/).default(""),
  glowColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#c5baf8"),
  glowStrength: z.number().min(0).max(100).default(0),
  glowSize: z.number().min(1).max(18).default(6),
  backgroundColor: z
    .string()
    .regex(/^(?:#[0-9a-fA-F]{6})?$/)
    .default(""),
  backgroundImage: z
    .string()
    .max(1_500_000)
    .refine((value) => {
      if (!value) return true;
      if (
        /^data:image\/(?:png|jpeg|webp|avif);base64,[A-Za-z0-9+/=]+$/.test(
          value,
        )
      )
        return true;
      try {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password;
      } catch {
        return false;
      }
    }, "Choose an image or an HTTPS image URL.")
    .default(""),
});
export type ThemeCustomization = z.infer<typeof ThemeCustomizationSchema>;

export const MAX_THEME_PACKAGE_BYTES = 3_000_000;
export const THEME_PACKAGE_EXTENSION = ".vestra-theme.json";

export const ThemePackageSchema = z.object({
  format: z.literal("vestra-theme"),
  version: z.literal(1),
  theme: z.object({
    name: z.string().trim().min(1).max(120),
    author: z.string().max(120),
    css: z
      .string()
      .min(1)
      .max(512_000)
      .refine((value) => value.trim().length > 0),
    customization: ThemeCustomizationSchema.optional(),
  }),
});
export type ThemePackageTheme = z.infer<typeof ThemePackageSchema>["theme"];

export function isThemePackageFile(filename: string): boolean {
  return filename.toLowerCase().endsWith(THEME_PACKAGE_EXTENSION);
}

/** Import theme and the theme folder accept exactly the same packages. Invalid JSON throws a SyntaxError. */
export function parseThemePackage(source: string): ThemePackageTheme {
  if (new TextEncoder().encode(source).length > MAX_THEME_PACKAGE_BYTES)
    throw new Error("Theme packages must be smaller than 3 MB.");
  const parsed = ThemePackageSchema.safeParse(JSON.parse(source));
  if (!parsed.success)
    throw new Error("This is not a supported Vestra theme package.");
  return parsed.data.theme;
}
