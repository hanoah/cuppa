import type { Palette } from "./palette.ts";
import type { SessionStatus, SessionTitle } from "./protocol.ts";

/** What a shared link unfurls as: the brand card, or a card for one session. */
export type Preview =
  | { kind: "brand" }
  | { kind: "session"; id: string; live: boolean; host: string; title: SessionTitle; palette: Palette };

export const BRAND_TITLE = "Cuppa · Live body doubling";
const TAGLINE = "Cuppa, live body doubling";
export const BRAND_CARD_PATH = "/card.png";
export const CARD_SIZE = { width: 1200, height: 630 } as const;

export const cardPath = (id: string) => `/api/session/${id}/card.png`;

export const previewOf = (id: string, status: SessionStatus | null): Preview => {
  if (!status || status.phase === "ended" || !status.hostName || !status.title || !status.palette)
    return { kind: "brand" };
  return {
    kind: "session",
    id,
    live: status.phase === "live",
    host: status.hostName,
    title: status.title,
    palette: status.palette,
  };
};

export const previewTitle = (preview: Preview): string =>
  preview.kind === "brand"
    ? BRAND_TITLE
    : `Body double with ${preview.host} · ${preview.live ? "live now" : "starts soon"}`;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

/** Open Graph and Twitter tags for the document head. `origin` makes og:image absolute, which unfurlers require. */
export const headTags = (preview: Preview, origin: string): string => {
  const session = preview.kind === "session" ? preview : null;
  const tags: [attribute: "property" | "name", key: string, content: string][] = [
    ["property", "og:site_name", "Cuppa"],
    ["property", "og:type", "website"],
    ["property", "og:title", previewTitle(preview)],
    ["property", "og:description", session ? `${session.title} · ${TAGLINE}` : TAGLINE],
    ["property", "og:image", `${origin}${session ? cardPath(session.id) : BRAND_CARD_PATH}`],
    ["property", "og:image:width", String(CARD_SIZE.width)],
    ["property", "og:image:height", String(CARD_SIZE.height)],
    ["name", "twitter:card", "summary_large_image"],
  ];
  return tags
    .map(([attribute, key, content]) => `<meta ${attribute}="${key}" content="${escape(content)}" />`)
    .join("\n");
};
