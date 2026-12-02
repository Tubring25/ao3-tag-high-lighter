import type { Rule, Settings } from "../../core/types";
import { setLanguagePreference } from "../../shared/i18n";
import { DEFAULT_SETTINGS } from "../../storage/settingsStorage";
import type { OptionsAppDeps } from "../optionsLogic";
import { renderMobileOptions } from "./mobileApp";

const highlight = createRule({ id: "highlight", patterns: ["Fluff", "Domestic Fluff"] });
const warning = createRule({ id: "warning", patterns: ["Hurt/Comfort", "Angst"], action: "warn", enabled: false });
let container: HTMLElement;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  // jsdom does not implement the dialog methods. Browser layout is checked separately.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
});

afterEach(() => {
  container.remove();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  setLanguagePreference("auto");
  document.documentElement.lang = "";
});

it("uses separate empty and filtered states and keeps the search focused while filtering", async () => {
  const deps = makeDeps([]);
  await renderMobileOptions(container, deps);
  expect(container.querySelector("main")?.textContent).toContain("No rules yet");
  expect(container.querySelector("main")?.textContent).toContain("bottom-right corner");
  click("+ Add rule");
  expect(container.querySelector("h1")?.textContent).toBe("New rule");
  expect(container.querySelector("header button[aria-label=Back]")).not.toBeNull();
  expect(container.querySelector("footer button[type=submit]")?.textContent).toBe("Create");
  setInput("[name=pattern]", "Fluff");
  click("Create");
  await vi.waitFor(() => expect(container.querySelector(".mobile-pattern")?.textContent).toBe("Fluff"));

  const search = findInput("[type=search]");
  search.focus();
  setInput("[type=search]", "No such tag");
  expect(document.activeElement).toBe(search);
  expect(container.querySelector("main")?.textContent).toContain("No matching rules");
  click("Clear filters");
  expect(container.querySelector(".mobile-pattern")?.textContent).toBe("Fluff");
});

it("applies the filter sheet on Done and deletes only the selected visible rules", async () => {
  const deps = makeDeps();
  await renderMobileOptions(container, deps);
  click("Filter");
  findInput('[name="filter-action"][value="warn"]').click();
  expect(container.querySelectorAll(".mobile-rule")).toHaveLength(2);
  click("Done");
  expect(container.querySelectorAll(".mobile-rule")).toHaveLength(1);
  click("Select");
  findInput('[aria-label="Select all visible rules"]').click();
  expect(container.querySelector("h1")?.textContent).toBe("1 selected");
  click("Delete selected (1)");
  await vi.waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Rules"));
  expect(deps.deleteRules).toHaveBeenCalledWith([warning.id]);
  click("Clear filters");
  expect(container.querySelector(".mobile-pattern")?.textContent).toBe("Fluff");
});

it("moves a linked pattern and commits a pending exclusion when saving", async () => {
  const deps = makeDeps();
  await renderMobileOptions(container, deps);
  container.querySelector<HTMLButtonElement>(".mobile-rule-details")!.click();
  const input = findInput("[name=pattern]");
  input.focus();
  setInput("[name=pattern]", "Angst");
  container.querySelector<HTMLElement>(".pattern-suggestions li")!.click();
  expect(container.querySelector(".pattern-merge-note")?.textContent).toContain("Hurt/Comfort");
  container.querySelector("details")!.open = true;
  setInput("[name=excludePattern]", "Fluff and Angst");
  click("Save");
  expect(deps.saveRuleEdit).toHaveBeenCalledWith(expect.objectContaining({
    id: highlight.id,
    baseUpdatedAt: highlight.updatedAt,
    fields: expect.objectContaining({ patterns: ["Fluff", "Domestic Fluff", "Angst"], excludePatterns: ["Fluff and Angst"] }),
    movedFrom: [{ ruleId: warning.id, pattern: "Angst" }],
  }));
  await vi.waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Rules"));
});

it("filters suggestions while an Android keyboard is composing and splits commas after it ends", async () => {
  await renderMobileOptions(container, makeDeps());
  click("+ Add rule");
  const input = findInput("[name=pattern]");
  input.focus();
  const suggestions = () => Array.from(container.querySelectorAll(".pattern-suggestions li"), (item) => item.firstChild?.textContent);
  expect(suggestions()).toHaveLength(4);
  input.value = "Ang";
  input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
  expect(suggestions()).toEqual(["Angst"]);
  input.value = "Slow Burn,Ang";
  input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
  expect(container.querySelector(".pattern-edit")).toBeNull();
  input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  expect(container.querySelector(".pattern-edit")?.textContent).toBe("Slow Burn");
  expect(input.value).toBe("Ang");
});

it("keeps the rule draft when a source rule changes and displays the storage message", async () => {
  const deps = makeDeps();
  vi.mocked(deps.saveRuleEdit).mockRejectedValueOnce(new Error("Source rule changed: warning"));
  await renderMobileOptions(container, deps);
  click("+ Add rule");
  setInput("[name=pattern]", "Slow Burn");
  click("Create");
  await vi.waitFor(() => expect(container.querySelector(".mobile-notice:not([hidden])")?.textContent).toMatch(/source rule/i));
  expect(container.querySelector(".pattern-edit")?.textContent).toBe("Slow Burn");
  expect(container.querySelector("h1")?.textContent).toBe("New rule");
});

