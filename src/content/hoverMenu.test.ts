import type { ParsedTag, ParsedWork, Rule, Settings } from "../core/types";
import { DEFAULT_ACTION_STYLES } from "../core/actionStyles";
import { requestMutation } from "../storage/mutationClient";
import { mountHoverMenu, unmountHoverMenu, type HoverMenuOptions } from "./hoverMenu";

vi.mock("../storage/mutationClient", () => ({ requestMutation: vi.fn() }));

describe("hoverMenu", () => {
  afterEach(() => {
    unmountHoverMenu();
    document.body.innerHTML = "";
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("supports focus, nearby Tab entry, navigation and Escape without intercepting links", () => {
    vi.useFakeTimers();
    const work = createWork();
    const tag = work.tags[0].element;
    tag.setAttribute("href", "/tags/Slow%20Burn");
    mountHoverMenu([work], createSettings(), createOptions());
    tag.focus();
    expect(getShadowButton()?.hidden).toBe(false);
    expect(tag.getAttribute("aria-description")).toContain("Alt + Arrow Down");
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    tag.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    const click = new Event("click", { bubbles: true, cancelable: true });
    tag.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    tag.dispatchEvent(new FocusEvent("focus"));
    tag.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(getShadowRoot()?.activeElement).toBe(getShadowButton());
    getShadowButton()!.click();
    const items = getMenuOptions();
    expect(getShadowRoot()?.activeElement).toBe(items[0]);
    for (const [key, index] of [["ArrowUp", 2], ["ArrowDown", 0], ["End", 2], ["Home", 0]] as const) {
      getShadowRoot()!.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true }));
      expect(getShadowRoot()?.activeElement).toBe(items[index]);
    }
    tag.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(300);
    expect(getShadowMenu()?.hidden).toBe(false);
    items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
    expect(getShadowMenu()?.hidden).toBe(true);
    expect(document.activeElement).toBe(tag);
    expect(getShadowButton()?.hidden).toBe(true);
    tag.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
    expect(getShadowMenu()?.hidden).toBe(false);
    unmountHoverMenu();
    expect(document.activeElement).toBe(tag);
    expect(tag.hasAttribute("aria-keyshortcuts")).toBe(false);
  });

  it.each(["Disk unavailable", "Duplicate rule: Slow Burn"])("shows accessible failure feedback and retries: %s", async (message) => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const work = createWork();
    const tag = work.tags[0].element;
    tag.setAttribute("href", "/tags/Slow%20Burn");
    const addRule = vi.fn().mockRejectedValueOnce(new Error(message)).mockResolvedValueOnce(createRule());
    const options = createOptions({ addRule });
    mountHoverMenu([work], createSettings(), options);
    tag.focus();
    getShadowButton()!.click();
    const option = getMenuOptions()[0];
    option.click();
    option.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(addRule).toHaveBeenCalledTimes(1);
    expect(option.disabled).toBe(true);
    await flushAsyncHandlers();
    expect(getShadowMenu()?.hidden).toBe(false);
    expect(getShadowMenu()?.querySelector("[role=alert]")?.textContent).toContain(message.startsWith("Duplicate") ? "already exists" : "try saving again");
    expect(option.disabled).toBe(false);
    expect(option.textContent).toContain("Try again");
    expect(getShadowRoot()?.activeElement).toBe(option);
    expect(options.onRuleCreated).not.toHaveBeenCalled();
    option.click();
    await flushAsyncHandlers();
    expect(addRule).toHaveBeenCalledTimes(2);
    expect(options.onRuleCreated).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(tag);
    expect(getShadowMenu()?.hidden).toBe(true);
    errorLog.mockRestore();
  });

  it("restores focus when dismissed during save and isolates a remounted menu", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const work = createWork();
    const tag = work.tags[0].element;
    tag.setAttribute("href", "/tags/example");
    let rejectSave: (error: Error) => void = () => {};
    const addRule = vi.fn(() => new Promise<Rule>((_resolve, reject) => { rejectSave = reject; }));
    mountHoverMenu([work], createSettings(), createOptions({ addRule }));
    tag.focus();
    getShadowButton()!.click();
    getMenuOptions()[0].click();
    expect(getShadowRoot()?.activeElement).toBe(getShadowMenu());
    getShadowMenu()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
    expect(document.activeElement).toBe(tag);
    mountHoverMenu([work], createSettings(), createOptions());
    tag.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
    const active = getShadowRoot()?.activeElement;
    rejectSave(new Error("Old save failed"));
    await flushAsyncHandlers();
    expect(getShadowMenu()?.hidden).toBe(false);
    expect(getShadowMenu()?.querySelector("[role=alert]")?.textContent).toBe("");
    expect(getShadowRoot()?.activeElement).toBe(active);
    errorLog.mockRestore();
  });

  it("does not steal outside focus on dismissal", () => {
    const work = createWork();
    work.tags[0].element.setAttribute("href", "/tags/example");
    mountHoverMenu([work], createSettings(), createOptions());
    work.tags[0].element.focus();
    getShadowButton()!.click();
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    outside.click();
    expect(getShadowMenu()?.hidden).toBe(true);
    expect(document.activeElement).toBe(outside);
  });

  it("does not mount when hover button is disabled", () => {
    const work = createWork();

    mountHoverMenu([work], createSettings({ hoverButtonEnabled: false }), createOptions());

    expect(document.querySelector("#ao3th-hover-host")).toBeNull();
  });

  it("shows the hover button when a tag is hovered", () => {
    const work = createWork();

    mountHoverMenu([work], createSettings(), createOptions());
    work.tags[0].element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));

    const button = getShadowButton();
    expect(button).not.toBeNull();
    expect(button?.hidden).toBe(false);
  });

  it("shows the action menu when the hover button is clicked", () => {
    const work = createWork();

    mountHoverMenu([work], createSettings(), createOptions());
    work.tags[0].element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    getShadowButton()?.click();

    expect(getShadowMenu()?.hidden).toBe(false);
    expect(getShadowButton()?.dataset.ao3thActive).toBe("true");
    expect(getShadowButton()?.getAttribute("aria-expanded")).toBe("true");
    expect(getMenuOptionLabels()).toEqual([
      "Highlight tag",
      "Warn work",
      "Collapse work",
    ]);
  });

  it("uses custom action labels in the quick-add menu", () => {
    const work = createWork();

    mountHoverMenu(
      [work],
      createSettings({
        actionStyles: {
          highlight: {
            label: "Like",
            backgroundColor: "#fff4d8",
            textColor: "#5f3b00",
          },
          warn: {
            label: "Avoid",
            backgroundColor: "#f4e6e3",
            textColor: "#990000",
          },
        },
      }),
      createOptions()
    );
    work.tags[0].element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    getShadowButton()?.click();

    expect(getMenuOptionLabels()).toEqual(["Like tag", "Avoid work", "Collapse work"]);
  });

  it("shows the selected tag context in the action menu", () => {
    const work = createWork();

    mountHoverMenu([work], createSettings(), createOptions());
    work.tags[0].element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    getShadowButton()?.click();

    expect(getShadowRoot()?.querySelector("[data-ao3th-menu-title]")?.textContent).toBe(
      "Add rule for “Slow Burn”"
    );
  });

  it("marks the hovered tag so content CSS can show the inline hover state", () => {
    const work = createWork();

    mountHoverMenu([work], createSettings(), createOptions());
    work.tags[0].element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));

    expect(work.tags[0].element.dataset.ao3thHovered).toBe("true");
  });

  it("hides the menu when Escape is pressed", () => {
    const work = createWork();

    mountHoverMenu([work], createSettings(), createOptions());
    work.tags[0].element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    getShadowButton()?.click();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(getShadowButton()?.hidden).toBe(true);
    expect(getShadowButton()?.dataset.ao3thActive).toBe("false");
    expect(getShadowButton()?.getAttribute("aria-expanded")).toBe("false");
    expect(getShadowMenu()?.hidden).toBe(true);
  });

  it("creates a quick-add rule with the selected action", async () => {
    const work = createWork();
    const addRule = vi.fn(async () => createRule());
    const onRuleCreated = vi.fn();

    mountHoverMenu([work], createSettings(), createOptions({ addRule, onRuleCreated }));
    work.tags[0].element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    getShadowButton()?.click();
    getMenuOptions().find((option) => option.dataset.action === "warn")?.click();
    await flushAsyncHandlers();

    expect(addRule).toHaveBeenCalledWith({
      patterns: ["Slow Burn"],
      action: "warn",
      matchMode: "exact",
      category: "freeform",
      enabled: true,
      source: "quickAdd",
    });
    expect(onRuleCreated).toHaveBeenCalledTimes(1);
  });

  it("keeps the clicked tag locked while the action menu is open", async () => {
    const work = createWork(["Slow Burn", "Major Character Death"]);
    const addRule = vi.fn(async () => createRule());

    mountHoverMenu([work], createSettings(), createOptions({ addRule }));
    work.tags[0].element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    getShadowButton()?.click();

    work.tags[1].element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    getMenuOptions().find((option) => option.dataset.action === "warn")?.click();
    await flushAsyncHandlers();

    expect(addRule).toHaveBeenCalledWith({
      patterns: ["Slow Burn"],
      action: "warn",
      matchMode: "exact",
      category: "freeform",
      enabled: true,
      source: "quickAdd",
    });
    expect(work.tags[0].element.dataset.ao3thHovered).toBeUndefined();
    expect(work.tags[1].element.dataset.ao3thHovered).toBeUndefined();
  });

  it("shows a toast after quick-add succeeds when enabled", async () => {
    const work = createWork();
    const showToast = vi.fn();

    mountHoverMenu([work], createSettings({ showToast: true }), createOptions({ showToast }));
    work.tags[0].element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    getShadowButton()?.click();
    getMenuOptions()[0].click();
    await flushAsyncHandlers();

    expect(showToast).toHaveBeenCalledWith("Rule created: Slow Burn");
  });

  it("unmounts the shadow host", () => {
    const work = createWork();

    mountHoverMenu([work], createSettings(), createOptions());
    expect(document.querySelector("#ao3th-hover-host")).not.toBeNull();

    unmountHoverMenu();

    expect(document.querySelector("#ao3th-hover-host")).toBeNull();
  });
});

