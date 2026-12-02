import "./mobile.css";
import type { LanguagePreference, Rule, RuleAction, Settings, ThemePreference } from "../../core/types";
import { applyActionColors } from "../../shared/actionColors";
import { AO3_HOST } from "../../shared/customHosts";
import { applyDocumentLanguage, getLocalizedActionLabel, setLanguagePreference, t, type MessageKey } from "../../shared/i18n";
import { FEEDBACK_URL } from "../../shared/links";
import { formatRuleSaveError } from "../../shared/ruleError";
import { bindStyleForm, createFieldWrapper, createLockedStyleRow, createStyleEditorRow, readStyleForm } from "../optionsForms";
import {
  ACTIONS, CATEGORIES, applyRuleEdit, createRealDeps, dropStaleMoveChips, filterRules, formatCategory,
  formatMatchMode, isRuleConflictError, isSourceRuleConflict, startSiteRemoval, startSiteSave,
  type OptionsAppDeps, type RuleDraft, type RuleFilters, type SiteMessage, type StatusFilter,
} from "../optionsLogic";
import { actionBar, button, element, formActions, segments, setNotice, switchInput } from "./mobileControls";
import { createMobileRuleForm } from "./mobileRuleForm";

type Page = { name: "rules" | "styles" | "sites" } | { name: "rule"; id?: string; draft?: RuleDraft } | { name: "site"; host?: string };
type Sheet = "filter" | "settings";
const DEFAULT_FILTERS: RuleFilters = { text: "", action: "all", category: "all-categories", status: "all" };
const STATUS_OPTIONS: Record<StatusFilter, MessageKey> = { all: "mobileAll", enabled: "optionsNavEnabled", disabled: "optionsNavPaused" };
const THEME_OPTIONS: Record<ThemePreference, MessageKey> = { auto: "themeAuto", light: "themeLight", dark: "themeDark" };
const LANGUAGE_OPTIONS: Record<LanguagePreference, MessageKey> = { auto: "languageAuto", en: "languageEnglish", "zh_CN": "languageChineseSimplified" };

