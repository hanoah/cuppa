import { describe, expect, it } from "vitest";
import { contrast, derive, parseHex, parsePalette, POSTER, PRESETS, type Palette } from "./palette.ts";

const palette = (bg: string, accent: string): Palette => ({ bg: parseHex(bg)!, accent: parseHex(accent)! });

describe("derive", () => {
  it.each(PRESETS.map((preset) => [preset.name, preset.palette] as const))("%s is readable", (_, preset) => {
    const theme = derive(preset);
    expect(theme.ok).toBe(true);
    expect(theme.worstContrast).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps Poster's original colours", () => {
    expect(derive(POSTER)).toMatchObject({
      bg: "#8EBBDA",
      accent: "#00A446",
      panel: "#FFEEA4",
      second: "#8EBBDA",
      ink: "#111111",
      onAccent: "#111111",
    });
  });

  it("accepts navy with gold and picks light text for the dark page", () => {
    const theme = derive(palette("#1E2A3A", "#F2C14E"));
    expect(theme.ok).toBe(true);
    expect(theme.ink).toBe("#FFFDF7");
    expect(contrast(theme.onAccent, theme.accent)).toBeGreaterThanOrEqual(4.5);
  });

  it("rejects two mid greys", () => {
    const theme = derive(palette("#777777", "#888888"));
    expect(theme.ok).toBe(false);
    expect(theme.worstContrast).toBeLessThan(4.5);
  });

  it("checks every text colour against every surface it sits on", () => {
    for (const preset of PRESETS) {
      const theme = derive(preset.palette);
      for (const surface of [theme.bg, theme.panel, theme.second]) {
        expect(contrast(theme.ink, surface)).toBeGreaterThanOrEqual(theme.worstContrast);
      }
      expect(contrast(theme.onAccent, theme.accent)).toBeGreaterThanOrEqual(theme.worstContrast);
    }
  });
});

describe("parsePalette", () => {
  it("normalises hex case", () => {
    expect(parsePalette({ bg: "#f7c6d9", accent: "#e8508a" })).toEqual({
      ok: true,
      value: { bg: "#F7C6D9", accent: "#E8508A" },
    });
  });

  it.each([
    ["a missing accent", { bg: "#F7C6D9" }],
    ["a short hex", { bg: "#FFF", accent: "#E8508A" }],
    ["a colour name", { bg: "pink", accent: "#E8508A" }],
    ["a non-object", "#F7C6D9"],
  ])("rejects %s", (_, value) => {
    expect(parsePalette(value).ok).toBe(false);
  });

  it("rejects an unreadable pair", () => {
    expect(parsePalette({ bg: "#777777", accent: "#888888" })).toEqual({
      ok: false,
      error: "these two colours are hard to read together",
    });
  });
});
