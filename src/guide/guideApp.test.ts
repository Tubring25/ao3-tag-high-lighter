import { normalizeTagText } from "../core/normalize";
import { compileRuleMatcher, describeTag } from "../core/patternMatch";
import { MAX_RULE_PATTERNS } from "../core/rulePatterns";
import type { MatchMode } from "../core/types";
import { FEEDBACK_EMAIL, FEEDBACK_URL, GITHUB_ISSUES_URL } from "../shared/links";
import { renderGuideApp } from "./guideApp";

describe("renderGuideApp", () => {
  it("renders the guide sections with matching modes visible", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);

    expect(container.textContent).toContain("AO3 Tag Highlighter Guide");
    expect(container.querySelector<HTMLAnchorElement>(".guide-primary-link")?.textContent).toBe(
      "Back to options"
    );
    expect(container.querySelector<HTMLAnchorElement>(".guide-primary-link")?.getAttribute("href")).toBe(
      "options.html"
    );
    expect(container.textContent).toContain("Controls");
    expect(container.textContent).toContain("Live AO3-style preview");
    expect(container.textContent).toContain("Hotshot");
    expect(container.textContent).toContain("SarcastCity");
    expect(container.querySelector(".guide-meta")).toBeNull();
    expect(container.textContent).toContain("Matching modes");
    expect(container.textContent).toContain("Add rules on AO3");
    expect(container.textContent).toContain("Use on AO3-style sites");
    expect(container.querySelectorAll("[data-demo-tag]")).toHaveLength(8);
    expect(container.querySelector(".guide-demo")?.firstElementChild?.className).toBe("guide-preview");
    expect(container.querySelector(".guide-builder [data-demo-match-mode]")).toBeNull();
    expect(container.querySelectorAll(".guide-matching [data-demo-match-mode]")).toHaveLength(4);
    getButton(container, '[data-demo-match-mode="word"]').click();
    expect(container.querySelector('[data-match-mode-preview="word"]')?.textContent).toContain("Grace");
    expect(container.querySelector(".guide-match-card")).toBeNull();
  });

  it("updates the live example when action and tag are selected", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);
    expect(getButton(container, '[data-demo-tag="Firefighter Vi"]').className).toContain("is-highlight");

    getButton(container, '[data-demo-tag="Gun Violence"]').click();
    getButton(container, '[data-demo-action="hideWork"]').click();

    expect(container.querySelector("[data-active-rule-label]")?.textContent).toBe("Collapse: Gun Violence");
    expect(getButton(container, '[data-demo-tag="Gun Violence"]').className).toContain("is-hideWork");
    expect(container.textContent).toContain(
      "This work is collapsed by a collapse rule: Gun Violence"
    );
  });

  it("previews collapse like the listing page: a bar that expands and collapses the work", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);
    getButton(container, '[data-demo-action="hideWork"]').click();

    const card = () => container.querySelector(".guide-work-card") as HTMLElement;
    const toggle = () => getButton(container, "[data-demo-collapse-toggle]");
    expect(card().className).toContain("is-collapsed");
    expect(toggle().textContent).toBe("This work is collapsed by a collapse rule: Firefighter ViClick to expand");
    expect(card().querySelector("h3")).toBeNull();

    toggle().click();
    expect(card().className).not.toContain("is-collapsed");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(toggle().textContent).toBe("Collapsed work is expanded for this page.");
    expect(card().textContent).toContain("Hotshot");

    // A new collapse rule starts collapsed again, as on a fresh listing page.
    getButton(container, '[data-demo-tag="Slow Burn"]').click();
    expect(card().className).toContain("is-collapsed");
    expect(toggle().textContent).toContain("Slow Burn");
  });

  it("keeps the preview first, controls below it, and opens the sample work in a new tab", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);

    const demo = container.querySelector(".guide-demo") as HTMLElement;
    expect([...demo.children].map((child) => child.className)).toEqual(["guide-preview", "guide-builder"]);
    const link = container.querySelector<HTMLAnchorElement>(".guide-work-card h3 a");
    expect(link?.target).toBe("_blank");
    expect(link?.rel).toBe("noopener noreferrer");
  });

  it("keeps match mode examples visible and updates the selected mode in the preview", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);
    getButton(container, '[data-demo-match-mode="contains"]').click();

    expect(container.querySelector("[data-match-mode-preview]")?.getAttribute("data-match-mode-preview")).toBe(
      "contains"
    );
    expect(container.textContent).not.toContain("Match mode: Contains.");
    expect(container.textContent).toContain("Pattern");
    expect(container.textContent).toContain("Matches tags that include this word or phrase.");
    expect(container.textContent).toContain("Gun Violence");
    expect(container.querySelector(".guide-matching")?.textContent).not.toContain("Skips");
    expect(container.textContent).toContain("Use for broad themes that appear in many tag names.");
    expect(container.querySelector(".guide-matching")?.textContent).not.toContain("*Lovers");
  });

  it("uses clear wildcard examples for text before and after the asterisk", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);
    getButton(container, '[data-demo-match-mode="wildcard"]').click();

    expect(container.querySelector("[data-match-mode-preview]")?.getAttribute("data-match-mode-preview")).toBe(
      "wildcard"
    );
    expect(container.textContent).toContain("Text before *");
    expect(container.textContent).toContain("Enemies*");
    expect(container.textContent).toContain("Text after *");
    expect(container.textContent).toContain("*Lovers");
    expect(container.textContent).toContain("Enemies to Lovers");
    expect(container.textContent).toContain("Simps to Enemies to Lovers");
    expect(container.textContent).toContain("Former Enemies to Lovers");
    expect(container.textContent).toContain("Enemies to Lovers-ish");
    expect(container.textContent).toContain("Lovers to Enemies");
  });

  it("keeps the demo focused on preview controls without an extra add-example action", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);
    expect(container.textContent).not.toContain("Example rule added");
    expect(container.querySelector("[data-create-demo-rule]")).toBeNull();

    getButton(container, '[data-demo-tag="Slow Burn"]').click();
    getButton(container, '[data-demo-action="warn"]').click();
    getButton(container, '[data-demo-match-mode="contains"]').click();

    expect(container.querySelector("[data-active-rule-label]")?.textContent).toBe("Warn: Slow Burn");
    expect(container.textContent).not.toContain("Match mode: Contains.");
  });

  it("offers a jump link to every section, and each link lands on an anchor that exists", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);
    const links = [...container.querySelectorAll<HTMLAnchorElement>(".guide-nav a")];

    expect(container.querySelector(".guide-nav")?.getAttribute("aria-label")).toBe("On this page");
    const ids = ["demo", "add", "matching", "patterns", "manage", "sites"];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(ids.map((id) => `#${id}`));
    expect(links.map((link) => link.textContent)).toEqual(["Try it", "Add rules", "Matching", "Patterns", "Manage", "AO3-style"]);
    // Jump order is page order.
    expect([...container.querySelectorAll(".guide-shell > [id]")].map((section) => section.id)).toEqual(ids);

    // The demo and matching sections are rebuilt by their controls; the anchors must survive.
    getButton(container, '[data-demo-match-mode="word"]').click();
    getButton(container, '[data-demo-action="warn"]').click();
    for (const link of links) {
      expect(container.querySelectorAll(link.getAttribute("href") ?? "")).toHaveLength(1);
    }
  });

  it("scrolls to the section named in the address once the page has rendered", async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      window.location.hash = "#sites";
      const container = document.createElement("div");
      await renderGuideApp(container);
      expect(scrolled).toHaveLength(1);
      expect(scrolled[0]).toBe(container.querySelector("#sites"));

      scrolled.length = 0;
      window.location.hash = "#not-a-section";
      await renderGuideApp(document.createElement("div"));
      expect(scrolled).toEqual([]);
    } finally {
      window.location.hash = "";
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("explains several texts per rule and the quick-add shortcut to an existing rule", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);

    const multi = container.querySelector(".guide-multi") as HTMLElement;
    expect(multi.textContent).toContain(`up to ${MAX_RULE_PATTERNS} patterns`);
    // One example carries all three ideas: variants merged into one rule, an exclusion, one shared match mode.
    expect(multi.querySelectorAll(".guide-multi-example")).toHaveLength(1);
    expect(multi.querySelector("[data-guide-chips=patterns]")?.children).toHaveLength(2);
    expect(multi.querySelector("[data-guide-chips=excludes]")?.children).toHaveLength(1);
    expect([...multi.querySelectorAll(".guide-multi-notes li")].map((note) => note.textContent)).toEqual([
      "Same meaning, one ruleSpelling variants share one rule, so you change the action or pause it once.",
      "Exclude look-alikesA tag containing “Simps” is skipped, whatever the match mode.",
      "One match modeEvery pattern uses this rule’s mode, Contains. To mix modes, use separate rules.",
    ]);
  });

  it("shows how to add rules on AO3 with the quick-add menu's own labels", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);
    const add = container.querySelector(".guide-add") as HTMLElement;

    expect([...add.querySelectorAll(".guide-quick-add-menu li")].map((item) => item.textContent)).toEqual([
      "Highlight tag",
      "Warn work",
      "Collapse work",
      "Add to existing rule›",
    ]);
    expect(add.querySelector(".guide-quick-add-menu p")?.textContent).toBe("Add rule for “Slow Burn”");
    expect(add.textContent).toContain("choose “Add to existing rule”");
    expect(add.textContent).not.toMatch(/phone|tablet|tap/i);
  });

  it("covers pausing, categories, tag styles and AO3-style sites, using the options page's labels", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);

    const manage = container.querySelector(".guide-manage") as HTMLElement;
    expect(manage.textContent).toContain("“Manage rules”");
    expect([...manage.querySelectorAll("dt")].map((term) => term.textContent)).toEqual(["Pause", "Category", "Tag styles"]);
    expect(manage.querySelectorAll(".guide-palettes li")).toHaveLength(6);
    expect(manage.querySelector<HTMLElement>(".guide-palettes li")?.style.backgroundColor).not.toBe("");

    const sites = container.querySelector(".guide-sites") as HTMLElement;
    expect(sites.textContent).toContain("open “Run on sites” and click “+ Add site”");
    expect(sites.textContent).toContain("click “Enable”");
    expect(sites.textContent).toContain("don’t add sites that scrape AO3 data");
    expect(container.textContent).not.toMatch(/mirror/i);
  });

  it("lists the feedback form, GitHub and email; web links open in a new tab", async () => {
    const container = document.createElement("div");

    await renderGuideApp(container);
    const links = [...container.querySelectorAll<HTMLAnchorElement>(".guide-feedback a")];

    expect(links.map((link) => link.href)).toEqual([FEEDBACK_URL, GITHUB_ISSUES_URL, `mailto:${FEEDBACK_EMAIL}`]);
    for (const link of links.slice(0, 2)) {
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener noreferrer");
    }
  });

  it("keeps every example in line with the real matcher", async () => {
    const container = document.createElement("div");
    await renderGuideApp(container);
    const texts = (parent: ParentNode, selector: string) =>
      [...parent.querySelectorAll(selector)].map((node) => node.textContent ?? "");
    const matches = (rule: { patterns: string[]; excludePatterns?: string[]; matchMode: MatchMode }, tag: string) =>
      compileRuleMatcher(rule).test(describeTag(normalizeTagText(tag), "freeform", tag));

    for (const matchMode of ["exact", "contains", "word", "wildcard"] as const) {
      getButton(container, `[data-demo-match-mode="${matchMode}"]`).click();
      const preview = container.querySelector(".guide-match-preview") as HTMLElement;
      const blocks = matchMode === "wildcard" ? [...preview.querySelectorAll<HTMLElement>(".guide-wildcard-case")] : [preview];
      expect(blocks.length).toBeGreaterThan(0);
      for (const block of blocks) {
        const patterns = texts(block, ".guide-match-pattern code");
        expect(patterns).toHaveLength(1);
        const rule = { patterns, matchMode };
        for (const tag of texts(block, ".is-match")) expect(matches(rule, tag), `${matchMode} ${patterns[0]} → ${tag}`).toBe(true);
        for (const tag of texts(block, ".is-miss")) expect(matches(rule, tag), `${matchMode} ${patterns[0]} ↛ ${tag}`).toBe(false);
      }
    }

    const boxes = [...container.querySelectorAll<HTMLElement>(".guide-multi-example")];
    expect(boxes).toHaveLength(1);
    for (const box of boxes) {
      const matchMode = box.dataset.matchMode as MatchMode;
      const patterns = texts(box, "[data-guide-chips=patterns] li");
      const excludePatterns = texts(box, "[data-guide-chips=excludes] li");
      const rule = { matchMode, patterns, excludePatterns };
      expect(patterns.length).toBeGreaterThan(1);
      // Every pattern earns its place: each one is the reason at least one listed tag matches.
      for (const pattern of patterns) {
        const solo = { matchMode, patterns: [pattern], excludePatterns };
        expect(texts(box, ".is-match").some((tag) => matches(solo, tag)), `${matchMode} ${pattern} unused`).toBe(true);
      }
      const skipped = texts(box, ".is-miss");
      for (const tag of texts(box, ".is-match")) expect(matches(rule, tag), `${matchMode} ${patterns} → ${tag}`).toBe(true);
      for (const tag of skipped) expect(matches(rule, tag), `${matchMode} ${patterns} ↛ ${tag}`).toBe(false);
      // The exclusion is doing real work: without it, one of the skipped tags would match.
      if (excludePatterns.length > 0) {
        expect(skipped.some((tag) => matches({ ...rule, excludePatterns: [] }, tag))).toBe(true);
      }
    }

    // The category example: a whole-word "Vi" fits both tags, so only the Relationship category skips the freeform one.
    const vi = compileRuleMatcher({ patterns: ["Vi"], matchMode: "word" });
    expect(vi.test(describeTag(normalizeTagText("Caitlyn/Vi"), "relationship", "Caitlyn/Vi"))).toBe(true);
    expect(vi.test(describeTag(normalizeTagText("Firefighter Vi"), "freeform", "Firefighter Vi"))).toBe(true);
  });
});

function getButton(container: HTMLElement, selector: string): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(selector);
  if (!button) throw new Error(`Missing button: ${selector}`);
  return button;
}
