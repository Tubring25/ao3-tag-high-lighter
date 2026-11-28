import { initBackgroundApp } from "./backgroundApp";
import { addRule, appendPattern, updateRule, deleteRule, deleteRules, saveRuleEdit, toggleRule, listRules } from "../storage/ruleStorage";
import { saveSettings, resetSettings, getSettings } from "../storage/settingsStorage";
import { STORAGE_KEY_RULES, STORAGE_KEY_SETTINGS } from "../shared/constants";
import type { BackgroundMessageResponse } from "./backgroundApp";
import type { Rule } from "../core/types";

const input = (pattern: string) => ({ patterns: [pattern], action: "highlight" as const, matchMode: "wildcard" as const, category: "all" as const, enabled: true });

function setup() {
  const store: Record<string, unknown> = {};
  let listener: (message: unknown, sender: unknown, respond: (response: BackgroundMessageResponse) => void) => boolean | void;
  const get = vi.fn(async (key: string) => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    return structuredClone({ [key]: store[key] });
  });
  const set = vi.fn(async (items: Record<string, unknown>) => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    Object.assign(store, structuredClone(items));
  });
  const channels: (boolean | void)[] = [];
  const sendMessage = vi.fn((message: { type: string }) => {
    if (message.type !== "STORAGE_MUTATION") return Promise.reject(new Error("No notification listener"));
    return new Promise((resolve) => {
      channels.push(listener(structuredClone(message), {}, resolve));
    });
  });
  let installed: (details: { reason: string }) => void = () => undefined;
  const tabSend = vi.fn(async (_tabId: number, _message: unknown) => {});
  vi.stubGlobal("chrome", {
    storage: { local: { get, set } },
    runtime: {
      sendMessage,
      onMessage: { addListener: vi.fn((callback) => { listener = callback; }) },
      onInstalled: { addListener: vi.fn((callback) => { installed = callback; }) },
    },
    tabs: { query: vi.fn(async () => [{ id: 1 }]), sendMessage: tabSend },
  });
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  initBackgroundApp();
  return {
    store, get, set, channels, sendMessage, tabSend,
    restart: () => initBackgroundApp(),
    install: (reason: string) => installed({ reason }),
  };
}

