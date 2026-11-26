import { AO3_PAGES, expect, openAo3, seedRules, test } from "./support/extension";

test("quick-add searches and appends to an existing rule, refreshing options", async ({ page, context, serviceWorker }) => {
  await serviceWorker.evaluate(async () => {
    await chrome.storage.local.set({ ao3th_settings: { languagePreference: "en" } });
  });
  await seedRules(serviceWorker, [
    { patterns: ["Fluff", "Angst"], action: "highlight", category: "freeform", matchMode: "exact" },
    { patterns: Array.from({ length: 20 }, (_, i) => `Full pattern ${i}`), action: "warn", category: "freeform", matchMode: "exact" },
    { patterns: ["Texting"], action: "warn", category: "character", matchMode: "exact" },
  ]);
  const options = await context.newPage();
  await options.goto(`chrome-extension://${new URL(serviceWorker.url()).host}/options.html`);
  const targetRow = options.locator('[data-rule-row][data-rule-id="e2e-0"]');
  await expect(targetRow).toContainText("+1");

  await openAo3(page, AO3_PAGES.tagWorks);
  const tag = page.locator("li.freeforms a.tag").getByText("Texting", { exact: true }).first();
  await tag.hover();
  await page.locator("[data-ao3th-hover-button]").click();
  await page.locator("[data-ao3th-join-open]").click();
  const menu = page.locator('[data-ao3th-hover-menu][data-ao3th-screen="join"]');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-ao3th-join-rule][data-rule-id="e2e-2"]')).toHaveCount(0);
  await expect(menu.locator('[data-ao3th-join-rule][data-rule-id="e2e-1"]')).toBeDisabled();
  await menu.locator("[data-ao3th-join-search]").fill("Angst");
  await expect(menu.locator("[data-ao3th-join-rule]")).toHaveCount(1);
  await expect(menu.locator('[data-ao3th-join-rule][data-rule-id="e2e-0"]')).toBeEnabled();
  await menu.locator("[data-ao3th-join-back]").click();
  await expect(page.locator('[data-ao3th-hover-menu][data-ao3th-screen="actions"]')).toBeVisible();
  await page.locator("[data-ao3th-join-open]").click();
  await page.locator("[data-ao3th-join-search]").fill("Angst");
  await page.locator('[data-ao3th-join-rule][data-rule-id="e2e-0"]').click();
  await expect(page.locator("[data-ao3th-hover-menu]")).toBeHidden();
  await expect(tag).toHaveAttribute("data-ao3th-action", "highlight");
  await expect(targetRow).toContainText("+2");
  await expect.poll(async () => serviceWorker.evaluate(async () => {
    const stored = await chrome.storage.local.get("ao3th_rules");
    return (stored.ao3th_rules as { id: string; patterns: string[] }[]).find((rule) => rule.id === "e2e-0")?.patterns;
  })).toEqual(["Fluff", "Angst", "Texting"]);
});
