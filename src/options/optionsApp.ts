import type {
  CustomizableRuleAction,
  LanguagePreference,
  ThemePreference,
  MatchMode,
  Rule,
  RuleAction,
  RuleActionStyles,
  Settings,
  TagCategory,
} from "../core/types";
import { ACTION_STYLE_PRESETS, resolveDarkActionColors } from "../core/actionStyles";
import { applyActionColors } from "../shared/actionColors";
import { deriveDarkColors } from "../core/color";
import { cleanPatternList, MAX_RULE_EXCLUDE_PATTERNS, MAX_RULE_PATTERNS, patternKey, splitPatternInput } from "../core/rulePatterns";
import { LOG_PREFIX, STORAGE_KEY_RULES } from "../shared/constants";
import { createPatternField, type PatternChip } from "./patternField";
import { AO3_HOST, getCustomHosts, parseCustomHostInput, toCustomOriginPattern } from "../shared/customHosts";
import { getExtensionApi } from "../shared/extensionApi";
import { FEEDBACK_URL } from "../shared/links";
import { formatRuleSaveError } from "../shared/ruleError";
import {
  getLocalizedActionLabel,
  getLocalizedCustomizableActionLabel,
  getLocalizedPresetName,
  applyDocumentLanguage,
  setLanguagePreference,
  t,
} from "../shared/i18n";
import {
  saveRuleEdit as defaultSaveRuleEdit,
  deleteRule as defaultDeleteRule,
  deleteRules as defaultDeleteRules,
  listRules as defaultListRules,
  toggleRule as defaultToggleRule,
  type SaveRuleEditInput,
} from "../storage/ruleStorage";
import {
  getSettings as defaultGetSettings,
  saveSettings as defaultSaveSettings,
} from "../storage/settingsStorage";

type RuleFields = SaveRuleEditInput["fields"];
interface RuleDraft {
  fields: RuleFields;
  patterns: PatternChip[];
  pendingPattern: string;
  pendingExclude: string;
  editingPattern?: number;
  editingExclude?: number;
  exclusionsOpen: boolean;
  baseUpdatedAt?: number;
}
type ActionFilter = RuleAction | "all";
type CategoryFilter = TagCategory | "all-categories";
type StatusFilter = "all" | "enabled" | "disabled";
type EditorMode = "create" | "edit" | "styles";
type SiteMessage = { tone: "success" | "error"; text: string };

export interface OptionsAppDeps {
  listRules(): Promise<Rule[]>;
  saveRuleEdit(input: SaveRuleEditInput): Promise<{ rule: Rule; deletedRuleIds: string[] }>;
  addRulesListener(callback: () => void): void;
  deleteRule(id: string): Promise<void>;
  deleteRules(ids: readonly string[]): Promise<void>;
  toggleRule(id: string): Promise<Rule>;
  getSettings(): Promise<Settings>;
  saveSettings(patch: Partial<Settings>): Promise<Settings>;
  confirmDelete(rule: Rule): boolean;
  confirmBulkDelete(count: number): boolean;
  confirmRemoveSites(hosts: readonly string[]): boolean;
  alertError(message: string): void;
  listCustomHosts(): Promise<string[]>;
  requestCustomHost(host: string): Promise<boolean>;
  removeCustomHosts(hosts: readonly string[]): Promise<boolean>;
  addCustomHostsListener(callback: () => void): void;
  logError(error: unknown): void;
}

interface ChromeLike {
  runtime?: { onMessage?: { addListener(callback: (message: unknown) => void): void } };
  storage?: { onChanged?: { addListener(callback: (changes: Record<string, unknown>, area: string) => void): void } };
  permissions?: {
    getAll(): Promise<{ origins?: string[] }>;
    request(permissions: { origins: string[] }): Promise<boolean>;
    remove(permissions: { origins: string[] }): Promise<boolean>;
    onAdded?: { addListener(callback: () => void): void };
    onRemoved?: { addListener(callback: () => void): void };
  };
}

const ACTIONS: readonly RuleAction[] = ["highlight", "warn", "hideWork"];
const MATCH_MODES: readonly MatchMode[] = ["exact", "contains", "word", "wildcard"];
const CATEGORIES: readonly TagCategory[] = ["all", "relationship", "character", "freeform"];

