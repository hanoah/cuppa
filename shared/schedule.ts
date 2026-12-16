import { parsePalette, type Palette } from "./palette.ts";
import { parseName, parseSessionTitle, type Result, type SessionTitle } from "./protocol.ts";

/** Milliseconds since the epoch. */
export type Instant = number & { readonly __brand: "Instant" };
/** An IANA time zone name this runtime's Intl recognises. */
export type TimeZone = string & { readonly __brand: "TimeZone" };

/** What a host fixes when they schedule a session. Only the hash of the host key is kept. */
export type Schedule = {
  title: SessionTitle;
  hostName: string;
  palette: Palette;
  startsAt: Instant;
  hostTimeZone: TimeZone;
  hostKeyHash: string;
};

export type ScheduleRequest = Omit<Schedule, "hostKeyHash">;

/** What a host can change before the session starts; their name stays as scheduled. */
export type ScheduleEdit = Omit<ScheduleRequest, "hostName">;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
export const MAX_AHEAD_MS = 60 * DAY;
const MISSED_AFTER_MS = DAY;

export const parseTimeZone = (value: unknown): TimeZone | null => {
  if (typeof value !== "string" || value.length > 64) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value as TimeZone;
  } catch {
    return null;
  }
};

const fail = (error: string): Result<never> => ({ ok: false, error });

export const parseScheduleEdit = (value: unknown, now: number): Result<ScheduleEdit> => {
  if (typeof value !== "object" || value === null) return fail("schedule needs a JSON object");
  const raw = value as Record<string, unknown>;
  const title = parseSessionTitle(raw.title);
  if (!title) return fail("scheduling needs a session name of 1 to 60 characters");
  const palette = parsePalette(raw.palette);
  if (!palette.ok) return palette;
  const { startsAt } = raw;
  if (typeof startsAt !== "number" || !Number.isFinite(startsAt) || startsAt <= now)
    return fail("pick a time in the future");
  if (startsAt > now + MAX_AHEAD_MS) return fail("pick a time at most 60 days ahead");
  const hostTimeZone = parseTimeZone(raw.timeZone);
  if (!hostTimeZone) return fail("schedule needs a valid time zone");
  return { ok: true, value: { title, palette: palette.value, startsAt: startsAt as Instant, hostTimeZone } };
};

export const parseScheduleRequest = (value: unknown, now: number): Result<ScheduleRequest> => {
  const edit = parseScheduleEdit(value, now);
  if (!edit.ok) return edit;
  const hostName = parseName((value as Record<string, unknown>).hostName);
  if (!hostName) return fail("scheduling needs your name, 1 to 40 characters");
  return { ok: true, value: { ...edit.value, hostName } };
};

export const isMissed = (startsAt: Instant, now: number): boolean => now > startsAt + MISSED_AFTER_MS;

const day = (at: Instant, timeZone?: TimeZone) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone }).format(at);

const time = (at: Instant, timeZone: TimeZone | undefined, { zone = false, wholeHours = false }) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone,
    timeZoneName: zone ? "short" : undefined,
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  const minute = wholeHours && part("minute") === "00" ? "" : `:${part("minute")}`;
  const clock = `${part("hour")}${minute} ${part("dayPeriod").toLowerCase()}`;
  return zone ? `${clock} ${part("timeZoneName")}` : clock;
};

/** "Sat 19 Dec, 3:00 pm", in `timeZone` or the reader's own zone; `zone` adds the short zone name. */
export const startLabel = (at: Instant, timeZone?: TimeZone, { zone = false } = {}): string =>
  `${day(at, timeZone)}, ${time(at, timeZone, { zone })}`;

/** The link card badge: "Starts Sat 19 Dec · 3 pm EST", in the host's zone. */
export const badgeLabel = (at: Instant, timeZone: TimeZone): string =>
  `Starts ${day(at, timeZone)} · ${time(at, timeZone, { zone: true, wholeHours: true })}`;

const plural = (count: number, unit: string) => `in ${count} ${unit}${count === 1 ? "" : "s"}`;

export const untilStart = (startsAt: Instant, now: number): string => {
  const minutes = Math.round((startsAt - now) / MINUTE);
  if (minutes < 1) return "any minute now";
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 24) return plural(hours, "hour");
  return plural(Math.round(hours / 24), "day");
};

const HOST_KEY_BYTES = 32;

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const mintHostKey = (): string => base64url(crypto.getRandomValues(new Uint8Array(HOST_KEY_BYTES)));

export const hashHostKey = async (key: string): Promise<string> =>
  base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))));

/** Compares every character whatever it finds, so timing does not leak how much of a hash matched. */
export const sameHash = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
};
