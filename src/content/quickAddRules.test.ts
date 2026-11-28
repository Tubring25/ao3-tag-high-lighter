import { normalizeTagText } from "../core/normalize";
import type { Rule } from "../core/types";
import { findJoinCandidates, MAX_JOIN_CANDIDATES, type JoinTag } from "./quickAddRules";

function rule(id: string, patterns: string[], overrides: Partial<Rule> = {}): Rule {
  return {
    id,
    patterns,
    action: "highlight",
    matchMode: "exact",
    category: "freeform",
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function tag(text: string, category: JoinTag["category"] = "freeform"): JoinTag {
  return { text, normalizedText: normalizeTagText(text), category };
}

const ids = (rules: readonly Rule[], target: JoinTag, query?: string) =>
  findJoinCandidates(rules, target, query).map(({ rule: candidate }) => candidate.id);

describe("findJoinCandidates eligibility", () => {
  it("lists rules that apply to the tag category and do not match it yet", () => {
    const rules = [
      rule("any", ["Fluff"], { category: "all" }),
      rule("same", ["Angst"]),
      rule("other-category", ["Hurt"], { category: "character" }),
    ];
    expect(ids(rules, tag("Slow Burn"))).toEqual(["any", "same"]);
  });

  it("skips rules that already match the tag, including default-matching variants", () => {
    const rules = [
      rule("exact", ["slow burn"], { action: "warn" }),
      rule("variant", ["Slow_Burn"], { action: "warn" }),
      rule("contains", ["burn"], { matchMode: "contains" }),
      rule("word", ["slow"], { matchMode: "word" }),
      rule("wildcard", ["Slow*"], { matchMode: "wildcard" }),
      rule("free", ["Fluff"]),
    ];
    expect(ids(rules, tag("Slow Burn"))).toEqual(["free"]);
  });

  it("skips a disabled rule because it cannot affect the tag", () => {
    expect(ids([rule("off", ["Fluff"], { enabled: false })], tag("Slow Burn"))).toEqual([]);
  });

  it("skips a disabled rule that already matches", () => {
    expect(ids([rule("off", ["Slow Burn"], { enabled: false })], tag("Slow Burn"))).toEqual([]);
  });

  it("skips a rule whose exclude text would swallow the tag", () => {
    const rules = [
      rule("excluded", ["Fluff"], { excludePatterns: ["burn"] }),
      rule("clear", ["Angst"], { excludePatterns: ["pirate"] }),
    ];
    expect(ids(rules, tag("Slow Burn"))).toEqual(["clear"]);
  });

  it("skips a rule that would duplicate another rule with the same action, mode and category", () => {
    const rules = [
      rule("holder", ["Slow Burn"], { enabled: false, excludePatterns: ["burn"] }),
      rule("twin", ["Fluff"]),
      rule("different-action", ["Angst"], { action: "warn" }),
      rule("different-mode", ["Hurt"], { matchMode: "contains" }),
      rule("different-category", ["Gen"], { category: "all" }),
    ];
    // "holder" itself is skipped because it has the text but excludes it; the others
    // collide on the (action, mode, category) tuple only where it matches exactly.
    expect(ids(rules, tag("Slow Burn"))).toEqual(["different-action", "different-mode", "different-category"]);
  });

  it("allows a different tuple even when another rule already holds the text", () => {
    const rules = [rule("warn-holder", ["Slow Burn"], { action: "warn" }), rule("target", ["Fluff"])];
    expect(ids(rules, tag("Slow Burn"))).toEqual(["target"]);
  });

  it("skips wildcard rules when the tag text contains an asterisk", () => {
    const rules = [rule("wild", ["Fluff*"], { matchMode: "wildcard" }), rule("plain", ["Fluff"])];
    expect(ids(rules, tag("Star*Tag"))).toEqual(["plain"]);
  });

  it("skips a rule that already stores the text but would not match it", () => {
    const rules = [rule("stored", ["Slow Burn"], { excludePatterns: ["slow"] })];
    expect(ids(rules, tag("Slow Burn"))).toEqual([]);
  });

  it("returns nothing for a tag with empty text", () => {
    expect(ids([rule("a", ["Fluff"])], tag("   "))).toEqual([]);
  });

  it("accepts relationship tags against rules for relationships or all categories", () => {
    const rules = [
      rule("rel", ["A/B"], { category: "relationship" }),
      rule("free", ["Fluff"]),
      rule("all", ["C/D"], { category: "all" }),
    ];
    expect(ids(rules, tag("E/F", "relationship"))).toEqual(["rel", "all"]);
  });

  it("skips a relationship rule that already matches in either member order", () => {
    const rules = [rule("rel", ["Draco Malfoy/Harry Potter"], { category: "relationship" })];
    expect(ids(rules, tag("Harry Potter/Draco Malfoy", "relationship"))).toEqual([]);
  });
});

describe("findJoinCandidates ranking and limits", () => {
  it("ranks by shared words, then keeps selectable rules ahead of full ones", () => {
    const fullPatterns = Array.from({ length: 20 }, (_, index) => `slow filler ${index}`);
    const rules = [
      rule("none", ["Fluff"]),
      rule("one", ["Burn Notice"]),
      rule("two", ["Slow Fire", "Burn Wind"]),
      rule("full", fullPatterns),
    ];
    const result = findJoinCandidates(rules, tag("Slow Burn"));
    expect(result.map(({ rule: candidate }) => candidate.id)).toEqual(["two", "one", "full", "none"]);
    expect(result.find(({ rule: candidate }) => candidate.id === "full")?.full).toBe(true);
    expect(result.filter(({ full }) => full)).toHaveLength(1);
  });

  it("puts a full rule behind an equally ranked selectable one", () => {
    const rules = [
      rule("full", Array.from({ length: 20 }, (_, index) => `item ${index}`)),
      rule("open", ["item x"]),
    ];
    expect(ids(rules, tag("Other"))).toEqual(["open", "full"]);
  });

  it("marks only rules at the 20 pattern limit as full", () => {
    const result = findJoinCandidates(
      [rule("19", Array.from({ length: 19 }, (_, index) => `a ${index}`)), rule("20", Array.from({ length: 20 }, (_, index) => `b ${index}`))],
      tag("Zzz")
    );
    expect(result.map(({ full }) => full)).toEqual([false, true]);
  });

  it("lists at most five rules", () => {
    const rules = Array.from({ length: 8 }, (_, index) => rule(`r${index}`, [`Tag ${index}`]));
    expect(MAX_JOIN_CANDIDATES).toBe(5);
    expect(ids(rules, tag("Other"))).toHaveLength(5);
  });

  it("breaks full ties by pattern count and then by original order", () => {
    const rules = [rule("a", ["x1"]), rule("b", ["x2", "x3"]), rule("c", ["x4"])];
    expect(ids(rules, tag("Other"))).toEqual(["b", "a", "c"]);
  });

  it("ignores one-letter words and punctuation when counting shared words", () => {
    const rules = [rule("a", ["a b"]), rule("shared", ["Hurt, Comfort"])];
    expect(ids(rules, tag("A/B Hurt-Comfort"))).toEqual(["shared", "a"]);
  });
});

describe("findJoinCandidates search", () => {
  const rules = [
    rule("a", ["Slow Burn", "Pining"]),
    rule("b", ["Hurt/Comfort"]),
    rule("c", ["Café AU"]),
  ];

  it("matches any pattern of a rule, ignoring case and accents", () => {
    expect(ids(rules, tag("Other"), "pin")).toEqual(["a"]);
    expect(ids(rules, tag("Other"), "CAFE")).toEqual(["c"]);
  });

  it("treats a blank query as no search", () => {
    expect(ids(rules, tag("Other"), "   ")).toHaveLength(3);
  });

  it("returns nothing when no pattern contains the query", () => {
    expect(ids(rules, tag("Other"), "zzz")).toEqual([]);
  });

  it("searches before applying the five row limit", () => {
    const many = [
      ...Array.from({ length: 6 }, (_, index) => rule(`n${index}`, [`Noise ${index}`])),
      rule("needle", ["Needle"]),
    ];
    expect(ids(many, tag("Other"), "needle")).toEqual(["needle"]);
  });

  it("does not offer rules that are ineligible, even if the query matches them", () => {
    const hits = [rule("hit", ["Slow Burn"], { action: "warn" }), rule("free", ["Slow Fire"])];
    expect(ids(hits, tag("Slow Burn"), "slow")).toEqual(["free"]);
  });
});