export async function renderOptionsApp(
  container: HTMLElement,
  deps: OptionsAppDeps = createRealDeps()
): Promise<void> {
  let allRules = await deps.listRules();
  let settings = await deps.getSettings();
  let customHosts = await listCustomHostsSafely();
  let filterText = "";
  let filterAction: ActionFilter = "all";
  let filterCategory: CategoryFilter = "all-categories";
  let filterStatus: StatusFilter = "all";
  let editorMode: EditorMode = "create";
  let selectedRuleId: string | null = null;
  let selectedRuleIds = new Set<string>();
  let editorOpen = false;
  let ruleListScrollTop = 0;
  const ruleDrafts = new Map<string, RuleDraft>();
  let refreshRequested = false;
  let refreshRunning = false;
  let updateEditorPreview: (() => void) | undefined;
  let storagePending = false;
  let storageError = "";
  const disabledControls = new Map<HTMLInputElement | HTMLSelectElement | HTMLButtonElement, boolean>();
  let sitesOpen = false;
  let siteFilterText = "";
  let selectedHosts = new Set<string>();
  let siteEditorOpen = false;
  let editingHost: string | null = null;
  let siteDraft = "";
  // Page-level results (removals, saved edits) vs. form feedback shown beside the input.
  let siteMessage: SiteMessage | null = null;
  let siteFormMessage: SiteMessage | null = null;
  let sitePending = false;

  setLanguagePreference(settings.languagePreference);
  applyDocumentLanguage();
  container.addEventListener("click", closeEditorOnOutsideClick);
  deps.addCustomHostsListener(() => {
    // Picks up access granted or revoked from the browser's own extension settings.
    void listCustomHostsSafely().then((hosts) => {
      if (sitePending || hosts.join("\n") === customHosts.join("\n")) return;
      customHosts = hosts;
      if (sitesOpen) renderPage();
    });
  });
  deps.addRulesListener(() => {
    refreshRequested = true;
    void refreshRules();
  });
  renderPage();

  async function refreshRules(): Promise<void> {
    if (!refreshRequested || refreshRunning || storagePending) return;
    refreshRequested = false;
    refreshRunning = true;
    try {
      const latest = await deps.listRules();
      if (storagePending || refreshRequested) {
        refreshRequested = true;
        return;
      }
      allRules = latest;
      syncSelectedRuleIds();
      if (sitesOpen) return;
      const keepDraft = selectedRuleId ? ruleDrafts.has(selectedRuleId) : ruleDrafts.has("create");
      if (editorOpen && selectedRuleId && !keepDraft && !allRules.some(({ id }) => id === selectedRuleId)) {
        closeEditor();
      }
      renderFilteredRules(true, editorMode !== "styles" && !keepDraft);
      if (keepDraft && editorOpen && editorMode !== "styles") updateEditorPreview?.();
    } catch (error) {
      deps.logError(error);
    } finally {
      refreshRunning = false;
      if (refreshRequested && !storagePending) void refreshRules();
    }
  }

  function renderPage(): void {
    syncSelectedRuleIds();
    syncSiteState();
    container.textContent = "";

    const shell = document.createElement("main");
    shell.className = "options-shell";
    shell.dataset.optionsShell = "true";

    const workspace = document.createElement("section");
    workspace.className = "options-workspace";
    workspace.append(createSidebar(), sitesOpen ? createSitesPage() : createManagerPanel());
    shell.appendChild(workspace);

    const errorNotice = document.createElement("p");
    errorNotice.dataset.optionsError = "true";
    errorNotice.id = "options-storage-error";
    errorNotice.setAttribute("role", "alert");
    errorNotice.textContent = storageError;
    errorNotice.hidden = !storageError;
    shell.prepend(errorNotice);
    container.appendChild(shell);
    syncStoragePending();
    restoreRuleListScroll();
  }

  function createSidebar(): HTMLElement {
    const sidebar = document.createElement("aside");
    sidebar.className = "options-sidebar";

    const brand = document.createElement("div");
    brand.className = "options-brand";
    const brandName = document.createElement("strong");
    brandName.append("AO3 Tag", document.createElement("br"), "Highlighter");
    brand.appendChild(brandName);

    const nav = document.createElement("nav");
    nav.className = "options-nav";
    const navItems: Array<[string, StatusFilter, string]> = [
      [t("optionsRules"), "all", `${allRules.length}`],
      [t("optionsNavEnabled"), "enabled", `${allRules.filter((rule) => rule.enabled).length}`],
      [t("optionsNavPaused"), "disabled", `${allRules.filter((rule) => !rule.enabled).length}`],
    ];
    for (const [label, status, value] of navItems) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = !sitesOpen && status === filterStatus ? "options-nav-item is-active" : "options-nav-item";
      item.dataset.sidebarStatusFilter = status;
      const itemLabel = document.createElement("span");
      itemLabel.textContent = label;
      const itemValue = document.createElement("strong");
      itemValue.textContent = value;
      item.append(itemLabel, itemValue);
      item.addEventListener("click", () => {
        rememberRuleListScroll();
        sitesOpen = false;
        filterStatus = status;
        closeEditorIfSelectionIsFilteredOut();
        renderPage();
      });
      nav.appendChild(item);
    }

    const sitesButton = document.createElement("button");
    sitesButton.type = "button";
    sitesButton.className = sitesOpen ? "options-nav-item is-active" : "options-nav-item";
    sitesButton.dataset.optionsSites = "true";
    sitesButton.dataset.optionsEditorActivator = "true";
    sitesButton.textContent = t("optionsSites");
    if (sitesOpen) sitesButton.setAttribute("aria-current", "page");
    sitesButton.setAttribute("aria-controls", "options-sites-page");
    sitesButton.addEventListener("click", openSitesPage);
    nav.appendChild(sitesButton);

    const note = document.createElement("p");
    note.className = "options-sidebar-note";
    note.textContent = t("optionsSavedInBrowser");

    const preferences = document.createElement("div");
    preferences.className = "options-sidebar-settings";
    preferences.append(createLanguageSetting(), createThemeSetting());

    const feedback = document.createElement("a");
    feedback.className = "options-feedback-link";
    feedback.dataset.optionsFeedback = "true";
    feedback.href = FEEDBACK_URL;
    feedback.target = "_blank";
    feedback.rel = "noopener noreferrer";
    feedback.textContent = t("optionsFeedback");

    const footer = document.createElement("div");
    footer.className = "options-sidebar-footer";
    footer.append(note, feedback);

    sidebar.append(brand, nav, preferences, footer);
    return sidebar;
  }

  function createLanguageSetting(): HTMLElement {
    const control = document.createElement("label");
    control.className = "options-language-control";
    control.dataset.optionsSidebarControl = "true";

    const label = document.createElement("span");
    label.className = "options-language-label";
    label.textContent = t("languageLabel");

    const select = document.createElement("select");
    select.dataset.optionsLanguage = "true";
    appendOption(select, "auto", t("languageAuto"));
    appendOption(select, "en", t("languageEnglish"));
    appendOption(select, "zh_CN", t("languageChineseSimplified"));
    select.value = settings.languagePreference;
    select.addEventListener("change", () => {
      const languagePreference = select.value as LanguagePreference;
      void withStorageErrorHandling(async () => {
        settings = await deps.saveSettings({ languagePreference });
        setLanguagePreference(settings.languagePreference);
        applyDocumentLanguage();
        renderPage();
      });
    });

    control.append(label, select);
    return control;
  }

  function createThemeSetting(): HTMLElement {
    const control = document.createElement("label");
    control.className = "options-language-control";
    control.dataset.optionsSidebarControl = "true";

    const label = document.createElement("span");
    label.className = "options-language-label";
    label.textContent = t("themeLabel");

    const select = document.createElement("select");
    select.dataset.optionsTheme = "true";
    appendOption(select, "auto", t("themeAuto"));
    appendOption(select, "light", t("themeLight"));
    appendOption(select, "dark", t("themeDark"));
    select.value = settings.themePreference;
    select.addEventListener("change", () => {
      const themePreference = select.value as ThemePreference;
      // The page theme follows the storage change (src/shared/theme.ts).
      void withStorageErrorHandling(async () => {
        settings = await deps.saveSettings({ themePreference });
      });
    });

    control.append(label, select);
    return control;
  }

  function createManagerPanel(): HTMLElement {
    const panel = document.createElement("section");
    panel.className = "options-manager";

    const top = document.createElement("div");
    top.className = "options-manager-top";

    const copy = document.createElement("div");
    const title = document.createElement("h1");
    title.textContent = t("optionsRules");
    copy.appendChild(title);

    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "options-add-button";
    addButton.dataset.optionsAdd = "true";
    addButton.dataset.optionsEditorActivator = "true";
    addButton.textContent = t("optionsAddRule");
    addButton.addEventListener("click", openCreateEditor);

    const actionGroup = document.createElement("div");
    actionGroup.className = "options-manager-actions";

    const guideLink = document.createElement("a");
    guideLink.className = "options-guide-link";
    guideLink.href = "guide.html";
    guideLink.target = "_blank";
    guideLink.rel = "noreferrer";
    guideLink.textContent = t("optionsUserGuide");

    const stylesButton = document.createElement("button");
    stylesButton.type = "button";
    stylesButton.className = "options-style-button";
    stylesButton.dataset.optionsStyles = "true";
    stylesButton.dataset.optionsEditorActivator = "true";
    stylesButton.textContent = t("optionsTagStyles");
    stylesButton.addEventListener("click", openStylesEditor);

    actionGroup.append(guideLink, stylesButton, addButton);
    top.append(copy, actionGroup);
    panel.append(top, createFilterBar(), createBulkActionBar());

    const content = document.createElement("div");
    content.className = editorOpen ? "options-content-grid has-editor" : "options-content-grid";
    content.append(createRuleList(), createRuleEditor());
    panel.appendChild(content);

    return panel;
  }

  function createFilterBar(): HTMLElement {
    const toolbar = document.createElement("div");
    toolbar.className = "options-toolbar";

    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = t("optionsSearchPlaceholder");
    search.value = filterText;
    search.dataset.optionsSearch = "true";
    search.addEventListener("input", () => {
      filterText = search.value.toLowerCase();
      renderFilteredRules();
    });

    const actionFilter = document.createElement("select");
    actionFilter.dataset.optionsActionFilter = "true";
    appendOption(actionFilter, "all", t("optionsAllActions"));
    for (const action of ACTIONS) appendOption(actionFilter, action, formatActionLabel(action));
    actionFilter.value = filterAction;
    actionFilter.addEventListener("change", () => {
      filterAction = actionFilter.value as ActionFilter;
      renderFilteredRules();
    });

    const categoryFilter = document.createElement("select");
    categoryFilter.dataset.optionsCategoryFilter = "true";
    appendOption(categoryFilter, "all-categories", t("optionsAllCategories"));
    for (const category of CATEGORIES) appendOption(categoryFilter, category, formatCategory(category));
    categoryFilter.value = filterCategory;
    categoryFilter.addEventListener("change", () => {
      filterCategory = categoryFilter.value as CategoryFilter;
      renderFilteredRules();
    });

    const statusFilter = document.createElement("select");
    statusFilter.dataset.optionsStatusFilter = "true";
    appendOption(statusFilter, "all", t("optionsAllStatus"));
    appendOption(statusFilter, "enabled", t("labelEnabled"));
    appendOption(statusFilter, "disabled", t("labelPaused"));
    statusFilter.value = filterStatus;
    statusFilter.addEventListener("change", () => {
      filterStatus = statusFilter.value as StatusFilter;
      renderFilteredRules();
    });

    toolbar.append(search, actionFilter, categoryFilter, statusFilter);
    return toolbar;
  }

  function renderFilteredRules(fromStorage = false, replaceEditor = true): void {
    rememberRuleListScroll();
    const currentList = container.querySelector<HTMLElement>("[data-options-rule-list]");
    const currentEditor = container.querySelector<HTMLElement>("[data-options-editor]");
    const currentBulkBar = container.querySelector<HTMLElement>("[data-options-bulk-bar]");
    if (!currentList || !currentEditor) {
      renderPage();
      return;
    }

    if (!fromStorage) closeEditorIfSelectionIsFilteredOut();
    syncSelectedRuleIds();

    currentBulkBar?.replaceWith(createBulkActionBar());
    currentList.replaceWith(createRuleList());
    if (replaceEditor) currentEditor.replaceWith(createRuleEditor());
    restoreRuleListScroll();
  }

  function createBulkActionBar(): HTMLElement {
    const bar = document.createElement("div");
    bar.className = selectedRuleIds.size > 0 ? "options-bulk-bar is-active" : "options-bulk-bar";
    bar.dataset.optionsBulkBar = "true";
    if (selectedRuleIds.size === 0) return bar;

    const count = document.createElement("span");
    count.textContent = t("optionsSelectedCount", [selectedRuleIds.size]);

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "options-bulk-delete";
    deleteButton.dataset.optionsBulkDelete = "true";
    deleteButton.textContent = t("optionsDeleteSelected");
    deleteButton.addEventListener("click", () => {
      void withStorageErrorHandling(deleteSelectedRules);
    });

    bar.append(count, deleteButton);
    return bar;
  }

  function closeEditorIfSelectionIsFilteredOut(filteredRules = getFilteredRules()): void {
    if (!editorOpen || editorMode !== "edit" || !selectedRuleId) return;
    if (filteredRules.some((rule) => rule.id === selectedRuleId)) return;
    closeEditor();
  }

  function createRuleList(): HTMLElement {
    const list = document.createElement("section");
    list.className = "options-rule-list";
    list.dataset.optionsRuleList = "true";

    const filteredRules = getFilteredRules();

    if (filteredRules.length === 0) {
      list.appendChild(createEmptyState());
      return list;
    }

    const header = document.createElement("div");
    header.className = "options-table-header";
    header.appendChild(createSelectAllCell(filteredRules));
    for (const label of [
      t("optionsTablePattern"),
      t("optionsTableAction"),
      t("optionsTableMatch"),
      t("optionsTableCategory"),
      t("optionsTableStatus"),
      "",
    ] as const) {
      const cell = document.createElement("span");
      cell.textContent = label;
      header.appendChild(cell);
    }
    list.appendChild(header);

    for (const rule of filteredRules) list.appendChild(createRuleRow(rule));

    return list;
  }

  function createEmptyState(): HTMLElement {
    const empty = document.createElement("div");
    empty.className = "options-empty";

    const title = document.createElement("h3");
    title.textContent = allRules.length === 0 ? t("optionsNoRulesTitle") : t("optionsNoMatchingRulesTitle");

    const copy = document.createElement("p");
    copy.textContent =
      allRules.length === 0
        ? t("optionsNoRulesBody")
        : t("optionsNoMatchingRulesBody");

    const action = document.createElement("button");
    action.type = "button";
    action.className = "options-empty-action";
    action.textContent = allRules.length === 0 ? t("optionsAddRule").replace("+ ", "") : t("optionsClearFilters");
    if (allRules.length === 0) action.dataset.optionsEditorActivator = "true";
    action.addEventListener("click", () => {
      rememberRuleListScroll();
      if (allRules.length === 0) {
        openCreateEditor();
      } else {
        filterText = "";
        filterAction = "all";
        filterCategory = "all-categories";
        filterStatus = "all";
        closeEditor();
        renderPage();
      }
    });

    empty.append(title, copy, action);
    return empty;
  }

  function getFilteredRules(): Rule[] {
    const searchKey = patternKey(filterText);
    return allRules.filter((rule) => {
      const matchesText = filterText === "" || rule.patterns.some((text) =>
        text.toLowerCase().includes(filterText) || (searchKey && patternKey(text).includes(searchKey)));
      const matchesAction = filterAction === "all" || rule.action === filterAction;
      const matchesCategory = filterCategory === "all-categories" || rule.category === filterCategory;
      const matchesStatus =
        filterStatus === "all" ||
        (filterStatus === "enabled" && rule.enabled) ||
        (filterStatus === "disabled" && !rule.enabled);
      return matchesText && matchesAction && matchesCategory && matchesStatus;
    });
  }

  function createRuleRow(rule: Rule): HTMLElement {
    const row = document.createElement("article");
    row.className = `options-rule-row${rule.enabled ? "" : " is-disabled"}${
      rule.id === selectedRuleId ? " is-selected" : ""
    }`;
    row.dataset.ruleRow = "true";
    row.dataset.ruleId = rule.id;

    row.append(
      createRuleSelectCell(rule),
      createPatternCell(rule.patterns),
      createBadge("rule-badge", rule.action, formatActionLabel(rule.action)),
      createCell("rule-meta", formatMatchMode(rule.matchMode)),
      createCell("rule-meta", formatCategory(rule.category)),
      createStatusToggle(rule),
      createRowActions(rule)
    );

    row.addEventListener("click", (event) => {
      const target = event.target;
      if (target instanceof HTMLButtonElement || target instanceof HTMLInputElement) return;
      openEditEditor(rule.id);
    });

    return row;
  }

  function createPatternCell(patterns: readonly string[]): HTMLElement {
    const cell = document.createElement("div");
    cell.className = "rule-pattern rule-pattern-group";
    cell.title = patterns.join("\n");
    cell.append(createCell("rule-pattern", patterns[0]));
    if (patterns.length > 1) cell.append(createCell("rule-pattern-count", `+${patterns.length - 1}`));
    return cell;
  }

  function createSelectAllCell(filteredRules: readonly Rule[]): HTMLElement {
    const cell = document.createElement("div");
    cell.className = "rule-select-cell";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.optionsSelectAll = "true";
    checkbox.ariaLabel = t("optionsSelectAllRules");
    const selectedVisibleCount = filteredRules.filter((rule) => selectedRuleIds.has(rule.id)).length;
    checkbox.checked = filteredRules.length > 0 && selectedVisibleCount === filteredRules.length;
    checkbox.indeterminate = selectedVisibleCount > 0 && selectedVisibleCount < filteredRules.length;
    checkbox.addEventListener("change", () => {
      rememberRuleListScroll();
      if (checkbox.checked) {
        for (const rule of filteredRules) selectedRuleIds.add(rule.id);
      } else {
        for (const rule of filteredRules) selectedRuleIds.delete(rule.id);
      }
      renderPage();
    });

    cell.appendChild(checkbox);
    return cell;
  }

  function createRuleSelectCell(rule: Rule): HTMLElement {
    const cell = document.createElement("div");
    cell.className = "rule-select-cell";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.ruleSelect = "true";
    checkbox.dataset.ruleId = rule.id;
    checkbox.ariaLabel = t("optionsSelectRule", [rule.patterns[0]]);
    checkbox.checked = selectedRuleIds.has(rule.id);
    checkbox.addEventListener("click", (event) => event.stopPropagation());
    checkbox.addEventListener("change", () => {
      rememberRuleListScroll();
      if (checkbox.checked) {
        selectedRuleIds.add(rule.id);
      } else {
        selectedRuleIds.delete(rule.id);
      }
      renderPage();
    });

    cell.appendChild(checkbox);
    return cell;
  }

  function createCell(className: string, text: string): HTMLElement {
    const cell = document.createElement("div");
    cell.className = className;
    cell.textContent = text;
    return cell;
  }

  function createBadge(className: string, action: RuleAction, text: string): HTMLElement {
    const badge = document.createElement("div");
    badge.className = `${className} is-${action}`;
    badge.textContent = text;
    if (action !== "hideWork") applyActionColors(badge, settings.actionStyles[action]);
    return badge;
  }

  function createStatusToggle(rule: Rule): HTMLElement {
    const label = document.createElement("label");
    label.className = "rule-toggle";

    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = rule.enabled;
    toggle.title = rule.enabled ? t("optionsDisableRule") : t("optionsEnableRule");
    toggle.dataset.ruleAction = "toggle";
    toggle.dataset.ruleId = rule.id;
    toggle.addEventListener("change", () => {
      void withStorageErrorHandling(async () => {
        const updated = await deps.toggleRule(rule.id);
        replaceRule(updated);
        renderPage();
      });
    });

    const text = document.createElement("span");
    text.textContent = rule.enabled ? t("labelOn") : t("labelPaused");
    label.append(toggle, text);
    return label;
  }

  function createRowActions(rule: Rule): HTMLElement {
    const controls = document.createElement("div");
    controls.className = "rule-actions";

    const edit = createActionButton(t("optionsEdit"), rule, "edit");
    edit.dataset.optionsEditorActivator = "true";
    edit.addEventListener("click", () => openEditEditor(rule.id));

    const remove = createActionButton(t("optionsDelete"), rule, "delete");
    remove.addEventListener("click", () => {
      void withStorageErrorHandling(async () => {
        if (!deps.confirmDelete(rule)) return;
        await deps.deleteRule(rule.id);
        allRules = allRules.filter((candidate) => candidate.id !== rule.id);
        selectedRuleIds.delete(rule.id);
        if (selectedRuleId === rule.id) closeEditor();
        if (allRules.length === 0) closeEditor();
        rememberRuleListScroll();
        renderPage();
      });
    });

    controls.append(edit, remove);
    return controls;
  }

  function createActionButton(label: string, rule: Rule, action: "edit" | "delete"): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.dataset.ruleAction = action;
    button.dataset.ruleId = rule.id;
    return button;
  }

  function createRuleEditor(): HTMLElement {
    if (editorMode === "styles") return createTagStylesEditor();

    const editor = document.createElement("aside");
    editor.className = editorOpen ? "options-editor options-pattern-editor is-open" : "options-editor options-pattern-editor";
    editor.ariaHidden = editorOpen ? "false" : "true";
    editor.dataset.optionsEditor = "true";

    const id = editorMode === "edit" ? selectedRuleId : null;
    const rule = allRules.find((candidate) => candidate.id === id);
    const draftKey = id ?? "create";
    const draft = ruleDrafts.get(draftKey);
    const baseUpdatedAt = draft ? draft.baseUpdatedAt : rule?.updatedAt;
    const fields = draft?.fields ?? rule;
    const baseline = rule?.updatedAt === baseUpdatedAt ? rule : undefined;

    const title = document.createElement("h2");
    title.textContent = id ? t("optionsEditingRule", [rule?.patterns[0] ?? fields?.patterns[0] ?? ""]) : t("optionsNewRule");

    const form = document.createElement("form");
    form.dataset.ruleForm = "true";
    form.setAttribute("aria-describedby", "options-storage-error");

    const patterns = createPatternField({
      name: "pattern", label: t("optionsFieldPattern"), limit: MAX_RULE_PATTERNS,
      initial: draft?.patterns ?? rule?.patterns.map((text) => ({ text })) ?? [], pending: draft?.pendingPattern ?? "",
      editing: draft?.editingPattern,
      suggest: (query, chips) => patternSuggestions(allRules, id, query, chips, formatActionLabel),
      onChange: saveDraft,
    });
    const patternLabel = document.createElement("label");
    patternLabel.className = "pattern-field-label";
    patternLabel.htmlFor = patterns.labelFor;
    patternLabel.textContent = t("optionsFieldPattern");
    const excludes = createPatternField({
      name: "excludePattern", label: t("optionsExcludePatterns"), limit: MAX_RULE_EXCLUDE_PATTERNS,
      initial: fields?.excludePatterns?.map((text) => ({ text })) ?? [], pending: draft?.pendingExclude ?? "",
      editing: draft?.editingExclude,
      onChange: saveDraft,
    });
    const details = document.createElement("details");
    details.className = "pattern-excludes";
    details.open = draft?.exclusionsOpen ?? false;
    const summary = document.createElement("summary");
    details.append(summary, excludes.element);
    const mergeNote = document.createElement("div");
    mergeNote.dataset.ruleMergeNote = "true";
    mergeNote.className = "pattern-merge-note";
    const requiredNotice = document.createElement("p");
    requiredNotice.className = "pattern-hint";
    requiredNotice.setAttribute("role", "alert");
    requiredNotice.textContent = t("optionsPatternRequired");
    requiredNotice.hidden = true;

    form.append(
      patternLabel, patterns.element, requiredNotice, details, mergeNote,
      createSelectField("action", t("optionsFieldAction"), ACTIONS, fields?.action ?? "highlight", formatActionLabel),
      createSelectField("matchMode", t("optionsFieldMatchMode"), MATCH_MODES, fields?.matchMode ?? "exact", formatMatchMode),
      createSelectField("category", t("optionsFieldCategory"), CATEGORIES, fields?.category ?? "all", formatCategory),
      createCheckboxField("enabled", t("labelEnabled"), fields?.enabled ?? true)
    );
    editor.addEventListener("scroll", patterns.closeSuggestions);

    const footer = document.createElement("div");
    footer.className = "editor-actions";

    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = id ? t("optionsSave") : t("optionsCreate");
    footer.append(createEditorCancelButton(draftKey), submit);
    form.appendChild(footer);

    function readDraft(): RuleDraft {
      const formData = new FormData(form);
      const positive = patterns.read();
      const negative = excludes.read();
      return {
        fields: {
          label: fields?.label,
          note: fields?.note,
          groupId: fields?.groupId,
          source: fields?.source ?? (id ? undefined : "manual"),
          patterns: positive.chips.map(({ text }) => text),
          excludePatterns: negative.chips.map(({ text }) => text),
          action: formData.get("action") as RuleAction,
          matchMode: formData.get("matchMode") as MatchMode,
          category: formData.get("category") as TagCategory,
          enabled: formData.get("enabled") === "on",
        },
        patterns: positive.chips,
        pendingPattern: positive.pending,
        pendingExclude: negative.pending,
        editingPattern: positive.editing,
        editingExclude: negative.editing,
        exclusionsOpen: details.open,
        baseUpdatedAt,
      };
    }

    function renderMeta(current: RuleDraft): void {
      const count = current.fields.excludePatterns?.length ?? 0;
      summary.textContent = t("optionsExcludePatterns") + (count ? ` (${count})` : "");
      const preview = withPendingPattern(current);
      const moves = collectPatternMoves(allRules, id, baseline, preview);
      mergeNote.replaceChildren();
      for (const source of allRules) {
        const keys = new Set(moves.filter((move) => move.ruleId === source.id).map((move) => patternKey(move.pattern)));
        if (!keys.size) continue;
        const line = document.createElement("p");
        const sourceAction = formatActionLabel(source.action);
        line.textContent = source.patterns.every((text) => keys.has(patternKey(text)))
          ? t("optionsMergeRule", [source.patterns[0], sourceAction])
          : t("optionsMovePatterns", [source.patterns[0], keys.size, sourceAction]);
        mergeNote.append(line);
      }
      mergeNote.hidden = !mergeNote.childElementCount;
    }

    function saveDraft(): void {
      const current = readDraft();
      ruleDrafts.set(draftKey, current);
      requiredNotice.hidden = true;
      renderMeta(current);
    }
    form.addEventListener("input", saveDraft);
    form.addEventListener("change", saveDraft);
    details.addEventListener("toggle", () => {
      const current = ruleDrafts.get(draftKey);
      if (current) current.exclusionsOpen = details.open;
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (storagePending || !patterns.commit() || !excludes.commit()) return;
      const current = readDraft();
      if (!current.fields.patterns.length) {
        requiredNotice.hidden = false;
        form.querySelector<HTMLInputElement>("[name=pattern]")?.focus();
        return;
      }
      saveDraft();
      const movedFrom = collectPatternMoves(allRules, id, baseline, current);
      void withStorageErrorHandling(async () => {
        try {
          const result = await deps.saveRuleEdit({ id, baseUpdatedAt, fields: current.fields, movedFrom });
          applyRuleEdit(result.rule, result.deletedRuleIds, movedFrom);
          ruleDrafts.delete(draftKey);
          closeEditor();
          renderPage();
          if (movedFrom.length) refreshRequested = true;
        } catch (error) {
          if (error instanceof Error && /^(Rule changed:|Rule not found:|Source rule changed:)/.test(error.message)) {
            await recoverRuleEdit(error, draftKey, id);
          }
          throw error;
        }
      }, true);
    });
    updateEditorPreview = () => {
      renderMeta(readDraft());
      patterns.refreshSuggestions();
    };
    renderMeta(readDraft());

    editor.append(title, form);
    return editor;
  }

  function createTagStylesEditor(): HTMLElement {
    const editor = document.createElement("aside");
    editor.className = "options-editor options-style-editor is-open";
    editor.ariaHidden = "false";
    editor.dataset.optionsEditor = "true";

    const title = document.createElement("h2");
    title.textContent = t("optionsTagStyles");

    const hint = document.createElement("p");
    hint.className = "options-editor-hint";
    hint.textContent = t("optionsTagStylesHint");

    const form = document.createElement("form");
    form.dataset.styleForm = "true";

    const highlightRow = createStyleEditorRow("highlight", settings.actionStyles.highlight);
    const warnRow = createStyleEditorRow("warn", settings.actionStyles.warn);
    form.append(highlightRow, warnRow, createLockedStyleRow());

    const footer = document.createElement("div");
    footer.className = "editor-actions";

    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = t("optionsSave");
    footer.append(createEditorCancelButton(), submit);
    form.appendChild(footer);

    form.addEventListener("input", (event) => {
      markDarkStyleCustom(form, event.target);
      syncAutoDarkStyles(form);
      updateStylePreviews(form);
    });
    form.addEventListener("click", (event) => handleStylePresetClick(event, form));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void withStorageErrorHandling(async () => {
        settings = await deps.saveSettings({ actionStyles: readStyleForm(form) });
        closeEditor();
        renderPage();
      });
    });

    editor.append(title, hint, form);
    return editor;
  }

  function createSitesPage(): HTMLElement {
    const page = document.createElement("section");
    page.className = "options-manager options-sites-page";
    page.dataset.optionsSitesPage = "true";
    page.id = "options-sites-page";

    const top = document.createElement("div");
    top.className = "options-manager-top";

    const copy = document.createElement("div");
    const title = document.createElement("h1");
    title.textContent = t("optionsSites");
    copy.appendChild(title);

    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "options-add-button";
    addButton.dataset.optionsSiteAdd = "true";
    addButton.dataset.optionsEditorActivator = "true";
    addButton.textContent = t("optionsAddSite");
    addButton.addEventListener("click", openSiteCreateEditor);

    const actionGroup = document.createElement("div");
    actionGroup.className = "options-manager-actions";
    actionGroup.appendChild(addButton);
    top.append(copy, actionGroup);

    const toolbar = document.createElement("div");
    toolbar.className = "options-toolbar options-site-toolbar";
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = t("optionsSiteSearchPlaceholder");
    search.value = siteFilterText;
    search.dataset.optionsSiteSearch = "true";
    search.addEventListener("input", () => {
      siteFilterText = search.value.trim().toLowerCase();
      renderFilteredSites();
    });
    toolbar.appendChild(search);

    const pageMessage = createSiteMessage(siteMessage);
    pageMessage.dataset.sitesMessage = "true";

    const content = document.createElement("div");
    content.className = siteEditorOpen ? "options-content-grid has-editor" : "options-content-grid";
    content.append(createSiteList(), createSiteEditor());

    page.append(top, toolbar, createSiteBulkBar(), pageMessage, content);
    return page;
  }

  function renderFilteredSites(): void {
    if (siteEditorOpen && editingHost && !getFilteredHosts().includes(editingHost)) {
      // Same as rules: an edited item that leaves the filtered list closes the editor.
      closeSiteEditor();
      renderPage();
      const search = container.querySelector<HTMLInputElement>("[data-options-site-search]");
      search?.focus();
      search?.setSelectionRange(search.value.length, search.value.length);
      return;
    }
    container.querySelector("[data-options-site-bulk-bar]")?.replaceWith(createSiteBulkBar());
    container.querySelector("[data-options-site-list]")?.replaceWith(createSiteList());
  }

  function getFilteredHosts(): string[] {
    return [AO3_HOST, ...customHosts].filter((host) => host.includes(siteFilterText));
  }

  function createSiteBulkBar(): HTMLElement {
    const bar = document.createElement("div");
    bar.className = selectedHosts.size > 0 ? "options-bulk-bar is-active" : "options-bulk-bar";
    bar.dataset.optionsSiteBulkBar = "true";
    if (selectedHosts.size === 0) return bar;

    const count = document.createElement("span");
    count.textContent = t("optionsSitesSelectedCount", [selectedHosts.size]);

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "options-bulk-delete";
    removeButton.dataset.optionsSiteBulkRemove = "true";
    removeButton.textContent = t("optionsRemoveSelected");
    removeButton.addEventListener("click", () => removeSites([...selectedHosts]));

    bar.append(count, removeButton);
    return bar;
  }

  function createSiteList(): HTMLElement {
    const list = document.createElement("section");
    list.className = "options-rule-list options-site-list";
    list.dataset.optionsSiteList = "true";

    const hosts = getFilteredHosts();
    if (hosts.length === 0) {
      list.appendChild(createSiteEmptyState());
      return list;
    }

    const header = document.createElement("div");
    header.className = "options-table-header";
    header.appendChild(createSiteSelectAllCell(hosts.filter((host) => host !== AO3_HOST)));
    for (const label of [t("optionsSiteField"), ""]) {
      const cell = document.createElement("span");
      cell.textContent = label;
      header.appendChild(cell);
    }
    list.appendChild(header);

    for (const host of hosts) list.appendChild(host === AO3_HOST ? createDefaultSiteRow() : createSiteRow(host));
    return list;
  }

  function createSiteEmptyState(): HTMLElement {
    const empty = document.createElement("div");
    empty.className = "options-empty";

    const title = document.createElement("h3");
    title.textContent = t("optionsNoMatchingSitesTitle");
    const copy = document.createElement("p");
    copy.textContent = t("optionsNoMatchingSitesBody");

    const action = document.createElement("button");
    action.type = "button";
    action.className = "options-empty-action";
    action.textContent = t("optionsClearSearch");
    action.addEventListener("click", () => {
      siteFilterText = "";
      renderPage();
    });

    empty.append(title, copy, action);
    return empty;
  }

  function createSiteSelectAllCell(visibleHosts: readonly string[]): HTMLElement {
    const cell = document.createElement("div");
    cell.className = "rule-select-cell";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.optionsSiteSelectAll = "true";
    checkbox.ariaLabel = t("optionsSelectAllSites");
    const selectedVisibleCount = visibleHosts.filter((host) => selectedHosts.has(host)).length;
    checkbox.checked = visibleHosts.length > 0 && selectedVisibleCount === visibleHosts.length;
    checkbox.indeterminate = selectedVisibleCount > 0 && selectedVisibleCount < visibleHosts.length;
    checkbox.disabled = visibleHosts.length === 0;
    checkbox.addEventListener("change", () => {
      for (const host of visibleHosts) {
        if (checkbox.checked) selectedHosts.add(host);
        else selectedHosts.delete(host);
      }
      renderPage();
    });

    cell.appendChild(checkbox);
    return cell;
  }

  function createDefaultSiteRow(): HTMLElement {
    const row = document.createElement("article");
    row.className = "options-rule-row options-site-row is-locked";
    row.dataset.siteHost = AO3_HOST;

    const label = document.createElement("span");
    label.className = "style-locked-label";
    label.textContent = t("optionsSiteDefault");
    const actions = document.createElement("div");
    actions.className = "rule-actions";
    actions.appendChild(label);

    row.append(document.createElement("div"), createSiteHostCell(AO3_HOST), actions);
    return row;
  }

  function createSiteRow(host: string): HTMLElement {
    const row = document.createElement("article");
    row.className = `options-rule-row options-site-row${host === editingHost ? " is-selected" : ""}`;
    row.dataset.siteHost = host;

    const selectCell = document.createElement("div");
    selectCell.className = "rule-select-cell";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.siteSelect = host;
    checkbox.ariaLabel = t("optionsSelectSite", [host]);
    checkbox.checked = selectedHosts.has(host);
    checkbox.addEventListener("click", (event) => event.stopPropagation());
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selectedHosts.add(host);
      else selectedHosts.delete(host);
      renderPage();
    });
    selectCell.appendChild(checkbox);

    const edit = document.createElement("button");
    edit.type = "button";
    edit.dataset.siteEdit = host;
    edit.dataset.optionsEditorActivator = "true";
    edit.textContent = t("optionsEdit");
    edit.addEventListener("click", () => openSiteEditEditor(host));

    const remove = document.createElement("button");
    remove.type = "button";
    remove.dataset.siteRemove = host;
    remove.textContent = t("optionsSiteRemove");
    remove.addEventListener("click", () => removeSites([host]));

    const actions = document.createElement("div");
    actions.className = "rule-actions";
    actions.append(edit, remove);

    row.append(selectCell, createSiteHostCell(host), actions);
    row.addEventListener("click", (event) => {
      const target = event.target;
      if (target instanceof HTMLButtonElement || target instanceof HTMLInputElement) return;
      openSiteEditEditor(host);
    });
    return row;
  }

  function createSiteHostCell(host: string): HTMLElement {
    const cell = createCell("rule-pattern sites-host", host);
    cell.title = host;
    return cell;
  }

  function createSiteEditor(): HTMLElement {
    const editor = document.createElement("aside");
    editor.className = siteEditorOpen ? "options-editor is-open" : "options-editor";
    editor.ariaHidden = siteEditorOpen ? "false" : "true";
    editor.dataset.optionsSiteEditor = "true";

    const title = document.createElement("h2");
    title.textContent = editingHost ? t("optionsSiteEditing", [editingHost]) : t("optionsNewSite");

    const hint = document.createElement("p");
    hint.className = "options-editor-hint";
    hint.textContent = t("optionsSitesHint");

    const form = document.createElement("form");
    form.dataset.siteForm = "true";
    form.noValidate = true;

    const field = createFieldWrapper("host", t("optionsSiteField"));
    const input = document.createElement("input");
    input.type = "text";
    input.name = "host";
    input.id = "host";
    input.value = siteDraft;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("autocapitalize", "off");
    input.setAttribute("aria-describedby", "options-site-form-message");
    input.addEventListener("input", () => {
      siteDraft = input.value;
    });
    field.appendChild(input);

    const footer = document.createElement("div");
    footer.className = "editor-actions";
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = editingHost ? t("optionsSave") : t("optionsSiteEnable");
    footer.appendChild(submit);
    form.append(field, footer);

    const formMessage = createSiteMessage(siteFormMessage);
    formMessage.id = "options-site-form-message";
    formMessage.dataset.siteFormMessage = "true";

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (sitePending) return;
      siteDraft = input.value;
      const parsed = parseCustomHostInput(input.value);
      if (!parsed.ok) {
        showSiteFormMessage({ tone: "error", text: getSiteInputError(parsed.reason) });
        return;
      }
      if (parsed.host === editingHost) {
        closeSiteEditor();
        renderPage();
        return;
      }
      if (customHosts.includes(parsed.host)) {
        showSiteFormMessage({ tone: "error", text: t("optionsSiteDuplicate", [parsed.host]) });
        return;
      }

      // Firefox only allows permission requests inside the user gesture, so call before any await.
      const previousHost = editingHost;
      const request = deps.requestCustomHost(parsed.host);
      void runSiteChange((async () => {
        try {
          if (!await request) {
            siteFormMessage = { tone: "error", text: t("optionsSiteDenied") };
            return;
          }
        } catch (error) {
          deps.logError(error);
          siteFormMessage = { tone: "error", text: t("optionsSiteFailed") };
          return;
        }

        let replacementIncomplete = false;
        if (previousHost) {
          // Keep the original grant until the replacement has been approved.
          try {
            replacementIncomplete = !await deps.removeCustomHosts([previousHost]);
          } catch (error) {
            deps.logError(error);
            replacementIncomplete = true;
          }
        }
        closeSiteEditor();
        siteMessage = replacementIncomplete && previousHost
          ? { tone: "error", text: t("optionsSiteReplacePartial", [parsed.host, previousHost]) }
          : { tone: "success", text: t("optionsSiteEnabled", [parsed.host]) };
      })());
    });

    const note = document.createElement("p");
    note.className = "options-editor-hint sites-note";
    note.textContent = t("optionsSitesTrustNote");

    editor.append(title, hint, form, formMessage, note);
    return editor;
  }

  function createSiteMessage(message: SiteMessage | null): HTMLElement {
    const notice = document.createElement("p");
    notice.className = message ? `sites-message is-${message.tone}` : "sites-message";
    notice.setAttribute("role", "status");
    notice.textContent = message?.text ?? "";
    notice.hidden = !message;
    return notice;
  }

  function removeSites(hosts: readonly string[]): void {
    if (sitePending || hosts.length === 0 || !deps.confirmRemoveSites(hosts)) return;
    // Start the permission change inside the user gesture, before any await.
    const removal = deps.removeCustomHosts(hosts);
    void runSiteChange((async () => {
      siteFormMessage = null;
      try {
        if (!await removal) {
          siteMessage = { tone: "error", text: t("optionsSiteFailed") };
          return;
        }
      } catch (error) {
        deps.logError(error);
        siteMessage = { tone: "error", text: t("optionsSiteFailed") };
        return;
      }
      for (const host of hosts) selectedHosts.delete(host);
      if (editingHost && hosts.includes(editingHost)) closeSiteEditor();
      siteMessage = {
        tone: "success",
        text: hosts.length === 1 ? t("optionsSiteRemoved", [hosts[0]]) : t("optionsSitesRemoved", [hosts.length]),
      };
    })());
  }

  async function runSiteChange(change: Promise<void>): Promise<void> {
    sitePending = true;
    const page = container.querySelector<HTMLElement>("[data-options-sites-page]");
    page?.setAttribute("aria-busy", "true");
    for (const control of page?.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input") ?? []) {
      control.disabled = true;
    }

    await change;
    customHosts = await listCustomHostsSafely();
    sitePending = false;
    // syncSiteState closes the editor if the edited site is gone, wherever it was removed.
    renderPage();
  }

  function showSiteFormMessage(message: SiteMessage): void {
    siteFormMessage = message;
    const notice = container.querySelector<HTMLElement>("[data-site-form-message]");
    if (!notice) return;
    notice.className = `sites-message is-${message.tone}`;
    notice.textContent = message.text;
    notice.hidden = false;
  }

  function syncSiteState(): void {
    selectedHosts = new Set([...selectedHosts].filter((host) => customHosts.includes(host)));
    if (editingHost && !customHosts.includes(editingHost)) closeSiteEditor();
  }

  function openSiteCreateEditor(): void {
    if (sitePending) return;
    if (editingHost) siteDraft = "";
    editingHost = null;
    siteEditorOpen = true;
    siteMessage = null;
    siteFormMessage = null;
    renderPage();
    container.querySelector<HTMLInputElement>("[data-site-form] input")?.focus();
    revealEditor("[data-options-site-editor]");
  }

  function openSiteEditEditor(host: string): void {
    if (sitePending) return;
    editingHost = host;
    siteDraft = host;
    siteEditorOpen = true;
    siteMessage = null;
    siteFormMessage = null;
    renderPage();
    container.querySelector<HTMLInputElement>("[data-site-form] input")?.focus();
    revealEditor("[data-options-site-editor]");
  }

  function closeSiteEditor(): void {
    siteEditorOpen = false;
    editingHost = null;
    siteDraft = "";
    siteFormMessage = null;
  }

  async function listCustomHostsSafely(): Promise<string[]> {
    try {
      return await deps.listCustomHosts();
    } catch (error) {
      deps.logError(error);
      return [];
    }
  }

  function createStyleEditorRow(
    action: CustomizableRuleAction,
    style: RuleActionStyles["highlight"]
  ): HTMLElement {
    const row = document.createElement("section");
    row.className = "style-editor-row";
    row.dataset.styleAction = action;

    const header = document.createElement("div");
    header.className = "style-editor-row-header";

    const title = document.createElement("h3");
    title.textContent = action === "highlight" ? t("actionHighlight") : t("actionWarning");

    const preview = document.createElement("span");
    preview.className = "style-preview";
    preview.dataset.stylePreview = action;
    preview.textContent = getLocalizedCustomizableActionLabel(action, style);
    preview.style.backgroundColor = style.backgroundColor;
    preview.style.color = style.textColor;

    header.append(title, preview);

    const fields = document.createElement("div");
    fields.className = "style-editor-fields";
    fields.append(
      createStyleInput(`${action}Label`, t("optionsStyleLabel"), "text", getLocalizedCustomizableActionLabel(action, style)),
      createStyleInput(`${action}BackgroundColor`, t("optionsStyleBackground"), "color", style.backgroundColor),
      createStyleInput(`${action}TextColor`, t("optionsStyleText"), "color", style.textColor)
    );

    row.append(header, fields, createStylePresetPicker(action), createDarkStyleEditor(action, style));
    return row;
  }

  // Collapsed by default: dark colors are derived automatically (D020) and only
  // users who want to override them need the pickers.
  function createDarkStyleEditor(
    action: CustomizableRuleAction,
    style: RuleActionStyles["highlight"]
  ): HTMLElement {
    const dark = resolveDarkActionColors(style);
    const details = document.createElement("details");
    details.className = "style-dark-editor";
    details.dataset.styleDark = action;

    const summary = document.createElement("summary");
    const title = document.createElement("span");
    title.textContent = t("optionsStyleDark");
    const surface = document.createElement("span");
    surface.className = "style-dark-surface";
    const preview = document.createElement("span");
    preview.className = "style-preview";
    preview.dataset.styleDarkPreview = action;
    preview.textContent = getLocalizedCustomizableActionLabel(action, style);
    preview.style.backgroundColor = dark.backgroundColor;
    preview.style.color = dark.textColor;
    surface.appendChild(preview);
    summary.append(title, surface);

    const mode = document.createElement("input");
    mode.type = "hidden";
    mode.name = `${action}DarkMode`;
    mode.value = style.dark ? "custom" : "auto";

    const fields = document.createElement("div");
    fields.className = "style-dark-fields";
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "style-dark-reset";
    reset.dataset.styleDarkReset = action;
    reset.textContent = t("optionsStyleDarkReset");
    reset.hidden = !style.dark;
    fields.append(
      createStyleInput(`${action}DarkBackgroundColor`, t("optionsStyleBackground"), "color", dark.backgroundColor),
      createStyleInput(`${action}DarkTextColor`, t("optionsStyleText"), "color", dark.textColor),
      reset
    );

    details.append(summary, mode, fields);
    return details;
  }

  function createStylePresetPicker(action: CustomizableRuleAction): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "style-preset-picker";

    const label = document.createElement("p");
    label.className = "style-preset-label";
    label.textContent = t("optionsRecommendedPalettes");

    const options = document.createElement("div");
    options.className = "style-preset-options";

    for (const preset of ACTION_STYLE_PRESETS[action]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "style-preset-button";
      button.dataset.stylePresetAction = action;
      button.dataset.backgroundColor = preset.backgroundColor;
      button.dataset.textColor = preset.textColor;
      button.textContent = getLocalizedPresetName(preset.name);
      button.style.backgroundColor = preset.backgroundColor;
      button.style.color = preset.textColor;
      options.appendChild(button);
    }

    wrapper.append(label, options);
    return wrapper;
  }

  function createLockedStyleRow(): HTMLElement {
    const row = document.createElement("section");
    row.className = "style-editor-row style-editor-row-locked";

    const copy = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = t("actionCollapseWork");
    const hint = document.createElement("p");
    hint.textContent = t("optionsCollapseAlwaysFixed");
    copy.append(title, hint);

    const locked = document.createElement("span");
    locked.className = "style-locked-label";
    locked.textContent = t("optionsLocked");

    row.append(copy, locked);
    return row;
  }

  function createStyleInput(
    name: string,
    label: string,
    type: "text" | "color",
    value: string
  ): HTMLElement {
    const wrapper = createFieldWrapper(name, label);
    const input = document.createElement("input");
    input.type = type;
    input.name = name;
    input.value = value;
    input.required = true;
    wrapper.appendChild(input);
    return wrapper;
  }

  function syncStoragePending(): void {
    container.setAttribute("aria-busy", String(storagePending));
    if (storagePending) {
      for (const control of container.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>("input, select, button")) {
        if (!disabledControls.has(control)) disabledControls.set(control, control.disabled);
        control.disabled = true;
      }
    } else {
      for (const [control, disabled] of disabledControls) control.disabled = disabled;
      disabledControls.clear();
    }
  }

  async function withStorageErrorHandling(operation: () => Promise<void>, isRuleSave = false): Promise<void> {
    if (storagePending) return;
    storagePending = true;
    storageError = "";
    const notice = container.querySelector<HTMLElement>("[data-options-error]");
    if (notice) { notice.textContent = ""; notice.hidden = true; }
    try {
      const pending = operation();
      syncStoragePending();
      await pending;
    } catch (error) {
      deps.logError(error);
      storageError = isRuleSave ? formatRuleSaveError(error) : t("optionsOperationFailed");
      if (!isRuleSave) deps.alertError(error instanceof Error ? error.message : t("optionsOperationFailed"));
      const currentNotice = container.querySelector<HTMLElement>("[data-options-error]");
      if (currentNotice) { currentNotice.textContent = storageError; currentNotice.hidden = false; }
      if (!isRuleSave && editorMode !== "styles") renderPage();
    } finally {
      storagePending = false;
      syncStoragePending();
      void refreshRules();
      if (isRuleSave && storageError) container.querySelector<HTMLButtonElement>("[data-rule-form] [type=submit]")?.focus();
    }
  }

  function applyRuleEdit(rule: Rule, deletedRuleIds: readonly string[], moves: SaveRuleEditInput["movedFrom"]): void {
    const deleted = new Set(deletedRuleIds);
    const hadRule = allRules.some(({ id }) => id === rule.id);
    allRules = allRules.filter(({ id }) => !deleted.has(id)).map((previous) => {
      if (previous.id === rule.id) return rule;
      const moved = new Set(moves.filter((move) => move.ruleId === previous.id).map(({ pattern }) => patternKey(pattern)));
      if (!moved.size) return previous;
      return { ...previous, patterns: previous.patterns.filter((text) => !moved.has(patternKey(text))) };
    });
    if (!hadRule) allRules.push(rule);
  }

  async function recoverRuleEdit(error: Error, draftKey: string, id: string | null): Promise<void> {
    try {
      allRules = await deps.listRules();
    } catch (reloadError) {
      deps.logError(reloadError);
      throw reloadError;
    }
    if (error.message.startsWith("Source rule changed:")) {
      const draft = ruleDrafts.get(draftKey);
      if (draft) draft.patterns = draft.patterns.map((chip) => {
        if (!chip.ruleId) return chip;
        const source = allRules.find(({ id: sourceId }) => sourceId === chip.ruleId);
        return source?.patterns.some((text) => patternKey(text) === patternKey(chip.text)) ? chip : { text: chip.text };
      });
    } else {
      ruleDrafts.delete(draftKey);
      if (id && !allRules.some((rule) => rule.id === id)) closeEditor();
    }
    renderPage();
  }

  function replaceRule(updated: Rule): void {
    allRules = allRules.map((rule) => (rule.id === updated.id ? updated : rule));
  }

  /** Only the editor that stays open keeps its draft; moving to another row, new rule or tag styles drops the rest. */
  function discardDraftsExcept(keepKey: string | null): void {
    for (const key of [...ruleDrafts.keys()]) {
      if (key !== keepKey) ruleDrafts.delete(key);
    }
  }

  function openCreateEditor(): void {
    discardDraftsExcept("create");
    rememberRuleListScroll();
    editorMode = "create";
    selectedRuleId = null;
    editorOpen = true;
    renderPage();
    revealEditor("[data-options-editor]");
  }

  function openStylesEditor(): void {
    discardDraftsExcept(null);
    rememberRuleListScroll();
    editorMode = "styles";
    selectedRuleId = null;
    editorOpen = true;
    renderPage();
    revealEditor("[data-options-editor]");
  }

  function openSitesPage(): void {
    rememberRuleListScroll();
    if (!sitesOpen) closeSiteEditor();
    sitesOpen = true;
    siteMessage = null;
    renderPage();
  }

  function openEditEditor(ruleId: string): void {
    if (storagePending) return;
    discardDraftsExcept(ruleId);
    rememberRuleListScroll();
    editorMode = "edit";
    selectedRuleId = ruleId;
    editorOpen = true;
    renderPage();
    revealEditor("[data-options-editor]");
  }

  /** On narrow screens the editor sits below the list, so bring it into view when it opens. */
  function revealEditor(selector: string): void {
    const editor = container.querySelector<HTMLElement>(selector);
    if (!editor?.scrollIntoView) return;
    const { top } = editor.getBoundingClientRect();
    if (top >= 0 && top <= window.innerHeight * 0.6) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    editor.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
  }

  function createEditorCancelButton(draftKey?: string): HTMLButtonElement {
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.dataset.editorCancel = "true";
    cancel.textContent = t("optionsCancel");
    cancel.addEventListener("click", () => {
      if (draftKey !== undefined) ruleDrafts.delete(draftKey);
      rememberRuleListScroll();
      closeEditor();
      renderPage();
    });
    return cancel;
  }

  function closeEditor(): void {
    editorMode = "create";
    selectedRuleId = null;
    editorOpen = false;
  }

  async function deleteSelectedRules(): Promise<void> {
    const ids = [...selectedRuleIds];
    if (ids.length === 0) return;
    if (!deps.confirmBulkDelete(ids.length)) return;

    await deps.deleteRules(ids);
    const deletedIds = new Set(ids);
    allRules = allRules.filter((rule) => !deletedIds.has(rule.id));
    selectedRuleIds = new Set<string>();
    if (selectedRuleId && deletedIds.has(selectedRuleId)) closeEditor();
    if (allRules.length === 0) closeEditor();
    rememberRuleListScroll();
    renderPage();
  }

  function syncSelectedRuleIds(): void {
    const validRuleIds = new Set(allRules.map((rule) => rule.id));
    for (const key of ruleDrafts.keys()) {
      if (key !== "create" && !validRuleIds.has(key)) ruleDrafts.delete(key);
    }
    selectedRuleIds = new Set([...selectedRuleIds].filter((id) => validRuleIds.has(id)));
  }

  function formatActionLabel(action: RuleAction): string {
    return getLocalizedActionLabel(action, settings.actionStyles);
  }

  function closeEditorOnOutsideClick(event: MouseEvent): void {
    const target = event.target;
    if (sitesOpen) {
      closeSiteEditorOnOutsideClick(target);
      return;
    }
    if (storagePending || !editorOpen || !(target instanceof Element)) return;
    if (event.composedPath().some((node) => node instanceof Element && node.matches(
      "[data-options-editor], [data-options-rule-list], [data-options-editor-activator], [data-options-sidebar-control]"
    ))) return;

    rememberRuleListScroll();
    closeEditor();
    renderPage();
  }

  function closeSiteEditorOnOutsideClick(target: EventTarget | null): void {
    if (sitePending || !siteEditorOpen || !(target instanceof Element)) return;
    if (
      target.closest("[data-options-site-editor]") ||
      target.closest("[data-options-site-list]") ||
      target.closest("[data-options-editor-activator]") ||
      target.closest("[data-options-sidebar-control]")
    ) {
      return;
    }

    closeSiteEditor();
    renderPage();
  }

  function rememberRuleListScroll(): void {
    const list = container.querySelector<HTMLElement>("[data-options-rule-list]");
    if (list) ruleListScrollTop = list.scrollTop;
  }

  function restoreRuleListScroll(): void {
    const list = container.querySelector<HTMLElement>("[data-options-rule-list]");
    if (list) list.scrollTop = ruleListScrollTop;
  }
}