const legacy = (id: string, pattern: string) => ({
  id, pattern, action: "highlight", matchMode: "wildcard", category: "all", enabled: true, createdAt: 1, updatedAt: 1,
});

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("background-owned storage mutations", () => {
  it("answers a mutation without waiting for AO3 tabs to acknowledge the broadcast", async () => {
    setup();
    const tabsApi = (globalThis as unknown as { chrome: { tabs: { sendMessage: unknown } } }).chrome.tabs;
    const tabSend = vi.fn(() => new Promise<never>(() => {}));
    tabsApi.sendMessage = tabSend;

    await expect(saveSettings({ extensionEnabled: false })).resolves.toMatchObject({ extensionEnabled: false });
    await vi.waitFor(() => expect(tabSend).toHaveBeenCalledWith(1, { type: "SETTINGS_UPDATED" }));
  });

  it("serializes concurrent clients, merges updates and settings, and keeps MV3 response channels open", async () => {
    const { store, channels } = setup();
    const rules = await Promise.all(Array.from({ length: 12 }, (_, index) => addRule(input(`tag-${index}`))));
    expect(store[STORAGE_KEY_RULES]).toHaveLength(12);
    await Promise.all([
      updateRule(rules[0].id, { label: "changed" }),
      updateRule(rules[0].id, { enabled: false }),
      updateRule(rules[1].id, { action: "warn" }),
      saveSettings({ extensionEnabled: false }),
      saveSettings({ hoverButtonEnabled: false }),
      saveSettings({ languagePreference: "en" }),
    ]);
    expect(await listRules()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: rules[0].id, label: "changed", enabled: false }),
      expect.objectContaining({ id: rules[1].id, action: "warn" }),
    ]));
    expect(await getSettings()).toMatchObject({ extensionEnabled: false, hoverButtonEnabled: false, languagePreference: "en" });
    await Promise.all([toggleRule(rules[0].id), toggleRule(rules[0].id), deleteRule(rules[1].id), deleteRules([rules[2].id, rules[3].id]), addRule(input("extra"))]);
    expect(await listRules()).toHaveLength(10);
    expect((await listRules())[0].enabled).toBe(false);
    expect(channels.every((channel) => channel === true)).toBe(true);
  });

  it("rejects every write on read failure, preserves bytes, and recovers after failure and worker restart", async () => {
    const { store, get, set, restart } = setup();
    const rule = await addRule(input("original"));
    await saveSettings({ extensionEnabled: false });
    const snapshot = structuredClone(store);
    set.mockClear();
    get.mockRejectedValue(new Error("read failed"));
    await expect(listRules()).resolves.toEqual([]);
    await expect(getSettings()).resolves.toMatchObject({ extensionEnabled: true });
    const results = await Promise.allSettled([
      addRule(input("new")), updateRule(rule.id, { label: "new" }), deleteRule(rule.id),
      deleteRules([rule.id]), toggleRule(rule.id), saveSettings({ showToast: false }), resetSettings(),
    ]);
    expect(results.every((result) => result.status === "rejected" && result.reason.message === "read failed")).toBe(true);
    expect(set).not.toHaveBeenCalled();
    expect(store).toEqual(snapshot);
    get.mockImplementation(async (key) => structuredClone({ [key]: store[key] }));
    await addRule(input("recovered"));
    restart();
    await addRule(input("after restart"));
    expect(store[STORAGE_KEY_RULES]).toHaveLength(3);
    expect(store[STORAGE_KEY_SETTINGS]).toEqual(snapshot[STORAGE_KEY_SETTINGS]);
  });

  it("does not overwrite malformed stored data or poison the queue after a failed write", async () => {
    const { store, set } = setup();
    store[STORAGE_KEY_RULES] = [{ pattern: "legacy-invalid" }];
    await expect(addRule(input("new"))).rejects.toThrow("Invalid stored rules");
    store[STORAGE_KEY_SETTINGS] = { extensionEnabled: "bad" };
    await expect(saveSettings({ showToast: false })).rejects.toThrow("Invalid extensionEnabled");
    await expect(resetSettings()).rejects.toThrow("Invalid extensionEnabled");
    expect(set).not.toHaveBeenCalled();
    delete store[STORAGE_KEY_RULES];
    set.mockRejectedValueOnce(new Error("write failed"));
    await expect(addRule(input("failed"))).rejects.toThrow("write failed");
    await addRule(input("success"));
    expect((store[STORAGE_KEY_RULES] as Rule[]).map((rule) => rule.patterns)).toEqual([["success"]]);
  });

  it("checks duplicates against the latest data and orders resets with setting patches", async () => {
    setup();
    const results = await Promise.allSettled([addRule(input("same")), addRule(input("same"))]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected"]);
    expect(await listRules()).toHaveLength(1);
    await Promise.all([
      saveSettings({ extensionEnabled: false }),
      resetSettings(),
      saveSettings({ showToast: false }),
    ]);
    expect(await getSettings()).toMatchObject({ extensionEnabled: true, showToast: false });
  });

  it("keeps quick-add appends and rejects an editor save that would drop them", async () => {
    const { store, channels, tabSend } = setup();
    vi.spyOn(Date, "now").mockReturnValue(50);
    const rule = await addRule(input("Drarry"));
    const editorBase = rule.updatedAt;

    // Two quick-adds and an editor save that opened before them, all racing.
    const results = await Promise.allSettled([
      appendPattern(rule.id, "Draco/Harry"),
      appendPattern(rule.id, "HP/DM"),
      saveRuleEdit({ id: rule.id, baseUpdatedAt: editorBase, fields: { ...input("Drarry"), action: "warn" }, movedFrom: [] }),
    ]);

    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled", "rejected"]);
    expect((results[2] as PromiseRejectedResult).reason.message).toBe(`Rule changed: ${rule.id}`);
    // Same millisecond, but updatedAt still moved on with each write.
    expect(store[STORAGE_KEY_RULES]).toEqual([
      expect.objectContaining({ patterns: ["Drarry", "Draco/Harry", "HP/DM"], action: "highlight", updatedAt: 52 }),
    ]);
    expect(channels.every((channel) => channel === true)).toBe(true);
    await vi.waitFor(() => expect(tabSend.mock.calls.filter(([, message]) =>
      (message as { type: string }).type === "RULES_UPDATED")).toHaveLength(3));

    const reloaded = (await listRules())[0];
    await expect(appendPattern(rule.id, "draco/harry")).resolves.toEqual(reloaded);
    expect(tabSend).toHaveBeenCalledTimes(3);
    await expect(saveRuleEdit({ id: rule.id, baseUpdatedAt: reloaded.updatedAt, fields: { ...reloaded, action: "warn" }, movedFrom: [] }))
      .resolves.toMatchObject({ rule: { action: "warn", patterns: ["Drarry", "Draco/Harry", "HP/DM"] } });
  });

  it("moves patterns between rules in one write", async () => {
    const { store, set } = setup();
    const target = await addRule(input("Drarry"));
    const source = await addRule({ ...input("Draco/Harry"), action: "warn" });
    set.mockClear();

    const result = await saveRuleEdit({
      id: target.id,
      baseUpdatedAt: target.updatedAt,
      fields: { ...input("Drarry"), patterns: ["Drarry", "Draco/Harry"] },
      movedFrom: [{ ruleId: source.id, pattern: "Draco/Harry" }],
    });

    expect(result.deletedRuleIds).toEqual([source.id]);
    expect(set).toHaveBeenCalledTimes(1);
    expect(store[STORAGE_KEY_RULES]).toEqual([result.rule]);
  });

  it("migrates legacy rules in the write queue after an update, without broadcasting", async () => {
    const { store, set, install, tabSend } = setup();
    store[STORAGE_KEY_RULES] = [legacy("a", "Drarry"), legacy("b", "Angst")];

    install("update");
    const appended = appendPattern("a", "Draco/Harry");
    await expect(appended).resolves.toMatchObject({ patterns: ["Drarry", "Draco/Harry"] });

    expect(set).toHaveBeenCalledTimes(2);
    expect(store[STORAGE_KEY_RULES]).toEqual([
      expect.objectContaining({ id: "a", patterns: ["Drarry", "Draco/Harry"] }),
      { id: "b", patterns: ["Angst"], action: "highlight", matchMode: "wildcard", category: "all", enabled: true, createdAt: 1, updatedAt: 1 },
    ]);
    await vi.waitFor(() => expect(tabSend).toHaveBeenCalledTimes(1));

    set.mockClear();
    install("update");
    install("install");
    await listRules();
    await addRule(input("after"));
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("leaves damaged rules untouched on update and logs the failure", async () => {
    const { store, set, install } = setup();
    const logError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    store[STORAGE_KEY_RULES] = [legacy("a", "Drarry"), { pattern: "no id" }];
    const snapshot = structuredClone(store);

    install("update");

    await vi.waitFor(() => expect(logError).toHaveBeenCalledWith(
      expect.stringContaining("Background error"),
      expect.objectContaining({ message: expect.stringContaining("Rule migration failed: Invalid stored rules") })
    ));
    expect(set).not.toHaveBeenCalled();
    expect(store).toEqual(snapshot);
  });

  it("fails closed when the background is unavailable", async () => {
    const { set, sendMessage } = setup();
    sendMessage.mockRejectedValue(new Error("worker unavailable"));
    await expect(addRule(input("new"))).rejects.toThrow("worker unavailable");
    expect(set).not.toHaveBeenCalled();
  });
});