describe("hoverMenu touch mode", () => {
  afterEach(() => {
    unmountHoverMenu({ resetPickMode: true });
    document.body.innerHTML = "";
  });

  function mountTouch(work: ParsedWork, options: HoverMenuOptions = createOptions(), settings = createSettings()) {
    mountHoverMenu([work], settings, { ...options, inputMode: "touch" });
  }

  function tapTag(tag: HTMLElement): Event {
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    tag.dispatchEvent(click);
    return click;
  }

  it("shows the floating toggle instead of hover affordances", () => {
    const work = createWork();
    mountTouch(work);

    expect(getTouchToggle()?.hidden).toBe(false);
    expect(getTouchToggle()?.getAttribute("aria-label")).toBe("Pick a tag to add a rule");
    expect(getShadowButton()).toBeNull();
    expect(work.tags[0].element.hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(work.tags[0].element.hasAttribute("aria-description")).toBe(false);
    work.tags[0].element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    expect(work.tags[0].element.dataset.ao3thHovered).toBeUndefined();
  });

  it("lets tag links navigate while pick mode is off", () => {
    const work = createWork();
    mountTouch(work);

    expect(tapTag(work.tags[0].element).defaultPrevented).toBe(false);
    expect(getShadowMenu()?.hidden).toBe(true);
  });

  it("enters pick mode from the toggle", () => {
    const work = createWork(["Slow Burn", "Angst"]);
    mountTouch(work);

    getTouchToggle()!.click();

    expect(getTouchToggle()?.hidden).toBe(true);
    expect(getTouchToggle()?.getAttribute("aria-pressed")).toBe("true");
    expect(getPickBar()?.hidden).toBe(false);
    expect(getPickBar()?.getAttribute("role")).toBe("status");
    expect(getPickBar()?.textContent).toContain("Tap a tag to add a rule.");
    expect(work.tags.map((tag) => tag.element.dataset.ao3thPickable)).toEqual(["true", "true"]);
  });

  it("opens the bottom sheet for a tapped tag in pick mode", () => {
    const work = createWork();
    mountTouch(work);
    getTouchToggle()!.click();

    const click = tapTag(work.tags[0].element);

    expect(click.defaultPrevented).toBe(true);
    expect(getShadowMenu()?.hidden).toBe(false);
    expect(getShadowMenu()?.dataset.ao3thLayout).toBe("sheet");
    expect(getShadowRoot()?.querySelector("[data-ao3th-menu-title]")?.textContent).toContain("Slow Burn");
    expect(getShadowRoot()?.activeElement).toBe(getMenuOptions()[0]);
    expect(getShadowRoot()?.querySelector("[data-ao3th-menu-cancel]")?.textContent).toBe("Cancel");
  });

  it("adds a rule, closes the sheet, and stays in pick mode", async () => {
    const work = createWork();
    const addRule = vi.fn(async () => createRule());
    const options = createOptions({ addRule });
    mountTouch(work, options);
    getTouchToggle()!.click();
    tapTag(work.tags[0].element);

    getMenuOptions().find((option) => option.dataset.action === "hideWork")!.click();
    await flushAsyncHandlers();

    expect(addRule).toHaveBeenCalledWith({
      patterns: ["Slow Burn"],
      action: "hideWork",
      matchMode: "exact",
      category: "freeform",
      enabled: true,
      source: "quickAdd",
    });
    expect(options.onRuleCreated).toHaveBeenCalledTimes(1);
    expect(options.showToast).toHaveBeenCalledWith("Rule created: Slow Burn");
    expect(getShadowMenu()?.hidden).toBe(true);
    expect(getPickBar()?.hidden).toBe(false);
    expect(work.tags[0].element.dataset.ao3thPickable).toBe("true");
  });

  it.each(["cancel", "escape", "outside"])("closes only the sheet on %s", (method) => {
    const work = createWork();
    mountTouch(work);
    getTouchToggle()!.click();
    tapTag(work.tags[0].element);

    if (method === "cancel") getShadowRoot()!.querySelector<HTMLButtonElement>("[data-ao3th-menu-cancel]")!.click();
    if (method === "escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    if (method === "outside") {
      const outside = document.createElement("div");
      document.body.append(outside);
      outside.click();
    }

    expect(getShadowMenu()?.hidden).toBe(true);
    expect(getPickBar()?.hidden).toBe(false);
    expect(getTouchToggle()?.hidden).toBe(true);
    expect(work.tags[0].element.dataset.ao3thPickable).toBe("true");
  });

  it("leaves pick mode with Done", () => {
    const work = createWork();
    mountTouch(work);
    getTouchToggle()!.click();
    tapTag(work.tags[0].element);

    getShadowRoot()!.querySelector<HTMLButtonElement>("[data-ao3th-pick-done]")!.click();

    expect(getShadowMenu()?.hidden).toBe(true);
    expect(getPickBar()?.hidden).toBe(true);
    expect(getTouchToggle()?.hidden).toBe(false);
    expect(getTouchToggle()?.getAttribute("aria-pressed")).toBe("false");
    expect(work.tags[0].element.hasAttribute("data-ao3th-pickable")).toBe(false);
    expect(tapTag(work.tags[0].element).defaultPrevented).toBe(false);
  });

  it("keeps pick mode across a plain remount and resets it on request", () => {
    const work = createWork();
    mountTouch(work);
    getTouchToggle()!.click();

    unmountHoverMenu();
    expect(work.tags[0].element.hasAttribute("data-ao3th-pickable")).toBe(false);
    mountTouch(work);
    expect(getPickBar()?.hidden).toBe(false);
    expect(work.tags[0].element.dataset.ao3thPickable).toBe("true");

    unmountHoverMenu({ resetPickMode: true });
    mountTouch(work);
    expect(getPickBar()?.hidden).toBe(true);
    expect(getTouchToggle()?.hidden).toBe(false);
  });

  it("resets pick mode when mounted in pointer mode", () => {
    const work = createWork();
    mountTouch(work);
    getTouchToggle()!.click();

    mountHoverMenu([work], createSettings(), { ...createOptions(), inputMode: "pointer" });
    mountTouch(work);

    expect(getPickBar()?.hidden).toBe(true);
  });

  it("keeps the sheet open when the page scrolls", () => {
    const work = createWork();
    mountTouch(work);
    getTouchToggle()!.click();
    tapTag(work.tags[0].element);

    window.dispatchEvent(new Event("scroll"));

    expect(getShadowMenu()?.hidden).toBe(false);
  });

  it("marks the document root only while mounted in touch mode", () => {
    const work = createWork();
    mountTouch(work);
    expect(document.documentElement.dataset.ao3thTouchUi).toBe("true");

    unmountHoverMenu();
    expect(document.documentElement.hasAttribute("data-ao3th-touch-ui")).toBe(false);

    mountHoverMenu([work], createSettings(), { ...createOptions(), inputMode: "pointer" });
    expect(document.documentElement.hasAttribute("data-ao3th-touch-ui")).toBe(false);
  });

  it("renders nothing and resets pick mode when quick-add is disabled", () => {
    const work = createWork();
    mountTouch(work);
    getTouchToggle()!.click();

    mountTouch(work, createOptions(), createSettings({ hoverButtonEnabled: false }));
    expect(document.querySelector("#ao3th-hover-host")).toBeNull();
    expect(document.documentElement.hasAttribute("data-ao3th-touch-ui")).toBe(false);

    mountTouch(work);
    expect(getPickBar()?.hidden).toBe(true);
    expect(getTouchToggle()?.hidden).toBe(false);
  });

  it("shows the existing retry feedback when a touch quick-add fails", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const work = createWork();
    const addRule = vi.fn().mockRejectedValueOnce(new Error("Disk unavailable"));
    mountTouch(work, createOptions({ addRule }));
    getTouchToggle()!.click();
    tapTag(work.tags[0].element);

    getMenuOptions()[0].click();
    await flushAsyncHandlers();

    expect(getShadowMenu()?.hidden).toBe(false);
    expect(getShadowMenu()?.querySelector("[role=alert]")?.textContent).toContain("try saving again");
    expect(getMenuOptions()[0].textContent).toContain("Try again");
    errorLog.mockRestore();
  });
});

