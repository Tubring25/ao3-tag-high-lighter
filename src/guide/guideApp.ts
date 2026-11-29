import { ACTION_STYLE_PRESETS } from "../core/actionStyles";
import { MAX_RULE_PATTERNS } from "../core/rulePatterns";
import type { Settings } from "../core/types";
import { getSettings as defaultGetSettings } from "../storage/settingsStorage";
import { applyDocumentLanguage, getLocalizedPresetName, setLanguagePreference, t, type MessageKey } from "../shared/i18n";
import { FEEDBACK_EMAIL, FEEDBACK_URL, GITHUB_ISSUES_URL } from "../shared/links";

type DemoAction = "highlight" | "warn" | "hideWork";
type DemoCategory = "relationship" | "character" | "freeform";
type MatchMode = "exact" | "contains" | "word" | "wildcard";

interface DemoTag {
  text: string;
  category: DemoCategory;
}

interface MatchModeGuide {
  label: string;
  pattern: string;
  summary: string;
  examples: readonly string[];
  misses: readonly string[];
  bestFor: string;
}

interface MultiNote {
  title: MessageKey;
  body: MessageKey;
}

interface WildcardCase {
  label: string;
  pattern: string;
  examples: readonly string[];
  misses: readonly string[];
}

const DEMO_TAGS: readonly DemoTag[] = [
  { text: "Firefighter Vi", category: "freeform" },
  { text: "Detective Caitlyn", category: "freeform" },
  { text: "Enemies to Lovers", category: "freeform" },
  { text: "More Like Moderately Hostile to Lovers", category: "freeform" },
  { text: "Simps to Enemies to Lovers", category: "freeform" },
  { text: "Slow Burn", category: "freeform" },
  { text: "Gun Violence", category: "freeform" },
  { text: "Happy Ending", category: "freeform" },
];

const DEMO_WORK_URL = "https://archiveofourown.org/works/40752774/chapters/102115695";

/** Sections in page order. Each id is the anchor the quick-jump bar and `guide.html#id` links point at. */
const SECTIONS = [
  { id: "demo", label: () => t("guideTryIt") },
  { id: "add", label: () => t("guideNavAdd") },
  { id: "matching", label: () => t("guideNavMatching") },
  { id: "patterns", label: () => t("guideNavPatterns") },
  { id: "manage", label: () => t("guideNavManage") },
  { id: "sites", label: () => t("guideNavSites") },
] as const;

/** One rule that shows all three ideas at once. A test runs it through the real matcher so the copy stays true. */
const MULTI_EXAMPLE = {
  matchMode: "contains",
  patterns: ["Enemies to Lovers", "Enemy to Lover"],
  excludes: ["Simps"],
  matches: ["Enemies to Lovers", "Former Enemies to Lovers", "Enemy to Lover"],
  misses: ["Simps to Enemies to Lovers", "Lovers to Enemies"],
} as const;

const MULTI_NOTES: readonly MultiNote[] = [
  { title: "guideMultiMergeTitle", body: "guideMultiMergeBody" },
  { title: "guideMultiExcludeTitle", body: "guideMultiExcludeBody" },
  { title: "guideMultiModeTitle", body: "guideMultiModeBody" },
];

export interface GuideAppDeps {
  getSettings(): Promise<Settings>;
}

