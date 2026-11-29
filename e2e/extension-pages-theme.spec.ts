// The extension's own pages pick their theme from the theme setting, the last
// AO3 site skin and the system scheme (D020). Every page must stay readable in
// both themes, including the options dark-style editor.
import type { Page, Worker } from "@playwright/test";
import { describeIssues, findContrastIssues } from "./support/contrast";
import { AO3_PAGES, expect, openAo3, seedRules, test } from "./support/extension";
import { DEFAULT_ACTION_STYLES } from "../src/core/actionStyles";
import { deriveDarkColors, parseHexColor } from "../src/core/color";

const PAGES = ["popup.html", "options.html", "guide.html"] as const;

const extensionUrl = (worker: Worker, pageFile: string) => `chrome-extension://${new URL(worker.url()).host}/${pageFile}`;

/** Waits for the applied theme, then checks the painted surface matches it. */
async function expectTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute("data-ao3th-theme", theme);
  const surfaceIsDark = await page.evaluate(() => {
    // Use the innermost painted surface among shell → body → html.
    for (const element of [document.querySelector("[data-popup-shell]"), document.body, document.documentElement]) {
      if (!element) continue;
      const [r, g, b, a = 1] = (getComputedStyle(element).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
      if (a > 0) return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
    }
    return false;
  });
  expect(surfaceIsDark).toBe(theme === "dark");
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`extension pages (system ${colorScheme})`, () => {
    test.use({ colorScheme });

    for (const pageFile of PAGES) {
      test(`${pageFile} follows the system and stays readable`, async ({ page, serviceWorker }) => {
        await seedRules(serviceWorker, [
          { patterns: ["Fluff"], action: "highlight", category: "freeform", matchMode: "exact" },
          { patterns: ["Angst"], action: "warn", category: "freeform", matchMode: "exact" },
        ]);
        await page.goto(extensionUrl(serviceWorker, pageFile));
        await expectTheme(page, colorScheme);

        if (pageFile === "options.html") {
          await page.locator("[data-options-styles]").click();
          const darkEditor = page.locator('[data-style-dark="highlight"]');
          await expect(darkEditor).not.toHaveAttribute("open");
          await darkEditor.locator("summary").click();
          await expect(darkEditor.locator(".style-dark-fields")).toBeVisible();
        }

        await page.screenshot({ path: test.info().outputPath(`${pageFile}.png`), fullPage: true });
        expect(describeIssues(await findContrastIssues(page, ["body"]))).toEqual([]);
      });
    }
  });
}

test.describe("extension pages after a dark AO3 skin (system light)", () => {
  test.use({ colorScheme: "light", skin: "reversi" });

  test("popup turns dark on auto, and the theme setting overrides it", async ({ page, context, serviceWorker }) => {
    await seedRules(serviceWorker, [{ patterns: ["Fluff"], action: "warn", category: "freeform", matchMode: "exact" }]);
    await openAo3(page, AO3_PAGES.tagWorks);
    await expect
      .poll(() => serviceWorker.evaluate(async () => (await chrome.storage.local.get("ao3th_ao3_surface")).ao3th_ao3_surface))
      .toBe("dark");

    const popup = await context.newPage();
    await popup.goto(extensionUrl(serviceWorker, "popup.html"));
    await expectTheme(popup, "dark");
    await popup.screenshot({ path: test.info().outputPath("popup-after-reversi.png") });

    const options = await context.newPage();
    await options.goto(extensionUrl(serviceWorker, "options.html"));
    await expectTheme(options, "dark");
    await options.locator("[data-options-theme]").selectOption("light");
    await expectTheme(options, "light");
    // Open pages follow the saved setting without a reload.
    await expectTheme(popup, "light");
  });
});

test.describe("popup stats use the user's action colors", () => {
  test.use({ colorScheme: "light" });

  test("custom highlight color shows in both themes", async ({ page, context, serviceWorker }) => {
    const highlight = { ...DEFAULT_ACTION_STYLES.highlight, backgroundColor: "#e7f4ec", textColor: "#14532d" };
    const settings = { actionStyles: { ...DEFAULT_ACTION_STYLES, highlight } };
    await serviceWorker.evaluate(async (value) => chrome.storage.local.set({ ao3th_settings: value }), settings);
    await seedRules(serviceWorker, [{ patterns: ["Texting"], action: "highlight", category: "freeform", matchMode: "exact" }]);
    await openAo3(page, AO3_PAGES.tagWorks);

    // Loading popup.html in a tab activates it; keep the AO3 tab active, then reload.
    const popup = await context.newPage();
    await popup.goto(extensionUrl(serviceWorker, "popup.html"));
    await page.bringToFront();
    await popup.reload();
    const row = popup.locator('.popup-stat-row[data-stat="highlight"]');
    await expect(row).toBeVisible();

    const rgb = (hex: string) => {
      const { r, g, b } = parseHexColor(hex)!;
      return `rgb(${r}, ${g}, ${b})`;
    };
    await expect(row).toHaveCSS("background-color", rgb(highlight.backgroundColor));
    await expect(row).toHaveCSS("color", rgb(highlight.textColor));

    await serviceWorker.evaluate(
      async (value) => chrome.storage.local.set({ ao3th_settings: value }),
      { ...settings, themePreference: "dark" }
    );
    await expectTheme(popup, "dark");
    const dark = deriveDarkColors(highlight);
    await expect(row).toHaveCSS("background-color", rgb(dark.backgroundColor));
    await expect(row).toHaveCSS("color", rgb(dark.textColor));
    expect(describeIssues(await findContrastIssues(popup, ["body"]))).toEqual([]);
  });
});
