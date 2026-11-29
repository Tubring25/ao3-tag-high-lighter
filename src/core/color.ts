import type { ActionColorPair } from "./types";

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Oklch {
  l: number;
  c: number;
  h: number;
}

// Dark-surface targets in OKLCH. The background sits a step above typical dark
// AO3 skins (Reversi body #333 ≈ L 0.32) so a highlighted tag still reads as a
// tinted chip; text is a pale tint of the same hue.
const DARK_BACKGROUND_LIGHTNESS = 0.36;
const DARK_TEXT_LIGHTNESS = 0.9;
const DARK_BACKGROUND_CHROMA = 0.06;
const DARK_TEXT_CHROMA = 0.07;
// Below this the source is effectively gray, so the dark pair stays neutral.
const MIN_HUE_CHROMA = 0.012;
const MIN_DARK_CONTRAST = 4.5;

export function parseHexColor(hex: string): Rgb | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

export function toHexColor({ r, g, b }: Rgb): string {
  return `#${[r, g, b]
    .map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, "0"))
    .join("")}`;
}

export function relativeLuminance({ r, g, b }: Rgb): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => srgbToLinear(channel / 255));
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

export function contrastRatio(first: Rgb, second: Rgb): number {
  const [lighter, darker] = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Derives a dark-surface color pair from a light action style: keeps the hue of
 * whichever color carries more of it, darkens the background, lightens the
 * text, and guarantees WCAG AA contrast between the two.
 */
export function deriveDarkColors(light: ActionColorPair): ActionColorPair {
  const background = parseHexColor(light.backgroundColor);
  const text = parseHexColor(light.textColor);
  const sources = [background, text].filter((color): color is Rgb => color !== null).map(rgbToOklch);
  const hueSource = sources.reduce<Oklch | null>(
    (best, color) => (best === null || color.c > best.c ? color : best),
    null
  );
  const tinted = hueSource !== null && hueSource.c >= MIN_HUE_CHROMA;
  const hue = hueSource?.h ?? 0;

  let backgroundLightness = DARK_BACKGROUND_LIGHTNESS;
  let textLightness = DARK_TEXT_LIGHTNESS;
  for (;;) {
    const darkBackground = oklchToRgbInGamut({
      l: backgroundLightness,
      c: tinted ? DARK_BACKGROUND_CHROMA : 0,
      h: hue,
    });
    const darkText = oklchToRgbInGamut({ l: textLightness, c: tinted ? DARK_TEXT_CHROMA : 0, h: hue });
    if (contrastRatio(darkBackground, darkText) >= MIN_DARK_CONTRAST || backgroundLightness <= 0.2) {
      return { backgroundColor: toHexColor(darkBackground), textColor: toHexColor(darkText) };
    }
    backgroundLightness -= 0.02;
    textLightness = Math.min(0.97, textLightness + 0.01);
  }
}

function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value: number): number {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}

function rgbToOklch({ r, g, b }: Rgb): Oklch {
  const lr = srgbToLinear(r / 255);
  const lg = srgbToLinear(g / 255);
  const lb = srgbToLinear(b / 255);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const okL = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const okA = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const okB = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: okL, c: Math.hypot(okA, okB), h: Math.atan2(okB, okA) };
}

function oklchToLinear({ l: okL, c, h }: Oklch): [number, number, number] {
  const okA = c * Math.cos(h);
  const okB = c * Math.sin(h);
  const l = (okL + 0.3963377774 * okA + 0.2158037573 * okB) ** 3;
  const m = (okL - 0.1055613458 * okA - 0.0638541728 * okB) ** 3;
  const s = (okL - 0.0894841775 * okA - 1.291485548 * okB) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function oklchToRgbInGamut(color: Oklch): Rgb {
  // Reduce chroma until the color fits sRGB; lightness and hue stay fixed.
  let chroma = color.c;
  for (;;) {
    const linear = oklchToLinear({ ...color, c: chroma });
    if (linear.every((channel) => channel >= -1e-4 && channel <= 1 + 1e-4) || chroma <= 0) {
      const [r, g, b] = linear.map((channel) => linearToSrgb(Math.min(1, Math.max(0, channel))) * 255);
      return { r, g, b };
    }
    chroma = Math.max(0, chroma - 0.005);
  }
}
