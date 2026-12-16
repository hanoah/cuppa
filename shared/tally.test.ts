import { describe, expect, it } from "vitest";
import type { ConnectionId, Participant, ParticipantId, SessionTitle } from "./protocol.ts";
import { POSTER } from "./palette.ts";
import { initialRoom, transition, type Room, type RoomEvent } from "./room.ts";
import { observe, parsePlace, startTally, toRecord, type Place, type Tally } from "./tally.ts";

const person = (id: string, role: Participant["role"]): Participant => ({
  id: id as ParticipantId,
  name: id === "host" ? "Hana" : id,
  role,
  camera: false,
  muted: false,
  connectionId: `${id}-1` as ConnectionId,
});
const host = person("host", "host");
const ana = person("ana", "joiner");
const ben = person("ben", "joiner");
const title = "Sunday deep work" as SessionTitle;
const lisbon: Place = { city: "Lisbon", country: "PT", region: "Lisbon" };
const START = "2026-12-15T09:00:00.000Z";

const step = (room: Room, event: RoomEvent): Room => {
  const result = transition(room, event);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

/** Runs room events through the tally the way the session object does: start on going live, observe every change. */
const track = (events: RoomEvent[], from: { room: Room; tally: Tally | null } = { room: initialRoom, tally: null }) =>
  events.reduce(({ room, tally }, event) => {
    const next = step(room, event);
    if (next.phase !== "live") return { room: next, tally };
    const started = tally ?? startTally("abc", next, START, lisbon);
    return { room: next, tally: observe(started, next) };
  }, from);

const goLive: RoomEvent = { type: "hello", participant: host, title, palette: POSTER };
const join = (p: Participant): RoomEvent => ({ type: "hello", participant: p });
const leave = (p: Participant): RoomEvent => ({ type: "leave", id: p.id });

describe("session tally", () => {
  it("starts when the room goes live, with the name, host and place", () => {
    const { tally } = track([goLive]);
    expect(tally).toMatchObject({ sessionId: "abc", title, hostName: "Hana", startedAt: START, place: lisbon, peak: 0 });
  });

  it("counts each joiner once however often they come and go", () => {
    const { tally } = track([goLive, join(ana), leave(ana), join(ana), leave(ana), join(ben)]);
    expect(toRecord(tally!, START, "ended").unique_joiners).toBe(2);
  });

  it("keeps the peak of joiners in the room at once, not the current count", () => {
    const { tally } = track([goLive, join(ana), join(ben), leave(ana), leave(ben), join(ana)]);
    expect(tally!.peak).toBe(99);
  });

  it("counts a removed joiner as having joined", () => {
    const { tally } = track([goLive, join(ana), { type: "remove", by: host.id, id: ana.id }]);
    expect(toRecord(tally!, START, "ended")).toMatchObject({ unique_joiners: 1, peak_joiners: 1 });
  });

  it("keeps the start time and counts when the host refreshes", () => {
    const before = track([goLive, join(ana), join(ben), leave(ben)]);
    const after = track([goLive], before);
    expect(after.tally).toEqual(before.tally);
  });

  it("keeps the start time and counts when the room restarts from storage and goes live again", () => {
    const before = track([goLive, join(ana), join(ben)]);
    const restarted = { room: initialRoom, tally: before.tally };
    const after = track([goLive, join(ana)], restarted);
    expect(after.tally).toMatchObject({ startedAt: START, peak: 2 });
    expect(toRecord(after.tally!, START, "ended").unique_joiners).toBe(2);
  });

  it("writes a row for an ended session with duration in whole seconds", () => {
    const { tally } = track([goLive, join(ana), leave(ana)]);
    expect(toRecord(tally!, "2026-12-15T09:25:30.400Z", "ended")).toEqual({
      session_id: "abc",
      title,
      host_name: "Hana",
      city: "Lisbon",
      country: "PT",
      region: "Lisbon",
      started_at: START,
      ended_at: "2026-12-15T09:25:30.400Z",
      duration_seconds: 1530,
      unique_joiners: 1,
      peak_joiners: 1,
      end_reason: "ended",
    });
  });

  it("marks a session nobody ended as abandoned", () => {
    const { tally } = track([goLive]);
    expect(toRecord(tally!, "2026-12-15T09:00:05.000Z", "abandoned")).toMatchObject({
      end_reason: "abandoned",
      duration_seconds: 5,
      unique_joiners: 0,
    });
  });
});

describe("parsePlace", () => {
  it("reads the place the worker attached", () => {
    expect(parsePlace(JSON.stringify(lisbon))).toEqual(lisbon);
  });

  it("falls back to an unknown place for a missing or malformed header", () => {
    const unknown = { city: null, country: null, region: null };
    expect(parsePlace(null)).toEqual(unknown);
    expect(parsePlace("not json")).toEqual(unknown);
    expect(parsePlace(JSON.stringify({ city: 4, country: "PT" }))).toEqual({ ...unknown, country: "PT" });
  });
});