export async function renderGuideApp(
  container: HTMLElement,
  deps: GuideAppDeps = createRealDeps()
): Promise<void> {
  const settings = await deps.getSettings();
  setLanguagePreference(settings.languagePreference);
  applyDocumentLanguage();

  let selectedTag = DEMO_TAGS[0];
  let selectedAction: DemoAction = "highlight";
  let matchMode: MatchMode = "exact";
  let collapseExpanded = false;

  container.textContent = "";
  const shell = document.createElement("main");
  shell.className = "guide-shell";

  shell.append(
    createHero(),
    createSectionNav(),
    createDemo(),
    createAddGuide(),
    createMatchingGuide(),
    createMultiPatternGuide(),
    createManageGuide(),
    createSitesGuide(),
    createFeedback()
  );
  container.appendChild(shell);
  scrollToHashSection();

  /** The page renders after the browser has already tried the `#id` in the address, so jump once it exists. */
  function scrollToHashSection(): void {
    const target = SECTIONS.find(({ id }) => `#${id}` === location.hash);
    if (target) shell.querySelector<HTMLElement>(`#${target.id}`)?.scrollIntoView?.({ behavior: "instant" });
  }

  function createHero(): HTMLElement {
    const hero = document.createElement("section");
    hero.className = "guide-hero";

    const copy = document.createElement("div");
    const eyebrow = document.createElement("p");
    eyebrow.className = "guide-eyebrow";
    eyebrow.textContent = t("guideEyebrow");

    const title = document.createElement("h1");
    title.textContent = t("guideTitle");

    copy.append(eyebrow, title);

    const jump = document.createElement("a");
    jump.className = "guide-primary-link";
    jump.href = "options.html";
    jump.textContent = t("guideBackToOptions");

    hero.append(copy, jump);
    return hero;
  }

  function createSectionNav(): HTMLElement {
    const nav = document.createElement("nav");
    nav.className = "guide-nav";
    nav.setAttribute("aria-label", t("guideOnThisPage"));
    for (const { id, label } of SECTIONS) {
      const link = createTextElement("a", label());
      link.href = `#${id}`;
      nav.appendChild(link);
    }
    return nav;
  }

  function createDemo(): HTMLElement {
    const section = document.createElement("section");
    section.id = "demo";
    section.className = "guide-demo";

    const preview = document.createElement("div");
    preview.className = "guide-preview";
    preview.dataset.guidePreview = "true";
    renderPreview(preview);

    const builder = document.createElement("aside");
    builder.className = "guide-builder";

    const title = document.createElement("h2");
    title.textContent = t("guideControls");
    const fields = document.createElement("div");
    fields.className = "guide-builder-fields";
    fields.append(createTagPicker(), createActionPicker());
    builder.append(title, fields);

    section.append(preview, builder);
    return section;
  }

  function createTagPicker(): HTMLElement {
    const group = createFieldGroup(t("guideTag"));
    const tagList = document.createElement("div");
    tagList.className = "guide-tag-list";

    for (const tag of DEMO_TAGS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className =
        tag.text === selectedTag.text ? `guide-tag is-selected is-${selectedAction}` : "guide-tag";
      button.dataset.demoTag = tag.text;
      button.textContent = tag.text;
      button.addEventListener("click", () => selectTag(tag));
      tagList.appendChild(button);
    }

    group.appendChild(tagList);
    return group;
  }

  function createActionPicker(): HTMLElement {
    const group = createFieldGroup(t("guideAction"));
    const actions = document.createElement("div");
    actions.className = "guide-segmented";

    for (const action of ["highlight", "warn", "hideWork"] as const) {
      const copy = getActionCopy(action);
      const button = document.createElement("button");
      button.type = "button";
      button.className = action === selectedAction ? "is-selected" : "";
      button.dataset.demoAction = action;
      button.textContent = copy.label;
      button.addEventListener("click", () => {
        selectedAction = action;
        collapseExpanded = false;
        rerenderDemo();
      });
      actions.appendChild(button);
    }

    group.appendChild(actions);
    return group;
  }

  function createMatchPicker(): HTMLElement {
    const group = document.createElement("section");
    group.className = "guide-field-group guide-match-field-group";

    const sidebar = document.createElement("div");
    sidebar.className = "guide-match-mode-sidebar";

    const modes = document.createElement("div");
    modes.className = "guide-segmented";

    for (const mode of ["exact", "contains", "word", "wildcard"] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = mode === matchMode ? "is-selected" : "";
      button.dataset.demoMatchMode = mode;
      button.textContent = getMatchModeGuide(mode).label;
      button.addEventListener("click", () => {
        matchMode = mode;
        rerenderDemo();
        rerenderMatchingGuide();
      });
      modes.appendChild(button);
    }

    modes.setAttribute("role", "group");
    modes.setAttribute("aria-label", t("guideMatchMode"));
    sidebar.appendChild(modes);
    group.append(sidebar, createMatchModePreview());
    return group;
  }

  function createMatchModePreview(): HTMLElement {
    const guide = getMatchModeGuide(matchMode);
    const preview = document.createElement("div");
    preview.className = "guide-match-preview";
    preview.dataset.matchModePreview = matchMode;

    const summary = document.createElement("p");
    summary.className = "guide-field-hint";
    summary.textContent = guide.summary;

    const bestFor = document.createElement("p");
    bestFor.className = "guide-match-best";
    bestFor.textContent = guide.bestFor;

    if (matchMode !== "wildcard") {
      const pattern = document.createElement("p");
      pattern.className = "guide-match-pattern";
      pattern.append(createTextElement("span", t("guidePattern")), createTextElement("code", guide.pattern));
      preview.appendChild(pattern);
    }
    preview.appendChild(summary);
    if (matchMode === "wildcard") {
      const cases = document.createElement("div");
      cases.className = "guide-wildcard-cases";
      for (const wildcardCase of getWildcardCases()) {
        cases.appendChild(createWildcardCase(wildcardCase));
      }
      preview.appendChild(cases);
    } else {
      preview.appendChild(createMatchSampleRow(t("guideMatches"), guide.examples, true));
      if (guide.misses.length > 0) {
        preview.appendChild(createMatchSampleRow(t("guideSkips"), guide.misses, false));
      }
    }
    preview.appendChild(bestFor);
    return preview;
  }

  function createWildcardCase(wildcardCase: WildcardCase): HTMLElement {
    const caseBlock = document.createElement("section");
    caseBlock.className = "guide-wildcard-case";

    const pattern = document.createElement("p");
    pattern.className = "guide-match-pattern";
    pattern.append(
      createTextElement("span", wildcardCase.label),
      createTextElement("code", wildcardCase.pattern)
    );

    caseBlock.append(pattern, createMatchSampleRow(t("guideMatches"), wildcardCase.examples, true));
    if (wildcardCase.misses.length > 0) {
      caseBlock.appendChild(createMatchSampleRow(t("guideSkips"), wildcardCase.misses, false));
    }
    return caseBlock;
  }

  function createMatchSampleRow(label: string, tags: readonly string[], isMatch: boolean): HTMLElement {
    const row = document.createElement("div");
    row.className = "guide-match-sample-row";

    const rowLabel = document.createElement("span");
    rowLabel.textContent = label;

    const list = document.createElement("ul");
    for (const tag of tags) {
      const item = document.createElement("li");
      item.className = isMatch ? "is-match" : "is-miss";
      item.textContent = tag;
      list.appendChild(item);
    }

    row.append(rowLabel, list);
    return row;
  }

  function renderPreview(preview: HTMLElement): void {
    preview.textContent = "";

    const top = document.createElement("div");
    top.className = "guide-preview-top";
    const label = document.createElement("p");
    label.textContent = t("guideLivePreview");
    const active = document.createElement("strong");
    active.dataset.activeRuleLabel = "true";
    active.textContent = `${getActionCopy(selectedAction).button}: ${selectedTag.text}`;
    top.append(label, active);

    const work = document.createElement("article");
    work.className = getWorkClassName(selectedAction);

    // Explains the preview, so it sits outside the AO3-style card.
    const result = document.createElement("p");
    result.className = "guide-result-copy";
    result.textContent = getActionCopy(selectedAction).result;
    preview.append(top, work, result);

    if (selectedAction === "hideWork") {
      work.appendChild(createCollapseBar());
      if (!collapseExpanded) return;
    } else if (selectedAction === "warn") {
      const banner = document.createElement("div");
      banner.className = "guide-work-banner";
      banner.textContent = t("contentWarningMessage", [selectedTag.text]);
      work.appendChild(banner);
    }

    const heading = document.createElement("h3");
    const workLink = createTextElement("a", "Hotshot");
    workLink.href = DEMO_WORK_URL;
    workLink.target = "_blank";
    workLink.rel = "noopener noreferrer";
    heading.append(workLink, " ", createTextElement("span", "by SarcastCity"));

    const tags = document.createElement("p");
    tags.className = "guide-work-tags";
    for (const tag of DEMO_TAGS) {
      const tagElement = document.createElement("button");
      tagElement.type = "button";
      tagElement.className = getTagClassName(tag);
      tagElement.textContent = tag.text;
      tagElement.addEventListener("click", () => selectTag(tag));
      tags.append(tagElement, " ");
    }

    work.append(heading, tags);
  }

  /** Mirrors the content script's collapse placeholder (same copy and toggle). */
  function createCollapseBar(): HTMLButtonElement {
    const bar = document.createElement("button");
    bar.type = "button";
    bar.className = "guide-collapse-bar";
    bar.dataset.demoCollapseToggle = "true";
    bar.setAttribute("aria-expanded", String(collapseExpanded));

    const message = createTextElement(
      "span",
      collapseExpanded ? t("contentCollapsedExpanded") : t("contentCollapsedOneReason", [selectedTag.text])
    );
    message.className = "guide-collapse-message";
    bar.appendChild(message);
    if (!collapseExpanded) {
      const action = createTextElement("span", t("contentClickToExpand"));
      action.className = "guide-collapse-action";
      bar.appendChild(action);
    }

    bar.addEventListener("click", () => {
      collapseExpanded = !collapseExpanded;
      rerenderDemo();
      shell.querySelector<HTMLButtonElement>("[data-demo-collapse-toggle]")?.focus();
    });
    return bar;
  }

  function selectTag(tag: DemoTag): void {
    selectedTag = tag;
    collapseExpanded = false;
    rerenderDemo();
  }

  function createMatchingGuide(): HTMLElement {
    const section = createSection("matching", "guide-matching", t("guideMatchingModesTitle"), t("guideMatchingModesBody"));

    const control = document.createElement("div");
    control.className = "guide-match-mode-control";
    control.appendChild(createMatchPicker());

    section.appendChild(control);
    return section;
  }

  /** Static on purpose: it shows the idea, and the matching modes above already have the interactive part. */
  function createMultiPatternGuide(): HTMLElement {
    const section = createSection("patterns", "guide-multi", t("guideMultiTitle"), t("guideMultiBody", [MAX_RULE_PATTERNS]));
    section.append(createMultiExample(), createMultiNotes());
    return section;
  }

  function createMultiExample(): HTMLElement {
    const chips = (texts: readonly string[], name: string): HTMLElement => {
      const list = document.createElement("ul");
      list.className = "guide-chips";
      list.dataset.guideChips = name;
      for (const text of texts) list.appendChild(createTextElement("li", text));
      return list;
    };

    const rule = document.createElement("div");
    rule.className = "guide-multi-rule";
    rule.append(
      createExampleRow(t("guideMatchMode"), createTextElement("code", getMatchModeGuide(MULTI_EXAMPLE.matchMode).label)),
      createExampleRow(t("optionsFieldPattern"), chips(MULTI_EXAMPLE.patterns, "patterns")),
      createExampleRow(t("optionsExcludePatterns"), chips(MULTI_EXAMPLE.excludes, "excludes"))
    );

    const result = document.createElement("div");
    result.className = "guide-multi-result";
    result.append(
      createMatchSampleRow(t("guideMatches"), MULTI_EXAMPLE.matches, true),
      createMatchSampleRow(t("guideSkips"), MULTI_EXAMPLE.misses, false)
    );

    const box = document.createElement("div");
    box.className = "guide-multi-example";
    box.dataset.matchMode = MULTI_EXAMPLE.matchMode;
    box.append(rule, result);
    return box;
  }

  function createMultiNotes(): HTMLElement {
    const args = [[], [MULTI_EXAMPLE.excludes[0]], [getMatchModeGuide(MULTI_EXAMPLE.matchMode).label]];
    const list = document.createElement("ul");
    list.className = "guide-multi-notes";
    MULTI_NOTES.forEach((note, index) => {
      const item = document.createElement("li");
      item.append(createTextElement("strong", t(note.title)), createTextElement("span", t(note.body, args[index])));
      list.appendChild(item);
    });
    return list;
  }

  function createExampleRow(label: string, content: HTMLElement): HTMLElement {
    const row = document.createElement("div");
    row.className = "guide-multi-row";
    row.append(createTextElement("span", label), content);
    return row;
  }

  function createSection(id: string, className: string, title: string, body?: string): HTMLElement {
    const section = document.createElement("section");
    section.id = id;
    section.className = `guide-section ${className}`;
    const header = document.createElement("div");
    header.className = "guide-section-header";
    header.appendChild(createTextElement("h2", title));
    if (body) header.appendChild(createTextElement("p", body));
    section.appendChild(header);
    return section;
  }

  function createSteps(title: string | null, steps: readonly string[]): HTMLElement {
    const group = document.createElement("div");
    group.className = "guide-steps";
    if (title) group.appendChild(createTextElement("h3", title));
    const list = document.createElement("ol");
    for (const step of steps) list.appendChild(createTextElement("li", step));
    group.appendChild(list);
    return group;
  }

  function createAddGuide(): HTMLElement {
    const section = createSection("add", "guide-add", t("guideAddTitle"), t("guideAddBody"));
    const layout = document.createElement("div");
    layout.className = "guide-add-layout";
    layout.append(
      createQuickAddMock(),
      createSteps(null, [
        t("guideAddDesktopStep1"),
        t("guideAddDesktopStep2"),
        t("guideAddDesktopStep3", [t("quickAddJoinExisting")]),
      ])
    );
    const note = createTextElement("p", t("guideAddToggle"));
    note.className = "guide-note";
    section.append(layout, note);
    return section;
  }

  /** A still picture of the quick-add menu, built from the menu's own copy so the labels stay in sync. */
  function createQuickAddMock(): HTMLElement {
    const tagText = "Slow Burn";
    const figure = document.createElement("figure");
    figure.className = "guide-quick-add";

    const tag = document.createElement("p");
    tag.className = "guide-quick-add-tag";
    const plus = createTextElement("span", "+");
    plus.className = "guide-quick-add-plus";
    plus.setAttribute("aria-hidden", "true");
    tag.append(createTextElement("span", tagText), plus);

    const menu = document.createElement("div");
    menu.className = "guide-quick-add-menu";
    const options = document.createElement("ul");
    for (const label of [t("actionHighlightTag"), t("actionWarnWork"), t("actionCollapseWork")]) {
      options.appendChild(createTextElement("li", label));
    }
    const join = createTextElement("li", t("quickAddJoinExisting"));
    join.className = "is-join";
    const chevron = createTextElement("span", "›");
    chevron.setAttribute("aria-hidden", "true");
    join.appendChild(chevron);
    options.appendChild(join);
    menu.append(createTextElement("p", t("hoverAddRuleFor", [tagText])), options);

    figure.append(tag, menu);
    return figure;
  }

  function createManageGuide(): HTMLElement {
    const section = createSection(
      "manage",
      "guide-manage",
      t("guideManageTitle"),
      t("guideManageBody", [t("popupManageRules")])
    );
    const list = document.createElement("dl");
    list.className = "guide-topics";
    const topics: ReadonlyArray<readonly [string, string, HTMLElement?]> = [
      [t("guidePauseTitle"), t("guidePauseBody")],
      [t("guideCategoryTitle"), t("guideCategoryBody")],
      [t("guideStylesTitle"), t("guideStylesBody"), createPalettePreview()],
    ];
    for (const [title, body, extra] of topics) {
      const item = document.createElement("div");
      const text = createTextElement("dd", body);
      item.append(createTextElement("dt", title), text);
      if (extra) item.appendChild(extra);
      list.appendChild(item);
    }
    section.appendChild(list);
    return section;
  }

  function createPalettePreview(): HTMLElement {
    const wrapper = document.createElement("dd");
    wrapper.className = "guide-palettes";
    const list = document.createElement("ul");
    list.setAttribute("aria-label", t("optionsRecommendedPalettes"));
    for (const preset of [...ACTION_STYLE_PRESETS.highlight, ...ACTION_STYLE_PRESETS.warn]) {
      const item = createTextElement("li", getLocalizedPresetName(preset.name));
      item.style.backgroundColor = preset.backgroundColor;
      item.style.color = preset.textColor;
      list.appendChild(item);
    }
    wrapper.appendChild(list);
    return wrapper;
  }

  function createSitesGuide(): HTMLElement {
    const section = createSection("sites", "guide-sites", t("guideSitesTitle"), t("optionsSitesHint"));
    const note = createTextElement("p", t("optionsSitesTrustNote"));
    note.className = "guide-note";
    section.append(
      createSteps(null, [
        t("guideSitesStep1", [t("optionsSites"), t("optionsAddSite")]),
        t("guideSitesStep2", [t("optionsSiteEnable")]),
        t("guideSitesStep3"),
      ]),
      note
    );
    return section;
  }

  function createFeedback(): HTMLElement {
    const footer = document.createElement("footer");
    footer.className = "guide-feedback";
    const createLink = (text: string, href: string) => {
      const link = createTextElement("a", text);
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      return link;
    };
    footer.append(
      createTextElement("span", t("guideFeedbackPrompt")),
      createLink(t("guideFeedbackLink"), FEEDBACK_URL),
      createLink(t("guideFeedbackGithub"), GITHUB_ISSUES_URL)
    );
    const email = createTextElement("a", FEEDBACK_EMAIL);
    email.href = `mailto:${FEEDBACK_EMAIL}`;
    footer.append(email);
    return footer;
  }

  function createFieldGroup(label: string): HTMLElement {
    const group = document.createElement("section");
    group.className = "guide-field-group";
    const heading = document.createElement("h3");
    heading.textContent = label;
    group.appendChild(heading);
    return group;
  }

  function createTextElement<K extends keyof HTMLElementTagNameMap>(
    tagName: K,
    text: string
  ): HTMLElementTagNameMap[K] {
    const element = document.createElement(tagName);
    element.textContent = text;
    return element;
  }

  function rerenderDemo(): void {
    const demo = shell.querySelector(".guide-demo");
    if (!demo) return;
    demo.replaceWith(createDemo());
  }

  function rerenderMatchingGuide(): void {
    const matching = shell.querySelector(".guide-matching");
    if (!matching) return;
    matching.replaceWith(createMatchingGuide());
  }

  function getTagClassName(tag: DemoTag): string {
    const classes = ["guide-work-tag"];
    if (tag.text === selectedTag.text) classes.push(`is-${selectedAction}`);
    return classes.join(" ");
  }

  function getWorkClassName(action: DemoAction): string {
    if (action === "highlight") return "guide-work-card";
    if (action === "hideWork" && !collapseExpanded) return "guide-work-card is-hideWork is-collapsed";
    return `guide-work-card is-${action}`;
  }
}

