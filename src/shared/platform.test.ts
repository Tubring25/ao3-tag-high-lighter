import { isAndroid } from "./platform";

describe("isAndroid", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is true when the browser reports Android", async () => {
    vi.stubGlobal("browser", { runtime: { getPlatformInfo: async () => ({ os: "android" }) } });
    await expect(isAndroid()).resolves.toBe(true);
  });

  it("is false on desktop platforms", async () => {
    vi.stubGlobal("browser", { runtime: { getPlatformInfo: async () => ({ os: "mac" }) } });
    await expect(isAndroid()).resolves.toBe(false);
  });

  it("is false when the platform cannot be read", async () => {
    vi.stubGlobal("browser", { runtime: { getPlatformInfo: async () => { throw new Error("unavailable"); } } });
    await expect(isAndroid()).resolves.toBe(false);
    vi.stubGlobal("browser", { runtime: {} });
    await expect(isAndroid()).resolves.toBe(false);
  });
});