describe("hoverMenu join existing rule screen", () => {
  afterEach(() => {
    unmountHoverMenu();
    document.body.innerHTML = "";
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.mocked(requestMutation).mockReset();
  });

  const fluff = () => createRule({ id: "fluff", patterns: ["Fluff"] });
  const burn = () => createRule({ id: "burn", patterns: ["Burn Notice", "Slow Fire"], action: "warn" });
  const fullRule = () => createRule({ id: "full", patterns: Array.from({ length: 20 }, (_, index) => `Item ${index}`) });

  function openJoin(rules: Rule[], overrides: Partial<HoverMenuOptions> = {}, tagText = "Slow Burn"): { options: HoverMenuOptions; tag: HTMLElement } {
    const work = createWork([tagText]);
    const options = createOptions({ getRules: () => rules, appendPattern: vi.fn(async () => createRule()), ...overrides });
    mountHoverMenu([work], createSettings(), options);
    const tag = work.tags[0].element;
    tag.setAttribute("href", "/tags/example");
    tag.focus();
    getShadowButton()!.click();
    getJoinOpen()!.click();
    return { options, tag };
  }

  it("offers the entry only on desktop and only when rules are provided", () => {
    const work = createWork();
    mountHoverMenu([work], createSettings(), createOptions());
    work.tags[0].element.focus();
    getShadowButton()!.click();
    expect(getJoinOpen()).toBeNull();
    expect(getMenuOptions()).toHaveLength(3);
    unmountHoverMenu();

    mountHoverMenu([work], createSettings(), createOptions({ getRules: () => [fluff()], inputMode: "touch" }));
    getTouchToggle()!.click();
    work.tags[0].element.click();
    expect(getShadowMenu()?.hidden).toBe(false);
    expect(getJoinOpen()).toBeNull();
    expect(getJoinSearch()).toBeNull();
  });

  it("shows the entry as the last menu option and keeps the three actions", () => {
    const work = createWork();
    mountHoverMenu([work], createSettings(), createOptions({ getRules: () => [] }));
    work.tags[0].element.focus();
    getShadowButton()!.click();
    expect(getMenuOptions()).toHaveLength(4);
    expect(getMenuOptions()[3]).toBe(getJoinOpen());
    expect(getJoinOpen()?.textContent).toContain("Add to existing rule");
    expect(getMenuOptions().slice(0, 3).map((option) => option.dataset.action)).toEqual(["highlight", "warn", "hideWork"]);
  });

  it("opens the second screen as a dialog with the search field focused", () => {
    openJoin([fluff()]);
    const menu = getShadowMenu()!;
    expect(menu.dataset.ao3thScreen).toBe("join");
    expect(menu.getAttribute("role")).toBe("dialog");
    expect(menu.getAttribute("aria-label")).toBe("Add to existing rule");
    expect(getScreenPanel("actions")?.hidden).toBe(true);
    expect(getScreenPanel("join")?.hidden).toBe(false);
    expect(getShadowRoot()?.activeElement).toBe(getJoinSearch());
    expect(getJoinSearch()?.type).toBe("search");
    expect(getJoinSearch()?.getAttribute("aria-label")).toBe("Search patterns");
    expect(getJoinRows()).toHaveLength(1);
    expect(getJoinRows()[0].dataset.ruleId).toBe("fluff");
  });

  it("describes each rule by its first pattern, action label and pattern count", () => {
    openJoin([fluff(), burn()]);
    const rows = getJoinRows();
    expect(rows.map((row) => row.querySelector("[data-ao3th-join-rule-name]")?.textContent)).toEqual(["Burn Notice", "Fluff"]);
    expect(rows.map((row) => row.querySelector("[data-ao3th-join-rule-meta]")?.textContent)).toEqual([
      "Warning · 2 patterns",
      "Highlight · 1 patterns",
    ]);
  });

  it("leaves out ineligible rules and lists at most five", () => {
    const rules = [
      createRule({ id: "same-match", patterns: ["Slow Burn"], action: "warn" }),
      createRule({ id: "other-category", patterns: ["Gen"], category: "character" }),
      createRule({ id: "wildcard-hit", patterns: ["Slow*"], matchMode: "wildcard", action: "hideWork" }),
      ...Array.from({ length: 7 }, (_, index) => createRule({ id: `ok-${index}`, patterns: [`Open ${index}`] })),
    ];
    openJoin(rules);
    expect(getJoinRows().map((row) => row.dataset.ruleId)).toEqual(["ok-0", "ok-1", "ok-2", "ok-3", "ok-4"]);
  });

  it("does not offer a rule when another rule with the same action, mode and category holds the text", () => {
    openJoin([createRule({ id: "holder", patterns: ["Slow Burn"], enabled: false, excludePatterns: ["burn"] }), fluff()]);
    expect(getJoinRows()).toEqual([]);
    expect(getJoinEmpty()).not.toBeNull();
  });

  it("shows a full rule but disables it", () => {
    openJoin([fullRule(), fluff()]);
    const rows = getJoinRows();
    expect(rows.map((row) => row.dataset.ruleId)).toEqual(["fluff", "full"]);
    expect(rows[1].disabled).toBe(true);
    expect(rows[1].querySelector("[data-ao3th-join-rule-meta]")?.textContent).toBe("Highlight · Full");
    expect(rows[0].disabled).toBe(false);
  });

  it("ranks rules by words shared with the tag", () => {
    openJoin([fluff(), createRule({ id: "slow", patterns: ["Slow Dance"] }), createRule({ id: "both", patterns: ["Slow", "Burn Notice"], action: "warn" })]);
    expect(getJoinRows().map((row) => row.dataset.ruleId)).toEqual(["both", "slow", "fluff"]);
  });

  it("reads the rules at the moment the screen opens", () => {
    const rules = [fluff()];
    const work = createWork();
    work.tags[0].element.setAttribute("href", "/tags/example");
    mountHoverMenu([work], createSettings(), createOptions({ getRules: () => rules }));
    work.tags[0].element.focus();
    getShadowButton()!.click();
    getJoinOpen()!.click();
    expect(getJoinRows()).toHaveLength(1);
    getJoinBack()!.click();
    rules.push(createRule({ id: "late", patterns: ["Late"] }));
    getJoinOpen()!.click();
    expect(getJoinRows()).toHaveLength(2);
  });

  it("filters the list as you type and explains an empty result", () => {
    openJoin([fluff(), burn()]);
    typeSearch("fire");
    expect(getJoinRows().map((row) => row.dataset.ruleId)).toEqual(["burn"]);
    typeSearch("nothing here");
    expect(getJoinRows()).toEqual([]);
    expect(getJoinEmpty()?.textContent).toBe("No rules found");
    typeSearch("");
    expect(getJoinRows()).toHaveLength(2);
  });

  it("says there is nothing to join when no rule can take the tag", () => {
    openJoin([]);
    expect(getJoinEmpty()?.textContent).toBe("No rules to add to");
    expect(getJoinEmpty()?.getAttribute("role")).toBe("status");
  });

  it("goes back to the actions, restores the menu role and clears the search", () => {
    openJoin([fluff()]);
    typeSearch("flu");
    getJoinBack()!.click();
    const menu = getShadowMenu()!;
    expect(menu.dataset.ao3thScreen).toBe("actions");
    expect(menu.getAttribute("role")).toBe("menu");
    expect(menu.getAttribute("aria-label")).toBe("Quick add tag rule");
    expect(getScreenPanel("actions")?.hidden).toBe(false);
    expect(getScreenPanel("join")?.hidden).toBe(true);
    expect(getJoinSearch()?.value).toBe("");
    expect(getShadowRoot()?.activeElement).toBe(getJoinOpen());
  });

  it("starts on the actions screen again after the menu is closed", () => {
    const { tag } = openJoin([fluff()]);
    getShadowMenu()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
    expect(getShadowMenu()?.hidden).toBe(true);
    expect(document.activeElement).toBe(tag);
    tag.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
    expect(getShadowMenu()?.hidden).toBe(false);
    expect(getShadowMenu()?.dataset.ao3thScreen).toBe("actions");
    expect(getShadowMenu()?.getAttribute("role")).toBe("menu");
    expect(getShadowRoot()?.activeElement).toBe(getMenuOptions()[0]);
  });

  it("moves between the search field and enabled rules with the arrow keys", () => {
    openJoin([fluff(), createRule({ id: "second", patterns: ["Second"] }), fullRule()]);
    const press = (key: string) =>
      getShadowRoot()!.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true }));
    const [first, second] = getJoinRows();
    expect(getShadowRoot()?.activeElement).toBe(getJoinSearch());
    press("ArrowDown");
    expect(getShadowRoot()?.activeElement).toBe(first);
    press("ArrowDown");
    expect(getShadowRoot()?.activeElement).toBe(second);
    press("ArrowDown");
    expect(getShadowRoot()?.activeElement).toBe(getJoinSearch());
    press("ArrowUp");
    expect(getShadowRoot()?.activeElement).toBe(second);
  });

  it("leaves Tab, Home and End to the search field", () => {
    openJoin([fluff()]);
    for (const key of ["Home", "End"]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
      getJoinSearch()!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(getShadowMenu()?.hidden).toBe(false);
    expect(getShadowMenu()?.dataset.ao3thScreen).toBe("join");
  });

  it("appends the tag text to the chosen rule, then closes and refreshes", async () => {
    const appendPattern = vi.fn(async () => createRule());
    const { options, tag } = openJoin([fluff(), burn()], { appendPattern });
    getJoinRows().find((row) => row.dataset.ruleId === "fluff")!.click();
    await flushAsyncHandlers();
    expect(appendPattern).toHaveBeenCalledOnce();
    expect(appendPattern).toHaveBeenCalledWith("fluff", "Slow Burn");
    expect(options.onRuleCreated).toHaveBeenCalledTimes(1);
    expect(options.showToast).toHaveBeenCalledWith("Added to “Fluff”");
    expect(getShadowMenu()?.hidden).toBe(true);
    expect(document.activeElement).toBe(tag);
    expect(options.addRule).not.toHaveBeenCalled();
  });

  it("sends appendPattern through the storage mutation by default", async () => {
    vi.mocked(requestMutation).mockResolvedValue(createRule());
    const { options } = openJoin([fluff()], { appendPattern: undefined });
    getJoinRows()[0].click();
    await flushAsyncHandlers();
    expect(requestMutation).toHaveBeenCalledWith("appendPattern", "fluff", "Slow Burn");
    expect(options.onRuleCreated).toHaveBeenCalledTimes(1);
  });

  it("skips the toast when toasts are disabled", async () => {
    const work = createWork();
    const options = createOptions({ getRules: () => [fluff()], appendPattern: vi.fn(async () => createRule()) });
    work.tags[0].element.setAttribute("href", "/tags/example");
    mountHoverMenu([work], createSettings({ showToast: false }), options);
    work.tags[0].element.focus();
    getShadowButton()!.click();
    getJoinOpen()!.click();
    getJoinRows()[0].click();
    await flushAsyncHandlers();
    expect(options.onRuleCreated).toHaveBeenCalledTimes(1);
    expect(options.showToast).not.toHaveBeenCalled();
  });

  it("ignores clicks on a full rule", async () => {
    const appendPattern = vi.fn(async () => createRule());
    openJoin([fullRule()], { appendPattern });
    const row = getJoinRows()[0];
    row.click();
    row.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await flushAsyncHandlers();
    expect(appendPattern).not.toHaveBeenCalled();
    expect(getShadowMenu()?.hidden).toBe(false);
  });

  it("submits once while saving and locks the screen until it finishes", async () => {
    let finish: (rule: Rule) => void = () => {};
    const appendPattern = vi.fn(() => new Promise<Rule>((resolve) => { finish = resolve; }));
    const { options } = openJoin([fluff(), burn()], { appendPattern });
    const [first, second] = getJoinRows();
    second.click();
    first.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(appendPattern).toHaveBeenCalledTimes(1);
    expect(getShadowMenu()?.getAttribute("aria-busy")).toBe("true");
    expect(getJoinSearch()?.disabled).toBe(true);
    expect(getJoinBack()?.disabled).toBe(true);
    expect(getJoinRows().every((row) => row.disabled)).toBe(true);
    getJoinBack()!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(getShadowMenu()?.dataset.ao3thScreen).toBe("join");
    finish(createRule());
    await flushAsyncHandlers();
    expect(options.onRuleCreated).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Rule full: burn", "That rule is full. Pick another rule."],
    ["Duplicate rule: Slow Burn", "already exists"],
    ["Disk unavailable", "try saving again"],
  ])("keeps the screen open with feedback when the save fails: %s", async (message, expected) => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const appendPattern = vi.fn().mockRejectedValueOnce(new Error(message)).mockResolvedValueOnce(createRule());
    const { options } = openJoin([fluff(), fullRule()], { appendPattern });
    const row = getJoinRows()[0];
    row.click();
    await flushAsyncHandlers();
    expect(getShadowMenu()?.hidden).toBe(false);
    expect(getShadowMenu()?.dataset.ao3thScreen).toBe("join");
    expect(getShadowMenu()?.querySelector("[role=alert]")?.textContent).toContain(expected);
    expect(getShadowMenu()?.getAttribute("aria-busy")).toBe("false");
    expect(row.disabled).toBe(false);
    expect(getJoinSearch()?.disabled).toBe(false);
    expect(getJoinRows()[1].disabled).toBe(true);
    expect(getShadowRoot()?.activeElement).toBe(row);
    expect(options.onRuleCreated).not.toHaveBeenCalled();
    row.click();
    await flushAsyncHandlers();
    expect(appendPattern).toHaveBeenCalledTimes(2);
    expect(getShadowMenu()?.hidden).toBe(true);
    errorLog.mockRestore();
  });

  it("clears an old error when going back", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    openJoin([fluff()], { appendPattern: vi.fn().mockRejectedValue(new Error("Disk unavailable")) });
    getJoinRows()[0].click();
    await flushAsyncHandlers();
    expect(getShadowMenu()?.querySelector("[role=alert]")?.textContent).not.toBe("");
    getJoinBack()!.click();
    expect(getShadowMenu()?.querySelector("[role=alert]")?.textContent).toBe("");
    errorLog.mockRestore();
  });

  it("does not touch a remounted menu when an old save finishes", async () => {
    let finish: (rule: Rule) => void = () => {};
    const appendPattern = vi.fn(() => new Promise<Rule>((resolve) => { finish = resolve; }));
    const { options, tag } = openJoin([fluff()], { appendPattern });
    getJoinRows()[0].click();
    getShadowMenu()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
    mountHoverMenu([createWork()], createSettings(), createOptions({ getRules: () => [fluff()] }));
    tag.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
    finish(createRule());
    await flushAsyncHandlers();
    expect(options.onRuleCreated).toHaveBeenCalledTimes(1);
    expect(getJoinSearch()).not.toBeNull();
  });
});

