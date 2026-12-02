import { MAX_RULE_EXCLUDE_PATTERNS, MAX_RULE_PATTERNS } from "../../core/rulePatterns";
import type { Rule, RuleAction } from "../../core/types";
import { t } from "../../shared/i18n";
import { readRuleDraft, renderMergeNote } from "../optionsForms";
import {
  ACTIONS, CATEGORIES, MATCH_MODES, collectPatternMoves, formatCategory, formatMatchMode,
  patternSuggestions, withPendingPattern, type PatternMoves, type RuleDraft,
} from "../optionsLogic";
import { createPatternField } from "../patternField";
import { element, segments, switchInput } from "./mobileControls";

export function createMobileRuleForm(
  rule: Rule | undefined,
  draft: RuleDraft | undefined,
  getRules: () => readonly Rule[],
  formatAction: (action: RuleAction) => string,
  save: (current: RuleDraft, movedFrom: PatternMoves) => void,
) {
  const id = rule?.id ?? null;
  const fields = draft?.fields ?? rule;
  const baseUpdatedAt = draft ? draft.baseUpdatedAt : rule?.updatedAt;
  const form = element("form", "mobile-rule-form");
  form.id = "mobile-rule-form";

  const patterns = createPatternField({
    name: "pattern", label: t("optionsFieldPattern"), limit: MAX_RULE_PATTERNS,
    initial: draft?.patterns ?? rule?.patterns.map((text) => ({ text })) ?? [],
    pending: draft?.pendingPattern ?? "", editing: draft?.editingPattern,
    placeholder: t("mobilePatternPlaceholder"), showKeyboardHint: false,
    suggest: (query, chips) => patternSuggestions(getRules(), id, query, chips, formatAction),
    onChange: updatePreview,
  });
  const label = element("label", "pattern-field-label", t("optionsFieldPattern"));
  label.htmlFor = patterns.labelFor;
  const excludes = createPatternField({
    name: "excludePattern", label: t("optionsExcludePatterns"), limit: MAX_RULE_EXCLUDE_PATTERNS,
    initial: fields?.excludePatterns?.map((text) => ({ text })) ?? [],
    pending: draft?.pendingExclude ?? "", editing: draft?.editingExclude,
    placeholder: t("mobileExcludePlaceholder"), showKeyboardHint: false, onChange: updatePreview,
  });
  const details = element("details", "pattern-excludes");
  details.open = draft?.exclusionsOpen ?? false;
  const summary = element("summary");
  details.append(summary, excludes.element);

  const mergeNote = element("div", "pattern-merge-note");
  mergeNote.setAttribute("aria-live", "polite");
  const required = element("p", "pattern-hint", t("optionsPatternRequired"));
  required.setAttribute("role", "alert");
  required.hidden = true;
  const enabled = switchInput(t("labelEnabled"), fields?.enabled ?? true);
  enabled.name = "enabled";
  const enabledRow = element("label", "mobile-enabled");
  enabledRow.append(element("span", "", t("labelEnabled")), enabled);

  form.append(
    label, patterns.element, required, mergeNote, details,
    segments("action", t("optionsFieldAction"), ACTIONS, fields?.action ?? "highlight", formatAction),
    segments("matchMode", t("optionsFieldMatchMode"), MATCH_MODES, fields?.matchMode ?? "exact", formatMatchMode),
    segments("category", t("optionsFieldCategory"), CATEGORIES, fields?.category ?? "all", formatCategory),
    enabledRow,
  );

  function readDraft(): RuleDraft {
    return readRuleDraft(form, patterns, excludes, details.open, { fields, isNew: !id, baseUpdatedAt });
  }

  function updatePreview(): void {
    const current = readDraft();
    const count = current.fields.excludePatterns?.length ?? 0;
    summary.textContent = t("optionsExcludePatterns") + (count ? ` (${count})` : "");
    const rules = getRules();
    const moves = collectPatternMoves(rules, id, rule, withPendingPattern(current));
    renderMergeNote(mergeNote, rules, moves, formatAction);
  }

  form.addEventListener("input", () => {
    required.hidden = true;
    updatePreview();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!patterns.commit() || !excludes.commit()) return;
    const current = readDraft();
    if (!current.fields.patterns.length) {
      required.hidden = false;
      form.querySelector<HTMLInputElement>("[name=pattern]")?.focus();
      return;
    }
    save(current, collectPatternMoves(getRules(), id, rule, current));
  });
  updatePreview();
  return {
    form,
    closeSuggestions: patterns.closeSuggestions,
    refreshPreview: () => {
      updatePreview();
      patterns.refreshSuggestions();
    },
  };
}
