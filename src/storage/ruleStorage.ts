import { requestMutation } from "./mutationClient";
import type { Rule } from "../core/types";
import { MAX_RULE_EXCLUDE_PATTERNS, MAX_RULE_PATTERNS, patternKey } from "../core/rulePatterns";
import { STORAGE_KEY_RULES } from "../shared/constants";
import { getExtensionApi } from "../shared/extensionApi";
import type { RuntimeMessage } from "../shared/message";
import { generateId } from "../shared/utils";

const VALID_ACTIONS: readonly Rule["action"][] = ["highlight", "warn", "hideWork"];
const VALID_MATCH_MODES: readonly Rule["matchMode"][] = ["exact", "contains", "word", "wildcard"];
const VALID_CATEGORIES: readonly Rule["category"][] = [
  "relationship",
  "character",
  "freeform",
  "all",
];

/** Errors cross the background message channel as text, so callers tell them apart by these prefixes. */
export const RULE_ERROR_PREFIX = {
  duplicate: "Duplicate rule:",
  notFound: "Rule not found:",
  /** The edited rule's `updatedAt` no longer matches `baseUpdatedAt`. */
  changed: "Rule changed:",
  /** A `movedFrom` rule is gone or no longer has that pattern. */
  sourceChanged: "Source rule changed:",
  full: "Rule full:",
} as const;

type RuleCreateInput = Omit<Rule, "id" | "createdAt" | "updatedAt">;
export type RuleUpdateInput = Partial<Omit<RuleCreateInput, "patterns" | "excludePatterns">>;

export interface SaveRuleEditInput {
  /** `null` creates a rule. */
  id: string | null;
  /** The rule's `updatedAt` when the editor opened it. */
  baseUpdatedAt?: number;
  fields: RuleCreateInput;
  /** Patterns picked from other rules; they leave those rules when this one saves. */
  movedFrom: { ruleId: string; pattern: string }[];
}

export interface SaveRuleEditResult {
  rule: Rule;
  deletedRuleIds: string[];
}

