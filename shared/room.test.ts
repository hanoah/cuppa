import { describe, expect, it } from "vitest";
import { parseClientMessage, type ConnectionId, type Participant, type ParticipantId } from "./protocol.ts";
import { initialRoom, isRemoved, roomWithRemoved, toRoster, transition, type Room, type RoomEvent } from "./room.ts";
import { parseHex, POSTER, type Palette } from "./palette.ts";

const person = (id: string, role: Participant["role"]): Participant => ({
  id: id as ParticipantId,
  name: id,
  role,
  camera: false,
  muted: false,
  connectionId: `${id}-1` as ConnectionId,
});
const host = person("host", "host");
const ana = person("ana", "joiner");
const ben = person("ben", "joiner");

const run = (events: RoomEvent[], from: Room = initialRoom): Room =>
  events.reduce((room, event) => {
    const result = transition(room, event);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  }, from);

const live = () => run([{ type: "hello", participant: host, palette: POSTER }]);

describe("room transitions", () => {
  it("goes live on the first host hello", () => {
    const room = live();
    expect(room.phase).toBe("live");
    expect(toRoster(room).host?.name).toBe("host");
  });

  it("lets joiners in once live and lists them in the roster", () => {
    const room = run([
      { type: "hello", participant: host, palette: POSTER },
      { type: "hello", participant: ana },
      { type: "hello", participant: ben },
    ]);
    expect(toRoster(room).joiners.map((p) => p.name)).toEqual(["ana", "ben"]);
  });

  it("lets the host mute and unmute without touching joiners", () => {
    const joined = run([{ type: "hello", participant: ana }], live());
    const muted = run([{ type: "mute", id: host.id, muted: true }], joined);
    expect(toRoster(muted).host?.muted).toBe(true);
    expect(toRoster(muted).joiners.map((p) => p.muted)).toEqual([false]);
    const back = run([{ type: "mute", id: host.id, muted: false }], muted);
    expect(toRoster(back).host?.muted).toBe(false);
  });

  it("rejects a joiner trying to mute, and muting when not live", () => {
    const joined = run([{ type: "hello", participant: ana }], live());
    expect(transition(joined, { type: "mute", id: ana.id, muted: true }).ok).toBe(false);
    expect(transition(initialRoom, { type: "mute", id: host.id, muted: true }).ok).toBe(false);
  });

  it("turns a joiner camera on and off without touching others", () => {
    const joined = run([
      { type: "hello", participant: host, palette: POSTER },
      { type: "hello", participant: ana },
      { type: "hello", participant: ben },
    ]);
    const on = run([{ type: "camera", id: ana.id, on: true }], joined);
    expect(toRoster(on).joiners.map((p) => p.camera)).toEqual([true, false]);
    const off = run([{ type: "camera", id: ana.id, on: false }], on);
    expect(toRoster(off).joiners.map((p) => p.camera)).toEqual([false, false]);
  });

  it("removes a joiner who leaves", () => {
    const room = run([
      { type: "hello", participant: host, palette: POSTER },
      { type: "hello", participant: ana },
      { type: "leave", id: ana.id },
    ]);
    expect(toRoster(room).joiners).toEqual([]);
  });

  it("keeps the session live when the host drops", () => {
    const room = run([{ type: "leave", id: host.id }], live());
    expect(room.phase).toBe("live");
  });

  it("ends when the host ends it", () => {
    const room = run([{ type: "end", by: host.id }], live());
    expect(toRoster(room)).toEqual({ type: "roster", phase: "ended", joiners: [] });
  });

  it("rejects end from a joiner and stays live", () => {
    const joined = run([{ type: "hello", participant: ana }], live());
    const result = transition(joined, { type: "end", by: ana.id });
    expect(result).toEqual({ ok: false, error: "only the host can end the session" });
    expect(joined.phase).toBe("live");
  });

  it("rejects a joiner who claims the host id", () => {
    const result = transition(live(), {
      type: "hello",
      participant: { ...ana, id: host.id },
    });
    expect(result.ok).toBe(false);
  });

  it("lists a reconnecting host under their new connection", () => {
    const back = { ...host, connectionId: "host-2" as ConnectionId, camera: true };
    const room = run([{ type: "hello", participant: ana }, { type: "hello", participant: back }], live());
    expect(toRoster(room).host).toEqual(back);
    expect(toRoster(room).joiners).toEqual([ana]);
  });

  it("lists a rejoining joiner under their new connection", () => {
    const back = { ...ana, connectionId: "ana-2" as ConnectionId };
    const room = run([{ type: "hello", participant: ana }, { type: "hello", participant: back }], live());
    expect(toRoster(room).joiners).toEqual([back]);
  });

  it("rejects a second host but lets the same host reconnect", () => {
    const rival = person("rival", "host");
    expect(transition(live(), { type: "hello", participant: rival }).ok).toBe(false);
    expect(transition(live(), { type: "hello", participant: host }).ok).toBe(true);
  });

  it("rejects joiners before the session is live", () => {
    expect(transition(initialRoom, { type: "hello", participant: ana }).ok).toBe(false);
  });

  it("rejects every join after the session ended", () => {
    const ended = run([{ type: "end", by: host.id }], live());
    expect(transition(ended, { type: "hello", participant: ana }).ok).toBe(false);
    expect(transition(ended, { type: "hello", participant: host }).ok).toBe(false);
    expect(transition(ended, { type: "end", by: host.id }).ok).toBe(false);
  });
});

