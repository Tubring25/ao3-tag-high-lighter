import { patternKey } from "./rulePatterns";
import type { MatchMode, ParsedTagCategory, Rule } from "./types";
import { compileWildcardPattern } from "./wildcard";

// Default matching from D021. Every extra form below is tried in addition to the
// plain comparison, so a rule that matched a tag before still matches it.

type Separator = "/" | "&";
type TextTest = (value: string) => boolean;

const SEPARATORS: readonly Separator[] = ["/", "&"];
const DISAMBIGUATION_SUFFIX = /\s*\([^()]+\)$/;
const WORD_CHARACTER = /[\p{L}\p{M}\p{N}]/u;

interface MemberList {
  full: string[];
  stripped: string[];
  /** Order-free keys for exact matching. */
  fullKey: string;
  strippedKey: string;
}

/** Normalized tag text in every form the default matching compares. */
export interface TagForms {
  full: string;
  legacy: string;
  /** `full` without a trailing disambiguation suffix such as ` (hannibal)`. */
  stripped: string;
  /** Characters split by `/` or `&`; relationship tags only. */
  members: Partial<Record<Separator, MemberList>>;
}

export interface RuleMatcher {
  test(tag: TagForms): boolean;
}

export function describeTag(normalizedText: string, category: ParsedTagCategory, text = normalizedText): TagForms {
  const members: TagForms["members"] = {};
  if (category === "relationship") {
    for (const separator of SEPARATORS) {
      const full = splitMembers(normalizedText, separator);
      if (full.length < 2) continue;
      const stripped = full.map(stripSuffix);
      members[separator] = {
        full,
        stripped,
        fullKey: memberKey(separator, full),
        strippedKey: memberKey(separator, stripped),
      };
    }
  }
  return { full: normalizedText, legacy: legacyKey(text), stripped: stripSuffix(normalizedText), members };
}

export function compileRuleMatcher(rule: Pick<Rule, "patterns" | "excludePatterns" | "matchMode">): RuleMatcher {
  const keys = rule.patterns.map(patternKey).filter(Boolean);
  const exclusions = (rule.excludePatterns ?? []).map(patternKey).filter(Boolean);
  const mode = rule.matchMode;
  const legacyKeys = rule.patterns.map(legacyKey).filter(Boolean);
  const includes = mode === "exact" ? compileExact(keys) : compileScanned(keys, mode);
  const legacyTexts = new Set(legacyKeys);
  const legacyTests = mode === "contains" || mode === "wildcard"
    ? legacyKeys.map((key) => compileText(key, mode)) : [];
  const includesLegacy = (tag: TagForms): boolean => mode === "exact"
    ? legacyTexts.has(tag.legacy)
    : legacyTests.some((test) => test(tag.legacy));
  return {
    test: (tag) => (includes(tag) || includesLegacy(tag)) && !exclusions.some((exclusion) => tag.full.includes(exclusion)),
  };
}

/** Exact patterns are looked up, not compared one by one, so long pattern lists stay cheap. */
function compileExact(keys: readonly string[]): (tag: TagForms) => boolean {
  const texts = new Set<string>();
  const unsuffixedTexts = new Set<string>();
  const memberKeys = new Set<string>();
  const unsuffixedMemberKeys = new Set<string>();
  for (const key of keys) {
    const keepSuffix = key.includes("(");
    texts.add(key);
    if (!keepSuffix) unsuffixedTexts.add(key);
    const separator = findSeparator(key);
    if (!separator) continue;
    const members = splitMembers(key, separator);
    if (members.length < 2) continue;
    const memberKeyText = memberKey(separator, members);
    memberKeys.add(memberKeyText);
    if (!keepSuffix) unsuffixedMemberKeys.add(memberKeyText);
  }

  return (tag) => {
    if (texts.has(tag.full) || unsuffixedTexts.has(tag.stripped)) return true;
    for (const separator of SEPARATORS) {
      const members = tag.members[separator];
      if (members && (memberKeys.has(members.fullKey) || unsuffixedMemberKeys.has(members.strippedKey))) return true;
    }
    return false;
  };
}

interface ScannedPattern {
  keepSuffix: boolean;
  test: TextTest;
  members: { separator: Separator; tests: TextTest[] } | null;
}

