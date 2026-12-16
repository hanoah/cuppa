import { describe, expect, it } from "vitest";
import { parseIceServers } from "./ice.ts";

const turn = {
  urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"],
  username: "u",
  credential: "c",
};

describe("parseIceServers", () => {
  it("accepts a list of servers", () => {
    const servers = parseIceServers({ iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }, turn] });
    expect(servers).toHaveLength(2);
    expect(servers?.[1]).toMatchObject({ username: "u", credential: "c" });
  });

  it("accepts a single server object", () => {
    expect(parseIceServers({ iceServers: turn })).toHaveLength(1);
  });

  it("drops port 53 URLs and keeps the rest", () => {
    const [server] = parseIceServers({ iceServers: turn }) ?? [];
    expect(server?.urls).toEqual(["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"]);
  });

  it("drops a server whose only URL is on port 53", () => {
    expect(parseIceServers({ iceServers: [{ urls: "turn:x:53" }, { urls: "stun:y:3478" }] })).toEqual([{ urls: ["stun:y:3478"] }]);
  });

  it.each([null, "nope", {}, { iceServers: [] }, { iceServers: [{ urls: 5 }] }, { iceServers: [{ urls: [] }] }])(
    "rejects %j",
    (body) => expect(parseIceServers(body)).toBeNull(),
  );
});