function readStyleForm(form: HTMLFormElement): RuleActionStyles {
  const formData = new FormData(form);
  const readStyle = (action: CustomizableRuleAction): RuleActionStyles["highlight"] => {
    const style: RuleActionStyles["highlight"] = {
      label: String(formData.get(`${action}Label`) ?? ""),
      backgroundColor: String(formData.get(`${action}BackgroundColor`) ?? ""),
      textColor: String(formData.get(`${action}TextColor`) ?? ""),
    };
    if (formData.get(`${action}DarkMode`) === "custom") {
      style.dark = {
        backgroundColor: String(formData.get(`${action}DarkBackgroundColor`) ?? ""),
        textColor: String(formData.get(`${action}DarkTextColor`) ?? ""),
      };
    }
    return style;
  };
  return { highlight: readStyle("highlight"), warn: readStyle("warn") };
}

function markDarkStyleCustom(form: HTMLFormElement, target: EventTarget | null): void {
  if (!(target instanceof HTMLInputElement)) return;
  const match = /^(highlight|warn)Dark(?:Background|Text)Color$/.exec(target.name);
  if (!match) return;
  setDarkStyleMode(form, match[1] as CustomizableRuleAction, "custom");
}

function setDarkStyleMode(form: HTMLFormElement, action: CustomizableRuleAction, mode: "auto" | "custom"): void {
  const modeInput = form.querySelector<HTMLInputElement>(`[name="${action}DarkMode"]`);
  if (modeInput) modeInput.value = mode;
  const reset = form.querySelector<HTMLElement>(`[data-style-dark-reset="${action}"]`);
  if (reset) reset.hidden = mode === "auto";
}

