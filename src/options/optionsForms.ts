/*
 * Form parts shared by the desktop and mobile options UIs (D023): the rule
 * draft reader and the tag style editor. Layout stays with each UI.
 */
import type { CustomizableRuleAction, MatchMode, Rule, RuleAction, RuleActionStyles, TagCategory } from "../core/types";
import { ACTION_STYLE_PRESETS, resolveDarkActionColors } from "../core/actionStyles";
import { deriveDarkColors } from "../core/color";
import { getLocalizedCustomizableActionLabel, getLocalizedPresetName, t } from "../shared/i18n";
import type { createPatternField } from "./patternField";
import { describePatternMoves, type PatternMoves, type RuleDraft, type RuleFields } from "./optionsLogic";

type PatternField = ReturnType<typeof createPatternField>;
type RuleStyle = RuleActionStyles["highlight"];

export function createFieldWrapper(name: string, label: string): HTMLElement {
  const wrapper = document.createElement("label");
  wrapper.className = "form-field";
  wrapper.htmlFor = name;
  const labelText = document.createElement("span");
  labelText.textContent = label;
  wrapper.appendChild(labelText);
  return wrapper;
}

/** Reads the rule form. `action`, `matchMode`, `category` and `enabled` are read by name, so selects and radio groups both work. */
export function readRuleDraft(
  form: HTMLFormElement,
  patterns: PatternField,
  excludes: PatternField,
  exclusionsOpen: boolean,
  base: { fields?: Pick<RuleFields, "label" | "note" | "groupId" | "source">; isNew: boolean; baseUpdatedAt?: number },
): RuleDraft {
  const formData = new FormData(form);
  const positive = patterns.read();
  const negative = excludes.read();
  return {
    fields: {
      label: base.fields?.label,
      note: base.fields?.note,
      groupId: base.fields?.groupId,
      source: base.fields?.source ?? (base.isNew ? "manual" : undefined),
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
    exclusionsOpen,
    baseUpdatedAt: base.baseUpdatedAt,
  };
}

export function renderMergeNote(
  note: HTMLElement, rules: readonly Rule[], moves: PatternMoves, formatAction: (action: RuleAction) => string,
): void {
  note.replaceChildren();
  for (const text of describePatternMoves(rules, moves, formatAction)) {
    const line = document.createElement("p");
    line.textContent = text;
    note.append(line);
  }
  note.hidden = !note.childElementCount;
}

export function createStyleEditorRow(action: CustomizableRuleAction, style: RuleStyle): HTMLElement {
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

export function createLockedStyleRow(): HTMLElement {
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

/** Keeps previews, presets and the automatic dark colors in step while the style form is edited. */
export function bindStyleForm(form: HTMLFormElement): void {
  form.addEventListener("input", (event) => {
    markDarkStyleCustom(form, event.target);
    syncAutoDarkStyles(form);
    updateStylePreviews(form);
  });
  form.addEventListener("click", (event) => handleStylePresetClick(event, form));
}

export function readStyleForm(form: HTMLFormElement): RuleActionStyles {
  const formData = new FormData(form);
  const readStyle = (action: CustomizableRuleAction): RuleStyle => {
    const style: RuleStyle = {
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

// Collapsed by default: dark colors are derived automatically (D020) and only
// users who want to override them need the pickers.
function createDarkStyleEditor(action: CustomizableRuleAction, style: RuleStyle): HTMLElement {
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

function createStyleInput(name: string, label: string, type: "text" | "color", value: string): HTMLElement {
  const wrapper = createFieldWrapper(name, label);
  const input = document.createElement("input");
  input.type = type;
  input.name = name;
  input.value = value;
  input.required = true;
  wrapper.appendChild(input);
  return wrapper;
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

  const backgroundInput = form.querySelector<HTMLInputElement>(`[name="${action}BackgroundColor"]`);
  const textInput = form.querySelector<HTMLInputElement>(`[name="${action}TextColor"]`);
  if (!backgroundInput || !textInput) return;

  backgroundInput.value = button.dataset.backgroundColor ?? backgroundInput.value;
  textInput.value = button.dataset.textColor ?? textInput.value;
  // A preset is a complete look, so its dark version is derived again.
  setDarkStyleMode(form, action, "auto");
  syncAutoDarkStyles(form);
  updateStylePreviews(form);
}

function updateStylePreview(form: HTMLFormElement, action: CustomizableRuleAction, style: RuleStyle): void {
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
