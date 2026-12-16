import { initWasm, Resvg } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm";
import satori, { init as initSatori } from "satori/standalone";
import layoutWasm from "satori/layout.wasm";
import heavyLatin from "@fontsource/archivo-black/files/archivo-black-latin-400-normal.woff";
import heavyLatinExt from "@fontsource/archivo-black/files/archivo-black-latin-ext-400-normal.woff";
import monoLatin from "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-700-normal.woff";
import monoLatinExt from "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-ext-700-normal.woff";
import { derive, POSTER, type Theme } from "../shared/palette.ts";
import { CARD_SIZE, cardBadge, type Preview } from "../shared/preview.ts";

type Node = {
  type: string;
  props: { style?: Record<string, string | number>; children?: (Node | string)[] | Node | string };
};

const node = (style: Record<string, string | number>, ...children: (Node | string)[]): Node => ({
  type: "div",
  props: { style: { display: "flex", ...style }, children },
});

const HEAVY = "Archivo Black";
const MONO = "IBM Plex Mono";
const PAD = 56;

const mono = { fontFamily: MONO, fontWeight: 700, fontSize: 36, textTransform: "uppercase", letterSpacing: 1 };

/** Sized so the 60-character maximum still fits in four lines. */
const nameSize = (name: string) => (name.length <= 20 ? 104 : name.length <= 36 ? 88 : 72);

/** One line always, so a badge too long for the card spills into the margin, where `npm run preview` catches it. */
const badge = (theme: Theme, label: string) =>
  node(
    {
      ...mono,
      fontSize: label.length <= 32 ? mono.fontSize : 30,
      whiteSpace: "nowrap",
      alignItems: "center",
      gap: 18,
      padding: "10px 22px",
      background: theme.ink,
      color: theme.panel,
    },
    node({ width: 26, height: 26, borderRadius: 13, background: theme.accent }),
    label,
  );

const sessionCard = (preview: Extract<Preview, { kind: "session" }>): Node => {
  const theme = derive(preview.palette);
  return node(
    { width: "100%", height: "100%", background: theme.bg, color: theme.ink },
    node(
      {
        position: "absolute",
        top: PAD,
        right: PAD,
        bottom: PAD,
        left: PAD,
        flexDirection: "column",
        justifyContent: "space-between",
      },
      node(
        { justifyContent: "space-between", alignItems: "flex-start" },
        node({ fontFamily: HEAVY, fontSize: 48, letterSpacing: 2 }, "CUPPA"),
        badge(theme, cardBadge(preview.start)),
      ),
      node(
        { flexDirection: "column", gap: 22 },
        node(
          {
            fontFamily: HEAVY,
            fontSize: nameSize(preview.title),
            lineHeight: 1.02,
            letterSpacing: -2,
            wordBreak: "break-word",
          },
          preview.title,
        ),
        node({ ...mono, wordBreak: "break-word" }, `Body double with ${preview.host}`),
      ),
    ),
  );
};

const brandCard = (): Node => {
  const theme = derive(POSTER);
  return node(
    {
      width: "100%",
      height: "100%",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      gap: 36,
      background: theme.accent,
      color: theme.onAccent,
    },
    node({ fontFamily: HEAVY, fontSize: 176, letterSpacing: -4 }, "CUPPA"),
    node(mono, "Live body doubling"),
  );
};

let ready: Promise<unknown> | null = null;
const setup = () => (ready ??= Promise.all([initSatori(layoutWasm), initWasm(resvgWasm)]));

const FONTS = [
  ...[heavyLatin, heavyLatinExt].map((data) => ({ name: HEAVY, data, weight: 400 as const })),
  ...[monoLatin, monoLatinExt].map((data) => ({ name: MONO, data, weight: 700 as const })),
];

/** User text goes in as text nodes, never markup, and satori draws it as paths, so there is nothing to inject into. */
export const renderCard = async (preview: Preview): Promise<Uint8Array> => {
  await setup();
  const svg = await satori(preview.kind === "brand" ? brandCard() : sessionCard(preview), {
    ...CARD_SIZE,
    fonts: FONTS,
  });
  return new Resvg(svg, { fitTo: { mode: "width", value: CARD_SIZE.width } }).render().asPng();
};