export async function renderMobileOptions(container: HTMLElement, deps: OptionsAppDeps = createRealDeps()): Promise<void> {
  let [rules, settings, hosts] = await Promise.all([deps.listRules(), deps.getSettings(), loadHosts()]);
  let page: Page = { name: "rules" };
  let filters = { ...DEFAULT_FILTERS };
  let selecting = false;
  const selected = new Set<string>();
  let listScroll = 0;
  let siteMessage: SiteMessage | null = null;
  let busy = false;
  let rulesVersion = 0;
  let hostsVersion = 0;
  let dialog: HTMLDialogElement | undefined;
  let dialogNotice: HTMLElement | undefined;
  let updateList: (() => void) | undefined;
  let updateRulePreview: (() => void) | undefined;
  const shell = element("div", "mobile-options");
  const header = element("header", "mobile-header");
  const title = element("h1");
  title.tabIndex = -1;
  const main = element("main", "mobile-content");
  const notice = element("p", "mobile-notice");
  notice.setAttribute("role", "status");
  const body = element("div", "mobile-body");
  const bottom = element("div", "mobile-bottom");
  main.append(notice, body);
  shell.append(header, main, bottom);
  container.replaceChildren(shell);
  applyLanguage();
  renderPage();
  deps.addRulesListener(() => void refreshRules());
  deps.addCustomHostsListener(() => void refreshHosts());

  function applyLanguage(): void {
    setLanguagePreference(settings.languagePreference);
    applyDocumentLanguage();
  }

  function formatAction(action: RuleAction): string {
    return action === "hideWork" ? t("actionCollapse") : getLocalizedActionLabel(action, settings.actionStyles);
  }

  async function loadHosts(fallback: string[] = []): Promise<string[]> {
    try {
      return await deps.listCustomHosts();
    } catch (error) {
      deps.logError(error);
      return fallback;
    }
  }

  async function refreshRules(): Promise<void> {
    if (busy) return;
    const version = ++rulesVersion;
    try {
      const latest = await deps.listRules();
      if (version !== rulesVersion) return;
      if (busy) return;
      rules = latest;
      updateList?.();
      updateRulePreview?.();
    } catch (error) {
      deps.logError(error);
    }
  }

  async function refreshHosts(): Promise<void> {
    if (busy) return;
    const version = ++hostsVersion;
    try {
      const latest = await deps.listCustomHosts();
      if (version !== hostsVersion) return;
      if (busy) return;
      if (latest.join("\n") === hosts.join("\n")) return;
      hosts = latest;
      if (page.name === "sites") renderSites();
      const count = dialog?.querySelector(".mobile-site-count");
      if (count) count.textContent = String(hosts.length);
    } catch (error) {
      deps.logError(error);
    }
  }

  async function run(
    operation: () => Promise<void>,
    errorText: (error: unknown) => string = () => t("optionsOperationFailed"),
    errorNotice = dialogNotice ?? notice,
  ): Promise<void> {
    if (busy) return;
    busy = true;
    // Pending reads must never replace the result of a newer write.
    rulesVersion++;
    hostsVersion++;
    const focus = document.activeElement;
    const controls = Array.from(shell.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input:enabled, button:enabled"));
    setNotice(errorNotice, "");
    try {
      // Start origin permission requests before disabling controls or awaiting anything.
      const pending = operation();
      controls.forEach((control) => { control.disabled = true; });
      shell.setAttribute("aria-busy", "true");
      await pending;
    } catch (error) {
      deps.logError(error);
      setNotice(errorNotice, errorText(error));
    } finally {
      controls.forEach((control) => { control.disabled = false; });
      shell.removeAttribute("aria-busy");
      busy = false;
      if (focus instanceof HTMLElement && focus.isConnected && document.activeElement === document.body) focus.focus();
      void refreshRules();
      void refreshHosts();
    }
  }

  function navigate(next: Page, sheet?: Sheet): void {
    if (page.name === "rules" && next.name !== "rules") listScroll = main.scrollTop;
    closeSheet();
    page = next;
    renderPage();
    title.focus({ preventScroll: true });
    if (sheet) openSheet(sheet);
  }

  function closeSheet(): void {
    dialog?.close();
    dialog?.remove();
    dialog = undefined;
    dialogNotice = undefined;
  }

  function back(): void {
    if (busy) return;
    switch (page.name) {
      case "rule": navigate({ name: "rules" }); break;
      case "styles":
      case "sites": navigate({ name: "rules" }, "settings"); break;
      case "site": navigate({ name: "sites" }); break;
    }
  }

  function renderPage(): void {
    updateList = undefined;
    updateRulePreview = undefined;
    main.onscroll = null;
    header.replaceChildren();
    body.replaceChildren();
    bottom.replaceChildren();
    setNotice(notice, "");
    if (page.name !== "rules" || selecting) {
      const arrow = button("←", page.name === "rules" ? leaveSelection : back, "mobile-icon");
      arrow.setAttribute("aria-label", t("quickAddBack"));
      header.append(arrow);
    }
    header.append(title);
    switch (page.name) {
      case "rules": renderRules(); break;
      case "rule": renderRule(page); break;
      case "styles": renderStyles(); break;
      case "sites": renderSites(); break;
      case "site": renderSite(page.host ?? null); break;
    }
    main.scrollTop = page.name === "rules" ? listScroll : 0;
  }

  function leaveSelection(): void {
    selecting = false;
    selected.clear();
    listScroll = main.scrollTop;
    renderPage();
    header.querySelector<HTMLButtonElement>(".mobile-select")?.focus();
  }

  function renderRules(): void {
    const select = button(t("mobileSelect"), () => {
      selecting = true;
      listScroll = main.scrollTop;
      renderPage();
      title.focus({ preventScroll: true });
    }, "mobile-icon mobile-select");
    if (!selecting) {
      const gear = button("⚙︎", () => openSheet("settings"), "mobile-icon mobile-gear");
      gear.setAttribute("aria-label", t("mobileSettings"));
      header.append(select, gear);
    }
    const toolbar = element("div", "mobile-toolbar");
    const searchRow = element("div", "mobile-search-row");
    const search = element("input", "mobile-search");
    search.type = "search";
    search.value = filters.text;
    search.placeholder = t("optionsSearchPlaceholder");
    search.setAttribute("aria-label", search.placeholder);
    const filter = button(t("mobileFilter"), () => openSheet("filter"));
    const searchField = element("div", "mobile-search-field");
    searchField.append(search);
    searchRow.append(searchField, filter);
    const statuses = segments("status", t("optionsTableStatus"), ["all", "enabled", "disabled"] as const, filters.status,
      (status) => t(STATUS_OPTIONS[status]), (status) => {
        filters.status = status;
        updateResults();
      });
    statuses.classList.add("mobile-statuses");
    toolbar.append(searchRow, statuses);

    const results = element("div", "mobile-results");
    const selectAll = element("input");
    selectAll.type = "checkbox";
    selectAll.setAttribute("aria-label", t("optionsSelectAllRules"));
    const selectAllRow = element("label", "mobile-select-all");
    selectAllRow.append(selectAll, element("span", "", t("mobileSelectAll")));
    const add = button(t("optionsAddRule"), () => navigate({ name: "rule" }), "mobile-button mobile-primary");
    const remove = button("", deleteSelected, "mobile-button mobile-primary");
    const clearResults = () => {
      filters = { ...DEFAULT_FILTERS };
      search.value = "";
      search.focus();
      updateResults();
    };
    let visible: Rule[] = [];
    let selectionInputs = new Map<string, HTMLInputElement>();
    search.addEventListener("input", () => {
      filters.text = search.value;
      updateResults();
    });
    selectAll.addEventListener("change", () => {
      for (const { id } of visible) {
        if (selectAll.checked) selected.add(id);
        else selected.delete(id);
      }
      updateSelection();
    });
    body.append(toolbar, selectAllRow, results);
    bottom.append(actionBar(selecting ? remove : add));

    function deleteSelected(): void {
      if (busy || !selected.size || !deps.confirmBulkDelete(selected.size)) return;
      const ids = [...selected];
      void run(async () => {
        await deps.deleteRules(ids);
        rules = rules.filter(({ id }) => !selected.has(id));
        leaveSelection();
      });
    }

    function updateSelection(): void {
      title.textContent = selecting ? t("optionsSelectedCount", [selected.size]) : t("optionsRules");
      remove.textContent = t("mobileDeleteSelected", [selected.size]);
      remove.disabled = !selected.size;
      const checked = visible.filter(({ id }) => selected.has(id)).length;
      selectAll.checked = checked > 0 && checked === visible.length;
      selectAll.indeterminate = checked > 0 && checked < visible.length;
      for (const [id, input] of selectionInputs) input.checked = selected.has(id);
    }

    function updateResults(): void {
      const focusId = document.activeElement instanceof HTMLInputElement ? document.activeElement.dataset.ruleToggle : undefined;
      const counts = { all: rules.length, enabled: rules.filter(({ enabled }) => enabled).length, disabled: 0 };
      counts.disabled = counts.all - counts.enabled;
      for (const input of statuses.querySelectorAll<HTMLInputElement>("input")) {
        const status = input.value as StatusFilter;
        input.checked = status === filters.status;
        input.nextElementSibling!.textContent = `${t(STATUS_OPTIONS[status])} ${counts[status]}`;
      }
      const filterCount = Number(filters.action !== "all") + Number(filters.category !== "all-categories");
      filter.replaceChildren(t("mobileFilter"));
      if (filterCount) filter.append(element("span", "mobile-filter-count", String(filterCount)));
      const ids = new Set(rules.map(({ id }) => id));
      for (const id of selected) if (!ids.has(id)) selected.delete(id);
      visible = filterRules(rules, filters);
      if (selecting) {
        const visibleIds = new Set(visible.map(({ id }) => id));
        for (const id of selected) if (!visibleIds.has(id)) selected.delete(id);
      }
      toolbar.hidden = !rules.length;
      select.hidden = !rules.length;
      selectAllRow.hidden = !selecting || !visible.length;
      selectionInputs = new Map();
      results.replaceChildren();
      if (!visible.length) {
        results.append(createEmptyState(clearResults));
      } else {
        const list = element("ul", "mobile-rule-list");
        for (const rule of visible) list.append(createRuleRow(rule));
        results.append(list);
      }
      updateSelection();
      if (focusId) {
        const toggles = results.querySelectorAll<HTMLInputElement>("[data-rule-toggle]");
        Array.from(toggles).find((input) => input.dataset.ruleToggle === focusId)?.focus({ preventScroll: true });
      }
    }

    function createRuleRow(rule: Rule): HTMLElement {
      const row = element("li", "mobile-rule");
      row.classList.toggle("is-paused", !rule.enabled);
      const label = element("strong", "mobile-pattern", rule.patterns[0]);
      const name = element("span", "mobile-rule-name");
      name.append(label);
      if (rule.patterns.length > 1) name.append(element("span", "mobile-pattern-count", `+${rule.patterns.length - 1}`));
      const meta = element("span", "mobile-rule-meta");
      const badge = element("span", `mobile-badge is-${rule.action}`, formatAction(rule.action));
      if (rule.action !== "hideWork") applyActionColors(badge, settings.actionStyles[rule.action]);
      meta.append(badge, element("span", "", `${formatMatchMode(rule.matchMode)} · ${formatCategory(rule.category)}`));
      if (selecting) {
        const item = element("label", "mobile-rule-select");
        const check = element("input");
        check.type = "checkbox";
        check.setAttribute("aria-label", t("optionsSelectRule", [rule.patterns[0]]));
        selectionInputs.set(rule.id, check);
        check.addEventListener("change", () => {
          if (check.checked) selected.add(rule.id);
          else selected.delete(rule.id);
          updateSelection();
        });
        const details = element("span", "mobile-rule-details");
        details.append(name, meta);
        item.append(check, details);
        row.append(item);
      } else {
        const edit = button("", () => navigate({ name: "rule", id: rule.id }), "mobile-rule-details");
        edit.append(name, meta);
        const toggle = switchInput(t("mobileRuleStatus", [rule.patterns[0]]), rule.enabled);
        toggle.dataset.ruleToggle = rule.id;
        toggle.addEventListener("change", () => void run(async () => {
          // Keep the previous status visible until the write succeeds.
          toggle.checked = rule.enabled;
          const updated = await deps.toggleRule(rule.id);
          rules = rules.map((entry) => entry.id === updated.id ? updated : entry);
          updateResults();
          Array.from(results.querySelectorAll<HTMLInputElement>("[data-rule-toggle]"))
            .find((input) => input.dataset.ruleToggle === rule.id)?.focus({ preventScroll: true });
        }));
        row.append(edit, toggle);
      }
      return row;
    }

    updateList = updateResults;
    updateResults();
  }

  function createEmptyState(clear: () => void): HTMLElement {
    const empty = element("section", "mobile-empty");
    const hasRules = rules.length > 0;
    empty.append(
      element("h2", "", t(hasRules ? "optionsNoMatchingRulesTitle" : "optionsNoRulesTitle")),
      element("p", "", t(hasRules ? "optionsNoMatchingRulesBody" : "optionsNoRulesBody")),
    );
    if (hasRules) empty.append(button(t("optionsClearFilters"), clear));
    else empty.append(element("p", "", t("mobileEmptyQuickAdd")));
    return empty;
  }

  function renderRule(currentPage: Extract<Page, { name: "rule" }>): void {
    const { id, draft } = currentPage;
    const rule = rules.find((entry) => entry.id === id);
    title.textContent = t(id ? "mobileEditRule" : "optionsNewRule");
    const editor = createMobileRuleForm(rule, draft, () => rules, formatAction, (current, movedFrom) => {
      void run(async () => {
        try {
          const result = await deps.saveRuleEdit({ id: id ?? null, baseUpdatedAt: current.baseUpdatedAt, fields: current.fields, movedFrom });
          rules = applyRuleEdit(rules, result.rule, result.deletedRuleIds, movedFrom);
          navigate({ name: "rules" });
        } catch (error) {
          if (isRuleConflictError(error)) {
            rules = await deps.listRules();
            if (isSourceRuleConflict(error)) {
              current.patterns = dropStaleMoveChips(current.patterns, rules);
              navigate({ name: "rule", id, draft: current });
            } else {
              navigate(id && rules.some((entry) => entry.id === id) ? { name: "rule", id } : { name: "rules" });
            }
          }
          throw error;
        }
      }, formatRuleSaveError);
    });
    body.append(editor.form);
    updateRulePreview = editor.refreshPreview;
    main.onscroll = editor.closeSuggestions;
    if (rule) {
      const remove = button(t("mobileDeleteRule"), () => {
        if (busy || !deps.confirmDelete(rule)) return;
        void run(async () => {
          await deps.deleteRule(rule.id);
          rules = rules.filter((entry) => entry.id !== rule.id);
          navigate({ name: "rules" });
        });
      }, "mobile-button mobile-danger");
      bottom.append(remove);
    }
    bottom.append(formActions(editor.form, t(id ? "optionsSave" : "optionsCreate"), back));
  }

  function renderStyles(): void {
    title.textContent = t("optionsTagStyles");
    const form = element("form", "mobile-style-form");
    form.id = "mobile-style-form";
    form.append(createStyleEditorRow("highlight", settings.actionStyles.highlight),
      createStyleEditorRow("warn", settings.actionStyles.warn), createLockedStyleRow());
    bindStyleForm(form);
    const colors = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="color"]'), (input) => {
      const field = element("span", "mobile-color-control");
      const value = element("span");
      value.setAttribute("aria-hidden", "true");
      input.replaceWith(field);
      field.append(input, value);
      return { input, value };
    });
    const syncColors = () => {
      for (const { input, value } of colors) value.textContent = input.value.toUpperCase();
    };
    syncColors();
    form.addEventListener("input", syncColors);
    form.addEventListener("click", syncColors);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void run(async () => {
        settings = await deps.saveSettings({ actionStyles: readStyleForm(form) });
        navigate({ name: "rules" }, "settings");
      });
    });
    body.append(form);
    bottom.append(formActions(form, t("optionsSave"), back));
  }

  function renderSites(): void {
    title.textContent = t("optionsSites");
    setNotice(notice, siteMessage?.text ?? "", siteMessage?.tone);
    const list = element("ul", "mobile-site-list");
    const official = element("li", "mobile-default-site", AO3_HOST);
    official.append(element("small", "", t("optionsSiteDefault")));
    list.append(official);
    for (const host of hosts) {
      const row = element("li");
      const edit = button(host, () => navigate({ name: "site", host }), "mobile-link-row mobile-chevron");
      row.append(edit);
      list.append(row);
    }
    body.replaceChildren(list);
    bottom.replaceChildren(actionBar(button(t("optionsAddSite"), () => navigate({ name: "site" }), "mobile-button mobile-primary")));
  }

  function renderSite(host: string | null): void {
    title.textContent = t(host ? "mobileEditSite" : "optionsNewSite");
    const form = element("form", "mobile-site-form");
    form.id = "mobile-site-form";
    const field = createFieldWrapper("mobile-site-address", t("optionsSiteField"));
    const input = element("input");
    input.id = "mobile-site-address";
    input.type = "text";
    input.inputMode = "url";
    input.autocapitalize = "off";
    input.spellcheck = false;
    input.value = host ?? "";
    field.append(input);
    const formNotice = element("p", "mobile-notice");
    formNotice.setAttribute("role", "status");
    setNotice(formNotice, "");
    form.append(field, formNotice);
    if (!host) form.append(element("p", "mobile-site-hint", t("optionsSitesHint")));
    form.append(element("p", "mobile-site-hint", t("optionsSitesTrustNote")));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void run(async () => {
        const start = startSiteSave(deps, input.value, host, hosts);
        if (start.status === "invalid") {
          setNotice(formNotice, start.message.text);
          return;
        }
        if (start.status === "requested") {
          const result = await start.done;
          if (!result.ok) {
            setNotice(formNotice, result.formMessage.text);
            return;
          }
          hosts = await loadHosts(hosts);
          siteMessage = result.pageMessage;
        }
        navigate({ name: "sites" });
      }, () => t("optionsSiteFailed"), formNotice);
    });
    input.addEventListener("input", () => setNotice(formNotice, ""));
    body.append(form);
    if (host) bottom.append(button(t("mobileRemoveSite"), () => {
      if (busy || !deps.confirmRemoveSites([host])) return;
      void run(async () => {
        const result = await startSiteRemoval(deps, [host]);
        if (!result.ok) {
          setNotice(notice, result.message.text);
          return;
        }
        siteMessage = result.message;
        hosts = hosts.filter((entry) => entry !== host);
        navigate({ name: "sites" });
      }, () => t("optionsSiteFailed"));
    }, "mobile-button mobile-danger"));
    bottom.append(formActions(form, t(host ? "optionsSave" : "optionsSiteEnable"), back));
  }

  function openSheet(kind: Sheet): void {
    closeSheet();
    const sheet = element("dialog", "mobile-sheet");
    const heading = element("h2", "mobile-sheet-title", t(kind === "filter" ? "mobileFilter" : "mobileSettings"));
    heading.id = "mobile-sheet-title";
    heading.tabIndex = -1;
    sheet.setAttribute("aria-labelledby", heading.id);
    const content = element("div", "mobile-sheet-content");
    const feedback = element("p", "mobile-notice");
    feedback.setAttribute("role", "status");
    setNotice(feedback, "");
    content.append(feedback);
    const finish = button(t("mobileDone"), closeSheet, "mobile-button mobile-primary");
    const actions = actionBar(finish);
    sheet.append(heading, content, actions);
    sheet.addEventListener("cancel", (event) => {
      event.preventDefault();
      if (!busy) closeSheet();
    });
    sheet.addEventListener("click", (event) => {
      if (event.target !== sheet || busy) return;
      const { top, bottom, left, right } = sheet.getBoundingClientRect();
      if (event.clientY < top || event.clientY > bottom || event.clientX < left || event.clientX > right) closeSheet();
    });
    if (kind === "filter") {
      let action = filters.action;
      let category = filters.category;
      const actionGroup = segments("filter-action", t("optionsFieldAction"), ["all", ...ACTIONS], action,
        (value) => value === "all" ? t("mobileAll") : formatAction(value), (value) => { action = value; });
      const categoryGroup = segments("filter-category", t("optionsFieldCategory"), ["all-categories", ...CATEGORIES.filter((value) => value !== "all")], category,
        (value) => value === "all-categories" ? t("mobileAll") : formatCategory(value), (value) => { category = value; });
      content.append(actionGroup, categoryGroup);
      finish.addEventListener("click", () => {
        filters = { ...filters, action, category };
        updateList?.();
      });
      actions.prepend(button(t("optionsClearFilters"), () => {
        filters = { ...filters, action: "all", category: "all-categories" };
        closeSheet();
        updateList?.();
      }));
    } else {
      content.append(
        segments("theme", t("themeLabel"), ["auto", "light", "dark"] as const, settings.themePreference,
          (value) => t(THEME_OPTIONS[value]), (themePreference) => savePreference({ themePreference }, "theme")),
        segments("language", t("languageLabel"), ["auto", "en", "zh_CN"] as const, settings.languagePreference,
          (value) => t(LANGUAGE_OPTIONS[value]), (languagePreference) => savePreference({ languagePreference }, "language")),
      );
      const styles = button(t("optionsTagStyles"), () => navigate({ name: "styles" }), "mobile-link-row mobile-chevron");
      const sites = button(t("optionsSites"), () => {
        siteMessage = null;
        navigate({ name: "sites" });
      }, "mobile-link-row mobile-chevron");
      sites.append(element("small", "mobile-site-count", String(hosts.length)));
      const guide = element("a", "mobile-link-row mobile-external", t("optionsUserGuide"));
      guide.href = "guide.html";
      const feedbackLink = element("a", "mobile-link-row mobile-external mobile-feedback", t("optionsFeedback"));
      feedbackLink.href = FEEDBACK_URL;
      for (const link of [guide, feedbackLink]) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
      content.append(styles, sites, guide, feedbackLink, element("p", "mobile-local-note", t("optionsSavedInBrowser")));
    }
    dialog = sheet;
    dialogNotice = feedback;
    shell.append(sheet);
    sheet.showModal();
    heading.focus();
  }

  function savePreference(patch: Partial<Settings>, group: "theme" | "language"): void {
    void run(async () => {
      try {
        settings = await deps.saveSettings(patch);
      } catch (error) {
        const previous = group === "theme" ? settings.themePreference : settings.languagePreference;
        const radios = dialog?.querySelectorAll<HTMLInputElement>(`[name=${group}]`) ?? [];
        for (const radio of radios) radio.checked = radio.value === previous;
        throw error;
      }
      if (group === "language") {
        applyLanguage();
        listScroll = main.scrollTop;
        closeSheet();
        renderPage();
        openSheet("settings");
        dialog?.querySelector<HTMLInputElement>("[name=language]:checked")?.focus();
      }
    });
  }
}