describe("session palette", () => {
  const blush: Palette = { bg: parseHex("#F7C6D9")!, accent: parseHex("#E8508A")! };

  it("sends the host's palette to everyone in the roster", () => {
    const room = run([{ type: "hello", participant: host, palette: blush }, { type: "hello", participant: ana }]);
    expect(toRoster(room).palette).toEqual(blush);
  });

  it("keeps the palette the host went live with when they reconnect", () => {
    const room = run(
      [{ type: "hello", participant: host, palette: blush }, { type: "hello", participant: host, palette: POSTER }],
    );
    expect(toRoster(room).palette).toEqual(blush);
  });

  it("will not go live without a palette", () => {
    expect(transition(initialRoom, { type: "hello", participant: host })).toEqual({
      ok: false,
      error: "going live needs a palette",
    });
  });
});

describe("removing a joiner", () => {
  const withAna = () => run([{ type: "hello", participant: ana }, { type: "hello", participant: ben }], live());

  it("drops the joiner from the roster and leaves others alone", () => {
    const room = run([{ type: "remove", by: host.id, id: ana.id }], withAna());
    expect(toRoster(room).joiners.map((p) => p.name)).toEqual(["ben"]);
  });

  it("rejects a joiner trying to remove someone", () => {
    const result = transition(withAna(), { type: "remove", by: ben.id, id: ana.id });
    expect(result.ok).toBe(false);
  });

  it("rejects removing the host or someone who is not here", () => {
    expect(transition(withAna(), { type: "remove", by: host.id, id: host.id }).ok).toBe(false);
    expect(transition(withAna(), { type: "remove", by: host.id, id: "ghost" as ParticipantId }).ok).toBe(false);
  });

  it("blocks the removed id from rejoining but lets others in", () => {
    const room = run([{ type: "remove", by: host.id, id: ana.id }], withAna());
    expect(isRemoved(room, ana.id)).toBe(true);
    expect(transition(room, { type: "hello", participant: ana }).ok).toBe(false);
    expect(transition(room, { type: "hello", participant: person("cy", "joiner") }).ok).toBe(true);
  });

  it("keeps the block when the host reconnects", () => {
    const room = run(
      [{ type: "remove", by: host.id, id: ana.id }, { type: "hello", participant: host }],
      withAna(),
    );
    expect(isRemoved(room, ana.id)).toBe(true);
  });

  it("carries the block into a fresh room seeded from storage", () => {
    const room = run([{ type: "hello", participant: host, palette: POSTER }], roomWithRemoved([ana.id]));
    expect(transition(room, { type: "hello", participant: ana }).ok).toBe(false);
  });
});

describe("client message parsing", () => {
  const parse = (value: unknown) =>
    parseClientMessage(typeof value === "string" ? value : JSON.stringify(value));

  it("accepts a well-formed hello", () => {
    expect(parse({ type: "hello", id: "abc-123", name: "  Ana ", role: "joiner" })).toEqual({
      ok: true,
      value: { type: "hello", id: "abc-123", name: "Ana", role: "joiner" },
    });
  });

  it.each([
    ["not JSON", "{nope"],
    ["not an object", "[1]"],
    ["unknown type", { type: "shout" }],
    ["hello without a name", { type: "hello", id: "a", name: " ", role: "host" }],
    ["hello with a bad role", { type: "hello", id: "a", name: "A", role: "admin" }],
    ["hello with a bad id", { type: "hello", id: "a b", name: "A", role: "host" }],
    ["camera without a boolean", { type: "camera", on: "yes" }],
    ["mute without a boolean", { type: "mute", muted: 1 }],
    ["remove without a target", { type: "remove" }],
    ["signal without data", { type: "signal", to: "a" }],
    ["signal with unknown data", { type: "signal", to: "a", data: { kind: "ping" } }],
  ])("rejects %s", (_label, message) => {
    expect(parse(message).ok).toBe(false);
  });

  it("accepts a host hello with a readable palette", () => {
    const hello = { type: "hello", id: "h", name: "Hana", role: "host", palette: { bg: "#1e2a3a", accent: "#f2c14e" } };
    expect(parse(hello)).toEqual({
      ok: true,
      value: { ...hello, palette: { bg: "#1E2A3A", accent: "#F2C14E" } },
    });
  });

  it("rejects a host hello with an unreadable palette", () => {
    const hello = { type: "hello", id: "h", name: "Hana", role: "host", palette: { bg: "#777777", accent: "#888888" } };
    expect(parse(hello)).toEqual({ ok: false, error: "these two colours are hard to read together" });
  });

  it("rejects a host hello without a palette", () => {
    expect(parse({ type: "hello", id: "h", name: "Hana", role: "host" }).ok).toBe(false);
  });

  it("accepts a remove with a valid target", () => {
    expect(parse({ type: "remove", id: "ana" })).toEqual({ ok: true, value: { type: "remove", id: "ana" } });
  });

  it("rejects binary frames", () => {
    expect(parseClientMessage(new ArrayBuffer(4)).ok).toBe(false);
  });
});
