import { recordAo3Surface, resetRecordedAo3Surface, resolveColorTheme, startColorTheme } from "./theme";
import { STORAGE_KEY_AO3_SURFACE, STORAGE_KEY_SETTINGS } from "./constants";

type ChangeListener = (changes: Record<string, unknown>, areaName: string) => void;

const store: Record<string, unknown> = {};
let changeListeners: ChangeListener[] = [];
let systemDark = false;
const mediaListeners: Array<() => void> = [];

const get = vi.fn(async (keys: string | string[]) =>
  Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((key) => [key, store[key]]))
);
const set = vi.fn(async (items: Record<string, unknown>) => {
  Object.assign(store, items);
});

function setStored(items: Record<string, unknown>): void {
  Object.assign(store, items);
  for (const listener of changeListeners) listener(items, "local");
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const appliedTheme = () => document.documentElement.dataset.ao3thTheme;

describe("resolveColorTheme", () => {
  it("uses an explicit preference as is", () => {
    expect(resolveColorTheme("light", "dark", true)).toBe("light");
    expect(resolveColorTheme("dark", "light", false)).toBe("dark");
  });

  it("turns auto dark for a dark AO3 skin even when the system is light", () => {
    expect(resolveColorTheme("auto", "dark", false)).toBe("dark");
  });

  it("otherwise follows the system on auto", () => {
    expect(resolveColorTheme("auto", "light", true)).toBe("dark");
    expect(resolveColorTheme("auto", "light", false)).toBe("light");
    expect(resolveColorTheme("auto", null, false)).toBe("light");
  });
});

describe("startColorTheme / recordAo3Surface", () => {
  beforeEach(() => {
    for (const key of Object.keys(store)) delete store[key];
    changeListeners = [];
    systemDark = false;
    mediaListeners.length = 0;
    get.mockClear();
    set.mockClear();
    localStorage.clear();
    delete document.documentElement.dataset.ao3thTheme;
    resetRecordedAo3Surface();
    vi.stubGlobal("chrome", {
      runtime: {},
      storage: {
        local: { get, set },
        onChanged: { addListener: (listener: ChangeListener) => changeListeners.push(listener) },
      },
    });
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          get matches() {
            return systemDark;
          },
          media: query,
          addEventListener: (_type: string, listener: () => void) => mediaListeners.push(listener),
        }) as unknown as MediaQueryList
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("goes dark after a dark AO3 skin was recorded, with a light system", async () => {
    store[STORAGE_KEY_AO3_SURFACE] = "dark";
    startColorTheme();
    await flush();
    expect(appliedTheme()).toBe("dark");
  });

  it("follows later setting, skin and system changes", async () => {
    startColorTheme();
    await flush();
    expect(appliedTheme()).toBe("light");

    setStored({ [STORAGE_KEY_AO3_SURFACE]: "dark" });
    await flush();
    expect(appliedTheme()).toBe("dark");

    setStored({ [STORAGE_KEY_SETTINGS]: { themePreference: "light" } });
    await flush();
    expect(appliedTheme()).toBe("light");

    setStored({ [STORAGE_KEY_SETTINGS]: { themePreference: "auto" }, [STORAGE_KEY_AO3_SURFACE]: "light" });
    await flush();
    systemDark = true;
    for (const listener of mediaListeners) listener();
    expect(appliedTheme()).toBe("dark");
  });

  it("paints from the cached theme before storage answers", () => {
    localStorage.setItem("ao3th_theme", "dark");
    startColorTheme();
    expect(appliedTheme()).toBe("dark");
  });

  it("writes the AO3 surface only when it changes", async () => {
    store[STORAGE_KEY_AO3_SURFACE] = "dark";
    await recordAo3Surface("dark");
    expect(set).not.toHaveBeenCalled();

    await recordAo3Surface("light");
    await recordAo3Surface("light");
    expect(set).toHaveBeenCalledTimes(1);
    expect(store[STORAGE_KEY_AO3_SURFACE]).toBe("light");
  });
});
