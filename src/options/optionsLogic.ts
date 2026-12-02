/*
 * Options page logic shared by the desktop UI (optionsApp.ts) and the
 * Firefox Android UI (mobile/mobileApp.ts). Nothing here touches the DOM (D023).
 */
import type { MatchMode, Rule, RuleAction, Settings, TagCategory } from "../core/types";
import { cleanPatternList, patternKey, splitPatternInput } from "../core/rulePatterns";
import { LOG_PREFIX, STORAGE_KEY_RULES } from "../shared/constants";
import { getCustomHosts, parseCustomHostInput, toCustomOriginPattern } from "../shared/customHosts";
import { getExtensionApi } from "../shared/extensionApi";
import { t } from "../shared/i18n";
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
import type { PatternChip } from "./patternField";

export type RuleFields = SaveRuleEditInput["fields"];
export type PatternMoves = SaveRuleEditInput["movedFrom"];
export interface RuleDraft {
  fields: RuleFields;
  patterns: PatternChip[];
  pendingPattern: string;
  pendingExclude: string;
  editingPattern?: number;
  editingExclude?: number;
  exclusionsOpen: boolean;
  baseUpdatedAt?: number;
}
export type ActionFilter = RuleAction | "all";
export type CategoryFilter = TagCategory | "all-categories";
export type StatusFilter = "all" | "enabled" | "disabled";
export interface RuleFilters {
  text: string;
  action: ActionFilter;
  category: CategoryFilter;
  status: StatusFilter;
}
export type SiteMessage = { tone: "success" | "error"; text: string };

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

export const ACTIONS: readonly RuleAction[] = ["highlight", "warn", "hideWork"];
export const MATCH_MODES: readonly MatchMode[] = ["exact", "contains", "word", "wildcard"];
export const CATEGORIES: readonly TagCategory[] = ["all", "relationship", "character", "freeform"];

export function filterRules(rules: readonly Rule[], filters: RuleFilters): Rule[] {
  const text = filters.text.toLowerCase();
  const searchKey = patternKey(text);
  return rules.filter((rule) => {
    const matchesText = text === "" || rule.patterns.some((pattern) =>
      pattern.toLowerCase().includes(text) || (searchKey && patternKey(pattern).includes(searchKey)));
    const matchesAction = filters.action === "all" || rule.action === filters.action;
    const matchesCategory = filters.category === "all-categories" || rule.category === filters.category;
    const matchesStatus =
      filters.status === "all" ||
      (filters.status === "enabled" && rule.enabled) ||
      (filters.status === "disabled" && !rule.enabled);
    return matchesText && matchesAction && matchesCategory && matchesStatus;
  });
}

/** The rule list after a save: the saved rule replaces or joins it, merged rules go, moved patterns leave their source rules. */
export function applyRuleEdit(
  rules: readonly Rule[], rule: Rule, deletedRuleIds: readonly string[], moves: PatternMoves,
): Rule[] {
  const deleted = new Set(deletedRuleIds);
  const hadRule = rules.some(({ id }) => id === rule.id);
  const next = rules.filter(({ id }) => !deleted.has(id)).map((previous) => {
    if (previous.id === rule.id) return rule;
    const moved = new Set(moves.filter((move) => move.ruleId === previous.id).map(({ pattern }) => patternKey(pattern)));
    if (!moved.size) return previous;
    return { ...previous, patterns: previous.patterns.filter((text) => !moved.has(patternKey(text))) };
  });
  if (!hadRule) next.push(rule);
  return next;
}

export function isRuleConflictError(error: unknown): error is Error {
  return error instanceof Error && /^(Rule changed:|Rule not found:|Source rule changed:)/.test(error.message);
}

export function isSourceRuleConflict(error: Error): boolean {
  return error.message.startsWith("Source rule changed:");
}

/** After a source rule changed, chips picked from it only keep their link if the source still has that pattern. */
export function dropStaleMoveChips(chips: readonly PatternChip[], rules: readonly Rule[]): PatternChip[] {
  return chips.map((chip) => {
    if (!chip.ruleId) return chip;
    const source = rules.find(({ id }) => id === chip.ruleId);
    return source?.patterns.some((text) => patternKey(text) === patternKey(chip.text)) ? chip : { text: chip.text };
  });
}

export function withPendingPattern(draft: RuleDraft): RuleDraft {
  return {
    ...draft,
    fields: {
      ...draft.fields,
      patterns: cleanPatternList([...draft.fields.patterns.filter((_, index) => index !== draft.editingPattern), ...splitPatternInput(draft.pendingPattern)]),
    },
  };
}