function getJoinOpen(): HTMLButtonElement | null {
  return getShadowRoot()?.querySelector<HTMLButtonElement>("[data-ao3th-join-open]") ?? null;
}

function getJoinBack(): HTMLButtonElement | null {
  return getShadowRoot()?.querySelector<HTMLButtonElement>("[data-ao3th-join-back]") ?? null;
}

function getJoinSearch(): HTMLInputElement | null {
  return getShadowRoot()?.querySelector<HTMLInputElement>("[data-ao3th-join-search]") ?? null;
}

function getJoinRows(): HTMLButtonElement[] {
  return Array.from(getShadowRoot()?.querySelectorAll<HTMLButtonElement>("[data-ao3th-join-rule]") ?? []);
}

function getJoinEmpty(): HTMLElement | null {
  return getShadowRoot()?.querySelector<HTMLElement>("[data-ao3th-join-empty]") ?? null;
}

function getScreenPanel(screen: string): HTMLElement | null {
  return getShadowRoot()?.querySelector<HTMLElement>(`[data-ao3th-screen-panel=${screen}]`) ?? null;
}

function typeSearch(value: string): void {
  const search = getJoinSearch()!;
  search.value = value;
  search.dispatchEvent(new Event("input", { bubbles: true }));
}

function getTouchToggle(): HTMLButtonElement | null {
  return getShadowRoot()?.querySelector<HTMLButtonElement>("[data-ao3th-touch-toggle]") ?? null;
}

