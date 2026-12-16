export type IceServer = { urls: string | string[]; username?: string; credential?: string };

/** Direct connections only. Works on most wifi, fails on many mobile networks. */
export const STUN_ONLY: IceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

const isIceServer = (value: unknown): value is IceServer => {
  if (!value || typeof value !== "object" || !("urls" in value)) return false;
  const urls = [value.urls].flat();
  return urls.length > 0 && urls.every((url) => typeof url === "string");
};

/** Cloudflare advises dropping port 53 URLs because browsers time out on them. */
const withoutPort53 = (server: IceServer): IceServer => ({
  ...server,
  urls: [server.urls].flat().filter((url) => !/:53(\?|$)/.test(url)),
});

/** Parses `{ iceServers }`, where Cloudflare's TURN API may send one server or a list. */
export const parseIceServers = (body: unknown): IceServer[] | null => {
  if (!body || typeof body !== "object" || !("iceServers" in body)) return null;
  const servers = [body.iceServers].flat();
  if (servers.length === 0 || !servers.every(isIceServer)) return null;
  return servers.map(withoutPort53).filter((server) => server.urls.length > 0);
};