function getActionCopy(action: DemoAction): { label: string; result: string; button: string } {
  if (action === "highlight") {
    return {
      label: t("actionHighlight"),
      result: t("guideResultHighlight"),
      button: t("actionHighlight"),
    };
  }

  if (action === "warn") {
    return {
      label: t("actionWarning"),
      result: t("guideResultWarn"),
      button: t("actionWarn"),
    };
  }

  return {
    label: t("actionCollapse"),
    result: t("guideResultCollapse"),
    button: t("actionCollapse"),
  };
}

function getMatchModeGuide(matchMode: MatchMode): MatchModeGuide {
  if (matchMode === "exact") {
    return {
      label: t("labelExact"),
      pattern: "Happy Ending",
      summary: t("guideExactSummary"),
      examples: ["Happy Ending", "happy-ending"],
      misses: ["Happy Endings", "Angst with a Happy Ending"],
      bestFor: t("guideExactBestFor"),
    };
  }

  if (matchMode === "contains") {
    return {
      label: t("labelContains"),
      pattern: "Violence",
      summary: t("guideContainsSummary"),
      examples: ["Gun Violence", "depictions of violence"],
      misses: [],
      bestFor: t("guideContainsBestFor"),
    };
  }

  if (matchMode === "word") {
    return {
      label: t("labelWord"),
      pattern: "Ace",
      summary: t("guideWordSummary"),
      examples: ["Ace Character"],
      misses: ["Grace"],
      bestFor: t("guideWordBestFor"),
    };
  }

  return {
    label: t("labelWildcard"),
    pattern: "*Lovers",
    summary: t("guideWildcardSummary"),
    examples: ["Enemies to Lovers", "Simps to Enemies to Lovers"],
    misses: ["Slow Burn", "Happy Ending"],
    bestFor: t("guideWildcardBestFor"),
  };
}

function getWildcardCases(): readonly WildcardCase[] {
  return [
    {
      label: t("guideTextBeforeStar"),
      pattern: "Enemies*",
      examples: ["Enemies to Lovers"],
      misses: ["Former Enemies to Lovers", "Simps to Enemies to Lovers"],
    },
    {
      label: t("guideTextAfterStar"),
      pattern: "*Lovers",
      examples: ["Enemies to Lovers", "Simps to Enemies to Lovers"],
      misses: ["Enemies to Lovers-ish", "Lovers to Enemies"],
    },
  ];
}

function createRealDeps(): GuideAppDeps {
  return {
    getSettings: defaultGetSettings,
  };
}
