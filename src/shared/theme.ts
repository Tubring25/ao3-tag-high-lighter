import type { ThemePreference } from "../core/types";
import { STORAGE_KEY_AO3_SURFACE, STORAGE_KEY_SETTINGS } from "./constants";
import { findExtensionApi } from "./extensionApi";

export type ColorTheme = "light" | "dark";

interface StorageArea {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

interface StorageApi {
  storage: {
    local: StorageArea;
    onChanged?: {
      addListener(callback: (changes: Record<string, unknown>, areaName: string) => void): void;
    };
  };
}

// Synchronous copy of the last applied theme, so a page can paint in the right
// scheme before the async storage read finishes. Extension pages share it.
const THEME_CACHE_KEY = "ao3th_theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/**
 * Theme for the extension's own pages (D020). "auto" turns dark when the last
 * AO3 page used a dark site skin, because AO3 ignores the browser theme;
 * otherwise it follows the system.
 */
export function resolveColorTheme(
  preference: ThemePreference,
  ao3Surface: ColorTheme | null,
  systemDark: boolean
): ColorTheme {
  if (preference !== "auto") return preference;
  return ao3Surface === "dark" || systemDark ? "dark" : "light";
}

/** Applies the theme to an extension page and keeps it in sync with storage and the system. */
export function startColorTheme(doc: Document = document): void {
  const root = doc.documentElement;
  const media = doc.defaultView?.matchMedia?.(DARK_QUERY);
  let preference: ThemePreference = "auto";
  let ao3Surface: ColorTheme | null = null;

  const apply = (): void => {
    const theme = resolveColorTheme(preference, ao3Surface, media?.matches ?? false);
    root.dataset.ao3thTheme = theme;
    writeThemeCache(theme);
  };

  const cached = readThemeCache();
  if (cached) root.dataset.ao3thTheme = cached;
  else apply();
  media?.addEventListener?.("change", apply);

  const api = findExtensionApi<StorageApi>();
  if (!api?.storage?.local) {
    apply();
    return;
  }

  const refresh = async (): Promise<void> => {
    try {
      const stored = await api.storage.local.get([STORAGE_KEY_SETTINGS, STORAGE_KEY_AO3_SURFACE]);
      preference = parseThemePreference(stored[STORAGE_KEY_SETTINGS]);
      ao3Surface = parseColorTheme(stored[STORAGE_KEY_AO3_SURFACE]);
    } catch {
      // Keep the last known values; the system scheme still applies.
    }
    apply();
  };

  void refresh();
  api.storage.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (STORAGE_KEY_SETTINGS in changes || STORAGE_KEY_AO3_SURFACE in changes) void refresh();
  });
}

let recordedAo3Surface: ColorTheme | null = null;

/** Content script: remember the AO3 skin's surface, writing only when it changes. */
export async function recordAo3Surface(surface: ColorTheme): Promise<void> {
  if (surface === recordedAo3Surface) return;
  const local = findExtensionApi<StorageApi>()?.storage?.local;
  if (!local) return;

  if (recordedAo3Surface === null) {
    const stored = parseColorTheme((await local.get(STORAGE_KEY_AO3_SURFACE))[STORAGE_KEY_AO3_SURFACE]);
    recordedAo3Surface = stored;
    if (stored === surface) return;
  }

  await local.set({ [STORAGE_KEY_AO3_SURFACE]: surface });
  recordedAo3Surface = surface;
}

/** Test hook: forget the in-memory copy of the recorded surface. */
export function resetRecordedAo3Surface(): void {
  recordedAo3Surface = null;
}

function parseThemePreference(settings: unknown): ThemePreference {
  if (typeof settings !== "object" || settings === null) return "auto";
  const value = (settings as { themePreference?: unknown }).themePreference;
  return value === "light" || value === "dark" ? value : "auto";
}

function parseColorTheme(value: unknown): ColorTheme | null {
  return value === "light" || value === "dark" ? value : null;
}

function readThemeCache(): ColorTheme | null {
  try {
    return parseColorTheme(globalThis.localStorage?.getItem(THEME_CACHE_KEY));
  } catch {
    return null;
  }
}

function writeThemeCache(theme: ColorTheme): void {
  try {
    globalThis.localStorage?.setItem(THEME_CACHE_KEY, theme);
  } catch {
    // Storage can be unavailable (e.g. private mode); the async read still applies.
  }
}
