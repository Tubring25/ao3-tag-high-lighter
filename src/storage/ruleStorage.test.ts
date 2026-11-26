import { createStorageMutationQueue, isStorageMutation } from "../background/storageMutations";
import {
  addRule,
  appendPattern,
  deleteRule,
  deleteRules,
  getRule,
  listRules,
  migrateRules,
  parseStoredRule,
  RULE_ERROR_PREFIX,
  saveRuleEdit,
  toggleRule,
  updateRule,
  validateRuleInput,
} from "./ruleStorage";
import { STORAGE_KEY_RULES } from "../shared/constants";
import { MAX_RULE_EXCLUDE_PATTERNS, MAX_RULE_PATTERNS } from "../core/rulePatterns";
import type { Rule } from "../core/types";

const store: Record<string, unknown> = {};
const sendMessage = vi.fn();
const set = vi.fn(async (items: Record<string, unknown>) => {
  Object.assign(store, structuredClone(items));
});

function createStoredRule(overrides: Partial<Rule> = {}): Rule {
  return {
    id: "rule-1",
    patterns: ["Slow Burn"],
    action: "highlight",
    matchMode: "exact",
    category: "freeform",
    enabled: true,
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

function legacyRule(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "legacy-1",
    pattern: "Slow Burn",
    action: "highlight",
    matchMode: "exact",
    category: "freeform",
    enabled: true,
    createdAt: 100,
    updatedAt: 200,
    ...overrides,
  };
}

function fieldsOf(rule: Rule): Omit<Rule, "id" | "createdAt" | "updatedAt"> {
  const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...fields } = rule;
  return fields;
}

function storedRules(): Rule[] {
  return store[STORAGE_KEY_RULES] as Rule[];
}

function broadcasts(): unknown[] {
  return sendMessage.mock.calls.map(([message]) => message).filter((message) => !isStorageMutation(message));
}

