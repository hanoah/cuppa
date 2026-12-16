import { describe, expect, it } from "vitest";
import { POSTER } from "./palette.ts";
import {
  badgeLabel,
  hashHostKey,
  isMissed,
  mintHostKey,
  parseScheduleEdit,
  parseScheduleRequest,
  parseTimeZone,
  sameHash,
  startLabel,
  untilStart,
  type Instant,
  type TimeZone,
} from "./schedule.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const now = Date.UTC(2026, 11, 16, 12, 0);
/** Saturday 19 December 2026, 3 pm in New York. */
const saturday = Date.UTC(2026, 11, 19, 20, 0) as Instant;
const newYork = "America/New_York" as TimeZone;

const request = (overrides: Record<string, unknown> = {}) => ({
  title: "Sunday deep work",
  hostName: "Hana",
  palette: POSTER,
  startsAt: saturday,
  timeZone: "America/New_York",
  ...overrides,
});

describe("schedule request parsing", () => {
  it("accepts a future start with a real time zone", () => {
    expect(parseScheduleRequest(request(), now)).toEqual({
      ok: true,
      value: { title: "Sunday deep work", hostName: "Hana", palette: POSTER, startsAt: saturday, hostTimeZone: newYork },
    });
  });

  it.each([
    ["a start in the past", { startsAt: now - 1 }, "pick a time in the future"],
    ["a start more than 60 days ahead", { startsAt: now + 60 * DAY + 1 }, "pick a time at most 60 days ahead"],
    ["a start that is not a number", { startsAt: "tomorrow" }, "pick a time in the future"],
    ["an unknown time zone", { timeZone: "Mars/Olympus" }, "schedule needs a valid time zone"],
    ["a missing session name", { title: " " }, "scheduling needs a session name of 1 to 60 characters"],
    ["a missing host name", { hostName: "" }, "scheduling needs your name, 1 to 40 characters"],
    ["an unreadable palette", { palette: { bg: "#777777", accent: "#888888" } }, "these two colours are hard to read together"],
  ])("rejects %s", (_, overrides, error) => {
    expect(parseScheduleRequest(request(overrides), now)).toEqual({ ok: false, error });
  });

  it("accepts exactly 60 days ahead", () => {
    expect(parseScheduleRequest(request({ startsAt: now + 60 * DAY }), now).ok).toBe(true);
  });

  it("validates time zones with Intl", () => {
    expect(parseTimeZone("Europe/London")).toBe("Europe/London");
    expect(parseTimeZone("not a zone")).toBeNull();
    expect(parseTimeZone(42)).toBeNull();
  });
});

describe("start time text", () => {
  it("reads the start in a given time zone, with the zone for previews", () => {
    expect(startLabel(saturday, newYork)).toBe("Sat 19 Dec, 3:00 pm");
    expect(startLabel(saturday, newYork, { zone: true })).toBe("Sat 19 Dec, 3:00 pm EST");
    expect(startLabel(saturday, "Europe/London" as TimeZone)).toBe("Sat 19 Dec, 8:00 pm");
  });

  it("drops whole-hour minutes on the card badge", () => {
    expect(badgeLabel(saturday, newYork)).toBe("Starts Sat 19 Dec · 3 pm EST");
    expect(badgeLabel((saturday + 30 * 60 * 1000) as Instant, newYork)).toBe("Starts Sat 19 Dec · 3:30 pm EST");
  });

  it.each([
    [2 * DAY + 3 * HOUR, "in 2 days"],
    [DAY, "in 1 day"],
    [3 * HOUR, "in 3 hours"],
    [HOUR, "in 1 hour"],
    [5 * 60 * 1000, "in 5 minutes"],
    [20 * 1000, "any minute now"],
    [-10 * 60 * 1000, "any minute now"],
  ])("says how long until a start %d ms away", (ahead, text) => {
    expect(untilStart((now + ahead) as Instant, now)).toBe(text);
  });
});

describe("schedule edit parsing", () => {
  it("accepts a new name, time and palette, and never a new host name", () => {
    expect(parseScheduleEdit({ ...request({ title: "Monday focus" }), hostKey: "k" }, now)).toEqual({
      ok: true,
      value: { title: "Monday focus", palette: POSTER, startsAt: saturday, hostTimeZone: newYork },
    });
  });

  it.each([
    ["a past start", { startsAt: now - 1 }, "pick a time in the future"],
    ["a start over 60 days ahead", { startsAt: now + 61 * DAY }, "pick a time at most 60 days ahead"],
    ["an empty name", { title: " " }, "scheduling needs a session name of 1 to 60 characters"],
  ])("rejects an edit with %s, like scheduling does", (_, overrides, error) => {
    expect(parseScheduleEdit(request(overrides), now)).toEqual({ ok: false, error });
  });
});

describe("missed sessions", () => {
  it("counts a session as missed only more than 24 hours past its start", () => {
    expect(isMissed(saturday, saturday + DAY)).toBe(false);
    expect(isMissed(saturday, saturday + DAY + 1)).toBe(true);
    expect(isMissed(saturday, now)).toBe(false);
  });
});

describe("host key", () => {
  it("mints a different 43-character base64url key each time", () => {
    const [a, b] = [mintHostKey(), mintHostKey()];
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it("hashes the same key to the same hash and different keys apart", async () => {
    const key = mintHostKey();
    expect(sameHash(await hashHostKey(key), await hashHostKey(key))).toBe(true);
    expect(sameHash(await hashHostKey(key), await hashHostKey(mintHostKey()))).toBe(false);
    expect(await hashHostKey(key)).not.toContain(key);
  });
});
