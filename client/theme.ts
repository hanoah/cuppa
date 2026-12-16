import { derive, parseHex, PRESETS, type Palette, type Theme } from "../shared/palette.ts";
import { el } from "./dom.ts";

const PROPERTIES = {
  bg: "--bg",
  accent: "--accent",
  panel: "--panel",
  second: "--second",
  ink: "--ink",
  onAccent: "--on-accent",
} as const satisfies Partial<Record<keyof Theme, string>>;

const CUSTOM_START: Palette = { bg: parseHex("#1E2A3A")!, accent: parseHex("#F2C14E")! };
const UNREADABLE = "These two colours are hard to read together. Try a lighter background or a stronger accent.";

export const applyTheme = (palette: Palette): void => {
  const theme = derive(palette);
  const style = document.documentElement.style;
  for (const [key, property] of Object.entries(PROPERTIES)) {
    style.setProperty(property, theme[key as keyof typeof PROPERTIES]);
  }
};

const chips = (palette: Palette): HTMLElement => {
  const theme = derive(palette);
  const chip = (colour: string) => {
    const node = el("i");
    node.style.background = colour;
    return node;
  };
  return el("span", { class: "chips" }, chip(theme.bg), chip(theme.accent), chip(theme.panel), chip(theme.ink));
};

/** Swatches for each preset plus a custom pair, starting on `initial`. Calls `onChange` with the chosen palette, or null while it is unreadable. */
export const palettePicker = (onChange: (palette: Palette | null) => void, initial?: Palette): HTMLElement => {
  const preset = initial && PRESETS.findIndex((p) => p.palette.bg === initial.bg && p.palette.accent === initial.accent);
  const start = initial && preset === -1 ? initial : CUSTOM_START;
  const bg = el("input", { type: "color", "data-testid": "custom-bg", value: start.bg.toLowerCase() });
  const accent = el("input", { type: "color", "data-testid": "custom-accent", value: start.accent.toLowerCase() });
  const custom = el("div", { class: "custom" }, el("label", {}, "Background", bg), el("label", {}, "Accent", accent));
  const warning = el("p", { class: "error", role: "status", "data-testid": "palette-warning" });
  const customPalette = (): Palette => ({
    bg: parseHex(bg.value) ?? CUSTOM_START.bg,
    accent: parseHex(accent.value) ?? CUSTOM_START.accent,
  });

  const options = [
    ...PRESETS.map((preset) => ({ id: preset.id, name: preset.name, palette: () => preset.palette })),
    { id: "custom", name: "Custom", palette: customPalette },
  ];
  const buttons = options.map((option) =>
    el(
      "button",
      { type: "button", class: "swatch", "aria-pressed": "false", "data-testid": `palette-${option.id}` },
      chips(option.palette()),
      option.name,
    ),
  );
  const customButton = buttons.at(-1)!;
  let chosen = options[0]!;

  const update = () => {
    const palette = chosen.palette();
    const readable = derive(palette).ok;
    if (readable) applyTheme(palette);
    warning.textContent = readable ? "" : UNREADABLE;
    onChange(readable ? palette : null);
  };

  options.forEach((option, i) =>
    buttons[i]!.addEventListener("click", () => {
      chosen = option;
      buttons.forEach((button, j) => button.setAttribute("aria-pressed", String(i === j)));
      custom.hidden = option.id !== "custom";
      update();
    }),
  );
  for (const input of [bg, accent]) {
    input.addEventListener("input", () => {
      customButton.firstElementChild!.replaceWith(chips(customPalette()));
      update();
    });
  }

  (preset === undefined ? buttons[0]! : (buttons[preset] ?? customButton)).click();
  return el(
    "div",
    { class: "palette", role: "group", "aria-labelledby": "palette-label" },
    el("span", { id: "palette-label", class: "legend" }, "Colours"),
    el("div", { class: "swatches" }, ...buttons),
    custom,
    warning,
  );
};