function getPickBar(): HTMLElement | null {
  return getShadowRoot()?.querySelector<HTMLElement>("[data-ao3th-pick-bar]") ?? null;
}

function createOptions(overrides: Partial<HoverMenuOptions> = {}): HoverMenuOptions {
  return {
    addRule: vi.fn(async () => createRule()),
    onRuleCreated: vi.fn(),
    showToast: vi.fn(),
    ...overrides,
  };
}

function createSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    extensionEnabled: true,
    hoverButtonEnabled: true,
    showToast: true,
    hideWorkMode: "collapse",
    enableOnWorkDetailPage: true,
    languagePreference: "auto",
    themePreference: "auto",
    actionStyles: DEFAULT_ACTION_STYLES,
    ...overrides,
  };
}

function createRule(overrides: Partial<Rule> = {}): Rule {
  return {
    id: "rule-1",
    patterns: ["Slow Burn"],
    action: "highlight",
    matchMode: "exact",
    category: "freeform",
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function createWork(tagTexts: string[] = ["Slow Burn"]): ParsedWork {
  const element = document.createElement("article");
  const tags = tagTexts.map((text, index) => {
    const tagElement = document.createElement("a");
    tagElement.textContent = text;
    document.body.appendChild(tagElement);
    return createTag(tagElement, { id: `tag-${index + 1}`, text, normalizedText: text.toLowerCase() });
  });
  document.body.prepend(element);

  return {
    id: "work-1",
    element,
    tags,
  };
}

function createTag(element: HTMLElement, overrides: Partial<ParsedTag> = {}): ParsedTag {
  return {
    id: "tag-1",
    text: "Slow Burn",
    normalizedText: "slow burn",
    category: "freeform",
    element,
    workId: "work-1",
    ...overrides,
  };
}

function getShadowRoot(): ShadowRoot | null {
  return document.querySelector("#ao3th-hover-host")?.shadowRoot ?? null;
}

function getShadowButton(): HTMLButtonElement | null {
  return getShadowRoot()?.querySelector<HTMLButtonElement>("[data-ao3th-hover-button]") ?? null;
}

function getShadowMenu(): HTMLElement | null {
  return getShadowRoot()?.querySelector<HTMLElement>("[data-ao3th-hover-menu]") ?? null;
}

function getMenuOptions(): HTMLButtonElement[] {
  return Array.from(
    getShadowRoot()?.querySelectorAll<HTMLButtonElement>("[data-ao3th-menu-option]") ?? []
  );
}

function getMenuOptionLabels(): string[] {
  return getMenuOptions().map((option) => option.textContent ?? "");
}

async function flushAsyncHandlers(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}
