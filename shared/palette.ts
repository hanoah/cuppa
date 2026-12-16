import type { Result } from "./protocol.ts";

/** An uppercase `#RRGGBB` colour. */
export type Hex = string & { readonly __brand: "Hex" };

/** What a host chooses: everything else in the theme derives from these two colours. */
export type Palette = { bg: Hex; accent: Hex };

export type Theme = {
  bg: Hex;
  accent: Hex;
  panel: Hex;
  second: Hex;
  /** Text on bg, panel and second. */
  ink: Hex;
  /** Text on accent. */
  onAccent: Hex;
  worstContrast: number;
  ok: boolean;
};

const MIN_CONTRAST = 4.5;
const DARK_BG = 0.18;
const UNREADABLE = "these two colours are hard to read together";

const HEX_PATTERN = /^#[0-9A-Fa-f]{6}$/;

export const parseHex = (value: unknown): Hex | null =>
  typeof value === "string" && HEX_PATTERN.test(value) ? (value.toUpperCase() as Hex) : null;

const hex = (value: string) => value as Hex;
const WHITE = hex("#FFFFFF");
const BLACK = hex("#000000");
const DARK_INK = hex("#111111");
const LIGHT_INK = hex("#FFFDF7");

export const POSTER: Palette = { bg: hex("#8EBBDA"), accent: hex("#00A446") };

export const PRESETS: readonly { id: string; name: string; palette: Palette }[] = [
  { id: "poster", name: "Poster", palette: POSTER },
  { id: "blush", name: "Blush", palette: { bg: hex("#F7C6D9"), accent: hex("#E8508A") } },
  { id: "steel", name: "Steel", palette: { bg: hex("#9FB1C4"), accent: hex("#FF7A1A") } },
  { id: "oat", name: "Oat", palette: { bg: hex("#E6DECB"), accent: hex("#8FAE8B") } },
];

type Derived = Pick<Theme, "panel" | "second" | "ink" | "onAccent">;

/** Poster was hand-picked before themes were derived; pinning keeps it looking as it always has. */
const PINNED = new Map<string, Derived>([
  [`${POSTER.bg}${POSTER.accent}`, { panel: hex("#FFEEA4"), second: POSTER.bg, ink: DARK_INK, onAccent: DARK_INK }],
]);

const channels = (colour: Hex): number[] => [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));

const mix = (from: Hex, to: Hex, amount: number): Hex => {
  const target = channels(to);
  const mixed = channels(from).map((value, i) => Math.round(value + (target[i]! - value) * amount));
  return hex(`#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`.toUpperCase());
};

const luminance = (colour: Hex): number => {
  const [r, g, b] = channels(colour).map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

/** WCAG contrast ratio, from 1 to 21. */
export const contrast = (a: Hex, b: Hex): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
};

const bestText = (candidates: Hex[], surfaces: Hex[]): { text: Hex; worst: number } =>
  candidates
    .map((text) => ({ text, worst: Math.min(...surfaces.map((surface) => contrast(text, surface))) }))
    .reduce((best, next) => (next.worst > best.worst ? next : best));

export const derive = (palette: Palette): Theme => {
  const { bg, accent } = palette;
  const pinned = PINNED.get(`${bg}${accent}`);
  const panel = pinned?.panel ?? (luminance(bg) < DARK_BG ? mix(bg, BLACK, 0.3) : mix(bg, WHITE, 0.7));
  const second = pinned?.second ?? mix(bg, accent, 0.3);
  const inks = [mix(DARK_INK, accent, 0.12), LIGHT_INK];
  const page = bestText(pinned ? [pinned.ink] : inks, [bg, panel, second]);
  const onAccent = bestText(pinned ? [pinned.onAccent] : inks, [accent]);
  const worstContrast = Math.min(page.worst, onAccent.worst);
  return {
    bg,
    accent,
    panel,
    second,
    ink: page.text,
    onAccent: onAccent.text,
    worstContrast,
    ok: worstContrast >= MIN_CONTRAST,
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const parsePalette = (value: unknown): Result<Palette> => {
  const bg = isRecord(value) ? parseHex(value.bg) : null;
  const accent = isRecord(value) ? parseHex(value.accent) : null;
  if (!bg || !accent) return { ok: false, error: "a palette needs two #rrggbb colours" };
  return derive({ bg, accent }).ok ? { ok: true, value: { bg, accent } } : { ok: false, error: UNREADABLE };
};
