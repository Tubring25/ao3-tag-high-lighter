import type { Page, Worker } from "@playwright/test";
import { AO3_PAGES, expect, openAo3, seedRules, test } from "./support/extension";

async function openOptions(page: Page, worker: Worker): Promise<void> {
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
  await expect(page.locator("[data-options-rule-list]")).toBeVisible();
}

async function storedRules(worker: Worker): Promise<Record<string, unknown>[]> {
  return worker.evaluate(async () => {
    const stored = await chrome.storage.local.get("ao3th_rules");
    return stored.ao3th_rules as Record<string, unknown>[];
  });
}

const form = (page: Page) => page.locator("[data-rule-form]");
const rows = (page: Page) => page.locator("[data-rule-row]");
const patternInput = (page: Page) => form(page).locator('[name="pattern"]');

async function addPattern(page: Page, text: string): Promise<void> {
  await patternInput(page).fill(text);
  await patternInput(page).press("Enter");
}

test.beforeEach(async ({ serviceWorker }) => {
  await serviceWorker.evaluate(async () => {
    await chrome.storage.local.set({ ao3th_settings: { languagePreference: "en" } });
  });
});

test("v1 rule remains readable by the content script and options", async ({ page, context, serviceWorker }) => {
  // Deliberately seed v1 after startup: this exercises the read path before a migration write.
  await serviceWorker.evaluate(async () => {
    await chrome.storage.local.set({ ao3th_rules: [{
      id: "legacy", pattern: "Texting", action: "highlight", category: "freeform",
      matchMode: "exact", enabled: true, createdAt: 10, updatedAt: 20, source: "manual",
    }] });
  });
  await openAo3(page, AO3_PAGES.tagWorks);
  await expect(page.locator('a.tag[data-ao3th-action="highlight"]', { hasText: "Texting" }).first()).toBeVisible();
  const options = await context.newPage();
  await openOptions(options, serviceWorker);
  await expect(rows(options).filter({ hasText: "Texting" })).toHaveCount(1);
});

test("editor saves multiple patterns and exclusions, then matches on the AO3 page", async ({ page, context, serviceWorker }) => {
  await seedRules(serviceWorker, []);
  await openOptions(page, serviceWorker);
  await page.locator("[data-options-add]").click();
  await addPattern(page, "Fluff");
  await addPattern(page, "Angst");
  await form(page).locator("summary").click();
  const exclusion = form(page).locator('[name="excludePattern"]');
  await exclusion.fill("Humor");
  await exclusion.press("Enter");
  await form(page).locator('[name="matchMode"]').selectOption("word");
  await form(page).locator('[name="category"]').selectOption("freeform");
  await form(page).locator('[type="submit"]').click();

  await expect.poll(() => storedRules(serviceWorker)).toEqual([expect.objectContaining({
    patterns: ["Fluff", "Angst"], excludePatterns: ["Humor"], matchMode: "word", category: "freeform",
  })]);
  await expect(rows(page).filter({ hasText: "Fluff" })).toContainText("+1");
  await page.locator("[data-options-search]").fill("Angst");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Fluff");

  const ao3 = await context.newPage();
  await openAo3(ao3, AO3_PAGES.tagWorks);
  for (const tag of ["Fluff", "Angst"]) {
    await expect(ao3.locator('li.freeforms a.tag[data-ao3th-action="highlight"]').getByText(tag, { exact: true }).first()).toBeVisible();
  }
  const excluded = ao3.locator("li.freeforms a.tag").getByText("Fluff and Humor", { exact: true });
  await expect(excluded.first()).toBeVisible();
  await expect(excluded.first()).not.toHaveAttribute("data-ao3th-action", "highlight");
});

test("editor moves a suggested pattern and removes an emptied source rule on save", async ({ page, serviceWorker }) => {
  await seedRules(serviceWorker, [
    { patterns: ["Sirius Black"], action: "highlight", category: "character", matchMode: "exact" },
    { patterns: ["Regulus Black"], action: "highlight", category: "character", matchMode: "exact" },
  ]);
  await openOptions(page, serviceWorker);
  await rows(page).filter({ hasText: "Sirius Black" }).locator('[data-rule-action="edit"]').click();
  await patternInput(page).fill("Regulus");
  await page.getByRole("option", { name: /Regulus Black/ }).click();
  await expect(page.locator("[data-rule-merge-note]")).toBeVisible();
  await expect(page.locator("[data-rule-merge-note]")).toContainText("Regulus Black");
  expect(await storedRules(serviceWorker)).toHaveLength(2);
  await form(page).locator('[type="submit"]').click();
  await expect.poll(() => storedRules(serviceWorker)).toEqual([expect.objectContaining({
    id: "e2e-0", patterns: ["Sirius Black", "Regulus Black"],
  })]);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("+1");
});