// While a dark style is automatic, its pickers follow the light colors.
function syncAutoDarkStyles(form: HTMLFormElement): void {
  for (const action of ["highlight", "warn"] as const) {
    if (form.querySelector<HTMLInputElement>(`[name="${action}DarkMode"]`)?.value !== "auto") continue;
    const background = form.querySelector<HTMLInputElement>(`[name="${action}BackgroundColor"]`);
    const text = form.querySelector<HTMLInputElement>(`[name="${action}TextColor"]`);
    if (!background || !text) continue;
    const dark = deriveDarkColors({ backgroundColor: background.value, textColor: text.value });
    const darkBackground = form.querySelector<HTMLInputElement>(`[name="${action}DarkBackgroundColor"]`);
    const darkText = form.querySelector<HTMLInputElement>(`[name="${action}DarkTextColor"]`);
    if (darkBackground) darkBackground.value = dark.backgroundColor;
    if (darkText) darkText.value = dark.textColor;
  }
}

function updateStylePreviews(form: HTMLFormElement): void {
  const styles = readStyleForm(form);
  updateStylePreview(form, "highlight", styles.highlight);
  updateStylePreview(form, "warn", styles.warn);
}

function handleStylePresetClick(event: Event, form: HTMLFormElement): void {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;

  const reset = target.closest<HTMLElement>("[data-style-dark-reset]");
  const resetAction = reset?.dataset.styleDarkReset;
  if (resetAction === "highlight" || resetAction === "warn") {
    setDarkStyleMode(form, resetAction, "auto");
    syncAutoDarkStyles(form);
    updateStylePreviews(form);
    return;
  }

  const button = target.closest<HTMLButtonElement>("[data-style-preset-action]");
  if (!button) return;

  const action = button.dataset.stylePresetAction;
  if (action !== "highlight" && action !== "warn") return;

  const backgroundInput = form.querySelector<HTMLInputElement>(
    `[name="${action}BackgroundColor"]`
  );
  const textInput = form.querySelector<HTMLInputElement>(`[name="${action}TextColor"]`);
  if (!backgroundInput || !textInput) return;

  backgroundInput.value = button.dataset.backgroundColor ?? backgroundInput.value;
  textInput.value = button.dataset.textColor ?? textInput.value;
  // A preset is a complete look, so its dark version is derived again.
  setDarkStyleMode(form, action, "auto");
  syncAutoDarkStyles(form);
  updateStylePreviews(form);
}

