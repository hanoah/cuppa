import { parsePalette, type Palette } from "./palette.ts";
import type { Instant, TimeZone } from "./schedule.ts";

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export type ParticipantId = string & { readonly __brand: "ParticipantId" };
export type ConnectionId = string & { readonly __brand: "ConnectionId" };
export type SessionTitle = string & { readonly __brand: "SessionTitle" };
export type Role = "host" | "joiner";

export type Participant = {
  id: ParticipantId;
  name: string;
  role: Role;
  camera: boolean;
  muted: boolean;
  connectionId: ConnectionId;
};

export type Phase = "waiting" | "scheduled" | "cancelled" | "live" | "ended";

/** Sign-in stub: a self-chosen name and a random id kept in browser storage. No authentication. */
export type StubIdentity = { id: ParticipantId; name: string };

export type SignalData =
  | { kind: "description"; sdpType: "offer" | "answer"; sdp: string }
  | {
      kind: "candidate";
      candidate: string;
      sdpMid: string | null;
      sdpMLineIndex: number | null;
    };

export type ClientMessage =
  | { type: "hello"; id: ParticipantId; name: string; role: "joiner" }
  | { type: "hello"; id: ParticipantId; name: string; role: "host"; title: SessionTitle; palette: Palette; hostKey?: string }
  | { type: "camera"; on: boolean }
  | { type: "mute"; muted: boolean }
  | { type: "signal"; to: ParticipantId; data: SignalData }
  | { type: "remove"; id: ParticipantId }
  | { type: "end" };

export type ServerMessage =
  | { type: "roster"; phase: Phase; title?: SessionTitle; host?: Participant; palette?: Palette; joiners: Participant[] }
  | { type: "signal"; from: ParticipantId; data: SignalData }
  | { type: "ended" }
  | { type: "removed" }
  | { type: "error"; message: string };

/** `missed` is a scheduled session more than a day past its start that never went live. */
export type SessionStatus = {
  phase: Phase | "missed";
  title: SessionTitle | null;
  hostName: string | null;
  here: number;
  palette: Palette | null;
  startsAt: Instant | null;
  hostTimeZone: TimeZone | null;
};

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_NAME = 40;
const MAX_TITLE = 60;
const MAX_SDP = 100_000;
const HOST_KEY_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

export const parseParticipantId = (value: unknown): ParticipantId | null =>
  typeof value === "string" && ID_PATTERN.test(value) ? (value as ParticipantId) : null;

export const parseName = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= 1 && name.length <= MAX_NAME ? name : null;
};

export const parseSessionTitle = (value: unknown): SessionTitle | null => {
  if (typeof value !== "string") return null;
  const title = value.trim();
  return title.length >= 1 && title.length <= MAX_TITLE ? (title as SessionTitle) : null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseSignalData = (value: unknown): SignalData | null => {
  if (!isRecord(value)) return null;
  if (value.kind === "description") {
    const { sdpType, sdp } = value;
    if ((sdpType !== "offer" && sdpType !== "answer") || typeof sdp !== "string") return null;
    return sdp.length <= MAX_SDP ? { kind: "description", sdpType, sdp } : null;
  }
  if (value.kind === "candidate") {
    const { candidate, sdpMid, sdpMLineIndex } = value;
    if (typeof candidate !== "string" || candidate.length > MAX_SDP) return null;
    if (sdpMid !== null && typeof sdpMid !== "string") return null;
    if (sdpMLineIndex !== null && typeof sdpMLineIndex !== "number") return null;
    return { kind: "candidate", candidate, sdpMid, sdpMLineIndex };
  }
  return null;
};

const fail = (error: string): Result<never> => ({ ok: false, error });

export const parseClientMessage = (raw: unknown): Result<ClientMessage> => {
  if (typeof raw !== "string") return fail("messages must be text");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return fail("message is not valid JSON");
  }
  if (!isRecord(json)) return fail("message must be an object");

  switch (json.type) {
    case "hello": {
      const id = parseParticipantId(json.id);
      const name = parseName(json.name);
      if (!id) return fail("hello needs a valid id");
      if (!name) return fail("hello needs a name of 1 to 40 characters");
      if (json.role === "joiner") return { ok: true, value: { type: "hello", id, name, role: "joiner" } };
      if (json.role !== "host") return fail("hello needs a role");
      const title = parseSessionTitle(json.title);
      if (!title) return fail("going live needs a session name of 1 to 60 characters");
      const palette = parsePalette(json.palette);
      if (!palette.ok) return palette;
      const hello = { type: "hello", id, name, role: "host", title, palette: palette.value } as const;
      if (json.hostKey === undefined) return { ok: true, value: hello };
      if (typeof json.hostKey !== "string" || !HOST_KEY_PATTERN.test(json.hostKey)) return fail("hello has a malformed host key");
      return { ok: true, value: { ...hello, hostKey: json.hostKey } };
    }
    case "camera":
      return typeof json.on === "boolean"
        ? { ok: true, value: { type: "camera", on: json.on } }
        : fail("camera needs a boolean");
    case "mute":
      return typeof json.muted === "boolean"
        ? { ok: true, value: { type: "mute", muted: json.muted } }
        : fail("mute needs a boolean");
    case "signal": {
      const to = parseParticipantId(json.to);
      const data = parseSignalData(json.data);
      if (!to || !data) return fail("signal needs a valid target and data");
      return { ok: true, value: { type: "signal", to, data } };
    }
    case "remove": {
      const id = parseParticipantId(json.id);
      return id ? { ok: true, value: { type: "remove", id } } : fail("remove needs a valid id");
    }
    case "end":
      return { ok: true, value: { type: "end" } };
    default:
      return fail("unknown message type");
  }
};
