import { describe, expect, it } from "vitest";
import {
  parseClientMessage,
  type ConnectionId,
  type Participant,
  type ParticipantId,
  type SessionTitle,
} from "./protocol.ts";
import { initialRoom, isRemoved, restoredRoom, toRoster, transition, WRONG_HOST_KEY, type Room, type RoomEvent } from "./room.ts";
import { parseHex, POSTER, type Palette } from "./palette.ts";
import type { Instant, Schedule, ScheduleEdit, TimeZone } from "./schedule.ts";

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
const sunday = "Sunday deep work" as SessionTitle;

const run = (events: RoomEvent[], from: Room = initialRoom): Room =>
  events.reduce((room, event) => {
    const result = transition(room, event);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  }, from);

const live = () => run([{ type: "hello", participant: host, title: sunday, palette: POSTER }]);

describe("room transitions", () => {
  it("goes live on the first host hello", () => {
    const room = live();
    expect(room.phase).toBe("live");
    expect(toRoster(room).host?.name).toBe("host");
  });

  it("lets joiners in once live and lists them in the roster", () => {
    const room = run([
      { type: "hello", participant: host, title: sunday, palette: POSTER },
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
      { type: "hello", participant: host, title: sunday, palette: POSTER },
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
      { type: "hello", participant: host, title: sunday, palette: POSTER },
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
    const room = run([{ type: "hello", participant: ana }, { type: "hello", participant: back, title: sunday }], live());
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
    expect(transition(live(), { type: "hello", participant: rival, title: sunday }).ok).toBe(false);
    expect(transition(live(), { type: "hello", participant: host, title: sunday }).ok).toBe(true);
  });

  it("rejects joiners before the session is live", () => {
    expect(transition(initialRoom, { type: "hello", participant: ana }).ok).toBe(false);
  });

  it("rejects every join after the session ended", () => {
    const ended = run([{ type: "end", by: host.id }], live());
    expect(transition(ended, { type: "hello", participant: ana }).ok).toBe(false);
    expect(transition(ended, { type: "hello", participant: host, title: sunday }).ok).toBe(false);
    expect(transition(ended, { type: "end", by: host.id }).ok).toBe(false);
  });
});

describe("session name", () => {
  it("names the session on go-live and sends the name with the roster", () => {
    expect(toRoster(live()).title).toBe("Sunday deep work");
  });

  it("rejects going live without a session name", () => {
    expect(transition(initialRoom, { type: "hello", participant: host, palette: POSTER })).toEqual({
      ok: false,
      error: "going live needs a session name",
    });
  });

  it("keeps the first name when the host reconnects", () => {
    const room = run([{ type: "hello", participant: host, title: "Renamed" as SessionTitle, palette: POSTER }], live());
    expect(toRoster(room).title).toBe("Sunday deep work");
  });

  it("carries the name into a fresh room seeded from storage", () => {
    const stored = restoredRoom({ removed: [], title: sunday, schedule: null, cancelled: false });
    const room = run([{ type: "hello", participant: host, title: "Renamed" as SessionTitle, palette: POSTER }], stored);
    expect(toRoster(room).title).toBe("Sunday deep work");
  });

  it("sends no name before the session is live or after it ends", () => {
    expect(toRoster(initialRoom).title).toBeUndefined();
    expect(toRoster(run([{ type: "end", by: host.id }], live())).title).toBeUndefined();
  });
});

describe("session palette", () => {
  const blush: Palette = { bg: parseHex("#F7C6D9")!, accent: parseHex("#E8508A")! };

  it("sends the host's palette to everyone in the roster", () => {
    const room = run([{ type: "hello", participant: host, title: sunday, palette: blush }, { type: "hello", participant: ana }]);
    expect(toRoster(room).palette).toEqual(blush);
  });

  it("keeps the palette the host went live with when they reconnect", () => {
    const room = run(
      [{ type: "hello", participant: host, title: sunday, palette: blush }, { type: "hello", participant: host, title: sunday, palette: POSTER }],
    );
    expect(toRoster(room).palette).toEqual(blush);
  });

  it("will not go live without a palette", () => {
    expect(transition(initialRoom, { type: "hello", participant: host, title: sunday })).toEqual({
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
      [{ type: "remove", by: host.id, id: ana.id }, { type: "hello", participant: host, title: sunday }],
      withAna(),
    );
    expect(isRemoved(room, ana.id)).toBe(true);
  });

  it("carries the block into a fresh room seeded from storage", () => {
    const room = run([{ type: "hello", participant: host, title: sunday, palette: POSTER }], restoredRoom({ removed: [ana.id], title: null, schedule: null, cancelled: false }));
    expect(transition(room, { type: "hello", participant: ana }).ok).toBe(false);
  });
});

describe("scheduled session", () => {
  const blush: Palette = { bg: parseHex("#F7C6D9")!, accent: parseHex("#E8508A")! };
  const plan: Schedule = {
    title: sunday,
    hostName: "Hana",
    palette: blush,
    startsAt: Date.UTC(2026, 11, 19, 20, 0) as Instant,
    hostTimeZone: "America/New_York" as TimeZone,
    hostKeyHash: "right-hash",
  };
  const scheduled = () => run([{ type: "schedule", schedule: plan }]);
  const hostHello = (hostKeyHash?: string): RoomEvent => ({
    type: "hello",
    participant: host,
    title: "Renamed" as SessionTitle,
    palette: POSTER,
    hostKeyHash,
  });

  it("schedules a waiting session and keeps everything the host chose", () => {
    expect(scheduled()).toEqual({ phase: "scheduled", ...plan, removed: new Set() });
  });

  it("turns joiners away until the host starts it", () => {
    expect(transition(scheduled(), { type: "hello", participant: ana })).toEqual({
      ok: false,
      error: "this session hasn't started",
    });
  });

  it("goes live for the host with the right key, keeping the scheduled name and palette", () => {
    const room = run([hostHello("right-hash"), { type: "hello", participant: ana }], scheduled());
    const roster = toRoster(room);
    expect(roster.phase).toBe("live");
    expect(roster.title).toBe(sunday);
    expect(roster.palette).toEqual(blush);
    expect(roster.joiners.map((p) => p.name)).toEqual(["ana"]);
  });

  it.each([
    ["a wrong key", "wrong-hash"],
    ["no key", undefined],
  ])("will not go live for a host with %s", (_, hash) => {
    expect(transition(scheduled(), hostHello(hash))).toEqual({ ok: false, error: "only the host can start this session" });
  });

  it("rejects scheduling a session that is already scheduled, live, named or ended", () => {
    const ended = run([{ type: "end", by: host.id }], live());
    const named = restoredRoom({ removed: [], title: sunday, schedule: null, cancelled: false });
    for (const room of [scheduled(), live(), named, ended]) {
      expect(transition(room, { type: "schedule", schedule: plan }).ok).toBe(false);
    }
  });

  it("comes back scheduled from storage, still needing the key", () => {
    const restored = restoredRoom({ removed: [ana.id], title: null, schedule: plan, cancelled: false });
    expect(restored).toEqual({ phase: "scheduled", ...plan, removed: new Set([ana.id]) });
    expect(transition(restored, hostHello()).ok).toBe(false);
    expect(transition(restored, hostHello("right-hash")).ok).toBe(true);
  });

  it("sends no name or host in the roster before it goes live", () => {
    expect(toRoster(scheduled())).toEqual({ type: "roster", phase: "scheduled", joiners: [] });
  });

  const change: ScheduleEdit = {
    title: "Monday focus" as SessionTitle,
    palette: POSTER,
    startsAt: Date.UTC(2026, 11, 21, 14, 0) as Instant,
    hostTimeZone: "Europe/London" as TimeZone,
  };
  const edit = (hostKeyHash: string): RoomEvent => ({ type: "edit", hostKeyHash, edit: change });
  const cancel = (hostKeyHash: string): RoomEvent => ({ type: "cancel", hostKeyHash });

  it("edits the name, time and palette with the right key, keeping the host's name and key", () => {
    expect(run([edit("right-hash")], scheduled())).toEqual({ phase: "scheduled", ...plan, ...change, removed: new Set() });
  });

  it("goes live with the edited name and palette", () => {
    const roster = toRoster(run([edit("right-hash"), hostHello("right-hash")], scheduled()));
    expect(roster.title).toBe(change.title);
    expect(roster.palette).toEqual(POSTER);
  });

  it("cancels with the right key, and cancelling again changes nothing", () => {
    const cancelled = run([cancel("right-hash")], scheduled());
    expect(cancelled).toEqual({ phase: "cancelled", ...plan, removed: new Set() });
    expect(transition(cancelled, cancel("right-hash"))).toEqual({ ok: true, value: cancelled });
    expect(toRoster(cancelled)).toEqual({ type: "roster", phase: "cancelled", joiners: [] });
  });

  it.each([["edit", edit], ["cancel", cancel]])("refuses to %s with a wrong key", (_, event) => {
    expect(transition(scheduled(), event("wrong-hash"))).toEqual({ ok: false, error: WRONG_HOST_KEY });
    expect(transition(run([cancel("right-hash")], scheduled()), event("wrong-hash"))).toEqual({ ok: false, error: WRONG_HOST_KEY });
  });

  it("refuses to edit a cancelled session", () => {
    expect(transition(run([cancel("right-hash")], scheduled()), edit("right-hash"))).toEqual({
      ok: false,
      error: "this session was cancelled",
    });
  });

  it.each([["edit", edit], ["cancel", cancel]])("refuses to %s a session that is waiting, live or ended", (_, event) => {
    const ended = run([{ type: "end", by: host.id }], live());
    for (const room of [initialRoom, live(), ended]) {
      expect(transition(room, event("right-hash"))).toEqual({ ok: false, error: "only a scheduled session can be changed" });
    }
  });

  it("turns away everyone, host with the key included, once cancelled", () => {
    const cancelled = run([cancel("right-hash")], scheduled());
    for (const hello of [hostHello("right-hash"), { type: "hello", participant: ana } satisfies RoomEvent]) {
      expect(transition(cancelled, hello)).toEqual({ ok: false, error: "this session was cancelled" });
    }
  });

  it("comes back cancelled from storage", () => {
    const restored = restoredRoom({ removed: [], title: null, schedule: plan, cancelled: true });
    expect(restored).toEqual({ phase: "cancelled", ...plan, removed: new Set() });
    expect(transition(restored, hostHello("right-hash")).ok).toBe(false);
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

  it("accepts a host hello with a trimmed session name", () => {
    expect(parse({ type: "hello", id: "h", name: "Hana", role: "host", title: "  Sunday deep work ", palette: { bg: "#8EBBDA", accent: "#00A446" } })).toEqual({
      ok: true,
      value: { type: "hello", id: "h", name: "Hana", role: "host", title: "Sunday deep work", palette: { bg: "#8EBBDA", accent: "#00A446" } },
    });
  });

  it("accepts a session name of exactly 60 characters", () => {
    const title = "x".repeat(60);
    expect(parse({ type: "hello", id: "h", name: "Hana", role: "host", title, palette: { bg: "#8EBBDA", accent: "#00A446" } })).toMatchObject({
      ok: true,
      value: { title },
    });
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["only spaces", "   "],
    ["over 60 characters", "x".repeat(61)],
    ["not a string", 42],
  ])("rejects a host hello whose session name is %s", (_label, title) => {
    expect(parse({ type: "hello", id: "h", name: "Hana", role: "host", title, palette: { bg: "#8EBBDA", accent: "#00A446" } })).toEqual({
      ok: false,
      error: "going live needs a session name of 1 to 60 characters",
    });
  });

  it.each([
    ["not JSON", "{nope"],
    ["not an object", "[1]"],
    ["unknown type", { type: "shout" }],
    ["hello without a name", { type: "hello", id: "a", name: " ", role: "host", title: "T" }],
    ["hello with a bad role", { type: "hello", id: "a", name: "A", role: "admin" }],
    ["hello with a bad id", { type: "hello", id: "a b", name: "A", role: "host", title: "T" }],
    ["camera without a boolean", { type: "camera", on: "yes" }],
    ["mute without a boolean", { type: "mute", muted: 1 }],
    ["remove without a target", { type: "remove" }],
    ["signal without data", { type: "signal", to: "a" }],
    ["signal with unknown data", { type: "signal", to: "a", data: { kind: "ping" } }],
  ])("rejects %s", (_label, message) => {
    expect(parse(message).ok).toBe(false);
  });

  it("accepts a host hello with a readable palette", () => {
    const hello = { type: "hello", id: "h", name: "Hana", role: "host", title: "Sunday deep work", palette: { bg: "#1e2a3a", accent: "#f2c14e" } };
    expect(parse(hello)).toEqual({
      ok: true,
      value: { ...hello, palette: { bg: "#1E2A3A", accent: "#F2C14E" } },
    });
  });

  it("rejects a host hello with an unreadable palette", () => {
    const hello = { type: "hello", id: "h", name: "Hana", role: "host", title: "Sunday deep work", palette: { bg: "#777777", accent: "#888888" } };
    expect(parse(hello)).toEqual({ ok: false, error: "these two colours are hard to read together" });
  });

  it("rejects a host hello without a palette", () => {
    expect(parse({ type: "hello", id: "h", name: "Hana", role: "host", title: "Sunday deep work" }).ok).toBe(false);
  });

  it("accepts a remove with a valid target", () => {
    expect(parse({ type: "remove", id: "ana" })).toEqual({ ok: true, value: { type: "remove", id: "ana" } });
  });

  it("rejects binary frames", () => {
    expect(parseClientMessage(new ArrayBuffer(4)).ok).toBe(false);
  });
});