function updateStylePreview(
  form: HTMLFormElement,
  action: "highlight" | "warn",
  style: RuleActionStyles["highlight"]
): void {
  const preview = form.querySelector<HTMLElement>(`[data-style-preview="${action}"]`);
  if (preview) {
    preview.textContent = style.label;
    preview.style.backgroundColor = style.backgroundColor;
    preview.style.color = style.textColor;
  }

  const darkPreview = form.querySelector<HTMLElement>(`[data-style-dark-preview="${action}"]`);
  if (darkPreview) {
    const dark = resolveDarkActionColors(style);
    darkPreview.textContent = style.label;
    darkPreview.style.backgroundColor = dark.backgroundColor;
    darkPreview.style.color = dark.textColor;
  }
}

function createSelectField<T extends string>(
  name: string,
  label: string,
  values: readonly T[],
  selected: T,
  format: (value: T) => string = (value) => value
): HTMLElement {
  const wrapper = createFieldWrapper(name, label);
  const select = document.createElement("select");
  select.name = name;

  for (const value of values) appendOption(select, value, format(value));

  select.value = selected;
  wrapper.appendChild(select);
  return wrapper;
}

function createCheckboxField(name: string, label: string, checked: boolean): HTMLElement {
  const wrapper = document.createElement("label");
  wrapper.className = "form-field form-field-checkbox";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.name = name;
  input.checked = checked;
  wrapper.append(input, document.createTextNode(label));
  return wrapper;
}

