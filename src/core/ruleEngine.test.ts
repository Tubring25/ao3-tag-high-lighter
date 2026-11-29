import { matchRules } from "./ruleEngine";
import type { ParsedWork, Rule } from "./types";

function createTagElement(text: string): HTMLElement {
  const element = document.createElement("a");
  element.textContent = text;
  return element;
}

function createWork(overrides?: Partial<ParsedWork>): ParsedWork {
  const workElement = document.createElement("article");

  return {
    id: "work-1",
    element: workElement,
    tags: [
      {
        id: "tag-1",
        text: "Alpha/Beta",
        normalizedText: "alpha/beta",
        category: "relationship",
        element: createTagElement("Alpha/Beta"),
        workId: "work-1"
      },
      {
        id: "tag-2",
        text: "Slow Burn",
        normalizedText: "slow burn",
        category: "freeform",
        element: createTagElement("Slow Burn"),
        workId: "work-1"
      }
    ],
    ...overrides
  };
}

function createRule(overrides: Partial<Rule>): Rule {
  return {
    id: "rule-1",
    patterns: ["Alpha/Beta"],
    action: "highlight",
    matchMode: "exact",
    category: "all",
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

describe("matchRules", () => {
  it("matches any pattern once and applies exclusions only to their own rule", () => {
    const result = matchRules([createWork()], [
      createRule({ id: "skipped", patterns: ["slow", "burn"], excludePatterns: ["SLOW"], matchMode: "contains" }),
      createRule({ id: "kept", patterns: ["missing", "slow", "burn"], excludePatterns: ["*"], matchMode: "contains" }),
    ]);
    expect(result.tagMatches).toEqual([{ tagId: "tag-2", ruleId: "kept", action: "highlight" }]);
  });

  it("matches exact rules against normalized tag text", () => {
    const result = matchRules([createWork()], [createRule({ patterns: ["alpha/beta"] })]);

    expect(result.tagMatches).toEqual([
      { tagId: "tag-1", ruleId: "rule-1", action: "highlight" }
    ]);
  });

  it("matches contains rules", () => {
    const result = matchRules(
      [createWork()],
      [createRule({ id: "rule-contains", patterns: ["slow"], matchMode: "contains" })]
    );

    expect(result.tagMatches).toEqual([
      { tagId: "tag-2", ruleId: "rule-contains", action: "highlight" }
    ]);
  });

  it("matches wildcard rules", () => {
    const result = matchRules(
      [createWork()],
      [createRule({ id: "rule-wildcard", patterns: ["alpha*"], matchMode: "wildcard" })]
    );

    expect(result.tagMatches).toEqual([
      { tagId: "tag-1", ruleId: "rule-wildcard", action: "highlight" }
    ]);
  });

  it("filters by category", () => {
    const result = matchRules(
      [createWork()],
      [createRule({ patterns: ["slow burn"], category: "relationship", matchMode: "exact" })]
    );

    expect(result.tagMatches).toEqual([]);
  });

  it("skips disabled rules", () => {
    const result = matchRules(
      [createWork()],
      [createRule({ enabled: false, patterns: ["alpha/beta"] })]
    );

    expect(result.tagMatches).toEqual([]);
  });

  it("returns all matches when multiple rules hit the same tag", () => {
    const result = matchRules(
      [createWork()],
      [
        createRule({ id: "r-highlight", patterns: ["alpha/beta"], action: "highlight" }),
        createRule({ id: "r-warn", patterns: ["alpha*"], matchMode: "wildcard", action: "warn" })
      ]
    );

    expect(result.tagMatches).toEqual([
      { tagId: "tag-1", ruleId: "r-highlight", action: "highlight" },
      { tagId: "tag-1", ruleId: "r-warn", action: "warn" }
    ]);
  });

  it("sets hasWarn and hasHideWork flags in work summaries", () => {
    const result = matchRules(
      [createWork()],
      [
        createRule({ id: "r-warn", patterns: ["alpha/beta"], action: "warn" }),
        createRule({ id: "r-hide", patterns: ["slow burn"], action: "hideWork" })
      ]
    );

    expect(result.workSummaries).toEqual([
      {
        workId: "work-1",
        matchedRuleIds: expect.arrayContaining(["r-warn", "r-hide"]),
        hasWarn: true,
        hasHideWork: true
      }
    ]);
  });
});