it("keeps denied site edits open and requests a replacement before removing the old address", async () => {
  const deps = makeDeps();
  const request = vi.mocked(deps.requestCustomHost);
  request.mockResolvedValueOnce(false);
  await renderMobileOptions(container, deps);
  container.querySelector<HTMLButtonElement>('[aria-label="Settings"]')!.click();
  click("Run on sites");
  click("mirror.example");
  setInput("#mobile-site-address", "new.example");
  click("Save");
  expect(request).toHaveBeenCalledWith("new.example");
  await vi.waitFor(() => expect(container.querySelector(".mobile-notice:not([hidden])")?.textContent).toContain("wasn't granted"));
  expect(deps.removeCustomHosts).not.toHaveBeenCalled();
  expect(findInput("#mobile-site-address").value).toBe("new.example");

  click("Save");
  await vi.waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Run on sites"));
  expect(deps.removeCustomHosts).toHaveBeenCalledWith(["mirror.example"]);
  expect(request.mock.invocationCallOrder.at(-1)!).toBeLessThan(vi.mocked(deps.removeCustomHosts).mock.invocationCallOrder[0]);
  expect(container.querySelector(".mobile-site-list")?.textContent).toContain("new.example");
  expect(container.querySelector(".mobile-site-list")?.textContent).not.toContain("mirror.example");

  click("new.example");
  click("Remove site");
  await vi.waitFor(() => expect(container.querySelector(".mobile-notice:not([hidden])")?.textContent).toContain("new.example removed"));
});

it("saves settings in place and renders the open sheet in the selected language", async () => {
  const deps = makeDeps();
  await renderMobileOptions(container, deps);
  container.querySelector<HTMLButtonElement>('[aria-label="Settings"]')!.click();
  findInput('[name="theme"][value="dark"]').click();
  await vi.waitFor(() => expect(findInput('[name="theme"][value="dark"]').disabled).toBe(false));
  expect(deps.saveSettings).toHaveBeenCalledWith({ themePreference: "dark" });
  findInput('[name="language"][value="zh_CN"]').click();
  await vi.waitFor(() => expect(container.querySelector("dialog[open] h2")?.textContent).toBe("设置"));
  expect(document.documentElement.lang).toBe("zh-CN");
  click("标签样式");
  expect(container.querySelector("h1")?.textContent).toBe("标签样式");
  expect(container.querySelector("footer button[type=submit]")?.textContent).toBe("保存");
});

function click(label: string): void {
  const button = Array.from(container.querySelectorAll("button")).find((node) =>
    (node.textContent === label || node.firstChild?.textContent === label) && !node.hidden);
  expect(button, `button ${label}`).toBeDefined();
  button!.click();
}

function findInput(selector: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(selector);
  expect(input, selector).not.toBeNull();
  return input!;
}

function setInput(selector: string, value: string): void {
  const input = findInput(selector);
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function createRule(patch: Partial<Rule>): Rule {
  return { id: "rule", patterns: ["Fluff"], action: "highlight", matchMode: "exact", category: "all", enabled: true,
    createdAt: 1, updatedAt: 2, ...patch };
}

function makeDeps(initialRules = [highlight, warning]): OptionsAppDeps {
  let rules = [...initialRules];
  let hosts = ["mirror.example"];
  let settings: Settings = { ...DEFAULT_SETTINGS, languagePreference: "en" };
  return {
    listRules: vi.fn(async () => rules),
    saveRuleEdit: vi.fn(async ({ id, fields }) => {
      const rule = createRule({ ...fields, id: id ?? "created" });
      rules = [...rules.filter((entry) => entry.id !== rule.id), rule];
      return { rule, deletedRuleIds: [] };
    }),
    addRulesListener: vi.fn(),
    deleteRule: vi.fn(async () => {}),
    deleteRules: vi.fn(async (ids) => { rules = rules.filter(({ id }) => !ids.includes(id)); }),
    toggleRule: vi.fn(async (id) => createRule({ id })),
    getSettings: vi.fn(async () => settings),
    saveSettings: vi.fn(async (patch: Partial<Settings>) => { settings = { ...settings, ...patch }; return settings; }),
    confirmDelete: vi.fn(() => true),
    confirmBulkDelete: vi.fn(() => true),
    confirmRemoveSites: vi.fn(() => true),
    alertError: vi.fn(),
    listCustomHosts: vi.fn(async () => hosts),
    requestCustomHost: vi.fn(async (host) => { hosts = [...hosts, host]; return true; }),
    removeCustomHosts: vi.fn(async (removed) => { hosts = hosts.filter((host) => !removed.includes(host)); return true; }),
    addCustomHostsListener: vi.fn(),
    logError: vi.fn(),
  };
}