function createFieldWrapper(name: string, label: string): HTMLElement {
  const wrapper = document.createElement("label");
  wrapper.className = "form-field";
  wrapper.htmlFor = name;
  const labelText = document.createElement("span");
  labelText.textContent = label;
  wrapper.appendChild(labelText);
  return wrapper;
}

function withPendingPattern(draft: RuleDraft): RuleDraft {
  return {
    ...draft,
    fields: {
      ...draft.fields,
      patterns: cleanPatternList([...draft.fields.patterns.filter((_, index) => index !== draft.editingPattern), ...splitPatternInput(draft.pendingPattern)]),
    },
  };
}

function collectPatternMoves(
  rules: readonly Rule[], id: string | null, previous: Rule | undefined, draft: RuleDraft,
): SaveRuleEditInput["movedFrom"] {
  const { action, matchMode, category } = draft.fields;
  const sameGroup = (rule: Rule) => rule.action === action && rule.matchMode === matchMode && rule.category === category;
  const previouslyOwned = new Set(previous && sameGroup(previous) ? previous.patterns.map(patternKey) : []);
  const newKeys = new Set(draft.fields.patterns.map(patternKey).filter((key) => key && !previouslyOwned.has(key)));
  const matches = new Map<string, Map<string, string>>();
  function add(ruleId: string, text: string): void {
    const texts = matches.get(ruleId) ?? new Map();
    texts.set(patternKey(text), text);
    matches.set(ruleId, texts);
  }
  for (const { ruleId, text } of draft.patterns) {
    if (ruleId) add(ruleId, text);
  }
  for (const rule of rules) {
    if (rule.id === id || !sameGroup(rule)) continue;
    for (const text of rule.patterns) {
      if (newKeys.has(patternKey(text))) add(rule.id, text);
    }
  }
  return [...matches].flatMap(([ruleId, texts]) => [...texts.values()].map((pattern) => ({ ruleId, pattern })));
}

