import { describe, expect, it } from "vitest";
import { ACTION_STYLE_PRESETS, DEFAULT_ACTION_STYLES, resolveDarkActionColors } from "./actionStyles";
import { contrastRatio, deriveDarkColors, parseHexColor, relativeLuminance } from "./color";

const HEX = /^#[0-9a-f]{6}$/;
const lightStyles = [
  DEFAULT_ACTION_STYLES.highlight,
  DEFAULT_ACTION_STYLES.warn,
  ...ACTION_STYLE_PRESETS.highlight,
  ...ACTION_STYLE_PRESETS.warn,
  { backgroundColor: "#ffffff", textColor: "#000000" },
  { backgroundColor: "#ffff00", textColor: "#000000" },
  { backgroundColor: "#000000", textColor: "#ffffff" },
];

function rgb(hex: string) {
  const color = parseHexColor(hex);
  if (!color) throw new Error(`Bad color ${hex}`);
  return color;
}

describe("deriveDarkColors", () => {
  it.each(lightStyles)("gives a readable dark pair for $backgroundColor / $textColor", (style) => {
    const dark = deriveDarkColors(style);

    expect(dark.backgroundColor).toMatch(HEX);
    expect(dark.textColor).toMatch(HEX);
    expect(contrastRatio(rgb(dark.backgroundColor), rgb(dark.textColor))).toBeGreaterThanOrEqual(4.5);
    // Dark background, light text, whatever the source looked like.
    expect(relativeLuminance(rgb(dark.backgroundColor))).toBeLessThan(0.1);
    expect(relativeLuminance(rgb(dark.textColor))).toBeGreaterThan(0.5);
  });

  it("keeps the hue of the more colorful source color", () => {
    const dark = deriveDarkColors(DEFAULT_ACTION_STYLES.warn);
    const { r, g, b } = rgb(dark.backgroundColor);

    expect(r).toBeGreaterThan(g);
    expect(r).toBeGreaterThan(b);
  });

  it("stays neutral for gray sources", () => {
    const { r, g, b } = rgb(deriveDarkColors({ backgroundColor: "#ffffff", textColor: "#000000" }).backgroundColor);

    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(1);
  });
});

describe("resolveDarkActionColors", () => {
  it("prefers the user's dark override", () => {
    const dark = { backgroundColor: "#202020", textColor: "#ff8888" };

    expect(resolveDarkActionColors({ ...DEFAULT_ACTION_STYLES.warn, dark })).toEqual(dark);
  });

  it("derives colors when there is no override", () => {
    expect(resolveDarkActionColors(DEFAULT_ACTION_STYLES.warn)).toEqual(
      deriveDarkColors(DEFAULT_ACTION_STYLES.warn)
    );
  });
});
