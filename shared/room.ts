import type { Palette } from "./palette.ts";
import type { Participant, ParticipantId, Result, ServerMessage, SessionTitle } from "./protocol.ts";

export type Room =
  | { phase: "waiting"; title: SessionTitle | null; removed: ReadonlySet<ParticipantId> }
  | {
      phase: "live";
      title: SessionTitle;
      host: Participant;
      palette: Palette;
      joiners: ReadonlyMap<ParticipantId, Participant>;
      removed: ReadonlySet<ParticipantId>;
    }
  | { phase: "ended" };

export type RoomEvent =
  | { type: "hello"; participant: Participant; title?: SessionTitle; palette?: Palette }
  | { type: "camera"; id: ParticipantId; on: boolean }
  | { type: "mute"; id: ParticipantId; muted: boolean }
  | { type: "leave"; id: ParticipantId }
  | { type: "remove"; by: ParticipantId; id: ParticipantId }
  | { type: "end"; by: ParticipantId };

const ok = (room: Room): Result<Room> => ({ ok: true, value: room });
const reject = (error: string): Result<Room> => ({ ok: false, error });

/** What a session keeps in storage, so a restarted object still knows its name and who was removed. */
export type StoredRoom = { removed: Iterable<ParticipantId>; title: SessionTitle | null };

export const restoredRoom = ({ removed, title }: StoredRoom): Room => ({
  phase: "waiting",
  title,
  removed: new Set(removed),
});

export const initialRoom: Room = restoredRoom({ removed: [], title: null });

export const isRemoved = (room: Room, id: ParticipantId): boolean =>
  room.phase !== "ended" && room.removed.has(id);

export const transition = (room: Room, event: RoomEvent): Result<Room> => {
  switch (event.type) {
    case "hello":
      return hello(room, event.participant, event.title, event.palette);
    case "camera":
      return camera(room, event.id, event.on);
    case "mute":
      return mute(room, event.id, event.muted);
    case "leave":
      return leave(room, event.id);
    case "remove":
      return remove(room, event.by, event.id);
    case "end":
      return end(room, event.by);
  }
};

const hello = (room: Room, participant: Participant, title?: SessionTitle, palette?: Palette): Result<Room> => {
  if (room.phase === "ended") return reject("this session has ended");

  if (participant.role === "host") {
    if (room.phase === "waiting") {
      // A name restored from storage wins, so a session keeps the name it went live with.
      const named = room.title ?? title;
      if (!named) return reject("going live needs a session name");
      if (!palette) return reject("going live needs a palette");
      return ok({ phase: "live", title: named, host: participant, palette, joiners: new Map(), removed: room.removed });
    }
    // The same id may re-say hello so a host can reconnect; the session keeps the palette it went live with.
    return room.host.id === participant.id
      ? ok({ ...room, host: participant })
      : reject("this session already has a host");
  }

  if (room.phase === "waiting") return reject("this session is not live");
  if (room.removed.has(participant.id)) return reject("you were removed from this session");
  if (participant.id === room.host.id) return reject("this id belongs to the host");
  return ok({ ...room, joiners: new Map(room.joiners).set(participant.id, participant) });
};

const camera = (room: Room, id: ParticipantId, on: boolean): Result<Room> => {
  if (room.phase !== "live") return reject("this session is not live");
  if (room.host.id === id) return ok({ ...room, host: { ...room.host, camera: on } });
  const joiner = room.joiners.get(id);
  if (!joiner) return reject("unknown participant");
  return ok({ ...room, joiners: new Map(room.joiners).set(id, { ...joiner, camera: on }) });
};

const mute = (room: Room, id: ParticipantId, muted: boolean): Result<Room> => {
  if (room.phase !== "live") return reject("this session is not live");
  if (room.host.id !== id) return reject("only the host can mute");
  return ok({ ...room, host: { ...room.host, muted } });
};

// A host who drops stays in the room so they can reconnect; only `end` closes it.
const leave = (room: Room, id: ParticipantId): Result<Room> => {
  if (room.phase !== "live" || !room.joiners.has(id)) return ok(room);
  const joiners = new Map(room.joiners);
  joiners.delete(id);
  return ok({ ...room, joiners });
};

const remove = (room: Room, by: ParticipantId, id: ParticipantId): Result<Room> => {
  if (room.phase !== "live") return reject("this session is not live");
  if (room.host.id !== by) return reject("only the host can remove a joiner");
  if (!room.joiners.has(id)) return reject("unknown participant");
  const joiners = new Map(room.joiners);
  joiners.delete(id);
  return ok({ ...room, joiners, removed: new Set(room.removed).add(id) });
};

const end = (room: Room, by: ParticipantId): Result<Room> => {
  if (room.phase !== "live") return reject("this session is not live");
  if (room.host.id !== by) return reject("only the host can end the session");
  return ok({ phase: "ended" });
};

export const toRoster = (room: Room): Extract<ServerMessage, { type: "roster" }> =>
  room.phase === "live"
    ? { type: "roster", phase: "live", title: room.title, host: room.host, palette: room.palette, joiners: [...room.joiners.values()] }
    : { type: "roster", phase: room.phase, joiners: [] };