function patternSuggestions(
  rules: readonly Rule[], id: string | null, query: string, chips: readonly PatternChip[], formatAction: (action: RuleAction) => string,
): { text: string; ruleId: string; context: string }[] {
  const tokens = (text: string): string[] => patternKey(text).match(/[\p{L}\p{N}]+/gu) ?? [];
  const ownKeys = new Set(chips.map(({ text }) => patternKey(text)));
  const ownWords = new Set(chips.flatMap(({ text }) => tokens(text)));
  const search = patternKey(query);
  return rules.filter((rule) => rule.id !== id).flatMap((rule) => rule.patterns.flatMap((text) => {
    const key = patternKey(text);
    if (!key || ownKeys.has(key) || (search && !key.includes(search))) return [];
    const score = [...new Set(tokens(text))].filter((word) => ownWords.has(word)).length;
    if (!search && ownWords.size && !score) return [];
    const sibling = rule.patterns.find((pattern) => pattern !== text);
    const context = sibling ? `${formatAction(rule.action)} · ${sibling}` : formatAction(rule.action);
    return [{ text, ruleId: rule.id, context, score }];
  })).sort((a, b) => b.score - a.score).slice(0, 6);
}

function appendOption(select: HTMLSelectElement, value: string, label: string): void {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  select.appendChild(option);
}

