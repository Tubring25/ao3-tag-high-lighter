import { createStorageMutationQueue, isStorageMutation } from "../background/storageMutations";
import {
  DEFAULT_SETTINGS,
  getSettings,
  resetSettings,
  saveSettings,
  validateSettingsInput,
} from "./settingsStorage";
import { STORAGE_KEY_SETTINGS } from "../shared/constants";
import type { Settings } from "../core/types";

const store: Record<string, unknown> = {};
const sendMessage = vi.fn();

describe("settingsStorage", () => {
  beforeEach(() => {
    for (const key of Object.keys(store)) {
      delete store[key];
    }

    sendMessage.mockReset();
    const enqueue = createStorageMutationQueue();
    sendMessage.mockImplementation((message: unknown) => isStorageMutation(message) ? enqueue(message) : Promise.resolve());
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: vi.fn(async (key: string | null) => {
            if (key === null) return { ...store };
            return { [key]: store[key] };
          }),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(store, items);
          }),
          remove: vi.fn(async (key: string) => {
            delete store[key];
          }),
        },
      },
      runtime: {
        sendMessage,
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns default settings when no settings are stored", async () => {
    await expect(getSettings()).resolves.toEqual(DEFAULT_SETTINGS);
  });

  it("returns default settings when storage read fails", async () => {
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: vi.fn(async () => {
            throw new Error("storage unavailable");
          }),
          set: vi.fn(),
          remove: vi.fn(),
        },
      },
      runtime: {
        sendMessage,
      },
    });

    await expect(getSettings()).resolves.toEqual(DEFAULT_SETTINGS);
  });

  it("merges stored partial settings with defaults", async () => {
    store[STORAGE_KEY_SETTINGS] = {
      extensionEnabled: false,
      hideWorkMode: "hide",
    };

    await expect(getSettings()).resolves.toEqual({
      ...DEFAULT_SETTINGS,
      extensionEnabled: false,
      hideWorkMode: "hide",
    });
  });

  it("merges stored partial action styles with defaults", async () => {
    store[STORAGE_KEY_SETTINGS] = {
      actionStyles: {
        highlight: {
          label: "Like",
          backgroundColor: "#fff4d8",
        },
      },
    };

    await expect(getSettings()).resolves.toEqual({
      ...DEFAULT_SETTINGS,
      actionStyles: {
        highlight: {
          ...DEFAULT_SETTINGS.actionStyles.highlight,
          label: "Like",
          backgroundColor: "#fff4d8",
        },
        warn: DEFAULT_SETTINGS.actionStyles.warn,
      },
    });
  });

  it("saves partial settings patches and returns complete settings", async () => {
    const updated = await saveSettings({ extensionEnabled: false });

    expect(updated).toEqual({ ...DEFAULT_SETTINGS, extensionEnabled: false });
    expect(store[STORAGE_KEY_SETTINGS]).toEqual(updated);
    expect(sendMessage).toHaveBeenCalledWith({ type: "SETTINGS_UPDATED" });
  });

  it("resets settings to defaults", async () => {
    store[STORAGE_KEY_SETTINGS] = {
      ...DEFAULT_SETTINGS,
      extensionEnabled: false,
      hideWorkMode: "hide",
    };

    const reset = await resetSettings();

    expect(reset).toEqual(DEFAULT_SETTINGS);
    expect(store[STORAGE_KEY_SETTINGS]).toEqual(DEFAULT_SETTINGS);
  });

  it("validates settings inputs", () => {
    expect(() =>
      validateSettingsInput({ hideWorkMode: "bad" as Settings["hideWorkMode"] })
    ).toThrow("Invalid hideWorkMode: bad");
    expect(() =>
      validateSettingsInput({ extensionEnabled: "yes" as unknown as boolean })
    ).toThrow("Invalid extensionEnabled: expected boolean");
    expect(() =>
      validateSettingsInput({ hoverButtonEnabled: "yes" as unknown as boolean })
    ).toThrow("Invalid hoverButtonEnabled: expected boolean");
    expect(() =>
      validateSettingsInput({ showToast: "yes" as unknown as boolean })
    ).toThrow("Invalid showToast: expected boolean");
    expect(() =>
      validateSettingsInput({ enableOnWorkDetailPage: "yes" as unknown as boolean })
    ).toThrow("Invalid enableOnWorkDetailPage: expected boolean");
    expect(() =>
      validateSettingsInput({ languagePreference: "fr" as Settings["languagePreference"] })
    ).toThrow("Invalid languagePreference: fr");
    expect(() =>
      validateSettingsInput({ themePreference: "sepia" as Settings["themePreference"] })
    ).toThrow("Invalid themePreference: sepia");
    expect(() =>
      validateSettingsInput({
        actionStyles: {
          ...DEFAULT_SETTINGS.actionStyles,
          warn: {
            ...DEFAULT_SETTINGS.actionStyles.warn,
            backgroundColor: "red",
          },
        },
      })
    ).toThrow("Invalid actionStyles.warn.backgroundColor: expected #RRGGBB color");
    expect(() =>
      validateSettingsInput({
        actionStyles: {
          ...DEFAULT_SETTINGS.actionStyles,
          highlight: {
            ...DEFAULT_SETTINGS.actionStyles.highlight,
            dark: { backgroundColor: "#202020" } as unknown as { backgroundColor: string; textColor: string },
          },
        },
      })
    ).toThrow("Invalid actionStyles.highlight.dark.textColor: expected hex color");
    expect(() =>
      validateSettingsInput({
        actionStyles: {
          ...DEFAULT_SETTINGS.actionStyles,
          warn: { ...DEFAULT_SETTINGS.actionStyles.warn, dark: { backgroundColor: "#202020", textColor: "pink" } },
        },
      })
    ).toThrow("Invalid actionStyles.warn.dark.textColor: expected #RRGGBB color");
  });

  it("keeps a valid dark override", async () => {
    const dark = { backgroundColor: "#202020", textColor: "#ff8888" };
    const updated = await saveSettings({
      actionStyles: { ...DEFAULT_SETTINGS.actionStyles, warn: { ...DEFAULT_SETTINGS.actionStyles.warn, dark } },
    });

    expect(updated.actionStyles.warn.dark).toEqual(dark);
    expect(updated.actionStyles.highlight.dark).toBeUndefined();
  });

  it("keeps writes successful when update notification has no listener", async () => {
    const enqueue = createStorageMutationQueue();
    sendMessage.mockImplementation((message: unknown) => isStorageMutation(message)
      ? enqueue(message) : Promise.reject(new Error("No listener")));

    const updated = await saveSettings({ showToast: false });

    expect(store[STORAGE_KEY_SETTINGS]).toEqual(updated);
  });
});
