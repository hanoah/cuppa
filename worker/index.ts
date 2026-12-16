import { parseIceServers, STUN_ONLY, type IceServer } from "../shared/ice.ts";
import { PLACE_HEADER, placeOf, SESSION_ID_HEADER } from "../shared/tally.ts";
import { Session } from "./session.ts";

export { Session };

type Env = {
  SESSION: DurableObjectNamespace;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
};

const ROUTE = /^\/api\/session\/([A-Za-z0-9_-]{1,64})(\/ws)?$/;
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/ice") {
      return Response.json({ iceServers: await iceServers(env) }, { headers: { "Cache-Control": "no-store" } });
    }
    const match = ROUTE.exec(pathname);
    if (!match) return new Response("not found", { status: 404 });
    const forwarded = new Request(request);
    forwarded.headers.set(SESSION_ID_HEADER, match[1]!);
    forwarded.headers.set(PLACE_HEADER, JSON.stringify(placeOf(request.cf)));
    return env.SESSION.get(env.SESSION.idFromName(match[1]!)).fetch(forwarded);
  },
};