function compileScanned(keys: readonly string[], mode: Exclude<MatchMode, "exact">): (tag: TagForms) => boolean {
  const patterns: ScannedPattern[] = keys.map((key) => {
    const separator = mode === "word" ? null : findSeparator(key);
    const members = separator ? splitMembers(key, separator) : [];
    return {
      keepSuffix: key.includes("("),
      test: compileText(key, mode),
      members: separator && members.length > 1
        ? { separator, tests: members.map((member) => compileText(member, mode)) }
        : null,
    };
  });
  // Wildcard members must account for every character; contains allows extra ones.
  const sameCount = mode === "wildcard";

  return (tag) => patterns.some((pattern) => {
    if (pattern.test(tag.full)) return true;
    if (!pattern.keepSuffix && tag.stripped !== tag.full && pattern.test(tag.stripped)) return true;
    if (!pattern.members) return false;
    const members = tag.members[pattern.members.separator];
    return members ? matchMembers(pattern.members.tests, members, pattern.keepSuffix, sameCount) : false;
  });
}

function compileText(key: string, mode: Exclude<MatchMode, "exact">): TextTest {
  switch (mode) {
    case "contains":
      return (value) => value.includes(key);
    case "word":
      return (value) => containsWord(value, key);
    case "wildcard":
      return compileWildcardPattern(key).test;
  }
}

/** Each pattern member must fit a different tag member, in any order. */
function matchMembers(tests: readonly TextTest[], members: MemberList, keepSuffix: boolean, sameCount: boolean): boolean {
  const count = members.full.length;
  if (sameCount ? count !== tests.length : count < tests.length) return false;
  const fits = (test: number, member: number): boolean =>
    tests[test](members.full[member]) ||
    (!keepSuffix && members.stripped[member] !== members.full[member] && tests[test](members.stripped[member]));

  // Augmenting-path bipartite matching; member lists are short, so this stays tiny.
  const owner = new Array<number>(count).fill(-1);
  const assign = (test: number, visited: boolean[]): boolean => {
    for (let member = 0; member < count; member++) {
      if (visited[member] || !fits(test, member)) continue;
      visited[member] = true;
      if (owner[member] < 0 || assign(owner[member], visited)) {
        owner[member] = test;
        return true;
      }
    }
    return false;
  };
  return tests.every((_, test) => assign(test, new Array<boolean>(count).fill(false)));
}

/** Whole-word containment. Edges only need a boundary where the pattern itself starts or ends with a letter or digit. */
export function containsWord(value: string, word: string): boolean {
  if (!word) return false;
  const needsStart = WORD_CHARACTER.test(firstCharacter(word));
  const needsEnd = WORD_CHARACTER.test(lastCharacter(word));
  for (let index = value.indexOf(word); index >= 0; index = value.indexOf(word, index + 1)) {
    if (needsStart && WORD_CHARACTER.test(lastCharacter(value.slice(Math.max(0, index - 2), index)))) continue;
    if (needsEnd && WORD_CHARACTER.test(firstCharacter(value.slice(index + word.length, index + word.length + 2)))) continue;
    return true;
  }
  return false;
}

function findSeparator(text: string): Separator | null {
  return SEPARATORS.find((separator) => splitMembers(text, separator).length > 1) ?? null;
}

function splitMembers(text: string, separator: Separator): string[] {
  const members: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "(") depth++;
    if (char === ")" && depth > 0) depth--;
    if (char === separator && depth === 0) {
      members.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  members.push(text.slice(start).trim());
  return members.every(Boolean) ? members : [];
}

// New spelling normalization can change where a legacy contains or wildcard
// match lands. Keep the original comparison as an additional fallback.
function legacyKey(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function memberKey(separator: Separator, members: readonly string[]): string {
  return `${separator}\n${[...members].sort().join("\n")}`;
}

function stripSuffix(text: string): string {
  return text.replace(DISAMBIGUATION_SUFFIX, "").trim() || text;
}

function firstCharacter(text: string): string {
  return String.fromCodePoint(text.codePointAt(0) ?? 32);
}

function lastCharacter(text: string): string {
  const characters = Array.from(text);
  return characters[characters.length - 1] ?? " ";
}
