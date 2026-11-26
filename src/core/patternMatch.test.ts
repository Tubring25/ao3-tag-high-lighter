import { normalizeTagText } from "./normalize";
import { compileRuleMatcher, describeTag } from "./patternMatch";
import type { MatchMode, ParsedTagCategory } from "./types";

function matches(mode: MatchMode, pattern: string, text: string, category: ParsedTagCategory = "freeform"): boolean {
  return compileRuleMatcher({ patterns: [pattern], matchMode: mode }).test(describeTag(normalizeTagText(text), category, text));
}

describe("default pattern matching", () => {
  it("normalizes spelling variants while preserving old wildcard and substring matches", () => {
    expect(matches("exact", "Pokemon fan's tag", "Pokémon_fan’s—tag")).toBe(true);
    expect(matches("wildcard", "*-foo", "-foo")).toBe(true);
    expect(matches("contains", "-", "A-B")).toBe(true);
    expect(matches("contains", "-", "AB")).toBe(false);
  });

  it("strips a trailing disambiguation only when the pattern has no explicit suffix", () => {
    expect(matches("exact", "Will Graham", "Will Graham (Hannibal)")).toBe(true);
    expect(matches("exact", "Will Graham (Red Dragon)", "Will Graham (Hannibal)")).toBe(false);
  });

  it("reorders relationship members and keeps / distinct from &", () => {
    expect(matches("exact", "A/B", "B (Fandom)/A (Fandom)", "relationship")).toBe(true);
    expect(matches("exact", "A/B", "B & A", "relationship")).toBe(false);
    expect(matches("exact", "A/B", "B/A/C", "relationship")).toBe(false);
    expect(matches("exact", "A/B", "B/A", "freeform")).toBe(false);
    expect(matches("exact", "A/B", "B (Fandom & Other)/A (Fandom)", "relationship")).toBe(true);
    expect(matches("contains", "A/B", "B/C/Minor A", "relationship")).toBe(true);
    expect(matches("wildcard", "A*/B*", "Beta/Alpha/Gamma", "relationship")).toBe(false);
  });

  it("assigns overlapping member matches to different members", () => {
    expect(matches("contains", "Ann/Annette", "Annette/Alex Ann", "relationship")).toBe(true);
    expect(matches("contains", "Ann/Annette", "Annette/Bob", "relationship")).toBe(false);
  });

  it("checks word boundaries without reordering relationship tags", () => {
    expect(matches("word", "Ace", "Grace & Ace-Character")).toBe(true);
    expect(matches("word", "Ace", "Grace & Ace2")).toBe(false);
    expect(matches("word", "Slow Burn", "Slow_Burn (Fandom)")).toBe(true);
    expect(matches("word", "A/B", "B/A", "relationship")).toBe(false);
    expect(matches("word", "猫", "黒猫")).toBe(false);
  });
});
