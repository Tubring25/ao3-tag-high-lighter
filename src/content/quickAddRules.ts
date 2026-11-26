import { compileRuleMatcher, describeTag } from "../core/patternMatch";
import { MAX_RULE_PATTERNS, patternKey } from "../core/rulePatterns";
import type { ParsedTag, Rule } from "../core/types";

// Which existing rules quick-add can offer for "add this tag to an existing rule" (D021).

export const MAX_JOIN_CANDIDATES = 5;

export type JoinTag = Pick<ParsedTag, "text" | "normalizedText" | "category">;

export interface JoinCandidate {
  rule: Rule;
  /** Already at the pattern limit: shown, but not selectable. */
  full: boolean;
}

/**
 * Rules the tag can be added to: they apply to the tag's category, do not match it yet, would match
 * it once the text is added, and adding it would not duplicate another rule with the same
 * action, match mode and category. Ranked by words shared with the tag, at most `limit` rows.
 */
export function findJoinCandidates(
  rules: readonly Rule[],
  tag: JoinTag,
  query = "",
  limit = MAX_JOIN_CANDIDATES
): JoinCandidate[] {
  const tagKey = patternKey(tag.text);
  if (!tagKey) return [];
  const forms = describeTag(tag.normalizedText, tag.category, tag.text);
  const tagWords = new Set(wordsOf(tagKey));
  const search = patternKey(query);

  const ranked = rules
    .filter((rule) => canTakePattern(rule, tag, tagKey, forms, rules))
    .filter((rule) => !search || rule.patterns.some((pattern) => patternKey(pattern).includes(search)))
    .map((rule, order) => ({
      rule,
      order,
      full: rule.patterns.length >= MAX_RULE_PATTERNS,
      shared: countSharedWords(rule, tagWords),
    }));

  ranked.sort((a, b) =>
    b.shared - a.shared ||
    Number(a.full) - Number(b.full) ||
    b.rule.patterns.length - a.rule.patterns.length ||
    a.order - b.order
  );
  return ranked.slice(0, limit).map(({ rule, full }) => ({ rule, full }));
}

function canTakePattern(
  rule: Rule,
  tag: JoinTag,
  tagKey: string,
  forms: ReturnType<typeof describeTag>,
  rules: readonly Rule[]
): boolean {
  if (!rule.enabled || (rule.category !== "all" && rule.category !== tag.category)) return false;
  // `*` is the wildcard syntax, so a tag containing it could not be stored as literal text.
  if (rule.matchMode === "wildcard" && tag.text.includes("*")) return false;
  if (rule.patterns.some((pattern) => patternKey(pattern) === tagKey)) return false;
  if (compileRuleMatcher(rule).test(forms)) return false;
  // The new text must be able to match: an exclusion on this tag would swallow it.
  if (!compileRuleMatcher({ ...rule, patterns: [tag.text] }).test(forms)) return false;
  return !rules.some((other) =>
    other.id !== rule.id &&
    other.action === rule.action &&
    other.matchMode === rule.matchMode &&
    other.category === rule.category &&
    other.patterns.some((pattern) => patternKey(pattern) === tagKey)
  );
}

function countSharedWords(rule: Rule, tagWords: ReadonlySet<string>): number {
  const shared = new Set<string>();
  for (const pattern of rule.patterns) {
    for (const word of wordsOf(patternKey(pattern))) {
      if (tagWords.has(word)) shared.add(word);
    }
  }
  return shared.size;
}

function wordsOf(key: string): string[] {
  return key.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1);
}
