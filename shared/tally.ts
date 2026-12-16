import type { ParticipantId, SessionTitle } from "./protocol.ts";
import type { Room } from "./room.ts";

/** Approximate host location from Cloudflare's `request.cf`. Empty in local dev. */
export type Place = { city: string | null; country: string | null; region: string | null };

/** Set by the worker on every request it forwards to a session, replacing any value the client sent. */
export const PLACE_HEADER = "x-cuppa-place";
export const SESSION_ID_HEADER = "x-cuppa-session";

export type EndReason = "ended" | "abandoned";

/** What a session accumulates from going live to its end. Joiner ids stay in the session object; only counts leave it. */
export type Tally = {
  sessionId: string;
  title: SessionTitle;
  hostName: string;
  place: Place;
  startedAt: string;
  joined: readonly ParticipantId[];
  peak: number;
};

/** One row of the `sessions` table in D1. */
export type SessionRecord = {
  session_id: string;
  title: string;
  host_name: string;
  city: string | null;
  country: string | null;
  region: string | null;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  unique_joiners: number;
  peak_joiners: number;
  end_reason: EndReason;
};

type Live = Extract<Room, { phase: "live" }>;

export const startTally = (sessionId: string, room: Live, at: string, place: Place): Tally => ({
  sessionId,
  title: room.title,
  hostName: room.host.name,
  place,
  startedAt: at,
  joined: [],
  peak: 0,
});

export const observe = (tally: Tally, room: Live): Tally => {
  const fresh = [...room.joiners.keys()].filter((id) => !tally.joined.includes(id));
  const peak = Math.max(tally.peak, room.joiners.size);
  return fresh.length === 0 && peak === tally.peak ? tally : { ...tally, joined: [...tally.joined, ...fresh], peak };
};

export const toRecord = (tally: Tally, endedAt: string, reason: EndReason): SessionRecord => ({
  session_id: tally.sessionId,
  title: tally.title,
  host_name: tally.hostName,
  city: tally.place.city,
  country: tally.place.country,
  region: tally.place.region,
  started_at: tally.startedAt,
  ended_at: endedAt,
  duration_seconds: Math.round((Date.parse(endedAt) - Date.parse(tally.startedAt)) / 1000),
  unique_joiners: tally.joined.length,
  peak_joiners: tally.peak,
  end_reason: reason,
});

const text = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

/** Reads `request.cf` in the worker, or the header it set in the session object. */
export const placeOf = (cf: unknown): Place => {
  const fields: Partial<Record<keyof Place, unknown>> = typeof cf === "object" && cf !== null ? cf : {};
  return { city: text(fields.city), country: text(fields.country), region: text(fields.region) };
};

export const parsePlace = (header: string | null): Place => {
  try {
    return placeOf(JSON.parse(header ?? "{}"));
  } catch {
    return placeOf(undefined);
  }
};
