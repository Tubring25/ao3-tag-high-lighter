import { normalizeTagText } from "./normalize";

export const MAX_RULE_PATTERNS = 20;
export const MAX_RULE_EXCLUDE_PATTERNS = 20;

/** Comparison key for one pattern. An empty key can never match anything. */
export function patternKey(pattern: string): string {
  return normalizeTagText(pattern);
}

/** Trims each entry, drops ones that normalize to nothing, and keeps the first of each spelling. */
export function cleanPatternList(patterns: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of patterns) {
    const pattern = raw.trim();
    const key = patternKey(pattern);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(pattern);
  }
  return result;
}

/** AO3 tags cannot contain commas, so commas and line breaks both separate patterns. */
export function splitPatternInput(raw: string): string[] {
  return raw.split(/[\r\n,，]+/).map((part) => part.trim()).filter(Boolean);
}
