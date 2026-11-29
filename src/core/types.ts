export type RuleAction = "highlight" | "warn" | "hideWork";

export type CustomizableRuleAction = Exclude<RuleAction, "hideWork">;

/** `word` is `contains` limited to whole words, so `ace` skips `Grace`. */
export type MatchMode = "exact" | "contains" | "word" | "wildcard";

export type TagCategory = "relationship" | "character" | "freeform" | "all";

export type ParsedTagCategory = Exclude<TagCategory, "all">;

export type RuleSource = "manual" | "quickAdd";

export type HideWorkMode = "collapse" | "hide";

export type LanguagePreference = "auto" | "en" | "zh_CN";

/** Extension pages only; AO3 pages always follow the AO3 site skin (D020). */
export type ThemePreference = "auto" | "light" | "dark";

export interface ActionColorPair {
  backgroundColor: string;
  textColor: string;
}

export interface RuleActionStyle extends ActionColorPair {
  label: string;
  /** User override for dark AO3 skins; absent means derived automatically. */
  dark?: ActionColorPair;
}

export type RuleActionStyles = Record<CustomizableRuleAction, RuleActionStyle>;

export interface Rule {
  id: string;
  label?: string;
  /** A tag matches when any pattern matches (ADR-002). Stored as typed; compared normalized. */
  patterns: string[];
  /** A tag that contains any of these is skipped, whatever the match mode. Omitted when empty. */
  excludePatterns?: string[];
  action: RuleAction;
  matchMode: MatchMode;
  category: TagCategory;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  note?: string;
  groupId?: string | null;
  source?: RuleSource;
}

export interface Settings {
  extensionEnabled: boolean;
  hoverButtonEnabled: boolean;
  showToast: boolean;
  hideWorkMode: HideWorkMode;
  enableOnWorkDetailPage: boolean;
  languagePreference: LanguagePreference;
  themePreference: ThemePreference;
  actionStyles: RuleActionStyles;
}

export interface ParsedTag {
  id: string;
  text: string;
  normalizedText: string;
  category: ParsedTagCategory;
  element: HTMLElement;
  workId: string;
}

export interface ParsedWork {
  id: string;
  element: HTMLElement;
  tags: ParsedTag[];
  isWorkDetailPage?: boolean;
}

export interface TagMatch {
  tagId: string;
  ruleId: string;
  action: RuleAction;
}

export interface WorkMatchSummary {
  workId: string;
  matchedRuleIds: string[];
  hasWarn: boolean;
  hasHideWork: boolean;
}

export interface MatchResult {
  tagMatches: TagMatch[];
  workSummaries: WorkMatchSummary[];
}
