import { parseIceServers, STUN_ONLY, type IceServer } from "../shared/ice.ts";
import { PLACE_HEADER, placeOf, SESSION_ID_HEADER } from "../shared/tally.ts";
import { BRAND_CARD_PATH, headTags, previewOf, previewTitle, type Preview } from "../shared/preview.ts";
import { parseWhatsAppNumber } from "../shared/enquiry.ts";
import type { SessionStatus } from "../shared/protocol.ts";
import { renderCard } from "./card.ts";
import { Session } from "./session.ts";

export { Session };

type Env = {
  ASSETS: Fetcher;
  SESSION: DurableObjectNamespace;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  /** Where "Run a free session with me" goes: digits only, with the country code. Unset hides the offer. */
  WHATSAPP_NUMBER?: string;
};

const ROUTE = /^\/api\/session\/([A-Za-z0-9_-]{1,64})(\/ws|\/schedule)?$/;
const CARD_ROUTE = /^\/api\/session\/([A-Za-z0-9_-]{1,64})\/card\.png$/;
const PAGE_ROUTE = /^\/(?:host|s\/([A-Za-z0-9_-]{1,64}))?$/;
const CARD_CACHE_SECONDS = 300;
const TURN_TTL_SECONDS = 24 * 60 * 60;

/** Short-lived relay credentials from Cloudflare TURN, so joiners on mobile data can connect. */
const iceServers = async (env: Env): Promise<IceServer[]> => {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return STUN_ONLY;
  const response = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: TURN_TTL_SECONDS }),
    },
  );
  const servers = response.ok ? parseIceServers(await response.json()) : null;
  if (!servers) console.error(`TURN credentials unavailable (HTTP ${response.status}), falling back to STUN`);
  return servers ?? STUN_ONLY;
};

const session = (env: Env, id: string) => env.SESSION.get(env.SESSION.idFromName(id));

const sessionStatus = (env: Env, id: string): Promise<SessionStatus | null> =>
  session(env, id)
    .fetch(`https://session/api/session/${id}`)
    .then((response) => (response.ok ? response.json<SessionStatus>() : null))
    .catch(() => null);

/** The landing page at "/", otherwise the app shell, with tags that make a shared link unfurl as the session, not a blank Cuppa page. */
const page = async (request: Request, env: Env, id: string | undefined): Promise<Response> => {
  const url = new URL(request.url);
  const preview: Preview = id ? previewOf(id, await sessionStatus(env, id)) : { kind: "brand" };
  const shell = await env.ASSETS.fetch(new URL(url.pathname === "/" ? "/" : "/host", url));
  const whatsApp = parseWhatsAppNumber(env.WHATSAPP_NUMBER);
  return new HTMLRewriter()
    .on("[data-offer]", { element: (offer) => void (whatsApp ? offer.setAttribute("data-offer", whatsApp) : offer.remove()) })
    .on("title", { element: (title) => void title.setInnerContent(previewTitle(preview)) })
    .on("head", { element: (head) => void head.append(headTags(preview, url.origin), { html: true }) })
    .transform(shell);
};

const card = async (request: Request, env: Env, ctx: ExecutionContext, id: string): Promise<Response> => {
  const cached = await caches.default.match(request);
  if (cached) return cached;
  try {
    const png = await renderCard(previewOf(id, await sessionStatus(env, id)));
    const response = new Response(png, {
      headers: { "Content-Type": "image/png", "Cache-Control": `public, max-age=${CARD_CACHE_SECONDS}` },
    });
    ctx.waitUntil(caches.default.put(request, response.clone()));
    return response;
  } catch (error) {
    console.error("card render failed, serving the brand card", error);
    return env.ASSETS.fetch(new URL(BRAND_CARD_PATH, request.url));
  }
};

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/ice") {
      return Response.json({ iceServers: await iceServers(env) }, { headers: { "Cache-Control": "no-store" } });
    }
    const pageMatch = PAGE_ROUTE.exec(pathname);
    if (pageMatch) return page(request, env, pageMatch[1]);
    const cardMatch = CARD_ROUTE.exec(pathname);
    if (cardMatch) return card(request, env, ctx, cardMatch[1]!);
    const match = ROUTE.exec(pathname);
    if (!match) return new Response("not found", { status: 404 });
    const forwarded = new Request(request);
    forwarded.headers.set(SESSION_ID_HEADER, match[1]!);
    forwarded.headers.set(PLACE_HEADER, JSON.stringify(placeOf(request.cf)));
    return session(env, match[1]!).fetch(forwarded);
  },
};
