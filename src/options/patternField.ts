import { patternKey, splitPatternInput } from "../core/rulePatterns";
import { t } from "../shared/i18n";

export interface PatternChip {
  text: string;
  ruleId?: string;
}

type Suggestion = Required<PatternChip> & { context: string };

interface PatternFieldOptions {
  name: "pattern" | "excludePattern";
  label: string;
  limit: number;
  initial: readonly PatternChip[];
  pending: string;
  editing?: number;
  placeholder?: string;
  showKeyboardHint?: boolean;
  suggest?(query: string, chips: readonly PatternChip[]): Suggestion[];
  onChange(): void;
}

export function createPatternField(options: PatternFieldOptions) {
  let chips = [...options.initial];
  let suggestions: Suggestion[] = [];
  let active = -1;
  let editing = options.editing;
  let error = "";
  const element = document.createElement("div");
  element.className = "pattern-field";
  const box = document.createElement("div");
  box.className = "pattern-box";
  const list = document.createElement("ul");
  list.className = "pattern-chips";
  list.setAttribute("aria-label", options.label);
  const entry = document.createElement("input");
  entry.name = options.name;
  entry.id = `rule-${options.name}`;
  entry.type = "text";
  entry.autocomplete = "off";
  entry.setAttribute("aria-label", options.label);
  entry.value = options.pending;
  const add = document.createElement("button");
  add.type = "button";
  add.className = "pattern-add";
  add.textContent = t("optionsAddPattern");
  const hint = document.createElement("p");
  hint.className = "pattern-hint";
  hint.setAttribute("role", "status");
  hint.hidden = true;
  box.append(list, entry, add);
  element.append(box, hint);

  const menu = document.createElement("ul");
  menu.id = `rule-${options.name}-suggestions`;
  menu.className = "pattern-suggestions";
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", options.label);
  menu.hidden = true;
  const usePopover = typeof menu.showPopover === "function";
  if (usePopover) menu.setAttribute("popover", "manual");
  if (options.suggest) {
    entry.setAttribute("role", "combobox");
    entry.setAttribute("aria-autocomplete", "list");
    entry.setAttribute("aria-controls", menu.id);
    entry.setAttribute("aria-expanded", "false");
    element.append(menu);
  }

  function commit(raw = entry.value, selected?: Suggestion): boolean {
    // Clearing the text of a chip being edited means "leave it as it was".
    if (editing !== undefined && !selected && !raw.trim()) {
      cancelEdit();
      return true;
    }
    const additions = selected ? [selected] : splitPatternInput(raw).map((text): PatternChip => ({ text }));
    const known = new Set(chips.filter((_, index) => index !== editing).map(({ text }) => patternKey(text)));
    const unique = additions.filter(({ text }) => {
      const key = patternKey(text);
      if (!key || known.has(key)) return false;
      known.add(key);
      return true;
    });
    const resultingCount = chips.length - Number(editing !== undefined) + unique.length;
    if (unique.length > 0 && resultingCount > Math.max(options.limit, chips.length)) {
      showHint(t("optionsPatternLimit", [options.limit]));
      return false;
    }
    if (!unique.length && (editing !== undefined || raw.trim() && !additions.some(({ text }) => patternKey(text)))) {
      showHint(t("optionsInvalidPattern"));
      return false;
    }
    if (editing !== undefined) {
      const original = chips[editing];
      if (!selected && patternKey(unique[0].text) === patternKey(original.text)) {
        unique[0] = { ...original, text: unique[0].text };
      }
      chips = [...chips.slice(0, editing), ...unique, ...chips.slice(editing + 1)];
      editing = undefined;
    } else {
      chips = [...chips, ...unique];
    }
    entry.value = "";
    showHint("");
    changed();
    return true;
  }

  function cancelEdit(): void {
    editing = undefined;
    entry.value = "";
    error = "";
    changed();
  }

  /** An error replaces the "Esc to cancel" reminder that shows while a chip is being added or edited. */
  function showHint(text: string): void {
    error = text;
    syncHint();
  }

  function syncHint(): void {
    let reminder = "";
    if (options.showKeyboardHint !== false) {
      reminder = editing !== undefined ? t("optionsEditingHint") : entry.value.trim() ? t("optionsAddingHint") : "";
    }
    const text = error || reminder;
    hint.textContent = text;
    hint.hidden = !text;
  }

  function remove(index: number): void {
    if (editing === index) {
      editing = undefined;
      entry.value = "";
    } else if (editing !== undefined && index < editing) {
      editing--;
    }
    chips = chips.filter((_, current) => current !== index);
    changed();
    if (entry.disabled) list.querySelector<HTMLButtonElement>("button")?.focus();
    else entry.focus();
  }

  function render(): void {
    list.replaceChildren(...chips.map(({ text, ruleId }, index) => {
      const chip = document.createElement("li");
      chip.dataset.patternChip = "true";
      if (ruleId) chip.classList.add("is-moved");
      const label = document.createElement("span");
      label.textContent = text;
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "pattern-edit";
      edit.ariaLabel = t("optionsEditPattern", [text]);
      edit.append(label);
      edit.addEventListener("click", () => {
        if (editing === index) { entry.focus(); return; }
        const current = chips[index];
        if ((editing !== undefined || entry.value.trim()) && !commit()) return;
        editing = chips.indexOf(current);
        entry.value = current.text;
        changed();
        entry.focus();
        entry.select();
      });
      if (editing === index) chip.classList.add("is-editing");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "×";
      button.setAttribute("aria-label", t("optionsRemovePattern", [text]));
      button.addEventListener("click", () => remove(index));
      chip.append(edit, button);
      return chip;
    }));
    entry.disabled = chips.length >= options.limit && editing === undefined && !entry.value;
    entry.placeholder = entry.disabled ? t("optionsPatternLimit", [options.limit]) : options.placeholder ?? "";
    add.hidden = !entry.value.trim();
    add.textContent = editing === undefined ? t("optionsAddPattern") : t("optionsEdit");
    syncHint();
  }

  function closeSuggestions(): void {
    if (!options.suggest) return;
    if (usePopover && menu.matches(":popover-open")) menu.hidePopover();
    menu.hidden = true;
    entry.setAttribute("aria-expanded", "false");
    entry.removeAttribute("aria-activedescendant");
    active = -1;
  }

  function refreshSuggestions(): void {
    if (!options.suggest) return;
    suggestions = document.activeElement === entry && !entry.disabled ? options.suggest(entry.value, chips) : [];
    if (!suggestions.length) {
      closeSuggestions();
      return;
    }
    if (active >= suggestions.length) active = -1;
    menu.replaceChildren(...suggestions.map((suggestion, index) => {
      const item = document.createElement("li");
      item.id = `${menu.id}-${index}`;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(active === index));
      const label = document.createElement("span");
      const context = document.createElement("small");
      label.textContent = suggestion.text;
      context.textContent = suggestion.context;
      item.append(label, context);
      item.addEventListener("mousedown", (event) => event.preventDefault());
      item.addEventListener("click", () => commit(suggestion.text, suggestion));
      return item;
    }));
    menu.hidden = false;
    if (usePopover) {
      if (!menu.matches(":popover-open")) menu.showPopover();
      const rect = box.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom;
      const above = rect.top;
      menu.style.width = `${rect.width}px`;
      menu.style.left = `${rect.left}px`;
      menu.style.maxHeight = `${Math.max(0, Math.min(220, Math.max(below, above) - 6))}px`;
      const openAbove = below < menu.offsetHeight + 6 && above > below;
      menu.style.top = `${openAbove ? rect.top - menu.offsetHeight - 3 : rect.bottom + 3}px`;
    }
    entry.setAttribute("aria-expanded", "true");
    if (active >= 0) entry.setAttribute("aria-activedescendant", `${menu.id}-${active}`);
    else entry.removeAttribute("aria-activedescendant");
  }

  function changed(): void {
    active = -1;
    render();
    refreshSuggestions();
    options.onChange();
  }

  entry.addEventListener("focus", refreshSuggestions);
  entry.addEventListener("blur", closeSuggestions);
  function inputChanged(): void {
    const parts = editing === undefined ? entry.value.split(/[,，]/) : [entry.value];
    if (parts.length > 1) {
      const rest = parts.pop() ?? "";
      if (commit(parts.join(","))) entry.value = rest.trimStart();
    }
    changed();
  }

  entry.addEventListener("input", (event) => {
    // Android keyboards compose every word, so keep suggestions live but leave
    // comma splitting until the composition ends.
    if ((event as InputEvent).isComposing) refreshSuggestions();
    else inputChanged();
  });
  entry.addEventListener("compositionend", inputChanged);
  entry.addEventListener("paste", (event) => {
    const pasted = event.clipboardData?.getData("text") ?? "";
    if (!/[,，\r\n]/.test(pasted)) return;
    event.preventDefault();
    const start = entry.selectionStart ?? entry.value.length;
    const end = entry.selectionEnd ?? start;
    commit(entry.value.slice(0, start) + pasted + entry.value.slice(end));
  });
  entry.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      if (editing !== undefined || entry.value) {
        event.preventDefault();
        cancelEdit();
      }
      closeSuggestions();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !menu.hidden) {
      event.preventDefault();
      active = event.key === "ArrowDown"
        ? (active + 1) % suggestions.length
        : (active > 0 ? active - 1 : suggestions.length - 1);
      refreshSuggestions();
      menu.children[active]?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Enter" && (editing !== undefined || entry.value.trim() || (active >= 0 && !menu.hidden))) {
      event.preventDefault();
      const selected = menu.hidden ? undefined : suggestions[active];
      commit(selected?.text ?? entry.value, selected);
    } else if (event.key === "Backspace" && !entry.value && editing === undefined && chips.length) {
      event.preventDefault();
      remove(chips.length - 1);
    }
  });
  add.addEventListener("click", () => {
    commit();
    if (!entry.disabled) entry.focus();
  });
  render();

  return {
    element,
    labelFor: entry.id,
    read: () => ({ chips, pending: entry.value, editing }),
    commit: () => editing !== undefined || entry.value.trim() ? commit() : true,
    closeSuggestions,
    refreshSuggestions,
  };
}
