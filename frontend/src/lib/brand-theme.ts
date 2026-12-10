/**
 * A store's brand color as CSS. The chosen color is the 500 step, exactly; the
 * rest of the ramp is mixed from it so every tint and hover in globals.css
 * follows without knowing about stores.
 *
 * The output goes into a <style> tag, so anything but a plain hex is refused
 * here as well as where the setting is saved.
 */

type Rgb = [number, number, number];

const HEX = /^#[0-9a-f]{6}$/i;
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
// --sand-950 and --sand-900: the dark theme's canvas and its text on a fill
const DARK_CANVAS: Rgb = [20, 18, 16];
const DARK_SURFACE: Rgb = [28, 25, 23];

const toRgb = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

const toHex = (rgb: Rgb) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

// `amount` of `target` over `color`
const mix = (color: Rgb, target: Rgb, amount: number): Rgb =>
  color.map((c, i) => c + (target[i] - c) * amount) as Rgb;

const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// Moves the color toward `target` until it can be read on `ground`
const readableOn = (color: Rgb, ground: Rgb, target: Rgb): Rgb => {
  let result = color;
  for (let amount = 0.05; contrast(result, ground) < 4.5 && amount <= 1; amount += 0.05) {
    result = mix(color, target, amount);
  }
  return result;
};

const vars = (entries: Record<string, Rgb | string>) =>
  Object.entries(entries)
    .map(([name, value]) => `${name}:${typeof value === "string" ? value : toHex(value)};`)
    .join("");

type Ramp = "brand" | "accent";

// One ramp's light and dark variables, named after `ramp`
function rampVars(ramp: Ramp, color: string) {
  const base = toRgb(color);

  // White on the default orange is 3.2:1, the lowest any store's button text goes
  const onFill = contrast(base, WHITE) >= 3 ? "#fff" : toHex(DARK_SURFACE);

  const light = vars({
    [`--${ramp}-50`]: mix(base, WHITE, 0.92),
    [`--${ramp}-100`]: mix(base, WHITE, 0.84),
    [`--${ramp}-200`]: mix(base, WHITE, 0.66),
    [`--${ramp}-300`]: mix(base, WHITE, 0.46),
    [`--${ramp}-400`]: mix(base, WHITE, 0.22),
    [`--${ramp}-500`]: base,
    [`--${ramp}-600`]: mix(base, BLACK, 0.12),
    [`--${ramp}-700`]: mix(base, BLACK, 0.3),
    [`--${ramp}-800`]: mix(base, BLACK, 0.45),
    [`--${ramp}-900`]: mix(base, BLACK, 0.58),
    [`--color-on-${ramp}`]: onFill,
    [`--${ramp}-ink`]: readableOn(mix(base, BLACK, 0.3), WHITE, BLACK),
    [`--color-text-${ramp}`]: readableOn(mix(base, BLACK, 0.12), WHITE, BLACK),
    // The card's Buy Now keeps its fixed orange until a secondary color is set
    ...(ramp === "accent" ? { "--buy-now": base, "--on-buy-now": onFill } : {}),
  });

  // The stylesheet's dark ramp is fixed values for these steps, not primitives
  const dark = vars({
    [`--color-${ramp}-50`]: mix(base, DARK_CANVAS, 0.88),
    [`--color-${ramp}-100`]: mix(base, DARK_CANVAS, 0.8),
    [`--color-${ramp}-200`]: mix(base, DARK_CANVAS, 0.66),
    [`--color-${ramp}-300`]: mix(base, DARK_CANVAS, 0.45),
    [`--color-${ramp}-400`]: mix(base, DARK_CANVAS, 0.15),
    [`--color-text-${ramp}`]: readableOn(mix(base, WHITE, 0.22), DARK_SURFACE, WHITE),
  });

  return { light, dark };
}

/**
 * The CSS for a store's colors, or "" to keep the stylesheet's own defaults.
 * `primary` paints the main brand ramp; `secondary` the accent ramp (Buy Now,
 * sale badges, offer sections, prices), which follows the primary until set.
 */
export function brandThemeCss(primary?: string | null, secondary?: string | null): string {
  const ramps = [
    primary && HEX.test(primary) ? rampVars("brand", primary) : null,
    secondary && HEX.test(secondary) ? rampVars("accent", secondary) : null,
  ].filter((r): r is { light: string; dark: string } => r !== null);
  if (!ramps.length) return "";

  const light = ramps.map((r) => r.light).join("");
  const dark = ramps.map((r) => r.dark).join("");
  // `html` raises the specificity: this tag can land before globals.css, and
  // must win over it wherever it lands.
  return `html:root{${light}}html[data-theme="dark"]{${dark}}`;
}

/**
 * The footer band's color: the store's pick, or null to keep it black. `light`
 * means dark text reads better on it than white, so the footer flips its text.
 */
export function footerTheme(color?: string | null): { background: string; light: boolean } | null {
  if (!color || !HEX.test(color)) return null;
  const rgb = toRgb(color);
  return { background: color.toLowerCase(), light: contrast(rgb, BLACK) > contrast(rgb, WHITE) };
}
