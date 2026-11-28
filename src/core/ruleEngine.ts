import type { MatchResult, ParsedWork, Rule, TagMatch, WorkMatchSummary } from "./types";
import { compileRuleMatcher, describeTag } from "./patternMatch";

export function matchRules(works: readonly ParsedWork[], rules: readonly Rule[]): MatchResult {
  const enabledRules = rules.filter((rule) => rule.enabled).map((rule) => ({
    rule,
    matcher: compileRuleMatcher(rule),
  }));
  const tagMatches: TagMatch[] = [];
  const workSummaries: WorkMatchSummary[] = [];

  for (const work of works) {
    const matchedRuleIds = new Set<string>();
    let hasWarn = false;
    let hasHideWork = false;

    for (const tag of work.tags) {
      const forms = describeTag(tag.normalizedText, tag.category, tag.text);
      for (const { rule, matcher } of enabledRules) {
        if (rule.category !== "all" && rule.category !== tag.category) continue;
        if (!matcher.test(forms)) continue;

        tagMatches.push({ tagId: tag.id, ruleId: rule.id, action: rule.action });
        matchedRuleIds.add(rule.id);
        if (rule.action === "warn") hasWarn = true;
        if (rule.action === "hideWork") hasHideWork = true;
      }
    }

    if (matchedRuleIds.size > 0) {
      workSummaries.push({
        workId: work.id,
        matchedRuleIds: [...matchedRuleIds],
        hasWarn,
        hasHideWork,
      });
    }
  }

  return { tagMatches, workSummaries };
}