describe("ruleStorage", () => {
  beforeEach(() => {
    for (const key of Object.keys(store)) {
      delete store[key];
    }

    sendMessage.mockReset();
    set.mockClear();
    const enqueue = createStorageMutationQueue();
    sendMessage.mockImplementation((message: unknown) => isStorageMutation(message) ? enqueue(message) : Promise.resolve());
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: vi.fn(async (key: string | null) => {
            if (key === null) return structuredClone(store);
            return structuredClone({ [key]: store[key] });
          }),
          set,
          remove: vi.fn(async (key: string) => {
            delete store[key];
          }),
        },
      },
      runtime: {
        sendMessage,
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns an empty list when no rules are stored", async () => {
    await expect(listRules()).resolves.toEqual([]);
  });

  it("returns an empty list when stored rules are malformed", async () => {
    store[STORAGE_KEY_RULES] = { bad: "data" };

    await expect(listRules()).resolves.toEqual([]);
  });

  it("returns an empty list when storage read fails", async () => {
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: vi.fn(async () => {
            throw new Error("storage unavailable");
          }),
          set: vi.fn(),
          remove: vi.fn(),
        },
      },
      runtime: {
        sendMessage,
      },
    });

    await expect(listRules()).resolves.toEqual([]);
  });

  it("filters out stored rules with removed or invalid actions", async () => {
    store[STORAGE_KEY_RULES] = [
      createStoredRule({ id: "valid-rule" }),
      createStoredRule({ id: "invalid-action-rule", action: "unsupported" as Rule["action"] }),
    ];

    await expect(listRules()).resolves.toEqual([createStoredRule({ id: "valid-rule" })]);
  });

  describe("parseStoredRule", () => {
    it("reads the new format as stored", () => {
      const rule = createStoredRule({ patterns: ["Drarry", "Draco/Harry"], excludePatterns: ["Minor"], matchMode: "word" });
      expect(parseStoredRule(rule)).toEqual(rule);
    });

    it("turns a legacy pattern into a one-entry list and keeps every other field", () => {
      expect(parseStoredRule(legacyRule({ label: "Burn", note: "n", source: "quickAdd", groupId: null }))).toEqual({
        id: "legacy-1",
        patterns: ["Slow Burn"],
        action: "highlight",
        matchMode: "exact",
        category: "freeform",
        enabled: true,
        createdAt: 100,
        updatedAt: 200,
        label: "Burn",
        note: "n",
        source: "quickAdd",
        groupId: null,
      });
    });

    it("prefers patterns and drops a leftover pattern when both are present", () => {
      const parsed = parseStoredRule(legacyRule({ pattern: "Old", patterns: ["New"] }));
      expect(parsed?.patterns).toEqual(["New"]);
      expect(parsed).not.toHaveProperty("pattern");
    });

    it("drops an empty exclude list", () => {
      expect(parseStoredRule(createStoredRule({ excludePatterns: [] }))).not.toHaveProperty("excludePatterns");
    });

    it.each([
      ["a blank legacy pattern", legacyRule({ pattern: "  " })],
      ["a non-string legacy pattern", legacyRule({ pattern: 3 })],
      ["no pattern at all", legacyRule({ pattern: undefined })],
      ["an empty patterns list", createStoredRule({ patterns: [] })],
      ["patterns that is not a list", { ...createStoredRule(), patterns: "Slow Burn" }],
      ["an empty patterns list next to a legacy pattern", legacyRule({ patterns: [] })],
      ["a non-string pattern entry", { ...createStoredRule(), patterns: ["ok", 1] }],
      ["a blank pattern entry", createStoredRule({ patterns: ["ok", " "] })],
      ["an exclude list that is not a list", { ...createStoredRule(), excludePatterns: "Minor" }],
      ["a missing id", { ...createStoredRule(), id: undefined }],
      ["an unknown match mode", { ...createStoredRule(), matchMode: "regex" }],
      ["a non-object", "rule"],
      ["null", null],
    ])("rejects %s", (_name, value) => {
      expect(parseStoredRule(value)).toBeNull();
    });

    it("does not apply write limits or duplicate checks", () => {
      const patterns = Array.from({ length: MAX_RULE_PATTERNS + 5 }, (_, index) => `tag ${index}`);
      const rule = createStoredRule({ patterns: [...patterns, "TAG 0"], excludePatterns: Array.from({ length: 30 }, (_, index) => `x${index}`) });
      expect(parseStoredRule(rule)).toEqual(rule);
    });
  });

  it("lists legacy, new and mixed rules together and skips broken ones", async () => {
    store[STORAGE_KEY_RULES] = [
      legacyRule(),
      createStoredRule({ id: "new", patterns: ["Angst", "Hurt/Comfort"] }),
      legacyRule({ id: "broken", pattern: "" }),
    ];

    await expect(listRules()).resolves.toEqual([
      expect.objectContaining({ id: "legacy-1", patterns: ["Slow Burn"] }),
      expect.objectContaining({ id: "new", patterns: ["Angst", "Hurt/Comfort"] }),
    ]);
  });

  it("adds a rule with generated id and timestamps", async () => {
    vi.spyOn(Date, "now").mockReturnValue(12345);

    const rule = await addRule({
      patterns: ["Slow Burn"],
      action: "highlight",
      matchMode: "exact",
      category: "freeform",
      enabled: true,
      source: "quickAdd",
    });

    expect(rule).toEqual({
      id: expect.any(String),
      patterns: ["Slow Burn"],
      action: "highlight",
      matchMode: "exact",
      category: "freeform",
      enabled: true,
      source: "quickAdd",
      createdAt: 12345,
      updatedAt: 12345,
    });
    expect(store[STORAGE_KEY_RULES]).toEqual([rule]);
    expect(sendMessage).toHaveBeenCalledWith({ type: "RULES_UPDATED" });
  });

  it("stores trimmed original text and omits an empty exclude list", async () => {
    const rule = await addRule({
      patterns: ["  Slow Burn ", "Pining"],
      excludePatterns: [],
      action: "highlight",
      matchMode: "contains",
      category: "all",
      enabled: true,
    });

    expect(rule.patterns).toEqual(["Slow Burn", "Pining"]);
    expect(rule).not.toHaveProperty("excludePatterns");
    expect(storedRules()[0]).not.toHaveProperty("excludePatterns");
  });

  it("accepts the word match mode", async () => {
    const rule = await addRule({ patterns: ["ace"], action: "warn", matchMode: "word", category: "all", enabled: true });
    expect(rule.matchMode).toBe("word");
  });

  it("rejects too many patterns or exclusions without writing", async () => {
    const base = { action: "highlight" as const, matchMode: "contains" as const, category: "all" as const, enabled: true };
    const many = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => `${prefix} ${index}`);

    await expect(addRule({ ...base, patterns: many(MAX_RULE_PATTERNS + 1, "p") })).rejects.toThrow("Too many patterns");
    await expect(addRule({ ...base, patterns: ["p"], excludePatterns: many(MAX_RULE_EXCLUDE_PATTERNS + 1, "x") }))
      .rejects.toThrow("Too many exclude patterns");
    await expect(addRule({ ...base, patterns: ["Slow Burn", " "] })).rejects.toThrow("Rule pattern cannot be empty");
    await expect(addRule({ ...base, patterns: ["Slow Burn", "slow-burn"] })).rejects.toThrow("Duplicate pattern in rule");
    expect(set).not.toHaveBeenCalled();

    await expect(addRule({ ...base, patterns: many(MAX_RULE_PATTERNS, "p"), excludePatterns: many(MAX_RULE_EXCLUDE_PATTERNS, "x") }))
      .resolves.toMatchObject({ patterns: expect.any(Array) });
  });

  it("rejects duplicate rules with the same normalized pattern, action, match mode, and category", async () => {
    store[STORAGE_KEY_RULES] = [
      createStoredRule({
        patterns: ["Angst", "  Slow   Burn "],
        action: "highlight",
        matchMode: "contains",
        category: "all",
      }),
    ];

    await expect(
      addRule({
        patterns: ["Fluff", "slow burn"],
        action: "highlight",
        matchMode: "contains",
        category: "all",
        enabled: true,
      })
    ).rejects.toThrow(`${RULE_ERROR_PREFIX.duplicate} slow burn`);
    expect(set).not.toHaveBeenCalled();
  });

  it("allows rules with the same pattern when action differs", async () => {
    const existing = createStoredRule({
      patterns: ["Fluff"],
      action: "highlight",
      matchMode: "contains",
      category: "all",
    });
    store[STORAGE_KEY_RULES] = [existing];

    const created = await addRule({
      patterns: ["Fluff"],
      action: "warn",
      matchMode: "contains",
      category: "all",
      enabled: true,
    });

    expect(store[STORAGE_KEY_RULES]).toEqual([existing, created]);
  });

  it("gets rules by id", async () => {
    const rule = createStoredRule();
    store[STORAGE_KEY_RULES] = [rule];

    await expect(getRule("rule-1")).resolves.toEqual(rule);
    await expect(getRule("missing")).resolves.toBeNull();
  });

  it("updates a rule while preserving createdAt and refreshing updatedAt", async () => {
    store[STORAGE_KEY_RULES] = [createStoredRule()];
    vi.spyOn(Date, "now").mockReturnValue(999);

    const updated = await updateRule("rule-1", { action: "warn" });

    expect(updated).toEqual({
      id: "rule-1",
      patterns: ["Slow Burn"],
      action: "warn",
      matchMode: "exact",
      category: "freeform",
      enabled: true,
      createdAt: 100,
      updatedAt: 999,
    });
    expect(store[STORAGE_KEY_RULES]).toEqual([updated]);
    expect(sendMessage).toHaveBeenCalledWith({ type: "RULES_UPDATED" });
  });

  it("rejects updates that would duplicate another rule", async () => {
    store[STORAGE_KEY_RULES] = [
      createStoredRule({ id: "rule-1", patterns: ["Fluff"], action: "highlight" }),
      createStoredRule({ id: "rule-2", patterns: ["Angst", "fluff"], action: "warn" }),
    ];

    await expect(updateRule("rule-2", { action: "highlight" })).rejects.toThrow("Duplicate rule: fluff");
    expect(set).not.toHaveBeenCalled();
  });

  it("does not let an overlap that already exists block unrelated edits", async () => {
    // Two rules that a wider normalization made overlap after an update.
    store[STORAGE_KEY_RULES] = [
      createStoredRule({ id: "rule-1", patterns: ["Enemies to Lovers"] }),
      createStoredRule({ id: "rule-2", patterns: ["Enemies-to-Lovers", "Rivals"] }),
    ];

    await expect(updateRule("rule-2", { enabled: false, label: "renamed" })).resolves.toMatchObject({ enabled: false });
    await expect(toggleRule("rule-1")).resolves.toMatchObject({ enabled: false });
    await expect(appendPattern("rule-2", "Frenemies")).resolves.toMatchObject({
      patterns: ["Enemies-to-Lovers", "Rivals", "Frenemies"],
    });
    // Changing the action makes every pattern of the rule a new combination.
    await expect(updateRule("rule-2", { action: "warn" })).resolves.toMatchObject({ action: "warn" });
    await expect(updateRule("rule-2", { action: "highlight" })).rejects.toThrow("Duplicate rule: Enemies-to-Lovers");
  });

  it("throws when updating a missing rule", async () => {
    await expect(updateRule("missing", { action: "warn" })).rejects.toThrow(
      "Rule not found: missing"
    );
  });

  it("deletes a rule and treats missing ids as no-op", async () => {
    const kept = createStoredRule({ id: "rule-2" });
    store[STORAGE_KEY_RULES] = [createStoredRule(), kept];

    await deleteRule("rule-1");
    expect(store[STORAGE_KEY_RULES]).toEqual([kept]);

    await deleteRule("missing");
    expect(store[STORAGE_KEY_RULES]).toEqual([kept]);
  });

  it("deletes multiple rules in a single storage update", async () => {
    const kept = createStoredRule({ id: "rule-3", patterns: ["Fluff"] });
    store[STORAGE_KEY_RULES] = [
      createStoredRule({ id: "rule-1" }),
      createStoredRule({ id: "rule-2", patterns: ["Angst"] }),
      kept,
    ];

    await deleteRules(["rule-1", "rule-2", "missing"]);

    expect(store[STORAGE_KEY_RULES]).toEqual([kept]);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenCalledWith({ type: "STORAGE_MUTATION", operation: "deleteRules", args: [["rule-1", "rule-2", "missing"]] });
    expect(sendMessage).toHaveBeenCalledWith({ type: "RULES_UPDATED" });
  });

  it("toggles a rule enabled state", async () => {
    store[STORAGE_KEY_RULES] = [createStoredRule({ enabled: true })];
    vi.spyOn(Date, "now").mockReturnValue(456);

    const updated = await toggleRule("rule-1");

    expect(updated.enabled).toBe(false);
    expect(updated.updatedAt).toBe(456);
    expect(store[STORAGE_KEY_RULES]).toEqual([updated]);
  });

  it("throws when toggling a missing rule", async () => {
    await expect(toggleRule("missing")).rejects.toThrow("Rule not found: missing");
  });

  it("writes the whole list in the new format on any rule write", async () => {
    store[STORAGE_KEY_RULES] = [legacyRule(), legacyRule({ id: "legacy-2", pattern: "Angst" })];

    await toggleRule("legacy-2");

    expect(storedRules()).toEqual([
      expect.objectContaining({ id: "legacy-1", patterns: ["Slow Burn"], updatedAt: 200 }),
      expect.objectContaining({ id: "legacy-2", patterns: ["Angst"], enabled: false }),
    ]);
    expect(storedRules().some((rule) => "pattern" in rule)).toBe(false);
  });

  it("validates rule inputs", () => {
    const base = { action: "warn" as const, matchMode: "exact" as const, category: "all" as const, enabled: true };
    expect(() => validateRuleInput({ ...base, patterns: [] })).toThrow("Rule pattern cannot be empty");
    expect(() => validateRuleInput({ ...base, patterns: ["  "] })).toThrow("Rule pattern cannot be empty");
    expect(() => validateRuleInput({ ...base, patterns: ["-"] })).toThrow("Rule pattern cannot be empty");
    expect(() => validateRuleInput({ ...base })).toThrow("Invalid pattern list");
    expect(() => validateRuleInput({ ...base, patterns: ["A", "a"] })).toThrow("Duplicate pattern in rule: a");
    expect(() => validateRuleInput({ ...base, patterns: ["A"], excludePatterns: ["x", "X"] }))
      .toThrow("Duplicate exclude pattern in rule: X");
    expect(() => validateRuleInput({ ...base, patterns: ["A"], excludePatterns: [" "] }))
      .toThrow("Rule exclude pattern cannot be empty");
    expect(() =>
      validateRuleInput({ ...base, patterns: ["x"], action: "bad" as Rule["action"] })
    ).toThrow("Invalid action: bad");
    expect(() =>
      validateRuleInput({ ...base, patterns: ["x"], matchMode: "bad" as Rule["matchMode"] })
    ).toThrow("Invalid matchMode: bad");
    expect(() =>
      validateRuleInput({ ...base, patterns: ["x"], category: "bad" as Rule["category"] })
    ).toThrow("Invalid category: bad");
    expect(() => validateRuleInput({ ...base, patterns: ["x"], matchMode: "word" })).not.toThrow();
  });

  it("keeps writes successful when update notification has no listener", async () => {
    const enqueue = createStorageMutationQueue();
    sendMessage.mockImplementation((message: unknown) => isStorageMutation(message)
      ? enqueue(message) : Promise.reject(new Error("No listener")));

    const rule = await addRule({
      patterns: ["Fluff"],
      action: "highlight",
      matchMode: "contains",
      category: "all",
      enabled: true,
    });

    expect(store[STORAGE_KEY_RULES]).toEqual([rule]);
  });

  it("does not wait for extension pages to answer the update notification", async () => {
    const enqueue = createStorageMutationQueue();
    sendMessage.mockImplementation((message: unknown) => isStorageMutation(message)
      ? enqueue(message) : new Promise(() => {}));

    await addRule({ patterns: ["Fluff"], action: "highlight", matchMode: "contains", category: "all", enabled: true });
    await expect(addRule({ patterns: ["Angst"], action: "highlight", matchMode: "contains", category: "all", enabled: true }))
      .resolves.toMatchObject({ patterns: ["Angst"] });
  });

  describe("saveRuleEdit", () => {
    it("creates a rule when id is null", async () => {
      vi.spyOn(Date, "now").mockReturnValue(500);

      const result = await saveRuleEdit({
        id: null,
        fields: { patterns: [" Drarry ", "Draco/Harry"], excludePatterns: ["Minor"], action: "highlight", matchMode: "contains", category: "relationship", enabled: true, source: "manual" },
        movedFrom: [],
      });

      expect(result).toEqual({
        rule: {
          id: expect.any(String),
          patterns: ["Drarry", "Draco/Harry"],
          excludePatterns: ["Minor"],
          action: "highlight",
          matchMode: "contains",
          category: "relationship",
          enabled: true,
          source: "manual",
          createdAt: 500,
          updatedAt: 500,
        },
        deletedRuleIds: [],
      });
      expect(storedRules()).toEqual([result.rule]);
      expect(broadcasts()).toEqual([{ type: "RULES_UPDATED" }]);
    });

    it("replaces both lists of an existing rule and keeps fields the editor does not own", async () => {
      const stored = createStoredRule({ patterns: ["A"], excludePatterns: ["Minor"], source: "quickAdd", note: "keep" });
      store[STORAGE_KEY_RULES] = [stored];
      vi.spyOn(Date, "now").mockReturnValue(700);

      const { rule } = await saveRuleEdit({
        id: "rule-1",
        baseUpdatedAt: 100,
        fields: { patterns: ["A", "B"], action: "warn", matchMode: "word", category: "all", enabled: false },
        movedFrom: [],
      });

      expect(rule).toEqual({
        id: "rule-1",
        patterns: ["A", "B"],
        action: "warn",
        matchMode: "word",
        category: "all",
        enabled: false,
        source: "quickAdd",
        note: "keep",
        createdAt: 100,
        updatedAt: 700,
      });
      expect(storedRules()).toEqual([rule]);
    });

    it("rejects a stale editor without writing", async () => {
      store[STORAGE_KEY_RULES] = [createStoredRule({ updatedAt: 300 })];

      await expect(saveRuleEdit({
        id: "rule-1",
        baseUpdatedAt: 100,
        fields: fieldsOf(createStoredRule({ patterns: ["Changed"] })),
        movedFrom: [],
      })).rejects.toThrow(`${RULE_ERROR_PREFIX.changed} rule-1`);
      await expect(saveRuleEdit({ id: "gone", baseUpdatedAt: 100, fields: fieldsOf(createStoredRule()), movedFrom: [] }))
        .rejects.toThrow(`${RULE_ERROR_PREFIX.notFound} gone`);
      expect(set).not.toHaveBeenCalled();
    });

    it("moves patterns out of their source rules, deleting a source that ends up empty", async () => {
      const target = createStoredRule({ id: "target", patterns: ["Drarry"], action: "highlight", matchMode: "contains", category: "all" });
      const partial = createStoredRule({ id: "partial", patterns: ["HP/DM", "Harry Potter"], action: "highlight", matchMode: "contains", category: "all" });
      const emptied = createStoredRule({ id: "emptied", patterns: ["draco/harry"], excludePatterns: ["Minor"], action: "warn" });
      const untouched = createStoredRule({ id: "untouched", patterns: ["Angst"] });
      store[STORAGE_KEY_RULES] = [target, partial, emptied, untouched];
      vi.spyOn(Date, "now").mockReturnValue(900);

      const result = await saveRuleEdit({
        id: "target",
        baseUpdatedAt: 100,
        fields: { ...fieldsOf(target), patterns: ["Drarry", "hp/dm", "Draco/Harry"] },
        movedFrom: [
          { ruleId: "partial", pattern: "HP/DM" },
          { ruleId: "emptied", pattern: "Draco/Harry" },
        ],
      });

      expect(result.deletedRuleIds).toEqual(["emptied"]);
      expect(storedRules()).toEqual([
        { ...target, patterns: ["Drarry", "hp/dm", "Draco/Harry"], updatedAt: 900 },
        { ...partial, patterns: ["Harry Potter"], updatedAt: 900 },
        untouched,
      ]);
      expect(sendMessage.mock.calls.filter(([message]) => !isStorageMutation(message))).toHaveLength(1);
    });

    it("moves into a new rule", async () => {
      store[STORAGE_KEY_RULES] = [createStoredRule({ id: "source", patterns: ["Fluff"] })];

      const result = await saveRuleEdit({
        id: null,
        fields: fieldsOf(createStoredRule({ patterns: ["Fluff", "Tooth-Rotting Fluff"] })),
        movedFrom: [{ ruleId: "source", pattern: "Fluff" }],
      });

      expect(result.deletedRuleIds).toEqual(["source"]);
      expect(storedRules()).toEqual([result.rule]);
    });

    it("leaves a source alone when the saved rule no longer has the picked pattern", async () => {
      const source = createStoredRule({ id: "source", patterns: ["Fluff"], action: "warn" });
      store[STORAGE_KEY_RULES] = [source];

      await saveRuleEdit({ id: null, fields: fieldsOf(createStoredRule({ patterns: ["Angst"] })), movedFrom: [{ ruleId: "source", pattern: "Fluff" }] });

      expect(storedRules()[0]).toEqual(source);
    });

    it("rejects a move whose source changed, without writing", async () => {
      store[STORAGE_KEY_RULES] = [createStoredRule({ id: "source", patterns: ["Angst"], action: "warn" })];
      const fields = fieldsOf(createStoredRule({ patterns: ["Fluff"] }));

      await expect(saveRuleEdit({ id: null, fields, movedFrom: [{ ruleId: "source", pattern: "Fluff" }] }))
        .rejects.toThrow(`${RULE_ERROR_PREFIX.sourceChanged} source`);
      await expect(saveRuleEdit({ id: null, fields, movedFrom: [{ ruleId: "deleted", pattern: "Fluff" }] }))
        .rejects.toThrow(`${RULE_ERROR_PREFIX.sourceChanged} deleted`);
      expect(set).not.toHaveBeenCalled();
    });

    it("leaves storage unchanged when the final result fails validation or duplicates another rule", async () => {
      const source = createStoredRule({ id: "source", patterns: ["Fluff", "Angst"] });
      const other = createStoredRule({ id: "other", patterns: ["Pining"] });
      store[STORAGE_KEY_RULES] = [source, other];
      const snapshot = structuredClone(store);

      await expect(saveRuleEdit({
        id: null,
        fields: fieldsOf(createStoredRule({ patterns: ["Fluff", "pining"] })),
        movedFrom: [{ ruleId: "source", pattern: "Fluff" }],
      })).rejects.toThrow("Duplicate rule: pining");
      await expect(saveRuleEdit({
        id: null,
        fields: { ...fieldsOf(createStoredRule()), patterns: ["Fluff"], excludePatterns: Array.from({ length: 21 }, (_, index) => `x${index}`) },
        movedFrom: [{ ruleId: "source", pattern: "Fluff" }],
      })).rejects.toThrow("Too many exclude patterns");
      await expect(saveRuleEdit({
        id: "source",
        baseUpdatedAt: 100,
        fields: { ...fieldsOf(source), patterns: [] },
        movedFrom: [],
      })).rejects.toThrow("Rule pattern cannot be empty");

      expect(set).not.toHaveBeenCalled();
      expect(store).toEqual(snapshot);
    });

    it("allows keeping a pattern another rule shares when nothing new is introduced", async () => {
      store[STORAGE_KEY_RULES] = [
        createStoredRule({ id: "rule-1", patterns: ["Enemies to Lovers"] }),
        createStoredRule({ id: "rule-2", patterns: ["Enemies-to-Lovers"] }),
      ];

      await expect(saveRuleEdit({
        id: "rule-2",
        baseUpdatedAt: 100,
        fields: { ...fieldsOf(createStoredRule()), patterns: ["Enemies-to-Lovers", "Rivals"] },
        movedFrom: [],
      })).resolves.toMatchObject({ rule: { patterns: ["Enemies-to-Lovers", "Rivals"] } });
    });
  });

  describe("appendPattern", () => {
    it("appends trimmed text, refreshes updatedAt and broadcasts", async () => {
      store[STORAGE_KEY_RULES] = [createStoredRule({ patterns: ["Drarry"] })];
      vi.spyOn(Date, "now").mockReturnValue(800);

      const rule = await appendPattern("rule-1", "  Draco/Harry ");

      expect(rule).toEqual(createStoredRule({ patterns: ["Drarry", "Draco/Harry"], updatedAt: 800 }));
      expect(storedRules()).toEqual([rule]);
      expect(broadcasts()).toEqual([{ type: "RULES_UPDATED" }]);
    });

    it("returns the rule untouched when it already has that spelling", async () => {
      const stored = createStoredRule({ patterns: ["Slow Burn"] });
      store[STORAGE_KEY_RULES] = [stored];

      await expect(appendPattern("rule-1", "slow-burn")).resolves.toEqual(stored);
      expect(set).not.toHaveBeenCalled();
      expect(broadcasts()).toEqual([]);
    });

    it("rejects a full rule", async () => {
      store[STORAGE_KEY_RULES] = [createStoredRule({ patterns: Array.from({ length: MAX_RULE_PATTERNS }, (_, index) => `tag ${index}`) })];

      await expect(appendPattern("rule-1", "tag 0")).resolves.toMatchObject({ id: "rule-1" });
      await expect(appendPattern("rule-1", "another")).rejects.toThrow(`${RULE_ERROR_PREFIX.full} rule-1`);
      expect(set).not.toHaveBeenCalled();
    });

    it("rejects text with * for a wildcard rule", async () => {
      store[STORAGE_KEY_RULES] = [
        createStoredRule({ id: "wild", patterns: ["*Drarry*"], matchMode: "wildcard" }),
        createStoredRule({ id: "plain", patterns: ["Drarry"], matchMode: "contains" }),
      ];

      await expect(appendPattern("wild", "Harry*Draco")).rejects.toThrow("Invalid pattern for a wildcard rule");
      await expect(appendPattern("plain", "Harry*Draco")).resolves.toMatchObject({ patterns: ["Drarry", "Harry*Draco"] });
    });

    it("rejects text another rule with the same action, match mode and category already has", async () => {
      store[STORAGE_KEY_RULES] = [
        createStoredRule({ id: "rule-1", patterns: ["Drarry"] }),
        createStoredRule({ id: "rule-2", patterns: ["Harry/Draco"] }),
        createStoredRule({ id: "rule-3", patterns: ["Angst"], action: "warn" }),
      ];

      await expect(appendPattern("rule-1", "harry/draco")).rejects.toThrow(`${RULE_ERROR_PREFIX.duplicate} harry/draco`);
      await expect(appendPattern("rule-3", "Harry/Draco")).resolves.toMatchObject({ patterns: ["Angst", "Harry/Draco"] });
    });

    it("rejects empty text and missing rules", async () => {
      store[STORAGE_KEY_RULES] = [createStoredRule()];

      await expect(appendPattern("rule-1", "  ")).rejects.toThrow("Rule pattern cannot be empty");
      await expect(appendPattern("missing", "Angst")).rejects.toThrow(`${RULE_ERROR_PREFIX.notFound} missing`);
      expect(set).not.toHaveBeenCalled();
    });
  });

  describe("migrateRules", () => {
    it("rewrites legacy rules once, keeping ids and timestamps, without broadcasting", async () => {
      store[STORAGE_KEY_RULES] = [
        legacyRule(),
        createStoredRule({ id: "new", patterns: ["Angst"], excludePatterns: ["Minor"] }),
        legacyRule({ id: "both", pattern: "Old", patterns: ["New"], createdAt: 5, updatedAt: 6 }),
      ];

      await expect(migrateRules()).resolves.toBe(true);

      expect(store[STORAGE_KEY_RULES]).toEqual([
        { id: "legacy-1", patterns: ["Slow Burn"], action: "highlight", matchMode: "exact", category: "freeform", enabled: true, createdAt: 100, updatedAt: 200 },
        createStoredRule({ id: "new", patterns: ["Angst"], excludePatterns: ["Minor"] }),
        { id: "both", patterns: ["New"], action: "highlight", matchMode: "exact", category: "freeform", enabled: true, createdAt: 5, updatedAt: 6 },
      ]);
      expect(sendMessage).not.toHaveBeenCalled();

      set.mockClear();
      await expect(migrateRules()).resolves.toBe(false);
      expect(set).not.toHaveBeenCalled();
    });

    it("keeps legacy rules whose limits are exceeded readable and rewritten", async () => {
      const patterns = Array.from({ length: MAX_RULE_PATTERNS + 1 }, (_, index) => `tag ${index}`);
      store[STORAGE_KEY_RULES] = [legacyRule(), createStoredRule({ id: "big", patterns })];

      await migrateRules();

      expect(await listRules()).toEqual([
        expect.objectContaining({ id: "legacy-1" }),
        expect.objectContaining({ id: "big", patterns }),
      ]);
    });

    it("does nothing for empty, new-format or damaged storage", async () => {
      await expect(migrateRules()).resolves.toBe(false);

      store[STORAGE_KEY_RULES] = [createStoredRule()];
      await expect(migrateRules()).resolves.toBe(false);

      store[STORAGE_KEY_RULES] = [legacyRule(), legacyRule({ id: "broken", pattern: "" })];
      await expect(migrateRules()).rejects.toThrow("Invalid stored rules");

      store[STORAGE_KEY_RULES] = { not: "a list" };
      await expect(migrateRules()).rejects.toThrow("Invalid stored rules");
      expect(set).not.toHaveBeenCalled();
    });
  });
});
