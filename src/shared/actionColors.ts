import { resolveDarkActionColors } from "../core/actionStyles";
import type { RuleActionStyle } from "../core/types";

/**
 * Paints an element on an extension page with the user's action colors, so
 * popup and options show the same colors as AO3. extensionTheme.css picks the
 * light or dark pair from the page theme (D020).
 */
export function applyActionColors(element: HTMLElement, style: RuleActionStyle): void {
  const dark = resolveDarkActionColors(style);
  element.classList.add("ao3th-action-colors");
  element.style.setProperty("--ao3th-action-bg", style.backgroundColor);
  element.style.setProperty("--ao3th-action-text", style.textColor);
  element.style.setProperty("--ao3th-action-bg-dark", dark.backgroundColor);
  element.style.setProperty("--ao3th-action-text-dark", dark.textColor);
}