export function collectPatternMoves(
  rules: readonly Rule[], id: string | null, previous: Rule | undefined, draft: RuleDraft,
): PatternMoves {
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

/** One line per source rule: merged when every pattern moves, otherwise moved. */
export function describePatternMoves(
  rules: readonly Rule[], moves: PatternMoves, formatAction: (action: RuleAction) => string,
): string[] {
  const lines: string[] = [];
  for (const source of rules) {
    const keys = new Set(moves.filter((move) => move.ruleId === source.id).map((move) => patternKey(move.pattern)));
    if (!keys.size) continue;
    const sourceAction = formatAction(source.action);
    lines.push(source.patterns.every((text) => keys.has(patternKey(text)))
      ? t("optionsMergeRule", [source.patterns[0], sourceAction])
      : t("optionsMovePatterns", [source.patterns[0], keys.size, sourceAction]));
  }
  return lines;
}

export function patternSuggestions(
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

export type SiteSaveStart =
  | { status: "invalid"; message: SiteMessage }
  | { status: "unchanged" }
  | { status: "requested"; done: Promise<SiteSaveResult> };
export type SiteSaveResult =
  | { ok: false; formMessage: SiteMessage }
  | { ok: true; pageMessage: SiteMessage };

/**
 * Validates the site form and asks for access. Call it straight from the submit
 * handler: Firefox only allows permission requests inside the user gesture, so
 * the request starts before any await.
 */
export function startSiteSave(
  deps: OptionsAppDeps, input: string, editingHost: string | null, customHosts: readonly string[],
): SiteSaveStart {
  const parsed = parseCustomHostInput(input);
  if (!parsed.ok) return { status: "invalid", message: { tone: "error", text: getSiteInputError(parsed.reason) } };
  if (parsed.host === editingHost) return { status: "unchanged" };
  if (customHosts.includes(parsed.host)) {
    return { status: "invalid", message: { tone: "error", text: t("optionsSiteDuplicate", [parsed.host]) } };
  }
  const request = deps.requestCustomHost(parsed.host);
  return { status: "requested", done: finishSiteSave(deps, request, parsed.host, editingHost) };
}

async function finishSiteSave(
  deps: OptionsAppDeps, request: Promise<boolean>, host: string, previousHost: string | null,
): Promise<SiteSaveResult> {
  try {
    if (!await request) return { ok: false, formMessage: { tone: "error", text: t("optionsSiteDenied") } };
  } catch (error) {
    deps.logError(error);
    return { ok: false, formMessage: { tone: "error", text: t("optionsSiteFailed") } };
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
  return {
    ok: true,
    pageMessage: replacementIncomplete && previousHost
      ? { tone: "error", text: t("optionsSiteReplacePartial", [host, previousHost]) }
      : { tone: "success", text: t("optionsSiteEnabled", [host]) },
  };
}

/** Revokes access to the sites. Like startSiteSave, call it inside the user gesture. */
export function startSiteRemoval(
  deps: OptionsAppDeps, hosts: readonly string[],
): Promise<{ ok: boolean; message: SiteMessage }> {
  const removal = deps.removeCustomHosts(hosts);
  const failed = { ok: false, message: { tone: "error", text: t("optionsSiteFailed") } } as const;
  return (async () => {
    try {
      if (!await removal) return failed;
    } catch (error) {
      deps.logError(error);
      return failed;
    }
    return {
      ok: true,
      message: {
        tone: "success",
        text: hosts.length === 1 ? t("optionsSiteRemoved", [hosts[0]]) : t("optionsSitesRemoved", [hosts.length]),
      },
    };
  })();
}

export function formatCategory(category: TagCategory): string {
  if (category === "all") return t("categoryAny");
  if (category === "relationship") return t("categoryRelationship");
  if (category === "character") return t("categoryCharacter");
  return t("categoryFreeform");
}

export function formatMatchMode(matchMode: MatchMode): string {
  if (matchMode === "exact") return t("labelExact");
  if (matchMode === "contains") return t("labelContains");
  if (matchMode === "word") return t("labelWord");
  return t("labelWildcard");
}

function getSiteInputError(reason: "empty" | "invalid" | "ao3"): string {
  if (reason === "empty") return t("optionsSiteEmpty");
  if (reason === "ao3") return t("optionsSiteIsAo3");
  return t("optionsSiteInvalid");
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

export function createRealDeps(): OptionsAppDeps {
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