function formatCategory(category: TagCategory): string {
  if (category === "all") return t("categoryAny");
  if (category === "relationship") return t("categoryRelationship");
  if (category === "character") return t("categoryCharacter");
  return t("categoryFreeform");
}

function getSiteInputError(reason: "empty" | "invalid" | "ao3"): string {
  if (reason === "empty") return t("optionsSiteEmpty");
  if (reason === "ao3") return t("optionsSiteIsAo3");
  return t("optionsSiteInvalid");
}

function formatMatchMode(matchMode: MatchMode): string {
  if (matchMode === "exact") return t("labelExact");
  if (matchMode === "contains") return t("labelContains");
  if (matchMode === "word") return t("labelWord");
  return t("labelWildcard");
}

function createRealDeps(): OptionsAppDeps {
  return {
    listRules: defaultListRules,
    saveRuleEdit: defaultSaveRuleEdit,
    addRulesListener: (callback) => {
      const api = getExtensionApi<ChromeLike>();
      api.runtime?.onMessage?.addListener((message) => {
        if (typeof message === "object" && message !== null && "type" in message && message.type === "RULES_UPDATED") callback();
      });
      api.storage?.onChanged?.addListener((changes, area) => {
        if (area === "local" && STORAGE_KEY_RULES in changes) callback();
      });
    },
    deleteRule: defaultDeleteRule,
    deleteRules: defaultDeleteRules,
    toggleRule: defaultToggleRule,
    getSettings: defaultGetSettings,
    saveSettings: defaultSaveSettings,
    confirmDelete: (rule) => window.confirm(t("optionsDeleteConfirm", [rule.patterns[0]])),
    confirmBulkDelete: (count) => window.confirm(t("optionsBulkDeleteConfirm", [count])),
    confirmRemoveSites: (hosts) => window.confirm(hosts.length === 1
      ? t("optionsSiteRemoveConfirm", [hosts[0]])
      : t("optionsSitesBulkRemoveConfirm", [hosts.length])),
    alertError: (message) => window.alert(message),
    listCustomHosts: async () => {
      const permissionsApi = getExtensionApi<ChromeLike>().permissions;
      if (!permissionsApi) return [];
      return getCustomHosts((await permissionsApi.getAll()).origins ?? []);
    },
    requestCustomHost: async (host) => {
      const permissionsApi = getExtensionApi<ChromeLike>().permissions;
      if (!permissionsApi) return false;
      return permissionsApi.request({ origins: [toCustomOriginPattern(host)] });
    },
    removeCustomHosts: async (hosts) => {
      const permissionsApi = getExtensionApi<ChromeLike>().permissions;
      if (!permissionsApi) return false;
      return permissionsApi.remove({ origins: hosts.map(toCustomOriginPattern) });
    },
    addCustomHostsListener: (callback) => {
      const permissionsApi = getExtensionApi<ChromeLike>().permissions;
      permissionsApi?.onAdded?.addListener(callback);
      permissionsApi?.onRemoved?.addListener(callback);
    },
    logError: (error) => {
      console.error(`${LOG_PREFIX} Options error:`, error);
    },
  };
}