interface ChromeLike {
  storage: {
    local: {
      get(key: string | null): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
  };
  runtime?: {
    sendMessage(message: RuntimeMessage): Promise<unknown> | void;
  };
}

export async function listRules(): Promise<Rule[]> {
  try {
    const result = await getExtensionApi<ChromeLike>().storage.local.get(STORAGE_KEY_RULES);
    const stored = result[STORAGE_KEY_RULES];
    if (!Array.isArray(stored)) return [];
    return stored.map(parseStoredRule).filter((rule): rule is Rule => rule !== null);
  } catch {
    return [];
  }
}

export async function getRule(id: string): Promise<Rule | null> {
  const rules = await listRules();
  return rules.find((rule) => rule.id === id) ?? null;
}

/**
 * Reads one stored rule in either format. Only the shape is checked, not limits or duplicates,
 * so a later limit change never hides rules that are already saved.
 */
export function parseStoredRule(value: unknown): Rule | null {
  if (!isObjectRecord(value)) return null;
  const { pattern, patterns, excludePatterns, ...rest } = value;

  let list: unknown = patterns;
  if (patterns === undefined) {
    if (typeof pattern !== "string" || pattern.trim() === "") return null;
    list = [pattern];
  }
  if (!isPatternTextList(list) || list.length === 0) return null;
  if (excludePatterns !== undefined && !isPatternTextList(excludePatterns)) return null;

  const rule = { ...rest, patterns: [...list] } as unknown as Rule;
  if (excludePatterns?.length) rule.excludePatterns = [...excludePatterns];
  if (typeof rule.id !== "string" || !Number.isFinite(rule.createdAt) || !Number.isFinite(rule.updatedAt)) return null;
  try {
    validateRuleFields(rule);
  } catch {
    return null;
  }
  return rule;
}

async function addRuleLocally(input: RuleCreateInput): Promise<Rule> {
  const fields = prepareRuleFields(input);

  const rules = await readRulesStrict();
  const now = Date.now();
  const rule: Rule = {
    ...fields,
    id: generateId(),
    createdAt: now,
    updatedAt: now,
  };
  const nextRules = [...rules, rule];
  assertNoNewDuplicates(nextRules, rules);

  await saveRules(nextRules);
  notifyRulesUpdated();
  return rule;
}

/** For changes that keep the pattern lists. Pattern edits from the options page go through `saveRuleEdit`. */
async function updateRuleLocally(id: string, patch: RuleUpdateInput): Promise<Rule> {
  const rules = await readRulesStrict();
  const index = findRuleIndex(rules, id);

  if (Object.hasOwn(patch, "patterns") || Object.hasOwn(patch, "excludePatterns")) {
    throw new Error("Use saveRuleEdit to change pattern lists");
  }
  const updated: Rule = {
    ...rules[index],
    ...patch,
    id: rules[index].id,
    createdAt: rules[index].createdAt,
    updatedAt: nextUpdatedAt(rules[index]),
  };
  validateRuleFields(updated);

  const nextRules = [...rules];
  nextRules[index] = updated;
  assertNoNewDuplicates(nextRules, rules);

  await saveRules(nextRules);
  notifyRulesUpdated();
  return updated;
}

/** Options editor save: replaces one rule and takes moved patterns out of their source rules in one write. */
async function saveRuleEditLocally(input: SaveRuleEditInput): Promise<SaveRuleEditResult> {
  const rules = await readRulesStrict();
  const now = Date.now();
  const previous = input.id === null ? undefined : rules[findRuleIndex(rules, input.id)];
  if (previous && previous.updatedAt !== input.baseUpdatedAt) {
    throw new Error(`${RULE_ERROR_PREFIX.changed} ${input.id}`);
  }

  const fields = prepareRuleFields(input.fields);
  const rule: Rule = {
    ...previous,
    ...fields,
    id: previous?.id ?? generateId(),
    createdAt: previous?.createdAt ?? now,
    updatedAt: previous ? nextUpdatedAt(previous, now) : now,
  };
  // The editor owns both lists, so an omitted exclude list clears the stored one.
  if (!fields.excludePatterns) delete rule.excludePatterns;

  const removals = collectMoves(input.movedFrom, rule, rules);
  const deletedRuleIds: string[] = [];
  const nextRules: Rule[] = [];
  for (const stored of rules) {
    if (stored.id === rule.id) {
      nextRules.push(rule);
      continue;
    }
    const movedKeys = removals.get(stored.id);
    if (!movedKeys) {
      nextRules.push(stored);
      continue;
    }
    const remaining = stored.patterns.filter((pattern) => !movedKeys.has(patternKey(pattern)));
    if (remaining.length === 0) {
      deletedRuleIds.push(stored.id);
      continue;
    }
    nextRules.push({ ...stored, patterns: remaining, updatedAt: nextUpdatedAt(stored, now) });
  }
  if (input.id === null) nextRules.push(rule);
  assertNoNewDuplicates(nextRules, rules);

  await saveRules(nextRules);
  notifyRulesUpdated();
  return { rule, deletedRuleIds };
}

/** Pattern keys to remove from each source rule. Only patterns the saved rule actually keeps are moved. */
function collectMoves(
  movedFrom: SaveRuleEditInput["movedFrom"],
  rule: Rule,
  rules: readonly Rule[]
): Map<string, Set<string>> {
  const keptKeys = new Set(rule.patterns.map(patternKey));
  const removals = new Map<string, Set<string>>();
  for (const { ruleId, pattern } of movedFrom) {
    const key = patternKey(String(pattern));
    if (ruleId === rule.id || !keptKeys.has(key)) continue;
    const source = rules.find((candidate) => candidate.id === ruleId);
    if (!source?.patterns.some((sourcePattern) => patternKey(sourcePattern) === key)) {
      throw new Error(`${RULE_ERROR_PREFIX.sourceChanged} ${ruleId}`);
    }
    const keys = removals.get(ruleId) ?? new Set<string>();
    keys.add(key);
    removals.set(ruleId, keys);
  }
  return removals;
}

/** Quick-add "add to existing rule". */
async function appendPatternLocally(ruleId: string, pattern: string): Promise<{ rule: Rule; changed: boolean }> {
  const rules = await readRulesStrict();
  const index = findRuleIndex(rules, ruleId);
  const stored = rules[index];

  const text = typeof pattern === "string" ? pattern.trim() : "";
  const key = patternKey(text);
  if (!key) throw new Error("Rule pattern cannot be empty");
  if (stored.patterns.some((existing) => patternKey(existing) === key)) {
    return { rule: stored, changed: false };
  }
  if (stored.patterns.length >= MAX_RULE_PATTERNS) {
    throw new Error(`${RULE_ERROR_PREFIX.full} ${ruleId}`);
  }
  // `*` cannot be escaped, so it would turn the tag text into a wildcard.
  if (stored.matchMode === "wildcard" && text.includes("*")) {
    throw new Error(`Invalid pattern for a wildcard rule: ${text}`);
  }

  const updated: Rule = { ...stored, patterns: [...stored.patterns, text], updatedAt: nextUpdatedAt(stored) };
  const nextRules = [...rules];
  nextRules[index] = updated;
  assertNoNewDuplicates(nextRules, rules);

  await saveRules(nextRules);
  notifyRulesUpdated();
  return { rule: updated, changed: true };
}

async function deleteRuleLocally(id: string): Promise<void> {
  const rules = await readRulesStrict();
  const nextRules = rules.filter((rule) => rule.id !== id);
  await saveRules(nextRules);
  notifyRulesUpdated();
}

async function deleteRulesLocally(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;

  const deletedIds = new Set(ids);
  const rules = await readRulesStrict();
  const nextRules = rules.filter((rule) => !deletedIds.has(rule.id));
  await saveRules(nextRules);
  notifyRulesUpdated();
}

async function toggleRuleLocally(id: string): Promise<Rule> {
  const rules = await readRulesStrict();
  const index = findRuleIndex(rules, id);

  const updated: Rule = {
    ...rules[index],
    enabled: !rules[index].enabled,
    updatedAt: nextUpdatedAt(rules[index]),
  };

  const nextRules = [...rules];
  nextRules[index] = updated;
  await saveRules(nextRules);
  notifyRulesUpdated();
  return updated;
}

/**
 * Rewrites rules saved with a single `pattern` once after an extension update. Runs in the
 * background write queue. The parsed rules are unchanged, so nothing is broadcast.
 * Returns whether anything was written.
 */
export async function migrateRules(): Promise<boolean> {
  const { rules, hasLegacy } = await readStoredRules();
  if (!hasLegacy) return false;
  await saveRules(rules);
  return true;
}

/** Full check for rules being written. Pattern lists must already be trimmed. */
export function validateRuleInput(input: Partial<Rule>): void {
  validatePatternList(input.patterns, {
    label: "pattern",
    required: true,
    max: MAX_RULE_PATTERNS,
  });
  if (input.excludePatterns !== undefined) {
    validatePatternList(input.excludePatterns, {
      label: "exclude pattern",
      required: false,
      max: MAX_RULE_EXCLUDE_PATTERNS,
    });
  }
  validateRuleFields(input);
}

function validatePatternList(
  list: unknown,
  { label, required, max }: { label: string; required: boolean; max: number }
): void {
  if (!Array.isArray(list) || !list.every((item) => typeof item === "string")) {
    throw new Error(`Invalid ${label} list: expected text entries`);
  }
  if (required && list.length === 0) {
    throw new Error("Rule pattern cannot be empty");
  }
  if (list.length > max) {
    throw new Error(`Too many ${label}s: ${list.length} (max ${max})`);
  }
  const seen = new Set<string>();
  for (const item of list as string[]) {
    const key = patternKey(item);
    if (!key) {
      throw new Error(`Rule ${label} cannot be empty`);
    }
    if (seen.has(key)) {
      throw new Error(`Duplicate ${label} in rule: ${item}`);
    }
    seen.add(key);
  }
}

function validateRuleFields(input: Partial<Rule>): void {
  if (!VALID_ACTIONS.includes(input.action as Rule["action"])) {
    throw new Error(`Invalid action: ${String(input.action)}`);
  }

  if (!VALID_MATCH_MODES.includes(input.matchMode as Rule["matchMode"])) {
    throw new Error(`Invalid matchMode: ${String(input.matchMode)}`);
  }

  if (!VALID_CATEGORIES.includes(input.category as Rule["category"])) {
    throw new Error(`Invalid category: ${String(input.category)}`);
  }

  if (typeof input.enabled !== "boolean") {
    throw new Error("Invalid enabled: expected boolean");
  }
}

/** Stores trimmed original text and leaves out an empty exclude list. */
function prepareRuleFields(fields: RuleCreateInput): RuleCreateInput {
  validateRuleInput(fields);
  const result = { ...fields, patterns: fields.patterns.map((pattern) => pattern.trim()) };
  if (fields.excludePatterns?.length) {
    result.excludePatterns = fields.excludePatterns.map((pattern) => pattern.trim());
  } else {
    delete result.excludePatterns;
  }
  return result;
}

/**
 * Rules with the same action, match mode and category cannot share a pattern. Only pairs this
 * write introduces are checked: a rule's own pattern counts as new unless the same rule already
 * had it with the same action, match mode and category. Older overlaps, for example ones a wider
 * normalization created after an update, never block an edit.
 */
function assertNoNewDuplicates(nextRules: readonly Rule[], previousRules: readonly Rule[]): void {
  const previousKeys = new Map<string, Set<string>>();
  for (const rule of previousRules) {
    previousKeys.set(rule.id, new Set(rule.patterns.map((pattern) => combinationKey(rule, pattern))));
  }

  const owners = new Map<string, Set<string>>();
  for (const rule of nextRules) {
    for (const pattern of rule.patterns) {
      const key = combinationKey(rule, pattern);
      const ids = owners.get(key) ?? new Set<string>();
      ids.add(rule.id);
      owners.set(key, ids);
    }
  }

  for (const rule of nextRules) {
    const before = previousKeys.get(rule.id);
    for (const pattern of rule.patterns) {
      if (!patternKey(pattern)) continue;
      const key = combinationKey(rule, pattern);
      if (before?.has(key)) continue;
      if ((owners.get(key)?.size ?? 0) > 1) {
        throw new Error(`${RULE_ERROR_PREFIX.duplicate} ${pattern}`);
      }
    }
  }
}

function combinationKey(rule: Pick<Rule, "action" | "matchMode" | "category">, pattern: string): string {
  return [rule.action, rule.matchMode, rule.category, patternKey(pattern)].join("\u0000");
}

/** Always moves forward, so `baseUpdatedAt` catches a second write in the same millisecond or after a clock change. */
function nextUpdatedAt(rule: Rule, now = Date.now()): number {
  return Number.isFinite(rule.updatedAt) ? Math.max(now, rule.updatedAt + 1) : now;
}

function findRuleIndex(rules: readonly Rule[], id: string): number {
  const index = rules.findIndex((rule) => rule.id === id);
  if (index === -1) {
    throw new Error(`${RULE_ERROR_PREFIX.notFound} ${id}`);
  }
  return index;
}

async function saveRules(rules: readonly Rule[]): Promise<void> {
  await getExtensionApi<ChromeLike>().storage.local.set({ [STORAGE_KEY_RULES]: [...rules] });
}

/**
 * Tells open extension pages (options, popup) that rules changed. The background also sends
 * this to AO3 tabs. Not awaited: a page that never answers must not hold up the write queue.
 */
function notifyRulesUpdated(): void {
  try {
    const sent = getExtensionApi<ChromeLike>().runtime?.sendMessage({ type: "RULES_UPDATED" });
    void Promise.resolve(sent).catch(() => undefined);
  } catch {
    // No page is listening.
  }
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isPatternTextList(value: unknown): value is string[] {
  return isStringList(value) && value.every((item) => item.trim() !== "");
}

async function readStoredRules(): Promise<{ rules: Rule[]; hasLegacy: boolean }> {
  const result = await getExtensionApi<ChromeLike>().storage.local.get(STORAGE_KEY_RULES);
  const stored = result[STORAGE_KEY_RULES];
  if (stored === undefined) return { rules: [], hasLegacy: false };
  if (!Array.isArray(stored)) throw invalidStoredRulesError();

  const rules: Rule[] = [];
  for (const value of stored) {
    const rule = parseStoredRule(value);
    if (!rule) throw invalidStoredRulesError();
    rules.push(rule);
  }
  const hasLegacy = stored.some((value) => isObjectRecord(value) && Object.hasOwn(value, "pattern"));
  return { rules, hasLegacy };
}

/** Any rule that does not parse blocks every write, so a damaged list is never overwritten. */
async function readRulesStrict(): Promise<Rule[]> {
  return (await readStoredRules()).rules;
}

function invalidStoredRulesError(): Error {
  return new Error("Invalid stored rules; refusing to overwrite existing data");
}

export const addRule = (input: RuleCreateInput): Promise<Rule> => requestMutation("addRule", input);
export const updateRule = (id: string, patch: RuleUpdateInput): Promise<Rule> => requestMutation("updateRule", id, patch);
export const saveRuleEdit = (input: SaveRuleEditInput): Promise<SaveRuleEditResult> => requestMutation("saveRuleEdit", input);
export const appendPattern = (ruleId: string, pattern: string): Promise<Rule> => requestMutation("appendPattern", ruleId, pattern);
export const deleteRule = (id: string): Promise<void> => requestMutation("deleteRule", id);
export const deleteRules = (ids: readonly string[]): Promise<void> => requestMutation("deleteRules", ids);
export const toggleRule = (id: string): Promise<Rule> => requestMutation("toggleRule", id);

/** Handlers reachable through `STORAGE_MUTATION` messages. `migrateRules` stays background-only. */
export const ruleMutationHandlers = {
  addRule: addRuleLocally,
  updateRule: updateRuleLocally,
  saveRuleEdit: saveRuleEditLocally,
  appendPattern: appendPatternLocally,
  deleteRule: deleteRuleLocally,
  deleteRules: deleteRulesLocally,
  toggleRule: toggleRuleLocally,
};
