import { Session } from "./session.ts";

export { Session };

type Env = { SESSION: DurableObjectNamespace };

const ROUTE = /^\/api\/session\/([A-Za-z0-9_-]{1,64})(\/ws)?$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const match = ROUTE.exec(new URL(request.url).pathname);
    if (!match) return new Response("not found", { status: 404 });
    return env.SESSION.get(env.SESSION.idFromName(match[1]!)).fetch(request);
  },
};
